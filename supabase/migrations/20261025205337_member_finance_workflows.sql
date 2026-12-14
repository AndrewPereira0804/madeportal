-- Member finances. Legacy budget periods and existing expenses are preserved.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.budget_cycles ADD COLUMN year smallint;
-- Only recognize an existing calendar-year period when its year is unambiguous.
WITH candidates AS (
  SELECT id, extract(year FROM start_date)::smallint AS year,
    count(*) OVER (PARTITION BY extract(year FROM start_date)) AS count
  FROM public.budget_cycles
  WHERE start_date = make_date(extract(year FROM start_date)::int, 1, 1)
    AND end_date = make_date(extract(year FROM start_date)::int, 12, 31)
)
UPDATE public.budget_cycles c SET year = a.year FROM candidates a WHERE c.id = a.id AND a.count = 1;
ALTER TABLE public.budget_cycles ADD CONSTRAINT budget_cycles_year_key UNIQUE (year),
  ADD CONSTRAINT budget_cycles_annual_dates_check CHECK (year IS NULL OR
    (year BETWEEN 2000 AND 9999 AND start_date = make_date(year, 1, 1) AND end_date = make_date(year, 12, 31)));

CREATE FUNCTION private.guard_annual_budget_cycle() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF NOT private.is_budget_manager() THEN RAISE EXCEPTION 'Budget manager access required' USING ERRCODE = '42501'; END IF;
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Annual periods and legacy history cannot be changed or deleted' USING ERRCODE = '42501';
  END IF;
  IF NEW.year IS NULL THEN RAISE EXCEPTION 'A calendar year is required'; END IF;
  NEW.start_date := make_date(NEW.year, 1, 1);
  NEW.end_date := make_date(NEW.year, 12, 31);
  NEW.name := NEW.year::text;
  NEW.is_active := false; -- Current period is resolved by year, never by this legacy flag.
  NEW.created_by := auth.uid();
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.guard_annual_budget_cycle() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_annual_budget_cycle BEFORE INSERT OR UPDATE OR DELETE ON public.budget_cycles
  FOR EACH ROW EXECUTE FUNCTION private.guard_annual_budget_cycle();

ALTER TABLE public.budget_transactions ALTER COLUMN budget_account_id DROP NOT NULL,
  ADD COLUMN reporting_year smallint,
  ADD COLUMN budget_suggestion text,
  ADD COLUMN denied_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  ADD COLUMN denied_at timestamptz,
  ADD COLUMN reimbursed_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  ADD COLUMN reimbursed_at timestamptz;
UPDATE public.budget_transactions t SET reporting_year = coalesce(c.year, extract(year FROM t.transaction_date)::smallint)
  FROM public.budget_accounts a JOIN public.budget_cycles c ON c.id = a.cycle_id WHERE a.id = t.budget_account_id;
ALTER TABLE public.budget_transactions ALTER COLUMN reporting_year SET NOT NULL,
  ADD CONSTRAINT budget_transactions_reporting_year_check CHECK (reporting_year BETWEEN 2000 AND 9999),
  ADD CONSTRAINT budget_transactions_house_card_budget_check CHECK (NOT is_house_card OR budget_account_id IS NOT NULL);
CREATE INDEX budget_transactions_submitter_created_idx ON public.budget_transactions(submitted_by, created_at DESC);
CREATE INDEX budget_transactions_year_status_idx ON public.budget_transactions(reporting_year, status);

CREATE OR REPLACE FUNCTION private.guard_budget_transaction_lifecycle()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' SET row_security = on AS $$
DECLARE manager boolean; account_year smallint;
BEGIN
  IF TG_OP <> 'DELETE' THEN
    IF NEW.budget_account_id IS NOT NULL THEN
      SELECT c.year INTO account_year FROM public.budget_accounts a JOIN public.budget_cycles c ON c.id = a.cycle_id
        WHERE a.id = NEW.budget_account_id;
    END IF;
    IF account_year IS NOT NULL THEN NEW.reporting_year := account_year;
    ELSIF NEW.reporting_year IS NULL OR (NEW.budget_account_id IS NULL AND TG_OP = 'UPDATE' AND NEW.transaction_date IS DISTINCT FROM OLD.transaction_date) THEN
      NEW.reporting_year := extract(year FROM NEW.transaction_date)::smallint;
    END IF;
  END IF;
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    NEW.updated_at := clock_timestamp(); RETURN NEW;
  END IF;
  manager := private.is_budget_manager();
  IF NOT private.current_user_is_active() THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'submitted' THEN RAISE EXCEPTION 'Only submitted expenses can be deleted' USING ERRCODE = '42501'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.submitted_by IS DISTINCT FROM auth.uid() OR NEW.status <> 'submitted'
      OR NEW.approved_by IS NOT NULL OR NEW.approved_at IS NOT NULL OR NEW.denied_by IS NOT NULL OR NEW.denied_at IS NOT NULL
      OR NEW.reimbursed_by IS NOT NULL OR NEW.reimbursed_at IS NOT NULL OR NEW.denial_reason IS NOT NULL
      OR NEW.voided_by IS NOT NULL OR NEW.voided_at IS NOT NULL OR NEW.void_reason IS NOT NULL THEN
      RAISE EXCEPTION 'New expenses must belong to the submitter and await review' USING ERRCODE = '42501';
    END IF;
    IF NEW.budget_account_id IS NOT NULL AND NOT private.can_access_budget_account(NEW.budget_account_id) THEN
      RAISE EXCEPTION 'You cannot submit to this budget' USING ERRCODE = '42501';
    END IF;
    IF NOT manager AND account_year IS NULL AND NEW.reporting_year <> extract(year FROM NEW.transaction_date)::smallint THEN
      RAISE EXCEPTION 'Reporting year must match the expense date' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF (NEW.id, NEW.submitted_by, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.submitted_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Expense identity and ownership cannot be changed' USING ERRCODE = '42501';
    END IF;
    IF (NEW.approved_by, NEW.approved_at, NEW.voided_by, NEW.voided_at, NEW.denied_by, NEW.denied_at, NEW.reimbursed_by, NEW.reimbursed_at)
      IS DISTINCT FROM (OLD.approved_by, OLD.approved_at, OLD.voided_by, OLD.voided_at, OLD.denied_by, OLD.denied_at, OLD.reimbursed_by, OLD.reimbursed_at) THEN
      RAISE EXCEPTION 'Expense audit fields cannot be changed directly' USING ERRCODE = '42501';
    END IF;
    IF OLD.status = 'submitted' AND NEW.status = 'submitted' THEN
      IF NOT manager AND (NEW.budget_account_id IS DISTINCT FROM OLD.budget_account_id OR
        (NEW.reporting_year IS DISTINCT FROM OLD.reporting_year AND (NEW.budget_account_id IS NOT NULL OR NEW.transaction_date IS NOT DISTINCT FROM OLD.transaction_date))) THEN
        RAISE EXCEPTION 'Only budget managers can assign a budget or reporting year' USING ERRCODE = '42501';
      END IF;
      IF NEW.denial_reason IS NOT NULL OR NEW.void_reason IS NOT NULL THEN RAISE EXCEPTION 'Submitted requests cannot contain decision reasons'; END IF;
    ELSIF OLD.status = 'submitted' AND NEW.status IN ('approved', 'denied') AND manager THEN
      IF (to_jsonb(NEW) - ARRAY['status','budget_account_id','reporting_year','denial_reason','updated_at']) IS DISTINCT FROM
         (to_jsonb(OLD) - ARRAY['status','budget_account_id','reporting_year','denial_reason','updated_at']) THEN
        RAISE EXCEPTION 'Save expense edits before reviewing it' USING ERRCODE = '42501';
      END IF;
      IF NEW.status = 'approved' THEN
        IF NEW.denial_reason IS NOT NULL THEN RAISE EXCEPTION 'Approved expenses cannot have a denial reason'; END IF;
        NEW.approved_by := auth.uid(); NEW.approved_at := clock_timestamp();
      ELSE
        NEW.denial_reason := nullif(btrim(NEW.denial_reason), '');
        IF NEW.denial_reason IS NULL THEN RAISE EXCEPTION 'A denial reason is required'; END IF;
        NEW.denied_by := auth.uid(); NEW.denied_at := clock_timestamp();
      END IF;
    ELSIF OLD.status = 'approved' AND NEW.status IN ('reimbursed','voided') AND manager THEN
      IF (to_jsonb(NEW) - ARRAY['status','void_reason','updated_at']) IS DISTINCT FROM
         (to_jsonb(OLD) - ARRAY['status','void_reason','updated_at']) THEN
        RAISE EXCEPTION 'Approved expense details are locked' USING ERRCODE = '42501';
      END IF;
      IF NEW.status = 'reimbursed' THEN
        IF OLD.is_house_card THEN RAISE EXCEPTION 'House Card expenses cannot be reimbursed'; END IF;
        IF NEW.void_reason IS NOT NULL THEN RAISE EXCEPTION 'Only voided expenses have a void reason'; END IF;
        NEW.reimbursed_by := auth.uid(); NEW.reimbursed_at := clock_timestamp();
      ELSE
        NEW.void_reason := nullif(btrim(NEW.void_reason), '');
        IF NEW.void_reason IS NULL THEN RAISE EXCEPTION 'A reason is required to void an expense'; END IF;
        NEW.voided_by := auth.uid(); NEW.voided_at := clock_timestamp();
      END IF;
    ELSE
      RAISE EXCEPTION 'Expense is locked or this status transition is not permitted' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.is_house_card AND (NEW.budget_account_id IS NULL OR
    (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NOT OLD.is_house_card)) AND NOT private.can_access_budget_account(NEW.budget_account_id)) THEN
    RAISE EXCEPTION 'House Card expenses require an authorized tracked budget' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := clock_timestamp(); RETURN NEW;
END; $$;

DROP POLICY "Users can submit transactions to accessible budgets" ON public.budget_transactions;
CREATE POLICY "Active members can submit own expenses" ON public.budget_transactions FOR INSERT TO authenticated
  WITH CHECK (private.current_user_is_active() AND submitted_by = (SELECT auth.uid()) AND status = 'submitted'
    AND (budget_account_id IS NULL OR private.can_access_budget_account(budget_account_id)));
DROP POLICY "Users can view accessible budget transactions" ON public.budget_transactions;
CREATE POLICY "Users can view accessible budget transactions" ON public.budget_transactions FOR SELECT TO authenticated
  USING (private.current_user_is_active() AND (private.is_budget_manager() OR submitted_by = (SELECT auth.uid())
    OR (budget_account_id IS NOT NULL AND private.can_access_budget_account(budget_account_id))));
GRANT INSERT (reporting_year, budget_suggestion) ON public.budget_transactions TO authenticated;
GRANT UPDATE (budget_account_id, reporting_year, budget_suggestion, denial_reason) ON public.budget_transactions TO authenticated;

CREATE FUNCTION private.is_member_finance_manager() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.current_user_is_active() AND EXISTS (SELECT 1 FROM public.user_roles
    WHERE user_id = (SELECT auth.uid()) AND role_slug IN ('treasurer','admin'));
$$;
REVOKE ALL ON FUNCTION private.is_member_finance_manager() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_member_finance_manager() TO authenticated;

CREATE TABLE public.member_payment_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (nullif(btrim(title), '') IS NOT NULL),
  description text NOT NULL CHECK (nullif(btrim(description), '') IS NOT NULL),
  category text NOT NULL CHECK (category IN ('dues','fine','other')),
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  due_date date NOT NULL,
  created_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cancelled_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  cancellation_reason text,
  CONSTRAINT member_payment_requests_cancellation_check CHECK (
    (cancelled_at IS NULL AND cancelled_by IS NULL AND cancellation_reason IS NULL) OR
    (cancelled_at IS NOT NULL AND nullif(btrim(cancellation_reason), '') IS NOT NULL))
);
CREATE INDEX member_payment_requests_member_due_idx ON public.member_payment_requests(member_id, due_date);
CREATE TABLE public.member_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.member_payment_requests(id) ON DELETE CASCADE,
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  payment_date date NOT NULL,
  method text,
  reference text,
  recorded_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  voided_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  voided_at timestamptz,
  void_reason text,
  CONSTRAINT member_payments_void_check CHECK (
    (voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL) OR
    (voided_at IS NOT NULL AND nullif(btrim(void_reason), '') IS NOT NULL))
);
CREATE INDEX member_payments_request_idx ON public.member_payments(request_id);
ALTER TABLE public.member_payment_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_payment_requests, public.member_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.member_payment_requests, public.member_payments TO authenticated;
GRANT ALL ON public.member_payment_requests, public.member_payments TO service_role;
CREATE POLICY "Members view own charges and treasurer views all" ON public.member_payment_requests FOR SELECT TO authenticated
  USING (private.current_user_is_active() AND (member_id = (SELECT auth.uid()) OR private.is_member_finance_manager()));
CREATE POLICY "Members view payments for own charges" ON public.member_payments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.member_payment_requests r WHERE r.id = request_id));

-- Privileged writes are narrowly scoped to these checked private functions. Public
-- RPC wrappers run as the caller; no privileged function is exposed in public.
CREATE FUNCTION private.create_member_payment_request(p_id uuid, p_member_id uuid, p_title text, p_description text,
  p_category text, p_amount numeric, p_due_date date) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE existing public.member_payment_requests;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_member_finance_manager() THEN RAISE EXCEPTION 'Treasurer access required' USING ERRCODE = '42501'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount,2) THEN RAISE EXCEPTION 'Amount must be positive with at most two decimal places'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p JOIN public.user_roles r ON r.user_id = p.user_id
    WHERE p.user_id = p_member_id AND p.status = 'active' AND r.role_slug = 'brother') THEN
    RAISE EXCEPTION 'Choose an active brother';
  END IF;
  INSERT INTO public.member_payment_requests(id,member_id,title,description,category,amount,due_date,created_by)
    VALUES(p_id,p_member_id,btrim(p_title),btrim(p_description),p_category,p_amount,p_due_date,auth.uid()) ON CONFLICT(id) DO NOTHING;
  SELECT * INTO existing FROM public.member_payment_requests WHERE id = p_id;
  IF (existing.member_id,existing.title,existing.description,existing.category,existing.amount,existing.due_date,existing.created_by)
    IS DISTINCT FROM (p_member_id,btrim(p_title),btrim(p_description),p_category,p_amount,p_due_date,auth.uid()) THEN
    RAISE EXCEPTION 'This request identifier was already used for different details';
  END IF;
  RETURN p_id;
END; $$;
CREATE FUNCTION private.record_member_payment(p_id uuid, p_request_id uuid, p_amount numeric, p_payment_date date,
  p_method text, p_reference text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE request public.member_payment_requests; existing public.member_payments; paid numeric;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_member_finance_manager() THEN RAISE EXCEPTION 'Treasurer access required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO request FROM public.member_payment_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment request not found'; END IF;
  SELECT * INTO existing FROM public.member_payments WHERE id = p_id;
  IF FOUND THEN
    IF (existing.request_id,existing.amount,existing.payment_date,existing.method,existing.reference,existing.recorded_by)
      IS DISTINCT FROM (p_request_id,p_amount,p_payment_date,nullif(btrim(p_method),''),nullif(btrim(p_reference),''),auth.uid()) THEN
      RAISE EXCEPTION 'This payment identifier was already used for different details';
    END IF;
    RETURN p_id;
  END IF;
  IF request.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Cancelled requests cannot receive payments'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount,2) THEN RAISE EXCEPTION 'Amount must be positive with at most two decimal places'; END IF;
  SELECT coalesce(sum(amount),0) INTO paid FROM public.member_payments WHERE request_id = p_request_id AND voided_at IS NULL;
  IF p_amount > request.amount - paid THEN RAISE EXCEPTION 'Payment exceeds the outstanding balance'; END IF;
  INSERT INTO public.member_payments(id,request_id,amount,payment_date,method,reference,recorded_by)
    VALUES(p_id,p_request_id,p_amount,p_payment_date,nullif(btrim(p_method),''),nullif(btrim(p_reference),''),auth.uid());
  UPDATE public.member_payment_requests SET updated_at = clock_timestamp() WHERE id = p_request_id;
  RETURN p_id;
END; $$;
CREATE FUNCTION private.cancel_member_payment_request(p_id uuid, p_updated_at timestamptz, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE request public.member_payment_requests;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_member_finance_manager() THEN RAISE EXCEPTION 'Treasurer access required' USING ERRCODE = '42501'; END IF;
  IF nullif(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'A cancellation reason is required'; END IF;
  SELECT * INTO request FROM public.member_payment_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR request.updated_at IS DISTINCT FROM p_updated_at OR request.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'This request changed. Refresh before cancelling it';
  END IF;
  IF EXISTS (SELECT 1 FROM public.member_payments WHERE request_id = p_id AND voided_at IS NULL) THEN
    RAISE EXCEPTION 'Requests with recorded payments cannot be cancelled';
  END IF;
  UPDATE public.member_payment_requests SET cancelled_by = auth.uid(), cancelled_at = clock_timestamp(),
    cancellation_reason = btrim(p_reason), updated_at = clock_timestamp() WHERE id = p_id;
END; $$;
CREATE FUNCTION private.void_member_payment(p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE request_id uuid; payment public.member_payments;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_member_finance_manager() THEN RAISE EXCEPTION 'Treasurer access required' USING ERRCODE = '42501'; END IF;
  IF nullif(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'A correction reason is required'; END IF;
  SELECT p.request_id INTO request_id FROM public.member_payments p WHERE p.id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found'; END IF;
  PERFORM 1 FROM public.member_payment_requests r WHERE r.id = request_id FOR UPDATE;
  SELECT * INTO payment FROM public.member_payments p WHERE p.id = p_id FOR UPDATE;
  IF payment.voided_at IS NOT NULL THEN RAISE EXCEPTION 'This payment has already been voided'; END IF;
  UPDATE public.member_payments SET voided_by = auth.uid(), voided_at = clock_timestamp(), void_reason = btrim(p_reason) WHERE id = p_id;
  UPDATE public.member_payment_requests r SET updated_at = clock_timestamp() WHERE r.id = request_id;
END; $$;

CREATE FUNCTION public.create_member_payment_request(p_id uuid, p_member_id uuid, p_title text, p_description text,
  p_category text, p_amount numeric, p_due_date date) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.create_member_payment_request(p_id,p_member_id,p_title,p_description,p_category,p_amount,p_due_date);
$$;
CREATE FUNCTION public.record_member_payment(p_id uuid, p_request_id uuid, p_amount numeric, p_payment_date date,
  p_method text, p_reference text) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.record_member_payment(p_id,p_request_id,p_amount,p_payment_date,p_method,p_reference);
$$;
CREATE FUNCTION public.cancel_member_payment_request(p_id uuid, p_updated_at timestamptz, p_reason text) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$ SELECT private.cancel_member_payment_request(p_id,p_updated_at,p_reason); $$;
CREATE FUNCTION public.void_member_payment(p_id uuid, p_reason text) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$ SELECT private.void_member_payment(p_id,p_reason); $$;
REVOKE ALL ON FUNCTION private.create_member_payment_request(uuid,uuid,text,text,text,numeric,date),
  private.record_member_payment(uuid,uuid,numeric,date,text,text), private.cancel_member_payment_request(uuid,timestamptz,text),
  private.void_member_payment(uuid,text), public.create_member_payment_request(uuid,uuid,text,text,text,numeric,date),
  public.record_member_payment(uuid,uuid,numeric,date,text,text), public.cancel_member_payment_request(uuid,timestamptz,text),
  public.void_member_payment(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.create_member_payment_request(uuid,uuid,text,text,text,numeric,date),
  private.record_member_payment(uuid,uuid,numeric,date,text,text), private.cancel_member_payment_request(uuid,timestamptz,text),
  private.void_member_payment(uuid,text), public.create_member_payment_request(uuid,uuid,text,text,text,numeric,date),
  public.record_member_payment(uuid,uuid,numeric,date,text,text), public.cancel_member_payment_request(uuid,timestamptz,text),
  public.void_member_payment(uuid,text) TO authenticated;

CREATE TABLE public.finance_activity (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  expense_id uuid REFERENCES public.budget_transactions(id) ON DELETE CASCADE,
  request_id uuid REFERENCES public.member_payment_requests(id) ON DELETE CASCADE,
  payment_id uuid REFERENCES public.member_payments(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  action text NOT NULL,
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT finance_activity_target_check CHECK (num_nonnulls(account_id,expense_id,request_id) = 1)
);
CREATE INDEX finance_activity_account_idx ON public.finance_activity(account_id);
CREATE INDEX finance_activity_expense_idx ON public.finance_activity(expense_id);
CREATE INDEX finance_activity_request_idx ON public.finance_activity(request_id);
ALTER TABLE public.finance_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.finance_activity FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.finance_activity TO authenticated;
GRANT ALL ON public.finance_activity TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.finance_activity_id_seq TO service_role;
CREATE POLICY "Users view activity for accessible finances" ON public.finance_activity FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.budget_transactions t WHERE t.id = expense_id)
    OR EXISTS (SELECT 1 FROM public.member_payment_requests r WHERE r.id = request_id)
    OR (account_id IS NOT NULL AND private.can_access_budget_account(account_id)));
CREATE FUNCTION private.log_finance_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE before_row jsonb := NULL;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF; -- Fictional seeds and maintenance are not member actions.
  IF TG_OP = 'UPDATE' THEN before_row := to_jsonb(OLD); END IF;
  IF TG_TABLE_NAME = 'budget_accounts' THEN
    INSERT INTO public.finance_activity(account_id,actor_id,action,details)
      VALUES(NEW.id,auth.uid(),lower(TG_OP),jsonb_build_object('before',before_row,'after',to_jsonb(NEW)));
  ELSIF TG_TABLE_NAME = 'budget_transactions' THEN
    INSERT INTO public.finance_activity(expense_id,actor_id,action,details)
      VALUES(NEW.id,auth.uid(),lower(TG_OP),jsonb_build_object('before',before_row,'after',to_jsonb(NEW)));
  ELSIF TG_TABLE_NAME = 'member_payment_requests' THEN
    -- Parent timestamps change for payments; the payment entry already captures that action.
    IF TG_OP = 'INSERT' OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at THEN
      INSERT INTO public.finance_activity(request_id,actor_id,action,details)
        VALUES(NEW.id,auth.uid(),lower(TG_OP),jsonb_build_object('before',before_row,'after',to_jsonb(NEW)));
    END IF;
  ELSE
    INSERT INTO public.finance_activity(request_id,payment_id,actor_id,action,details)
      VALUES(NEW.request_id,NEW.id,auth.uid(),lower(TG_OP),jsonb_build_object('before',before_row,'after',to_jsonb(NEW)));
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.log_finance_activity() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER log_expense_activity AFTER INSERT OR UPDATE ON public.budget_transactions FOR EACH ROW EXECUTE FUNCTION private.log_finance_activity();
CREATE TRIGGER log_payment_request_activity AFTER INSERT OR UPDATE ON public.member_payment_requests FOR EACH ROW EXECUTE FUNCTION private.log_finance_activity();
CREATE TRIGGER log_member_payment_activity AFTER INSERT OR UPDATE ON public.member_payments FOR EACH ROW EXECUTE FUNCTION private.log_finance_activity();
CREATE TRIGGER log_budget_allocation_activity AFTER INSERT OR UPDATE ON public.budget_accounts FOR EACH ROW EXECUTE FUNCTION private.log_finance_activity();

CREATE FUNCTION private.guard_budget_account_period() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' SET row_security = on AS $$
DECLARE period_year smallint;
BEGIN
  IF current_user IN ('postgres','supabase_admin','service_role') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.id,NEW.cycle_id,NEW.role_slug,NEW.created_at,NEW.created_by)
    IS DISTINCT FROM (OLD.id,OLD.cycle_id,OLD.role_slug,OLD.created_at,OLD.created_by) THEN
    RAISE EXCEPTION 'Budget account identity and period cannot be changed' USING ERRCODE = '42501';
  END IF;
  SELECT year INTO period_year FROM public.budget_cycles WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.cycle_id ELSE NEW.cycle_id END;
  IF period_year IS NULL THEN RAISE EXCEPTION 'Legacy budget allocations are read only' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_OP = 'INSERT' THEN NEW.created_by := auth.uid(); END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.guard_budget_account_period() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_budget_account_period BEFORE INSERT OR UPDATE OR DELETE ON public.budget_accounts
  FOR EACH ROW EXECUTE FUNCTION private.guard_budget_account_period();
NOTIFY pgrst, 'reload schema';
