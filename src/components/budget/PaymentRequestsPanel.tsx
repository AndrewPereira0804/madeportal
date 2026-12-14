import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, EmptyState, Input, MetricCard, SectionHeader, Select, Textarea } from "../ui";
import { formatMoney } from "../../lib/budget";
import { getSubmitterProfilesByIds } from "../../lib/budgetQueries";
import { cancelPaymentRequest, chapterToday, createPaymentRequest, formatFinanceDate, getActiveBrothers, getMemberPayments,
  getPaymentRequests, paymentBalance, paymentStatus, recordPayment, voidMemberPayment,
  type FinanceMember, type MemberPayment, type MemberPaymentRequest } from "../../lib/memberFinance";
import FinanceReasonDialog from "./FinanceReasonDialog";
import { useFinanceNavigation } from "./useFinanceNavigation";
import { usePhoneLayout } from "../../lib/usePhoneLayout";

export default function PaymentRequestsPanel({ memberId, manage = false }: { memberId?: string; manage?: boolean }) {
  const [requests, setRequests] = useState<MemberPaymentRequest[]>([]);
  const [payments, setPayments] = useState<MemberPayment[]>([]);
  const [members, setMembers] = useState<FinanceMember[]>([]);
  const [names, setNames] = useState<FinanceMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("open");
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const navigation = useFinanceNavigation("payment");
  const { isPhone, selected } = navigation;
  const [creating, setCreating] = useState(() => !isPhone);
  const showingCreate = manage && (selected === "new" || (!selected && creating));
  const focused = isPhone && (Boolean(selected) || showingCreate);
  function closeCreate() { setCreating(false); if (selected === "new") navigation.close(); }
  const fetchData = useCallback(async () => {
    const [nextRequests, nextPayments, nextMembers] = await Promise.all([
      getPaymentRequests(manage ? undefined : memberId), getMemberPayments(), manage ? getActiveBrothers() : Promise.resolve([]),
    ]);
    const profiles = manage ? await getSubmitterProfilesByIds([...new Set(nextRequests.map(r => r.member_id))]) : [];
    return { nextRequests, nextPayments, nextMembers, profiles };
  }, [manage, memberId]);
  const applyData = useCallback((data: Awaited<ReturnType<typeof fetchData>>) => {
    setRequests(data.nextRequests); setPayments(data.nextPayments); setMembers(data.nextMembers); setNames(data.profiles);
  }, []);
  const load = useCallback(async () => {
    try { applyData(await fetchData()); setError(null); }
    catch (e) { setError("Changes may have been saved, but the payment list could not refresh. Retry to see current balances."); throw e; }
  }, [applyData, fetchData]);
  useEffect(() => {
    let current = true;
    void fetchData().then(data => { if (current) applyData(data); }).catch(e => { if (current) setError(e instanceof Error ? e.message : "Could not load payment requests."); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [fetchData, applyData]);
  const name = (id: string) => names.find(m => m.user_id === id)?.name ?? names.find(m => m.user_id === id)?.email ?? id;
  const outstanding = requests.filter(r => !r.cancelled_at).reduce((sum, r) => sum + Math.round(paymentBalance(r, payments).remaining * 100), 0) / 100;
  const visible = requests.filter(r => {
    const status = paymentStatus(r, payments);
    return (filter === "all" || (filter === "open" ? status === "Outstanding" || status === "Partially paid" : status === filter)) &&
      `${r.title} ${r.description} ${r.category} ${manage ? name(r.member_id) : ""}`.toLowerCase().includes(search.toLowerCase());
  });
  const selectedRequest = requests.find(request => request.id === selected);
  if (loading) return <p role="status">Loading payment requests...</p>;
  return <section className="finance-stack">
    {error && <div className="alert alert-danger" role="alert">{error}<Button size="sm" variant="outline-secondary" onClick={async () => {
      setError(null); try { await load(); } catch (e) { setError(e instanceof Error ? e.message : "Could not refresh."); }
    }}>Retry</Button></div>}
    {focused && <div className="finance-detail-toolbar"><Button variant="ghost" onClick={showingCreate ? closeCreate : navigation.close}>← Back to payment requests</Button></div>}
    {!focused && <>
    {(manage || !isPhone) && <MetricCard label={manage ? "Outstanding from brothers" : "Your outstanding balance"} value={error ? "Unavailable" : formatMoney(outstanding)} tone={outstanding > 0 ? "warning" : "success"} />}
    {manage && <div><Button onClick={() => { if (showingCreate) closeCreate(); else { setCreating(false); navigation.open("new"); } }}>{showingCreate ? "Close request form" : "New payment request"}</Button></div>}
    </>}
    {showingCreate && <CreatePaymentRequest members={members} onCancel={closeCreate} onSaved={async () => {
      await load(); if (selected === "new") { setCreating(false); navigation.close(); }
    }} />}
    {focused ? !showingCreate && (selectedRequest ?
      <PaymentRequestCard key={selectedRequest.id} request={selectedRequest} payments={payments.filter(payment => payment.request_id === selectedRequest.id)}
        memberName={manage ? name(selectedRequest.member_id) : undefined} manage={manage} onSaved={load} /> :
      <EmptyState compact title="This payment request is unavailable." description="Return to the list to see your current requests." />) : <>
    <SectionHeader title="Payment requests" description={isPhone ? undefined : manage ? "Record payments received outside the portal. Balances stay separate from reimbursements." : "The treasurer records payments received outside the portal."} />
    {isPhone && <div><Button variant="outline-secondary" aria-expanded={filtersOpen} aria-controls="payment-filters"
      onClick={() => setFiltersOpen(value => !value)}>Filters</Button></div>}
    {(!isPhone || filtersOpen) && <div className="budget-form-grid" id="payment-filters">
      <Select label="Payment request status" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="open">Outstanding and partially paid</option><option value="all">All requests</option>
        {["Outstanding", "Partially paid", "Paid", "Cancelled"].map(s => <option key={s}>{s}</option>)}
      </Select>
      <Input label={manage ? "Search requests or brothers" : "Search payment requests"} value={search} onChange={e => setSearch(e.target.value)} />
    </div>}
    {!visible.length && <EmptyState compact title="No payment requests match this view." />}
    {visible.map(request => isPhone ? <Card key={request.id} variant="flat" padding="md" className="finance-request-card">
      <button type="button" className="finance-list-button" aria-label={`View payment request ${request.title}`} onClick={() => navigation.open(request.id)}>
        <span className="finance-list-title">{request.title}<strong>{request.cancelled_at ? "Cancelled" : formatMoney(paymentBalance(request, payments).remaining)}</strong></span>
        {manage && <span>{name(request.member_id)}</span>}
        <span className="finance-list-meta"><Badge variant={paymentStatus(request, payments) === "Paid" ? "success" : "neutral"}>{paymentStatus(request, payments)}</Badge>
          {!request.cancelled_at && paymentBalance(request, payments).remaining > 0 && request.due_date < chapterToday() && <Badge variant="danger">Overdue</Badge>}
          <span>Due {formatFinanceDate(request.due_date)}</span></span>
      </button>
    </Card> : <PaymentRequestCard key={request.id} request={request} payments={payments.filter(p => p.request_id === request.id)}
      memberName={manage ? name(request.member_id) : undefined} manage={manage} onSaved={load} />)}
    </>}
  </section>;
}

function CreatePaymentRequest({ members, onSaved, onCancel }: { members: FinanceMember[]; onSaved: () => Promise<void>; onCancel: () => void }) {
  const empty = () => ({ id: crypto.randomUUID(), memberId: "", title: "", description: "", category: "dues", amount: "", dueDate: chapterToday() });
  const [draft, setDraft] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  return <Card variant="flat" padding="md">
    <form className="finance-stack" onSubmit={async e => {
      e.preventDefault(); if (saving) return;
      setSaving(true); setError(null); setSuccess(false);
      try { await createPaymentRequest({ ...draft, amount: Number(draft.amount) }); setDraft(empty()); setSuccess(true); }
      catch (e) { setError(e instanceof Error ? e.message : "Could not create request."); setSaving(false); return; }
      try { await onSaved(); } catch { setError("Request created, but the list could not refresh. Reload to see it."); }
      finally { setSaving(false); }
    }}>
      <SectionHeader size="sm" title="Create payment request" />
      {error && <p className="alert alert-danger" role="alert">{error}</p>}
      {success && <p className="alert alert-success" role="status">Payment request created.</p>}
      <div className="budget-form-grid">
        <Select label="Brother" required value={draft.memberId} disabled={saving} onChange={e => setDraft({ ...draft, memberId: e.target.value })}>
          <option value="">Choose a brother</option>{members.map(m => <option key={m.user_id} value={m.user_id}>{m.name ?? m.email ?? m.user_id}</option>)}
        </Select>
        <Input label="Request title" required maxLength={200} value={draft.title} disabled={saving} onChange={e => setDraft({ ...draft, title: e.target.value })} />
        <Select label="Request category" value={draft.category} disabled={saving} onChange={e => setDraft({ ...draft, category: e.target.value })}>
          <option value="dues">Dues</option><option value="fine">Fine</option><option value="other">Other</option>
        </Select>
        <Input label="Request amount" type="number" min="0.01" max="99999999.99" step="0.01" required value={draft.amount} disabled={saving} onChange={e => setDraft({ ...draft, amount: e.target.value })} />
        <Input label="Due date" type="date" required value={draft.dueDate} disabled={saving} onChange={e => setDraft({ ...draft, dueDate: e.target.value })} />
        <Textarea label="Request explanation" required maxLength={2000} value={draft.description} disabled={saving} onChange={e => setDraft({ ...draft, description: e.target.value })} />
      </div>
      <div className="d-flex gap-2 flex-wrap"><Button type="submit" loading={saving}>Create payment request</Button><Button variant="outline-secondary" disabled={saving} onClick={onCancel}>Cancel</Button></div>
    </form>
  </Card>;
}

function PaymentRequestCard({ request, payments, memberName, manage, onSaved }: {
  request: MemberPaymentRequest; payments: MemberPayment[]; memberName?: string; manage: boolean; onSaved: () => Promise<void>;
}) {
  const { paid, remaining } = paymentBalance(request, payments);
  const status = paymentStatus(request, payments);
  const [recording, setRecording] = useState(false);
  const [reasonAction, setReasonAction] = useState<MemberPayment | "cancel" | null>(null);
  const overdue = !request.cancelled_at && remaining > 0 && request.due_date < chapterToday();
  return <Card variant="flat" padding="md" className="finance-request-card">
    <div className="d-flex justify-content-between align-items-start gap-3 flex-wrap">
      <div><h3 className="h5">{request.title}</h3>{memberName && <p className="mb-1">{memberName}</p>}</div>
      <div className="d-flex gap-2"><Badge variant={status === "Paid" ? "success" : "neutral"}>{status}</Badge>{overdue && <Badge variant="danger">Overdue</Badge>}</div>
    </div>
    <p>{request.description}</p>
    <dl className="budget-request-details">
      <div><dt>Category</dt><dd>{request.category === "dues" ? "Dues" : request.category === "fine" ? "Fine" : "Other"}</dd></div>
      <div><dt>Due</dt><dd>{formatFinanceDate(request.due_date)}</dd></div>
      <div><dt>Original amount</dt><dd>{formatMoney(request.amount)}</dd></div>
      <div><dt>Recorded payments</dt><dd>{formatMoney(paid)}</dd></div>
      <div><dt>Remaining balance</dt><dd>{request.cancelled_at ? "Cancelled" : formatMoney(remaining)}</dd></div>
    </dl>
    {request.cancellation_reason && <p>Cancellation reason: {request.cancellation_reason}</p>}
    <details className="mt-2"><summary>Payment history ({payments.length})</summary>
      {!payments.length && <p className="mt-2">No payments recorded.</p>}
      {payments.map(payment => <div key={payment.id} className="finance-payment-row">
        <div><strong>{formatMoney(payment.amount)}</strong> · {formatFinanceDate(payment.payment_date)}
          {payment.method && <span> · {payment.method}</span>}{payment.reference && <span> · {payment.reference}</span>}
          {payment.voided_at && <p className="mb-0">Voided: {payment.void_reason}</p>}</div>
        {manage && !payment.voided_at && <Button size="sm" variant="outline-secondary" onClick={() => setReasonAction(payment)}>Void payment</Button>}
      </div>)}
    </details>
    {manage && !request.cancelled_at && <div className="d-flex gap-2 mt-3">
      {remaining > 0 && <Button size="sm" onClick={() => setRecording(!recording)}>{recording ? "Close payment form" : "Record payment"}</Button>}
      {paid === 0 && <Button size="sm" variant="outline-secondary" onClick={() => setReasonAction("cancel")}>Cancel request</Button>}
    </div>}
    {recording && <RecordPaymentForm key={`${request.id}-${request.updated_at}`} request={request} remaining={remaining} onSaved={async () => { setRecording(false); await onSaved(); }} />}
    {reasonAction && <FinanceReasonDialog title={reasonAction === "cancel" ? "Cancel payment request" : "Void recorded payment"}
      context={<p><strong>{formatMoney(reasonAction === "cancel" ? request.amount : reasonAction.amount)}</strong> · {request.title}{memberName && ` · ${memberName}`}</p>}
      description={reasonAction === "cancel" ? "The unpaid request and cancellation reason will remain in history." : "Correcting this record restores the outstanding balance. This does not reverse a payment with a bank or payment service."}
      confirmLabel={reasonAction === "cancel" ? "Cancel payment request" : "Void payment"} onCancel={() => setReasonAction(null)}
      onConfirm={async reason => { if (reasonAction === "cancel") await cancelPaymentRequest(request, reason); else await voidMemberPayment(reasonAction, reason);
        setReasonAction(null); await onSaved(); }} />}
  </Card>;
}

function RecordPaymentForm({ request, remaining, onSaved }: { request: MemberPaymentRequest; remaining: number; onSaved: () => Promise<void> }) {
  const isPhone = usePhoneLayout();
  const [draft, setDraft] = useState(() => ({ id: crypto.randomUUID(), amount: String(remaining), paymentDate: chapterToday(), method: "", reference: "" }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return <form className="finance-stack mt-3" onSubmit={async e => {
    e.preventDefault(); if (saving) return; setSaving(true); setError(null);
    try { await recordPayment({ ...draft, requestId: request.id, amount: Number(draft.amount) }); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not record payment."); setSaving(false); return; }
    try { await onSaved(); } catch { setError("Payment recorded. Reload to refresh the balance."); setSaving(false); }
  }}>
    <p>Record money already received outside the portal. This records the payment without transferring funds.</p>
    {error && <p className="alert alert-danger" role="alert">{error}</p>}
    <div className="budget-form-grid">
      <Input label="Payment amount" type="number" min="0.01" max={remaining} step="0.01" required value={draft.amount} disabled={saving} onChange={e => setDraft({ ...draft, amount: e.target.value })} />
      <Input label="Payment date" type="date" required value={draft.paymentDate} disabled={saving} onChange={e => setDraft({ ...draft, paymentDate: e.target.value })} />
      {!isPhone && <><Input label="Payment method (optional)" maxLength={100} value={draft.method} disabled={saving} onChange={e => setDraft({ ...draft, method: e.target.value })} />
      <Input label="Payment reference (optional)" maxLength={200} value={draft.reference} disabled={saving} onChange={e => setDraft({ ...draft, reference: e.target.value })} /></>}
    </div>
    {isPhone && <details className="finance-optional-fields"><summary>Method or reference (optional)</summary>
      <Input label="Payment method (optional)" maxLength={100} value={draft.method} disabled={saving} onChange={e => setDraft({ ...draft, method: e.target.value })} />
      <Input label="Payment reference (optional)" maxLength={200} value={draft.reference} disabled={saving} onChange={e => setDraft({ ...draft, reference: e.target.value })} />
    </details>}
    <div><Button type="submit" loading={saving}>Save payment</Button></div>
  </form>;
}
