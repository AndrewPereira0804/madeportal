import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../../auth/authContext";
import { Badge, Button, Card, EmptyState, MetricCard, PageHeader, Select } from "../../components/ui";
import SubmitExpenseForm from "../../components/budget/SubmitExpenseForm";
import BudgetStatusBadge from "../../components/budget/BudgetStatusBadge";
import PaymentRequestsPanel from "../../components/budget/PaymentRequestsPanel";
import { useFinanceNavigation } from "../../components/budget/useFinanceNavigation";
import { formatMoney, type BudgetTransaction } from "../../lib/budget";
import { deleteSubmittedBudgetTransaction, getMyExpenses } from "../../lib/budgetQueries";
import { formatFinanceDate, getMemberPayments, getPaymentRequests, paymentBalance } from "../../lib/memberFinance";
import { usePhoneLayout } from "../../lib/usePhoneLayout";

export default function MyFinances() {
  const { session } = useAuth();
  const [params] = useSearchParams();
  const isPhone = usePhoneLayout();
  const userId = session?.user.id;
  const focused = isPhone && (params.has("expense") || params.has("payment"));
  return <Card className="budget-page">
    <PageHeader title="My Finances" subtitle={isPhone ? undefined : "Track reimbursements and payments requested by the treasurer."} bordered />
    {isPhone && !focused && userId && <PhoneFinanceOverview key={`overview-${userId}`} userId={userId} />}
    {!focused && <nav className="d-flex gap-2 flex-wrap mb-3" aria-label="Finance views">
      <Button to="/app/finances" variant={params.get("view") !== "payments" ? "primary" : "outline-secondary"}>Reimbursements</Button>
      <Button to="/app/finances?view=payments" variant={params.get("view") === "payments" ? "primary" : "outline-secondary"}>{isPhone ? "Payments" : "Payment requests"}</Button>
    </nav>}
    {userId && (params.get("view") === "payments" ? <PaymentRequestsPanel key={`payments-${userId}`} memberId={userId} /> : <MyReimbursements key={`expenses-${userId}`} userId={userId} />)}
  </Card>;
}

function PhoneFinanceOverview({ userId }: { userId: string }) {
  const [summary, setSummary] = useState<{ owed: number; awaiting: number } | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    void Promise.all([getMyExpenses(userId), getPaymentRequests(userId), getMemberPayments()]).then(([expenses, requests, payments]) => {
      if (current) setSummary({
        owed: requests.filter(request => !request.cancelled_at).reduce((sum, request) => sum + Math.round(paymentBalance(request, payments).remaining * 100), 0) / 100,
        awaiting: expenses.filter(expense => expense.status === "approved" && !expense.is_house_card).reduce((sum, expense) => sum + Math.round(expense.amount * 100), 0) / 100,
      });
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [userId, retry]);
  return <section className="finance-summary-row" aria-label="Your finance balances">
    <MetricCard label="You owe" value={error ? "Unavailable" : summary ? formatMoney(summary.owed) : "..."} tone="warning" />
    <MetricCard label="Awaiting reimbursement" value={error ? "Unavailable" : summary ? formatMoney(summary.awaiting) : "..."} tone="gold" />
    {error && <p role="status">Balances could not be loaded. <Button size="sm" variant="ghost" onClick={() => {
      setError(false); setSummary(null); setRetry(value => value + 1);
    }}>Retry balances</Button></p>}
  </section>;
}

function MyReimbursements({ userId }: { userId: string }) {
  const [expenses, setExpenses] = useState<BudgetTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState("all");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<BudgetTransaction | null>(null);
  const navigation = useFinanceNavigation("expense");
  const { isPhone, selected } = navigation;
  const showingForm = isPhone ? selected === "new" || Boolean(editing && editing.id === selected) : creating || Boolean(editing);
  const load = useCallback(async () => { setExpenses(await getMyExpenses(userId)); }, [userId]);
  useEffect(() => {
    let current = true;
    void getMyExpenses(userId).then(rows => { if (current) setExpenses(rows); })
      .catch(e => { if (current) setError(e instanceof Error ? e.message : "Could not load reimbursements."); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [userId]);
  const approved = expenses.filter(t => t.status === "approved" && !t.is_house_card).reduce((sum, t) => sum + Math.round(t.amount * 100), 0) / 100;
  const visible = isPhone && selected ? expenses.filter(expense => expense.id === selected) : expenses.filter(expense => filter === "all" || expense.status === filter);
  function close() { setCreating(false); setEditing(null); if (isPhone) navigation.close(); }
  return <section className="finance-stack">
    {error && <div className="alert alert-danger" role="alert">{error}<Button variant="outline-secondary" size="sm" onClick={async () => {
      setError(null); try { await load(); } catch (e) { setError(e instanceof Error ? e.message : "Could not refresh."); }
    }}>Retry</Button></div>}
    {isPhone && selected && <div className="finance-detail-toolbar"><Button variant="ghost" disabled={saving} onClick={close}>← Back to reimbursements</Button></div>}
    {!isPhone && <MetricCard label="Approved, awaiting reimbursement" value={loading ? "..." : error ? "Unavailable" : formatMoney(approved)} tone="gold" />}
    {(!isPhone || !selected) && <div><Button onClick={() => { setEditing(null); if (isPhone) navigation.open("new"); else setCreating(!creating); }}>{!isPhone && creating ? "Close request form" : "New reimbursement request"}</Button></div>}
    {showingForm && <SubmitExpenseForm key={editing ? `${editing.id}-${editing.updated_at}` : "new"}
      expense={editing ?? undefined} budgetAccountId={editing?.budget_account_id} personalOnly={!editing?.is_house_card}
      onCancel={() => { if (editing && isPhone) setEditing(null); else close(); }}
      onSubmitted={async () => {
        setCreating(false); setEditing(null);
        try { await load(); if (isPhone && selected === "new") navigation.close(); } catch { setError("Your request was saved, but the list could not refresh. Retry to see the latest status."); }
      }} />}
    {(!isPhone || !selected) && (isPhone ? <details className="phone-disclosure"><summary>Filter reimbursements</summary>
      <Select label="Reimbursement status" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">All statuses</option><option value="submitted">Submitted</option><option value="approved">Approved</option>
        <option value="reimbursed">Reimbursed</option><option value="denied">Denied</option><option value="voided">Voided</option>
      </Select>
    </details> : <Select label="Reimbursement status" value={filter} onChange={e => setFilter(e.target.value)}>
      <option value="all">All statuses</option><option value="submitted">Submitted</option><option value="approved">Approved</option>
      <option value="reimbursed">Reimbursed</option><option value="denied">Denied</option><option value="voided">Voided</option>
    </Select>)}
    {(!isPhone || !showingForm) && (loading ? <p role="status">Loading reimbursements...</p> : <>
      {!visible.length && <EmptyState compact title={selected ? "This reimbursement is unavailable." : "No requests match this view."} description={selected ? "Return to your list to see the latest requests." : "You can request reimbursement even when an expense has no tracked budget."} />}
      {visible.map(expense => <Card key={expense.id} variant="flat" padding="md" className="finance-request-card">
        {isPhone && !selected ? <button type="button" className="finance-list-button" onClick={() => { setEditing(null); navigation.open(expense.id); }} aria-label={`View reimbursement ${expense.vendor ?? "request"}`}>
          <span className="finance-list-title">{expense.vendor ?? "Reimbursement request"}<strong>{formatMoney(expense.amount)}</strong></span>
          <span className="finance-list-meta"><BudgetStatusBadge status={expense.status} />{expense.is_house_card && <Badge variant="neutral">House Card</Badge>}<span>{expense.transaction_date ? formatFinanceDate(expense.transaction_date) : "No date"}</span></span>
        </button> : <>
        <div className="d-flex justify-content-between gap-2 flex-wrap"><h2 className="h5">{expense.vendor ?? "Reimbursement request"} · {formatMoney(expense.amount)}</h2><BudgetStatusBadge status={expense.status} /></div>
        <p>{expense.description}</p>
        <p className="text-muted">{expense.transaction_date && formatFinanceDate(expense.transaction_date)} · {expense.category} · Reporting year {expense.reporting_year}</p>
        <p>{expense.budget_account_id ? "Assigned to a tracked budget" : "No tracked budget"}</p>
        {expense.budget_suggestion && <p>Related budget or purpose: {expense.budget_suggestion}</p>}
        {expense.is_house_card && <Badge variant="neutral">House Card — no reimbursement</Badge>}
        {expense.denial_reason && <p className="alert alert-secondary mb-0">Denial reason: {expense.denial_reason}</p>}
        {expense.void_reason && <p className="alert alert-secondary mb-0">Voided: {expense.void_reason}</p>}
        {expense.reimbursed_at && <p>Reimbursement recorded {new Date(expense.reimbursed_at).toLocaleString()}.</p>}
        {expense.status === "submitted" && <div className="d-flex gap-2 mt-3">
          <Button size="sm" variant="outline-secondary" disabled={saving} onClick={() => { setEditing(expense); setCreating(false); }}>Edit</Button>
          <Button size="sm" variant="danger" disabled={saving} onClick={async () => {
            if (!window.confirm("Delete this submitted reimbursement request?")) return;
            setSaving(true); setError(null);
            try { await deleteSubmittedBudgetTransaction(expense); await load(); if (isPhone) navigation.close(); }
            catch (e) { setError(e instanceof Error ? e.message : "Could not delete request."); }
            finally { setSaving(false); }
          }}>Delete</Button>
        </div>}
        </>}
      </Card>)}
    </>)}
  </section>;
}
