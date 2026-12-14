import { useEffect, useRef, useState } from "react";
import type { BudgetAccount, BudgetCycle, BudgetRole, BudgetTransaction } from "../../lib/budget";
import { formatMoney } from "../../lib/budget";
import { Button, Card, Input, Select, Textarea } from "../ui";

export default function ExpenseDecisionDialog({ transaction, action, accounts = [], cycles = [], roles = [], onCancel, onConfirm }: {
  transaction: BudgetTransaction;
  action: "approve" | "void" | "deny";
  accounts?: BudgetAccount[];
  cycles?: BudgetCycle[];
  roles?: BudgetRole[];
  onCancel: () => void;
  onConfirm: (reason: string, budgetAccountId: string | null, reportingYear: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [accountId, setAccountId] = useState(transaction.budget_account_id ?? "");
  const [year, setYear] = useState(String(transaction.reporting_year));
  const approving = action === "approve";
  const denying = action === "deny";
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="expense-decision-dialog finance-confirmation-dialog" aria-labelledby="expense-decision-title"
    onCancel={(event) => { event.preventDefault(); onCancel(); }}>
    <Card padding="md">
      <form onSubmit={(event) => { event.preventDefault(); if (approving || reason.trim()) onConfirm(reason.trim(), accountId || null, Number(year)); }}>
        <h2 id="expense-decision-title">{approving ? "Confirm expense approval" : denying ? "Deny expense request" : "Void approved expense"}</h2>
        <p><strong>{formatMoney(transaction.amount)}</strong> · {transaction.vendor ?? "No vendor"} · {transaction.transaction_date ?? "No date"}</p>
        <p>{transaction.description}</p>
        <p>{transaction.is_house_card ? "House Card — no reimbursement" : "Paid personally — reimbursement requested"}</p>
        {transaction.budget_suggestion && <p>Related budget or purpose: {transaction.budget_suggestion}</p>}
        {approving && <div className="finance-stack mb-3">
          <Select label="Charge to budget" value={accountId} required={transaction.is_house_card} onChange={event => {
            const id = event.target.value; setAccountId(id);
            const account = accounts.find(a => a.id === id);
            const cycle = cycles.find(c => c.id === account?.cycle_id);
            if (cycle?.year) setYear(String(cycle.year));
          }}>
            <option value="" disabled={transaction.is_house_card}>No tracked budget</option>
            {accounts.map(account => <option key={account.id} value={account.id}>
              {cycles.find(c => c.id === account.cycle_id)?.name ?? "Historical period"} — {roles.find(r => r.slug === account.role_slug)?.name ?? account.role_slug}
            </option>)}
          </Select>
          <Input label="Reporting year" type="number" min="2000" max="9999" required value={year}
            readOnly={Boolean(cycles.find(c => c.id === accounts.find(a => a.id === accountId)?.cycle_id)?.year)} onChange={event => setYear(event.target.value)} />
        </div>}
        {approving ? <p>Check the amount, vendor, date, and existing expenses for duplicates. Approval locks these details and prevents deletion. Corrections will require a recorded void.</p>
          : denying ? <p>The request and your denial reason will remain visible to its submitter and in expense history.</p>
          : <p>This expense will remain in history and stop counting toward budget spending. Reimbursed expenses cannot be voided.</p>}
        {!approving && <Textarea id="expenseVoidReason" label={denying ? "Denial reason" : "Reason for voiding"} required maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />}
        <div className="d-flex gap-2 mt-3 finance-confirmation-actions">
          <Button type="button" variant="outline-secondary" onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant={approving ? "primary" : "danger"} disabled={!approving && !reason.trim()}>{approving ? "Approve expense" : denying ? "Deny expense" : "Void expense"}</Button>
        </div>
      </form>
    </Card>
  </dialog>;
}
