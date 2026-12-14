export type BudgetTransactionStatus = "submitted" | "approved" | "denied" | "reimbursed" | "voided";

export type BudgetCycle = {
  id: string;
  year: number | null;
  name: string | null;
  status: string | null;
  is_active: boolean | null;
  active: boolean | null;
  start_date: string | null;
  end_date: string | null;
  created_at: string | null;
  created_by: string | null;
};

export type BudgetAccount = {
  id: string;
  cycle_id: string;
  role_slug: string;
  allocated_amount: number;
  notes: string | null;
  created_at: string | null;
  created_by: string | null;
};

export type BudgetTransaction = {
  id: string;
  budget_account_id: string | null;
  reporting_year: number;
  budget_suggestion: string | null;
  submitted_by: string | null;
  amount: number;
  vendor: string | null;
  category: string | null;
  description: string | null;
  transaction_date: string | null;
  status: BudgetTransactionStatus;
  is_house_card: boolean;
  receipt_url: string | null;
  approved_by: string | null;
  approved_at: string | null;
  denial_reason: string | null;
  denied_by: string | null;
  denied_at: string | null;
  reimbursed_by: string | null;
  reimbursed_at: string | null;
  created_at: string | null;
  updated_at: string;
  voided_by: string | null;
  voided_at: string | null;
  void_reason: string | null;
};

export type BudgetSummary = {
  allocated: number;
  spent: number;
  pending: number;
  remaining: number;
};

export type BudgetRole = {
  slug: string;
  name: string;
};

const moneyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});

export function getBudgetYear(date = new Date()) {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric" }).format(date));
}

export function formatMoney(value: number | null | undefined) {
  return moneyFormatter.format(Number.isFinite(value ?? NaN) ? value ?? 0 : 0);
}

export function calculateBudgetSummary(
  accounts: BudgetAccount[],
  transactions: BudgetTransaction[]
): BudgetSummary {
  const accountIds = new Set(accounts.map(account => account.id));
  const scoped = transactions.filter(transaction => transaction.budget_account_id !== null && accountIds.has(transaction.budget_account_id));
  const allocated = accounts.reduce((total, account) => total + Math.round(account.allocated_amount * 100), 0) / 100;

  const spent = scoped
    .filter((transaction) => transaction.status === "approved" || transaction.status === "reimbursed")
    .reduce((total, transaction) => total + Math.round(transaction.amount * 100), 0) / 100;

  const pending = scoped
    .filter((transaction) => transaction.status === "submitted")
    .reduce((total, transaction) => total + Math.round(transaction.amount * 100), 0) / 100;

  return {
    allocated,
    spent,
    pending,
    remaining: (Math.round(allocated * 100) - Math.round(spent * 100) - Math.round(pending * 100)) / 100,
  };
}
