import { useState } from "react";
import type { FormEvent } from "react";
import { useAuth } from "../../auth/authContext";
import { editSubmittedBudgetTransaction, submitBudgetTransaction } from "../../lib/budgetQueries";
import type { BudgetTransaction } from "../../lib/budget";
import { Button, Card, Input, SectionHeader, Select, Textarea } from "../ui";
import { usePhoneLayout } from "../../lib/usePhoneLayout";

const categories = [
  "Food",
  "Decorations",
  "Supplies",
  "Travel",
  "Venue",
  "DJ/Music",
  "Printing",
  "Other",
];

type SubmitExpenseFormProps = {
  budgetAccountId?: string | null;
  personalOnly?: boolean;
  onSubmitted: () => Promise<void>;
  expense?: BudgetTransaction;
  onCancel?: () => void;
};

type ExpenseDraft = {
  amount: string;
  vendor: string;
  category: string;
  description: string;
  transactionDate: string;
  isHouseCard: boolean;
  budgetSuggestion: string;
};

const emptyDraft: ExpenseDraft = {
  amount: "",
  vendor: "",
  category: "",
  description: "",
  transactionDate: "",
  isHouseCard: false,
  budgetSuggestion: "",
};

function toNullableText(value: string) {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function validateDraft(draft: ExpenseDraft) {
  const amount = Number(draft.amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    return "Amount must be greater than 0.";
  }

  if (!draft.category) {
    return "Category is required.";
  }

  if (!draft.description.trim()) {
    return "Description is required.";
  }

  if (!draft.transactionDate) {
    return "Transaction date is required.";
  }

  return null;
}

export default function SubmitExpenseForm({ budgetAccountId = null, personalOnly = false, onSubmitted, expense, onCancel }: SubmitExpenseFormProps) {
  const { session } = useAuth();
  const isPhone = usePhoneLayout();
  const [draft, setDraft] = useState<ExpenseDraft>(() => expense ? {
    amount: String(expense.amount), vendor: expense.vendor ?? "", category: expense.category ?? "",
    description: expense.description ?? "", transactionDate: expense.transaction_date ?? "", isHouseCard: expense.is_house_card,
    budgetSuggestion: expense.budget_suggestion ?? "",
  } : emptyDraft);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const userId = session?.user?.id;
    if (!userId) {
      setErrorMessage("You must be signed in to submit an expense.");
      setSuccessMessage(null);
      return;
    }

    const validationError = validateDraft(draft);
    if (validationError) {
      setErrorMessage(validationError);
      setSuccessMessage(null);
      return;
    }

    setSaving(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const details = {
        amount: Number(draft.amount),
        vendor: toNullableText(draft.vendor),
        category: draft.category,
        description: draft.description.trim(),
        transaction_date: draft.transactionDate,
        is_house_card: draft.isHouseCard,
        budget_suggestion: toNullableText(draft.budgetSuggestion),
      };
      if (expense) await editSubmittedBudgetTransaction(expense, details);
      else await submitBudgetTransaction({ ...details, budget_account_id: budgetAccountId, submitted_by: userId });
    } catch (error) {
      const message = error instanceof Error ? error.message : "An unexpected error occurred.";
      setErrorMessage(`Could not save expense: ${message}`);
      setSaving(false);
      return;
    }

    if (!expense) setDraft(emptyDraft);
    setSuccessMessage(expense ? "Expense updated." : "Expense submitted for review.");

    try {
      await onSubmitted();
    } catch (error) {
      const message = error instanceof Error ? error.message : "An unexpected error occurred.";
      setErrorMessage(`Expense was saved, but transactions could not be refreshed: ${message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card variant="flat" padding="md" className="budget-submit-surface">
      <form className="budget-submit-form" onSubmit={handleSubmit}>
        <SectionHeader
          size="sm"
          title={expense ? "Edit submitted expense" : personalOnly ? "Request reimbursement" : "Submit expense"}
          description="Submitted expenses can be edited or deleted. Approval locks the details."
        />

        {errorMessage && <div className="alert alert-danger mb-0">{errorMessage}</div>}
        {successMessage && <div className="alert alert-success mb-0">{successMessage}</div>}

        <div className="budget-form-grid">
          <Input
            id="expenseAmount"
            label="Amount"
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={draft.amount}
            onChange={(event) => setDraft((current) => ({ ...current, amount: event.target.value }))}
            disabled={saving}
          />

          <Input
            id="expenseDate"
            label="Transaction date"
            type="date"
            value={draft.transactionDate}
            onChange={(event) => setDraft((current) => ({ ...current, transactionDate: event.target.value }))}
            disabled={saving}
          />

          <Input
            id="expenseVendor"
            label="Vendor"
            hint={isPhone ? "Optional" : undefined}
            value={draft.vendor}
            onChange={(event) => setDraft((current) => ({ ...current, vendor: event.target.value }))}
            disabled={saving}
          />

          <Select
            id="expenseCategory"
            label="Category"
            value={draft.category}
            onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value }))}
            disabled={saving}
          >
            <option value="">Choose a category</option>
            {categories.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </Select>

          <Textarea
            id="expenseDescription"
            label="Description"
            className="budget-form-full"
            rows={3}
            value={draft.description}
            onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
            disabled={saving}
          />
        </div>

        {isPhone ? <details className="finance-optional-fields" open={Boolean(expense?.budget_suggestion) || undefined}>
          <summary>Budget or purpose (optional)</summary>
          <Input label="Related budget or purpose (optional)" value={draft.budgetSuggestion} maxLength={500}
            hint="The treasurer will choose a tracked budget or leave this expense unbudgeted."
            onChange={event => setDraft(current => ({ ...current, budgetSuggestion: event.target.value }))} disabled={saving} />
        </details> : <Input label="Related budget or purpose (optional)" value={draft.budgetSuggestion} maxLength={500}
          hint="The treasurer will choose a tracked budget or leave this expense unbudgeted."
          onChange={event => setDraft(current => ({ ...current, budgetSuggestion: event.target.value }))} disabled={saving} />}

        {!personalOnly && budgetAccountId && <div>
          <Button
            type="button"
            variant={draft.isHouseCard ? "primary" : "outline-secondary"}
            aria-pressed={draft.isHouseCard}
            aria-describedby="expensePaymentHelp"
            disabled={saving}
            onClick={() => setDraft((current) => ({ ...current, isHouseCard: !current.isHouseCard }))}
          >
            House Card
          </Button>
          <p id="expensePaymentHelp" className="text-muted small mt-2 mb-0">
            {draft.isHouseCard
              ? "Paid with the House Card. No reimbursement needed."
              : "Paid personally. Sent for reimbursement after approval."}
          </p>
        </div>}

        <Button type="submit" loading={saving}>
          {saving ? "Saving..." : expense ? "Save changes" : personalOnly ? "Submit reimbursement request" : "Submit expense"}
        </Button>
        {onCancel && <Button type="button" variant="outline-secondary" disabled={saving} onClick={onCancel}>Cancel</Button>}
      </form>
    </Card>
  );
}
