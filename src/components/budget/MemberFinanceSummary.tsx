import { useEffect, useState } from "react";
import { Card, Button, MetricCard, SectionHeader } from "../ui";
import { getMyExpenses } from "../../lib/budgetQueries";
import { formatMoney } from "../../lib/budget";
import { getMemberPayments, getPaymentRequests, paymentBalance } from "../../lib/memberFinance";
import { usePhoneLayout } from "../../lib/usePhoneLayout";

export default function MemberFinanceSummary({ userId }: { userId: string }) {
  const isPhone = usePhoneLayout();
  const [summary, setSummary] = useState<{ owed: number; awaiting: number; submitted: number } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let current = true;
    void Promise.all([getMyExpenses(userId), getPaymentRequests(userId), getMemberPayments()]).then(([expenses, requests, payments]) => {
      if (current) setSummary({
        owed: requests.filter(r => !r.cancelled_at).reduce((sum, r) => sum + Math.round(paymentBalance(r, payments).remaining * 100), 0) / 100,
        awaiting: expenses.filter(e => e.status === "approved" && !e.is_house_card).reduce((sum, e) => sum + Math.round(e.amount * 100), 0) / 100,
        submitted: expenses.filter(e => e.status === "submitted").length,
      });
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [userId]);
  if (isPhone) return <Card padding="md" className="phone-finance-summary">
    <SectionHeader title="Your finances" size="sm"
      actions={<Button to="/app/finances" size="sm" variant="ghost">View →</Button>} />
    {error ? <p role="status">Finances are unavailable. Open My Finances to retry.</p> : !summary
      ? <p role="status">Loading finances...</p>
      : <>
        <dl className="phone-summary phone-finance-values">
          <div><dt>You owe</dt><dd>{formatMoney(summary.owed)}</dd></div>
          <div><dt>Awaiting reimbursement</dt><dd>{formatMoney(summary.awaiting)}</dd></div>
        </dl>
        {summary.submitted > 0 && <p className="text-body-secondary mb-0">{summary.submitted} reimbursement request{summary.submitted === 1 ? "" : "s"} in review</p>}
      </>}
  </Card>;
  return <Card padding="lg">
    <SectionHeader title="My finances" description="Payments and reimbursements are tracked separately."
      actions={<Button to="/app/finances" size="sm" variant="outline-secondary">Open My Finances</Button>} />
    {error ? <p role="status">Your finance summary could not be loaded. Open My Finances to retry.</p> :
      <div className="dashboard-metrics">
        <MetricCard label="You owe" value={summary ? formatMoney(summary.owed) : "..."} tone="warning" />
        <MetricCard label="Awaiting reimbursement" value={summary ? formatMoney(summary.awaiting) : "..."} tone="gold" />
        <MetricCard label="Requests in review" value={summary?.submitted ?? "..."} />
      </div>}
  </Card>;
}
