-- Public metadata only: no member rows, privileged execution, or writable arguments.
-- Install before deploying the frontend. Missing business migrations are reported,
-- so this check can also be installed safely on an older database.
CREATE FUNCTION public.portal_release_readiness() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
WITH required_columns(table_name, column_name, data_type) AS (VALUES
  ('budget_cycles','year','smallint'),
  ('events','is_mandatory','boolean'),
  ('budget_transactions','reporting_year','smallint'),
  ('budget_transactions','budget_suggestion','text'),
  ('budget_transactions','denied_by','uuid'),
  ('budget_transactions','denied_at','timestamp with time zone'),
  ('budget_transactions','reimbursed_by','uuid'),
  ('budget_transactions','reimbursed_at','timestamp with time zone'),
  ('member_payment_requests','id','uuid'),
  ('member_payment_requests','member_id','uuid'),
  ('member_payment_requests','title','text'),
  ('member_payment_requests','description','text'),
  ('member_payment_requests','category','text'),
  ('member_payment_requests','amount','numeric(10,2)'),
  ('member_payment_requests','due_date','date'),
  ('member_payment_requests','created_by','uuid'),
  ('member_payment_requests','created_at','timestamp with time zone'),
  ('member_payment_requests','updated_at','timestamp with time zone'),
  ('member_payment_requests','cancelled_by','uuid'),
  ('member_payment_requests','cancelled_at','timestamp with time zone'),
  ('member_payment_requests','cancellation_reason','text'),
  ('member_payments','id','uuid'),
  ('member_payments','request_id','uuid'),
  ('member_payments','amount','numeric(10,2)'),
  ('member_payments','payment_date','date'),
  ('member_payments','method','text'),
  ('member_payments','reference','text'),
  ('member_payments','recorded_by','uuid'),
  ('member_payments','recorded_at','timestamp with time zone'),
  ('member_payments','voided_by','uuid'),
  ('member_payments','voided_at','timestamp with time zone'),
  ('member_payments','void_reason','text'),
  ('finance_activity','id','bigint'),
  ('finance_activity','account_id','uuid'),
  ('finance_activity','expense_id','uuid'),
  ('finance_activity','request_id','uuid'),
  ('finance_activity','payment_id','uuid'),
  ('finance_activity','actor_id','uuid'),
  ('finance_activity','action','text'),
  ('finance_activity','details','jsonb'),
  ('finance_activity','created_at','timestamp with time zone')
), columns AS (
  SELECT r.*, c.oid, a.attnum, a.attnotnull, a.atttypid, a.atttypmod, d.adbin, d.adrelid
  FROM required_columns r
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = r.table_name AND c.relkind = 'r'
  LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attname = r.column_name
    AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
), required_tables(table_name, read_only) AS (VALUES
  ('events',false), ('budget_cycles',false), ('budget_accounts',false), ('budget_transactions',false),
  ('member_payment_requests',true), ('member_payments',true), ('finance_activity',true)
), required_rpcs(signature) AS (VALUES
  ('create_member_payment_request(uuid,uuid,text,text,text,numeric,date)'),
  ('record_member_payment(uuid,uuid,numeric,date,text,text)'),
  ('cancel_member_payment_request(uuid,timestamp with time zone,text)'),
  ('void_member_payment(uuid,text)')
), required_triggers(table_name, trigger_name) AS (VALUES
  ('budget_cycles','guard_annual_budget_cycle'),
  ('budget_accounts','guard_budget_account_period'),
  ('budget_transactions','guard_budget_transaction_lifecycle'),
  ('budget_transactions','log_expense_activity'),
  ('budget_accounts','log_budget_allocation_activity'),
  ('member_payment_requests','log_payment_request_activity'),
  ('member_payments','log_member_payment_activity')
), failures(issue) AS (
  SELECT 'column:public.' || table_name || '.' || column_name FROM columns
  WHERE attnum IS NULL OR pg_catalog.format_type(atttypid, atttypmod) <> data_type
    OR NOT pg_catalog.has_column_privilege('authenticated', oid, attnum, 'SELECT')
  UNION ALL
  SELECT 'mandatory-event-default' FROM columns WHERE table_name = 'events'
    AND (NOT coalesce(attnotnull,false) OR pg_catalog.pg_get_expr(adbin,adrelid) IS DISTINCT FROM 'false')
  UNION ALL
  SELECT 'expense-reporting-year-required' FROM columns WHERE table_name = 'budget_transactions'
    AND column_name = 'reporting_year' AND NOT coalesce(attnotnull,false)
  UNION ALL
  SELECT 'table-security:public.' || r.table_name FROM required_tables r
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = r.table_name AND c.relkind = 'r'
  WHERE c.oid IS NULL OR NOT c.relrowsecurity
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid AND p.polcmd IN ('r','*'))
    OR (r.read_only AND (
      pg_catalog.has_any_column_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      OR pg_catalog.has_any_column_privilege('authenticated',c.oid,'INSERT,UPDATE,REFERENCES')
      OR pg_catalog.has_table_privilege('anon',c.oid,'DELETE,TRUNCATE,TRIGGER')
      OR pg_catalog.has_table_privilege('authenticated',c.oid,'DELETE,TRUNCATE,TRIGGER')))
  UNION ALL
  SELECT 'rpc:public.' || r.signature FROM required_rpcs r
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure('public.' || r.signature)
  WHERE p.oid IS NULL OR p.prosecdef
    OR NOT pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE')
    OR pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE')
  UNION ALL
  SELECT 'trigger:public.' || r.table_name || '.' || r.trigger_name FROM required_triggers r
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = r.table_name AND t.tgname = r.trigger_name
      AND NOT t.tgisinternal AND t.tgenabled IN ('O','A'))
)
SELECT pg_catalog.jsonb_build_object('contract','portal-v1.2', 'ready',count(*) = 0,
  'issues',coalesce(pg_catalog.jsonb_agg(issue ORDER BY issue),'[]'::jsonb)) FROM failures;
$$;
REVOKE ALL ON FUNCTION public.portal_release_readiness() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_release_readiness() TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
