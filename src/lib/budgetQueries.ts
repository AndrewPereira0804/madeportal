import supabase from "../config/supabaseClient";
import type { BudgetAccount, BudgetCycle, BudgetRole, BudgetTransaction, BudgetTransactionStatus } from "./budget";
import { getBudgetYear } from "./budget";

type RawRow = Record<string, unknown>;

export type SubmittedBudgetTransactionInput = {
  budget_account_id: string | null;
  budget_suggestion?: string | null;
  submitted_by: string;
  amount: number;
  vendor: string | null;
  category: string;
  description: string;
  transaction_date: string;
  is_house_card: boolean;
};

export type CreateBudgetCycleInput = {
  year: number;
  created_by: string;
};

export type CreateBudgetAccountInput = {
  cycle_id: string;
  role_slug: string;
  allocated_amount: number;
  notes: string | null;
  created_by: string;
};

export type UpdateBudgetAccountInput = {
  allocated_amount: number;
  notes: string | null;
};

export type BudgetSubmitterProfile = {
  user_id: string;
  name: string | null;
  email: string | null;
};

const validTransactionStatuses = new Set<BudgetTransactionStatus>([
  "submitted",
  "approved",
  "denied",
  "reimbursed",
  "voided",
]);

const expenseColumns = "id, budget_account_id, reporting_year, budget_suggestion, submitted_by, amount, vendor, category, description, transaction_date, status, is_house_card, receipt_url, approved_by, approved_at, denial_reason, denied_by, denied_at, reimbursed_by, reimbursed_at, created_at, updated_at, voided_by, voided_at, void_reason";

function toStringOrNull(value: unknown) {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  return null;
}

function toRequiredString(value: unknown) {
  const cleaned = toStringOrNull(value);
  if (!cleaned) {
    throw new Error("Budget data is missing a required identifier.");
  }

  return cleaned;
}

function toNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

function toBooleanOrNull(value: unknown) {
  return typeof value === "boolean" ? value : null;
}

function normalizeBudgetCycle(row: RawRow): BudgetCycle {
  return {
    id: toRequiredString(row.id),
    year: row.year == null ? null : toNumber(row.year),
    name: toStringOrNull(row.name) ?? toStringOrNull(row.title) ?? toStringOrNull(row.label),
    status: toStringOrNull(row.status) ?? toStringOrNull(row.state),
    is_active: row.year != null && toNumber(row.year) === getBudgetYear(),
    active: toBooleanOrNull(row.active),
    start_date: toStringOrNull(row.start_date) ?? toStringOrNull(row.start),
    end_date: toStringOrNull(row.end_date) ?? toStringOrNull(row.end),
    created_at: toStringOrNull(row.created_at),
    created_by: toStringOrNull(row.created_by),
  };
}

function normalizeBudgetAccount(row: RawRow): BudgetAccount {
  return {
    id: toRequiredString(row.id),
    cycle_id: toRequiredString(row.cycle_id),
    role_slug: toRequiredString(row.role_slug),
    allocated_amount: toNumber(row.allocated_amount),
    notes: toStringOrNull(row.notes),
    created_at: toStringOrNull(row.created_at),
    created_by: toStringOrNull(row.created_by),
  };
}

function normalizeTransactionStatus(value: unknown): BudgetTransactionStatus {
  const status = toStringOrNull(value);
  if (status && validTransactionStatuses.has(status as BudgetTransactionStatus)) {
    return status as BudgetTransactionStatus;
  }

  throw new Error(`Unknown budget transaction status: ${status ?? "missing"}.`);
}

function normalizeBudgetTransaction(row: RawRow): BudgetTransaction {
  return {
    id: toRequiredString(row.id),
    budget_account_id: toStringOrNull(row.budget_account_id),
    reporting_year: toNumber(row.reporting_year),
    budget_suggestion: toStringOrNull(row.budget_suggestion),
    submitted_by: toStringOrNull(row.submitted_by),
    amount: toNumber(row.amount),
    vendor: toStringOrNull(row.vendor),
    category: toStringOrNull(row.category),
    description: toStringOrNull(row.description),
    transaction_date: toStringOrNull(row.transaction_date),
    status: normalizeTransactionStatus(row.status),
    is_house_card: row.is_house_card === true,
    receipt_url: toStringOrNull(row.receipt_url),
    approved_by: toStringOrNull(row.approved_by),
    approved_at: toStringOrNull(row.approved_at),
    denial_reason: toStringOrNull(row.denial_reason),
    denied_by: toStringOrNull(row.denied_by),
    denied_at: toStringOrNull(row.denied_at),
    reimbursed_by: toStringOrNull(row.reimbursed_by),
    reimbursed_at: toStringOrNull(row.reimbursed_at),
    created_at: toStringOrNull(row.created_at),
    updated_at: toRequiredString(row.updated_at),
    voided_by: toStringOrNull(row.voided_by),
    voided_at: toStringOrNull(row.voided_at),
    void_reason: toStringOrNull(row.void_reason),
  };
}

function normalizeSubmitterProfile(row: RawRow): BudgetSubmitterProfile {
  return {
    user_id: toRequiredString(row.user_id),
    name: toStringOrNull(row.name),
    email: toStringOrNull(row.email),
  };
}

function normalizeBudgetRole(row: RawRow): BudgetRole {
  return {
    slug: toRequiredString(row.slug),
    name: toStringOrNull(row.name) ?? toRequiredString(row.slug),
  };
}

export async function getAllBudgetCycles() {
  const { data, error } = await supabase
    .from("budget_cycles")
    .select("id, year, name, start_date, end_date, is_active, created_at, created_by")
    .order("start_date", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as RawRow[]).map(normalizeBudgetCycle);
}

export async function getActiveBudgetCycle() {
  return (await getAllBudgetCycles()).find(cycle => cycle.year === getBudgetYear()) ?? null;
}

export async function createBudgetCycle(input: CreateBudgetCycleInput) {
  const { data, error } = await supabase
    .from("budget_cycles")
    .insert({
      year: input.year,
      name: String(input.year),
      start_date: `${input.year}-01-01`,
      end_date: `${input.year}-12-31`,
      is_active: false,
      created_by: input.created_by,
    })
    .select("id, year, name, start_date, end_date, is_active, created_at, created_by")
    .single();

  if (error) {
    throw new Error(error.code === "23505" ? "A budget period already exists for that year." : error.message);
  }

  return normalizeBudgetCycle(data as RawRow);
}

export async function getBudgetAccountsForCycle(cycleId: string) {
  const { data, error } = await supabase
    .from("budget_accounts")
    .select("id, cycle_id, role_slug, allocated_amount, notes, created_at, created_by")
    .eq("cycle_id", cycleId)
    .order("role_slug", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as RawRow[]).map(normalizeBudgetAccount);
}

export async function getTransactionsForAccounts(accountIds: string[]) {
  if (accountIds.length === 0) {
    return [];
  }

  const transactions: BudgetTransaction[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from("budget_transactions").select(expenseColumns)
      .in("budget_account_id", accountIds).order("transaction_date", { ascending: false })
      .order("created_at", { ascending: false }).order("id").range(offset, offset + 499);
    if (error) throw new Error(error.message);
    transactions.push(...((data ?? []) as RawRow[]).map(normalizeBudgetTransaction));
    if (data.length < 500) return transactions;
  }
}

export async function getBudgetAccount(accountId: string) {
  const { data, error } = await supabase
    .from("budget_accounts")
    .select("id, cycle_id, role_slug, allocated_amount, notes, created_at, created_by")
    .eq("id", accountId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data ? normalizeBudgetAccount(data as RawRow) : null;
}

export async function getTransactionsForAccount(accountId: string) {
  return getTransactionsForAccounts([accountId]);
}

export async function getRoles() {
  const { data, error } = await supabase.from("roles").select("slug,name").order("name", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as RawRow[]).map(normalizeBudgetRole);
}

export async function getBudgetTransactionsByStatus(statuses: BudgetTransactionStatus[]) {
  if (statuses.length === 0) {
    return [];
  }

  const transactions: BudgetTransaction[] = [];
  const pageSize = 500;

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("budget_transactions")
      .select(
        expenseColumns
      )
      .in("status", statuses)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(error.message);
    }

    const rows = (data ?? []) as RawRow[];
    transactions.push(...rows.map(normalizeBudgetTransaction));
    if (rows.length < pageSize) {
      return transactions;
    }
  }
}

export async function getBudgetAccountsByIds(accountIds: string[]) {
  if (accountIds.length === 0) {
    return [];
  }

  const { data, error } = await supabase
    .from("budget_accounts")
    .select("id, cycle_id, role_slug, allocated_amount, notes, created_at, created_by")
    .in("id", accountIds)
    .order("role_slug", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as RawRow[]).map(normalizeBudgetAccount);
}

export async function getSubmitterProfilesByIds(userIds: string[]) {
  if (userIds.length === 0) {
    return [];
  }

  const { data, error } = await supabase
    .from("profiles")
    .select("user_id,name,email")
    .in("user_id", userIds);

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as RawRow[]).map(normalizeSubmitterProfile);
}

export async function getAllBudgetAccounts() {
  const { data, error } = await supabase.from("budget_accounts").select("id, cycle_id, role_slug, allocated_amount, notes, created_at, created_by").order("role_slug");
  if (error) throw new Error(error.message);
  return ((data ?? []) as RawRow[]).map(normalizeBudgetAccount);
}

export async function getMyExpenses(userId: string) {
  const rows: BudgetTransaction[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from("budget_transactions").select(expenseColumns)
      .eq("submitted_by", userId).order("created_at", { ascending: false }).order("id").range(offset, offset + 499);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as RawRow[]).map(normalizeBudgetTransaction));
    if (data.length < 500) return rows;
  }
}

export async function submitBudgetTransaction(input: SubmittedBudgetTransactionInput) {
  const { error } = await supabase.from("budget_transactions").insert({
    budget_account_id: input.budget_account_id,
    budget_suggestion: input.budget_suggestion ?? null,
    submitted_by: input.submitted_by,
    amount: input.amount,
    vendor: input.vendor,
    category: input.category,
    description: input.description,
    transaction_date: input.transaction_date,
    is_house_card: input.is_house_card,
    status: "submitted",
  });

  if (error) {
    throw new Error(error.message);
  }
}

export async function createBudgetAccount(input: CreateBudgetAccountInput) {
  const { data, error } = await supabase
    .from("budget_accounts")
    .insert({
      cycle_id: input.cycle_id,
      role_slug: input.role_slug,
      allocated_amount: input.allocated_amount,
      notes: input.notes,
      created_by: input.created_by,
    })
    .select("id, cycle_id, role_slug, allocated_amount, notes, created_at, created_by")
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return normalizeBudgetAccount(data as RawRow);
}

export async function updateBudgetAccount(accountId: string, input: UpdateBudgetAccountInput) {
  const { count, error } = await supabase
    .from("budget_accounts")
    .update(
      {
        allocated_amount: input.allocated_amount,
        notes: input.notes,
      },
      { count: "exact" }
    )
    .eq("id", accountId);

  if (error) {
    throw new Error(error.message);
  }

  if (count === 0) {
    throw new Error("Budget account was not found or could not be updated.");
  }
}

export async function deleteBudgetAccount(accountId: string) {
  const { count, error } = await supabase
    .from("budget_accounts")
    .delete({ count: "exact" })
    .eq("id", accountId);

  if (error) {
    if (error.code === "23503") throw new Error("This account contains expenses. Remove submitted expenses first; accounts with retained expense history cannot be deleted.");
    throw new Error(error.message);
  }

  if (count === 0) {
    throw new Error("Budget account was not found or could not be deleted.");
  }
}

async function updateBudgetTransactionStatus(
  transaction: BudgetTransaction,
  payload: Partial<Pick<BudgetTransaction, "status" | "void_reason" | "denial_reason" | "budget_account_id" | "reporting_year">>,
  currentStatus: BudgetTransactionStatus
) {
  const { count, error } = await supabase
    .from("budget_transactions")
    .update(payload, { count: "exact" })
    .eq("id", transaction.id)
    .eq("status", currentStatus)
    .eq("updated_at", transaction.updated_at);

  if (error) {
    throw new Error(error.message);
  }

  if (count === 0) {
    throw new Error("This request was already changed or is no longer available.");
  }
}

export async function approveBudgetTransaction(transaction: BudgetTransaction, budgetAccountId = transaction.budget_account_id, reportingYear = transaction.reporting_year) {
  await updateBudgetTransactionStatus(
    transaction,
    {
      status: "approved",
      budget_account_id: budgetAccountId,
      reporting_year: reportingYear,
    },
    "submitted"
  );
}

export async function denyBudgetTransaction(transaction: BudgetTransaction, reason: string) {
  if (!reason.trim()) throw new Error("A denial reason is required.");
  await updateBudgetTransactionStatus(transaction, { status: "denied", denial_reason: reason.trim() }, "submitted");
}

export async function deleteSubmittedBudgetTransaction(transaction: BudgetTransaction) {
  const { count, error } = await supabase
    .from("budget_transactions")
    .delete({ count: "exact" })
    .eq("id", transaction.id)
    .eq("status", "submitted")
    .eq("updated_at", transaction.updated_at);

  if (error) {
    throw new Error(error.message);
  }

  if (count === 0) {
    throw new Error("This request was already changed or is no longer available.");
  }
}

export async function markBudgetTransactionReimbursed(transaction: BudgetTransaction) {
  await updateBudgetTransactionStatus(transaction, { status: "reimbursed" }, "approved");
}

export async function voidBudgetTransaction(transaction: BudgetTransaction, reason: string) {
  if (!reason.trim()) throw new Error("A reason is required to void an expense.");
  await updateBudgetTransactionStatus(transaction, { status: "voided", void_reason: reason.trim() }, "approved");
}

export async function editSubmittedBudgetTransaction(
  transaction: BudgetTransaction,
  input: Omit<SubmittedBudgetTransactionInput, "budget_account_id" | "submitted_by">
) {
  const { count, error } = await supabase.from("budget_transactions")
    .update(input, { count: "exact" }).eq("id", transaction.id)
    .eq("status", "submitted").eq("updated_at", transaction.updated_at);
  if (error) throw new Error(error.message);
  if (count === 0) throw new Error("This expense changed or was approved. Refresh before editing it.");
}
