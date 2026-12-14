import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { canManageBudgets } from "../auth/roleAccess";
import { useAuth } from "../auth/authContext";
import useRoles from "../auth/useRoles";
import BudgetStatusBadge from "../components/budget/BudgetStatusBadge";
import SubmitExpenseForm from "../components/budget/SubmitExpenseForm";
import ExpenseDecisionDialog from "../components/budget/ExpenseDecisionDialog";
import { useFinanceNavigation } from "../components/budget/useFinanceNavigation";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  MetricCard,
  PageHeader,
  SectionHeader,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Textarea,
} from "../components/ui";
import {
  calculateBudgetSummary,
  getBudgetYear,
  formatMoney,
  type BudgetAccount,
  type BudgetCycle,
  type BudgetRole,
  type BudgetTransaction,
} from "../lib/budget";
import {
  approveBudgetTransaction,
  createBudgetAccount,
  createBudgetCycle,
  deleteBudgetAccount,
  denyBudgetTransaction,
  getAllBudgetCycles,
  getAllBudgetAccounts,
  getBudgetTransactionsByStatus,
  getRoles,
  getSubmitterProfilesByIds,
  getTransactionsForAccounts,
  markBudgetTransactionReimbursed,
  type BudgetSubmitterProfile,
  updateBudgetAccount,
  voidBudgetTransaction,
} from "../lib/budgetQueries";

type BudgetAdminRow = {
  transaction: BudgetTransaction;
  account: BudgetAccount | null;
  cycle: BudgetCycle | null;
  submitter: BudgetSubmitterProfile | null;
  voider: BudgetSubmitterProfile | null;
};

type CycleDraft = {
  year: string;
};

type AccountDraft = {
  roleSlug: string;
  allocatedAmount: string;
  notes: string;
};

type AccountEditDraft = {
  allocatedAmount: string;
  notes: string;
};

export type BudgetAdminMode = "all" | "requests" | "reimbursements" | "history" | "cycles" | "allocations";

type BudgetAdminPageProps = {
  mode?: BudgetAdminMode;
  returnPath?: string;
};

const emptyCycleDraft: CycleDraft = {
  year: String(getBudgetYear()),
};

const emptyAccountDraft: AccountDraft = {
  roleSlug: "",
  allocatedAmount: "",
  notes: "",
};

function uniqueStrings(values: Array<string | null>) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

function toNullableText(value: string) {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function formatDate(value: string | null, includeTime = false) {
  if (!value) {
    return "No date";
  }

  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  if (!Number.isFinite(date.getTime())) {
    return value;
  }

  return date.toLocaleString(
    "en-US",
    includeTime
      ? {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }
      : {
          month: "short",
          day: "numeric",
          year: "numeric",
        }
  );
}

function roleLabel(roleSlug: string, roles: BudgetRole[]) {
  return roles.find((role) => role.slug === roleSlug)?.name ?? roleSlug;
}

function accountLabel(account: BudgetAccount | null, accountId: string | null, roles: BudgetRole[]) {
  if (!account) {
    return accountId ?? "No tracked budget";
  }

  const label = roleLabel(account.role_slug, roles);
  return account.notes ? `${label} - ${account.notes}` : label;
}

function submitterLabel(profile: BudgetSubmitterProfile | null, submittedBy: string | null) {
  if (profile?.name && profile.email) {
    return `${profile.name} (${profile.email})`;
  }

  return profile?.name ?? profile?.email ?? submittedBy ?? "Unknown submitter";
}

function validateCycleDraft(draft: CycleDraft) {
  if (!Number.isInteger(Number(draft.year)) || Number(draft.year) < 2000 || Number(draft.year) > 9999) return "Enter a year between 2000 and 9999.";
  return null;
}

function validateAccountDraft(draft: AccountDraft | AccountEditDraft, roleSlug?: string) {
  if (roleSlug !== undefined && !roleSlug) {
    return "Role is required.";
  }

  const amount = Number(draft.allocatedAmount);
  if (!draft.allocatedAmount.trim() || !Number.isFinite(amount) || amount < 0) {
    return "Allocated amount must be 0 or greater.";
  }

  return null;
}

function getModeHeader(mode: BudgetAdminMode) {
  switch (mode) {
    case "requests":
      return {
        title: "Expense Requests",
        subtitle: "Review submitted budget requests and approve or deny them.",
      };
    case "reimbursements":
      return {
        title: "Reimbursements",
        subtitle: "Mark approved expenses as reimbursed after payout.",
      };
    case "history":
      return {
        title: "Expense History",
        subtitle: "Review approved, reimbursed, denied, and voided expenses across reporting years.",
      };
    case "cycles":
      return {
        title: "Annual Budgets",
        subtitle: "One budget period per calendar year. The current year is selected automatically.",
      };
    case "allocations":
      return {
        title: "Budget Allocations",
        subtitle: "Create, edit, and review active-cycle chair budget accounts.",
      };
    default:
      return {
        title: "Treasurer Budget Tools",
        subtitle: "Review requests, reimburse approved expenses, and manage budget setup.",
      };
  }
}

export default function BudgetAdminPage({
  mode = "all",
  returnPath = "/app/tools/treasurer",
}: BudgetAdminPageProps = {}) {
  const { session } = useAuth();
  const navigation = useFinanceNavigation("expense");
  const { isPhone, selected } = navigation;
  const { roles: userRoles, loading: rolesLoading } = useRoles();
  const [pendingRows, setPendingRows] = useState<BudgetAdminRow[]>([]);
  const [approvedRows, setApprovedRows] = useState<BudgetAdminRow[]>([]);
  const [historyRows, setHistoryRows] = useState<BudgetAdminRow[]>([]);
  const [cycles, setCycles] = useState<BudgetCycle[]>([]);
  const [allAccounts, setAllAccounts] = useState<BudgetAccount[]>([]);
  const [selectedCycleId, setSelectedCycleId] = useState("");
  const [loadedCycleId, setLoadedCycleId] = useState<string | null>(null);
  const [historyYear, setHistoryYear] = useState("all");
  const [roles, setRoles] = useState<BudgetRole[]>([]);
  const [activeAccounts, setActiveAccounts] = useState<BudgetAccount[]>([]);
  const [activeAccountTransactions, setActiveAccountTransactions] = useState<BudgetTransaction[]>([]);
  const [cycleDraft, setCycleDraft] = useState<CycleDraft>(emptyCycleDraft);
  const [accountDraft, setAccountDraft] = useState<AccountDraft>(emptyAccountDraft);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [accountEditDraft, setAccountEditDraft] = useState<AccountEditDraft | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadedMode, setLoadedMode] = useState<BudgetAdminMode | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [editingExpense, setEditingExpense] = useState<BudgetTransaction | null>(null);
  const [editingExpenseSelection, setEditingExpenseSelection] = useState<string | null>(null);
  const activeEditingExpense = editingExpense && selected === editingExpenseSelection ? editingExpense : null;
  const [expenseDecision, setExpenseDecision] = useState<{ action: "approve" | "void" | "deny"; transaction: BudgetTransaction } | null>(null);

  const hasBudgetAccess = canManageBudgets(userRoles);
  const loading = refreshing || loadedMode !== mode || loadedCycleId !== selectedCycleId;
  const activeCycle = cycles.find((cycle) => selectedCycleId ? cycle.id === selectedCycleId : cycle.is_active) ?? null;
  const modeHeader = getModeHeader(mode);
  const showRequestReview = mode === "all" || mode === "requests";
  const showReimbursements = mode === "all" || mode === "reimbursements";
  const showHistory = mode === "all" || mode === "history";
  const showCycles = mode === "all" || mode === "cycles";
  const showAllocations = mode === "all" || mode === "allocations";
  const showMetrics = showRequestReview || showReimbursements;
  const detailRows = [
    ...(showRequestReview ? pendingRows : []), ...(showReimbursements ? approvedRows : []), ...(showHistory ? historyRows : []),
  ];
  const visibleHistoryRows = historyRows.filter(row => historyYear === "all" || row.transaction.reporting_year === Number(historyYear));
  const recordedSpend = visibleHistoryRows.filter(row => row.transaction.status === "approved" || row.transaction.status === "reimbursed");

  const loadAdminData = useCallback((isCurrent: () => boolean = () => true) => {
    async function fetchAdminData() {
      const [requestTransactions, historyTransactions, nextCycles, nextRoles, nextAllAccounts] = await Promise.all([
        getBudgetTransactionsByStatus(["submitted", "approved"]),
        showHistory ? getBudgetTransactionsByStatus(["approved", "reimbursed", "voided", "denied"]) : Promise.resolve([]),
        getAllBudgetCycles(),
        getRoles(),
        getAllBudgetAccounts(),
      ]);

      const visibleTransactions = [...requestTransactions, ...historyTransactions];
      const active = nextCycles.find((cycle) => selectedCycleId ? cycle.id === selectedCycleId : cycle.is_active) ?? null;
      const nextActiveAccounts = nextAllAccounts.filter(account => account.cycle_id === active?.id);
      const [submitters, nextAccountTransactions] = await Promise.all([
        getSubmitterProfilesByIds(uniqueStrings(visibleTransactions.flatMap((transaction) => [transaction.submitted_by, transaction.voided_by]))),
        getTransactionsForAccounts(nextActiveAccounts.map((account) => account.id)),
      ]);

      const requestAccountsById = new Map(nextAllAccounts.map((account) => [account.id, account]));
      const cyclesById = new Map(nextCycles.map((cycle) => [cycle.id, cycle]));
      const submittersById = new Map(submitters.map((submitter) => [submitter.user_id, submitter]));
      const toAdminRow = (transaction: BudgetTransaction): BudgetAdminRow => {
        const account = requestAccountsById.get(transaction.budget_account_id ?? "") ?? null;
        return {
          transaction,
          account,
          cycle: account ? cyclesById.get(account.cycle_id) ?? null : null,
          submitter: transaction.submitted_by ? submittersById.get(transaction.submitted_by) ?? null : null,
          voider: transaction.voided_by ? submittersById.get(transaction.voided_by) ?? null : null,
        };
      };
      const rows = requestTransactions.map(toAdminRow);

      return { rows, historyRows: historyTransactions.map(toAdminRow), nextCycles, nextRoles, nextAllAccounts, nextActiveAccounts, nextAccountTransactions };
    }

    return fetchAdminData().then(({ rows, historyRows, nextCycles, nextRoles, nextAllAccounts, nextActiveAccounts, nextAccountTransactions }) => {
      if (!isCurrent()) return;
      setErrorMessage(null);
      setPendingRows(rows.filter((row) => row.transaction.status === "submitted"));
      setApprovedRows(rows.filter((row) => row.transaction.status === "approved" && !row.transaction.is_house_card));
      setHistoryRows(historyRows);
      setCycles(nextCycles);
      setAllAccounts(nextAllAccounts);
      setRoles(nextRoles);
      setActiveAccounts(nextActiveAccounts);
      setActiveAccountTransactions(nextAccountTransactions);
    }).catch((error: unknown) => {
      if (!isCurrent()) return;
      const message = error instanceof Error ? error.message : "An unexpected error occurred.";
      setPendingRows([]);
      setApprovedRows([]);
      setHistoryRows([]);
      setCycles([]);
      setRoles([]);
      setActiveAccounts([]);
      setActiveAccountTransactions([]);
      setErrorMessage(`Could not load budget admin data: ${message}`);
    }).finally(() => {
      if (isCurrent()) { setLoadedMode(mode); setLoadedCycleId(selectedCycleId); }
    });
  }, [mode, showHistory, selectedCycleId]);

  useEffect(() => {
    if (rolesLoading || !hasBudgetAccess) {
      return;
    }

    let ignore = false;
    void loadAdminData(() => !ignore);
    return () => { ignore = true; };
  }, [hasBudgetAccess, loadAdminData, rolesLoading]);

  async function refreshAdminData() {
    setRefreshing(true);
    setErrorMessage(null);
    try {
      await loadAdminData();
    } finally {
      setRefreshing(false);
    }
  }

  const totals = useMemo(
    () => ({
      pending: pendingRows.reduce((total, row) => total + row.transaction.amount, 0),
      approved: approvedRows.reduce((total, row) => total + row.transaction.amount, 0),
    }),
    [approvedRows, pendingRows]
  );

  const usedRoleSlugs = useMemo(() => new Set(activeAccounts.map((account) => account.role_slug)), [activeAccounts]);
  const availableRoles = useMemo(
    () => roles.filter((role) => !usedRoleSlugs.has(role.slug)),
    [roles, usedRoleSlugs]
  );

  async function runAction(actionKey: string, action: () => Promise<void>, success: string) {
    setSavingKey(actionKey);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      await action();
      setSuccessMessage(success);
      await refreshAdminData();
    } catch (error) {
      const message = error instanceof Error ? error.message : "An unexpected error occurred.";
      setErrorMessage(message);
    } finally {
      setSavingKey(null);
    }
  }

  function approveRequest(transaction: BudgetTransaction) {
    const userId = session?.user?.id;
    if (!userId) {
      setErrorMessage("You must be signed in to approve a request.");
      return;
    }

    setExpenseDecision({ action: "approve", transaction });
  }

  function denyRequest(transaction: BudgetTransaction) {
    const userId = session?.user?.id;
    if (!userId) {
      setErrorMessage("You must be signed in to deny a request.");
      return;
    }

    setExpenseDecision({ action: "deny", transaction });
  }

  function markReimbursed(transaction: BudgetTransaction) {
    void runAction(
      `reimburse-${transaction.id}`,
      () => markBudgetTransactionReimbursed(transaction),
      "Expense marked reimbursed."
    );
  }

  function voidExpense(transaction: BudgetTransaction) {
    setExpenseDecision({ action: "void", transaction });
  }

  function confirmExpenseDecision(reason: string, budgetAccountId: string | null, reportingYear: number) {
    if (!expenseDecision) return;
    const { action, transaction } = expenseDecision;
    setExpenseDecision(null);
    void runAction(`${action}-${transaction.id}`,
      () => action === "approve" ? approveBudgetTransaction(transaction, budgetAccountId, reportingYear) : action === "deny" ? denyBudgetTransaction(transaction, reason) : voidBudgetTransaction(transaction, reason),
      action === "approve" ? "Expense request approved." : action === "deny" ? "Expense denied and retained in history." : "Expense voided and retained in history.");
  }

  function handleCreateCycle() {
    const userId = session?.user?.id;
    if (!userId) {
      setErrorMessage("You must be signed in to create a budget cycle.");
      return;
    }

    const validationError = validateCycleDraft(cycleDraft);
    if (validationError) {
      setErrorMessage(validationError);
      setSuccessMessage(null);
      return;
    }

    void runAction(
      "create-cycle",
      async () => {
        await createBudgetCycle({
          year: Number(cycleDraft.year),
          created_by: userId,
        });
        setCycleDraft(emptyCycleDraft);
      },
      "Budget cycle created."
    );
  }

  function handleCreateAccount() {
    const userId = session?.user?.id;
    if (!userId) {
      setErrorMessage("You must be signed in to create a budget account.");
      return;
    }

    if (!activeCycle || activeCycle.year === null) {
      setErrorMessage("No active budget cycle is available.");
      return;
    }

    if (usedRoleSlugs.has(accountDraft.roleSlug)) {
      setErrorMessage("That role already has a budget account for the active cycle.");
      setSuccessMessage(null);
      return;
    }

    const validationError = validateAccountDraft(accountDraft, accountDraft.roleSlug);
    if (validationError) {
      setErrorMessage(validationError);
      setSuccessMessage(null);
      return;
    }

    void runAction(
      "create-account",
      async () => {
        await createBudgetAccount({
          cycle_id: activeCycle.id,
          role_slug: accountDraft.roleSlug,
          allocated_amount: Number(accountDraft.allocatedAmount),
          notes: toNullableText(accountDraft.notes),
          created_by: userId,
        });
        setAccountDraft(emptyAccountDraft);
      },
      "Budget account created."
    );
  }

  function startEditingAccount(account: BudgetAccount) {
    setEditingAccountId(account.id);
    setAccountEditDraft({
      allocatedAmount: String(account.allocated_amount),
      notes: account.notes ?? "",
    });
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  function cancelEditingAccount() {
    setEditingAccountId(null);
    setAccountEditDraft(null);
  }

  function handleSaveAccount(accountId: string) {
    if (!accountEditDraft) {
      return;
    }

    const validationError = validateAccountDraft(accountEditDraft);
    if (validationError) {
      setErrorMessage(validationError);
      setSuccessMessage(null);
      return;
    }

    void runAction(
      `save-account-${accountId}`,
      async () => {
        await updateBudgetAccount(accountId, {
          allocated_amount: Number(accountEditDraft.allocatedAmount),
          notes: toNullableText(accountEditDraft.notes),
        });
        cancelEditingAccount();
      },
      "Budget allocation updated."
    );
  }

  function handleDeleteAccount(account: BudgetAccount) {
    const transactionCount = activeAccountTransactions.filter(
      (transaction) => transaction.budget_account_id === account.id
    ).length;

    if (transactionCount > 0) {
      setErrorMessage("Cannot delete budget accounts with transactions.");
      setSuccessMessage(null);
      return;
    }

    if (!window.confirm(`Delete the budget account for ${roleLabel(account.role_slug, roles)}?`)) {
      return;
    }

    void runAction(
      `delete-account-${account.id}`,
      () => deleteBudgetAccount(account.id),
      "Budget account deleted."
    );
  }

  if (rolesLoading) {
    return (
      <Card className="budget-page">
        <div className="budget-loading">
          <div className="spinner-border spinner-border-sm text-primary" role="status" />
          <span>Loading budget admin...</span>
        </div>
      </Card>
    );
  }

  if (!hasBudgetAccess) {
    return <Navigate to="/app/tools" replace />;
  }

  if (isPhone && (mode === "cycles" || mode === "allocations")) {
    return <Card className="budget-page finance-desktop-message">
      <PageHeader title={modeHeader.title} bordered />
      <p>Open the portal on a desktop or larger screen to manage annual budgets and allocations.</p>
      <p>Expense review, reimbursement payouts, and member payment records are available on your phone.</p>
      <Button to={returnPath} variant="outline-secondary">Treasurer Tools</Button>
    </Card>;
  }

  if (loading) {
    return (
      <Card className="budget-page">
        <div className="budget-loading">
          <div className="spinner-border spinner-border-sm text-primary" role="status" />
          <span>Loading budget admin...</span>
        </div>
      </Card>
    );
  }

  return (
    <Card className="budget-page">
      <PageHeader
        eyebrow="Treasurer tools"
        title={modeHeader.title}
        subtitle={modeHeader.subtitle}
        bordered
        actions={<Button to={returnPath} variant="outline-secondary">Treasurer Tools</Button>}
      />

      {errorMessage && <div className="alert alert-danger budget-alert">{errorMessage}</div>}
      {successMessage && <div className="alert alert-success budget-alert">{successMessage}</div>}
      {isPhone && selected && <div className="finance-detail-toolbar"><Button variant="ghost" disabled={savingKey !== null} onClick={() => { setEditingExpense(null); navigation.close(); }}>← Back to expenses</Button></div>}
      {expenseDecision && <ExpenseDecisionDialog key={`${expenseDecision.action}-${expenseDecision.transaction.id}`}
        transaction={expenseDecision.transaction} action={expenseDecision.action}
        accounts={allAccounts} cycles={cycles} roles={roles}
        onCancel={() => setExpenseDecision(null)} onConfirm={confirmExpenseDecision} />}

      {showMetrics && (!isPhone || !selected) && (
        <BudgetAdminMetrics pendingCount={pendingRows.length} pendingTotal={totals.pending} approvedCount={approvedRows.length} approvedTotal={totals.approved} />
      )}

      {showRequestReview && (
        <>
        {activeEditingExpense && <SubmitExpenseForm key={`${activeEditingExpense.id}-${activeEditingExpense.updated_at}`}
          budgetAccountId={activeEditingExpense.budget_account_id} expense={activeEditingExpense}
          onCancel={() => setEditingExpense(null)}
          onSubmitted={async () => { await refreshAdminData(); setEditingExpense(null); }} />}
        <BudgetRequestSection
          title="Pending Requests"
          emptyText="No pending requests."
          rows={pendingRows}
          roles={roles}
          savingKey={savingKey}
          isPhone={isPhone}
          selectedId={selected}
          onSelect={id => { setEditingExpense(null); navigation.open(id); }}
          hideDetail={isPhone && activeEditingExpense !== null}
          actions={(transaction) => (
            <>
              <Button size="sm" variant="outline-secondary" disabled={savingKey !== null || activeEditingExpense !== null} onClick={() => { setEditingExpenseSelection(selected); setEditingExpense(transaction); }}>Edit</Button>
              <Button
                type="button"
                size="sm"
                loading={savingKey === `approve-${transaction.id}`}
                disabled={savingKey !== null || activeEditingExpense !== null}
                onClick={() => approveRequest(transaction)}
              >
                Approve
              </Button>
              <Button
                type="button"
                size="sm"
                variant="danger"
                loading={savingKey === `deny-${transaction.id}`}
                disabled={savingKey !== null || activeEditingExpense !== null}
                onClick={() => denyRequest(transaction)}
              >
                Deny
              </Button>
            </>
          )}
        />
        </>
      )}

      {showReimbursements && (
        <BudgetRequestSection
          title="Approved, Not Yet Reimbursed"
          emptyText="No approved unreimbursed expenses."
          rows={approvedRows}
          roles={roles}
          savingKey={savingKey}
          isPhone={isPhone}
          selectedId={selected}
          onSelect={navigation.open}
          actions={(transaction) => (
            <Button
              type="button"
              size="sm"
              loading={savingKey === `reimburse-${transaction.id}`}
              disabled={savingKey !== null}
              onClick={() => markReimbursed(transaction)}
            >
              Mark Reimbursed
            </Button>
          )}
        />
      )}

      {showHistory && (
        <>
        {(!isPhone || !selected) && <><Select label="Expense reporting year" value={historyYear} onChange={event => setHistoryYear(event.target.value)}>
          <option value="all">All years</option>{[...new Set(historyRows.map(row => row.transaction.reporting_year))].sort((a,b) => b-a).map(year => <option key={year} value={year}>{year}</option>)}
        </Select>
        <div className="budget-summary-grid">
          <MetricCard label="Recorded spending" value={formatMoney(recordedSpend.reduce((sum,row) => sum + Math.round(row.transaction.amount * 100), 0) / 100)} />
          <MetricCard label="Unbudgeted spending" value={formatMoney(recordedSpend.filter(row => !row.transaction.budget_account_id).reduce((sum,row) => sum + Math.round(row.transaction.amount * 100), 0) / 100)} />
        </div></>}
        <BudgetRequestSection
          title="Saved Expenses"
          description="Approved, reimbursed, denied, and voided requests stay in history. Denials and voids do not count toward spending."
          emptyText="No approved expenses yet."
          rows={isPhone && selected ? historyRows : visibleHistoryRows}
          roles={roles}
          savingKey={savingKey}
          isPhone={isPhone}
          selectedId={selected}
          onSelect={navigation.open}
          actions={(transaction) => transaction.status === "approved" ?
            <Button size="sm" variant="danger" disabled={savingKey !== null} loading={savingKey === `void-${transaction.id}`} onClick={() => voidExpense(transaction)}>Void expense</Button> : null}
        />
        </>
      )}

      {isPhone && selected && !detailRows.some(row => row.transaction.id === selected) && <EmptyState compact
        title="This expense is no longer in this queue." description="Return to the list to see the latest requests and payouts." />}

      {showCycles && !isPhone && (
        <BudgetCyclesSection
          cycles={cycles}
          draft={cycleDraft}
          savingKey={savingKey}
          onDraftChange={setCycleDraft}
          onCreate={handleCreateCycle}
        />
      )}

      {showAllocations && !isPhone && (
        <>
          <Select label="Budget year or historical period" value={selectedCycleId} onChange={event => { setSelectedCycleId(event.target.value); cancelEditingAccount(); }}>
            <option value="">Current year ({getBudgetYear()})</option>
            {cycles.map(cycle => <option key={cycle.id} value={cycle.id}>{cycle.name}{cycle.year === null ? " (historical period)" : ""}</option>)}
          </Select>
          {activeCycle?.year === null && <p className="alert alert-info">This legacy period is preserved as history. New allocations use annual budgets.</p>}
          <ActiveCycleAccountsSection
            activeCycle={activeCycle}
            accounts={activeAccounts}
            transactions={activeAccountTransactions}
            roles={roles}
            savingKey={savingKey}
            editingAccountId={editingAccountId}
            editDraft={accountEditDraft}
            onStartEdit={startEditingAccount}
            onCancelEdit={cancelEditingAccount}
            onEditDraftChange={setAccountEditDraft}
            onSave={handleSaveAccount}
            onDelete={handleDeleteAccount}
          />

          {activeCycle?.year !== null && <CreateBudgetAccountSection
            activeCycle={activeCycle}
            roles={roles}
            availableRoles={availableRoles}
            draft={accountDraft}
            savingKey={savingKey}
            onDraftChange={setAccountDraft}
            onCreate={handleCreateAccount}
          />}
        </>
      )}
    </Card>
  );
}

function BudgetAdminMetrics({
  pendingCount,
  pendingTotal,
  approvedCount,
  approvedTotal,
}: {
  pendingCount: number;
  pendingTotal: number;
  approvedCount: number;
  approvedTotal: number;
}) {
  return (
    <div className="budget-admin-metrics">
      <MetricCard label="Pending requests" value={pendingCount} detail={formatMoney(pendingTotal)} tone="warning" />
      <MetricCard
        label="Approved, not reimbursed"
        value={approvedCount}
        detail={formatMoney(approvedTotal)}
        tone="info"
      />
    </div>
  );
}

function BudgetRequestSection({
  title,
  description,
  emptyText,
  rows,
  roles,
  savingKey,
  actions,
  isPhone = false,
  selectedId = null,
  onSelect,
  hideDetail = false,
}: {
  title: string;
  description?: string;
  emptyText: string;
  rows: BudgetAdminRow[];
  roles: BudgetRole[];
  savingKey: string | null;
  actions?: (transaction: BudgetTransaction) => ReactNode;
  isPhone?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  hideDetail?: boolean;
}) {
  const visibleRows = isPhone && selectedId ? rows.filter(row => row.transaction.id === selectedId) : rows;
  if (hideDetail || (isPhone && selectedId && !visibleRows.length)) return null;
  return (
    <section className="budget-admin-section">
      {(!isPhone || !selectedId) && <SectionHeader title={title} description={description} size="md" />}

      {visibleRows.length === 0 ? (
        <EmptyState compact title={emptyText} />
      ) : (
        <div className="budget-admin-list">
          {visibleRows.map(({ transaction, account, cycle, submitter, voider }) => (
            <Card
              key={transaction.id}
              variant="flat"
              padding="md"
              className={`budget-request-card${transaction.status === "submitted" ? " budget-request-card--pending" : ""}`}
            >
              {isPhone && !selectedId ? <button type="button" className="finance-list-button" aria-label={`Review expense ${transaction.vendor ?? "request"}`} onClick={() => onSelect?.(transaction.id)}>
                <span className="finance-list-title">{transaction.vendor ?? "Expense request"}<strong>{formatMoney(transaction.amount)}</strong></span>
                <span>{submitter?.name ?? submitter?.email ?? "Unknown submitter"}</span>
                <span className="finance-list-meta"><BudgetStatusBadge status={transaction.status} />{transaction.is_house_card && <Badge variant="neutral">House Card</Badge>}<span>{formatDate(transaction.transaction_date)}</span></span>
              </button> : <>
              <div className="budget-request-main">
                <div>
                  <div className="budget-request-amount">{formatMoney(transaction.amount)}</div>
                  <div className="budget-request-account">
                    {accountLabel(account, transaction.budget_account_id, roles)}
                  </div>
                </div>
                <BudgetStatusBadge status={transaction.status} />
              </div>

              <dl className="budget-request-details">
                <div>
                  <dt>Payment</dt>
                  <dd>
                    {transaction.is_house_card
                      ? "House Card — no reimbursement"
                      : transaction.status === "voided"
                        ? "Personal — voided"
                        : transaction.status === "reimbursed"
                        ? "Personal — reimbursed"
                        : "Personal — reimbursement requested"}
                  </dd>
                </div>
                <div>
                  <dt>Budget cycle</dt>
                  <dd>{cycle?.name ?? `Reporting year ${transaction.reporting_year}`}</dd>
                </div>
                <div>
                  <dt>Submitted by</dt>
                  <dd>{submitterLabel(submitter, transaction.submitted_by)}</dd>
                </div>
                <div>
                  <dt>Vendor</dt>
                  <dd>{transaction.vendor ?? "No vendor"}</dd>
                </div>
                <div>
                  <dt>Category</dt>
                  <dd>{transaction.category ?? "Uncategorized"}</dd>
                </div>
                <div>
                  <dt>Transaction date</dt>
                  <dd>{formatDate(transaction.transaction_date)}</dd>
                </div>
                <div>
                  <dt>Submitted at</dt>
                  <dd>{formatDate(transaction.created_at, true)}</dd>
                </div>
                <div className="budget-request-description">
                  <dt>Description</dt>
                  <dd>{transaction.description ?? "No description provided."}</dd>
                </div>
              </dl>

              {transaction.void_reason && <div className="alert alert-secondary mb-0">
                Voided {formatDate(transaction.voided_at, true)} by {voider?.name ?? voider?.email ?? "a budget manager"}: {transaction.void_reason}
              </div>}
              {transaction.budget_suggestion && <p>Related budget or purpose: {transaction.budget_suggestion}</p>}
              {transaction.denial_reason && <p className="alert alert-secondary mb-0">Denial reason: {transaction.denial_reason}</p>}
              {transaction.reimbursed_at && <p>Reimbursement recorded {formatDate(transaction.reimbursed_at, true)}.</p>}

              {actions && (
                <div className="budget-request-actions">
                  {savingKey?.endsWith(transaction.id) && <span className="budget-admin-saving">Saving...</span>}
                  {actions(transaction)}
                </div>
              )}
              </>}
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}

function BudgetCyclesSection({ cycles, draft, savingKey, onDraftChange, onCreate }: {
  cycles: BudgetCycle[]; draft: CycleDraft; savingKey: string | null;
  onDraftChange: (draft: CycleDraft) => void; onCreate: () => void;
}) {
  return <section className="budget-admin-section">
    <SectionHeader title="Annual budgets" description="January 1 through December 31. The current calendar year is active automatically; balances do not roll over." />
    <Card variant="flat" padding="md" className="budget-management-form">
      <Input label="Calendar year" type="number" min="2000" max="9999" step="1" value={draft.year}
        disabled={savingKey !== null} onChange={event => onDraftChange({ year: event.target.value })} />
      <Button onClick={onCreate} loading={savingKey === "create-cycle"} disabled={savingKey !== null}>Set up annual budget</Button>
    </Card>
    {!cycles.some(cycle => cycle.year === getBudgetYear()) && <EmptyState compact title="This year's budget is not set up."
      description="Set up the annual period and allocations. Members can still submit reimbursements without a tracked budget." />}
    <Table minWidth={600}><TableHead><TableRow>
      <TableHeaderCell>Period</TableHeaderCell><TableHeaderCell>Dates</TableHeaderCell><TableHeaderCell>Status</TableHeaderCell>
    </TableRow></TableHead><TableBody>{cycles.map(cycle => <TableRow key={cycle.id}>
      <TableCell>{cycle.name}</TableCell><TableCell>{cycle.start_date} to {cycle.end_date}</TableCell>
      <TableCell><Badge variant={cycle.is_active ? "active" : "neutral"}>{cycle.year === null ? "Historical period" : cycle.is_active ? "Current year" : cycle.year > getBudgetYear() ? "Future year" : "Prior year"}</Badge></TableCell>
    </TableRow>)}</TableBody></Table>
  </section>;
}

function ActiveCycleAccountsSection({
  activeCycle,
  accounts,
  transactions,
  roles,
  savingKey,
  editingAccountId,
  editDraft,
  onStartEdit,
  onCancelEdit,
  onEditDraftChange,
  onSave,
  onDelete,
}: {
  activeCycle: BudgetCycle | null;
  accounts: BudgetAccount[];
  transactions: BudgetTransaction[];
  roles: BudgetRole[];
  savingKey: string | null;
  editingAccountId: string | null;
  editDraft: AccountEditDraft | null;
  onStartEdit: (account: BudgetAccount) => void;
  onCancelEdit: () => void;
  onEditDraftChange: (draft: AccountEditDraft) => void;
  onSave: (accountId: string) => void;
  onDelete: (account: BudgetAccount) => void;
}) {
  return (
    <section className="budget-admin-section">
      <SectionHeader
        title="Active Cycle Budget Accounts"
        description={activeCycle ? activeCycle.name ?? "Active cycle" : "No active budget cycle"}
      />

      {!activeCycle ? (
        <EmptyState compact title="No active budget cycle." />
      ) : accounts.length === 0 ? (
        <EmptyState compact title="No budget accounts for active cycle." />
      ) : (
        <Table minWidth={980} className="budget-table-wrap">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Role / Chair</TableHeaderCell>
              <TableHeaderCell>Role slug</TableHeaderCell>
              <TableHeaderCell>Allocated</TableHeaderCell>
              <TableHeaderCell>Approved / reimbursed</TableHeaderCell>
              <TableHeaderCell>Pending</TableHeaderCell>
              <TableHeaderCell>Remaining</TableHeaderCell>
              <TableHeaderCell>Notes</TableHeaderCell>
              <TableHeaderCell>Actions</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {accounts.map((account) => {
              const accountTransactions = transactions.filter(
                (transaction) => transaction.budget_account_id === account.id
              );
              const summary = calculateBudgetSummary([account], accountTransactions);
              const transactionCount = accountTransactions.length;
              const isEditing = editingAccountId === account.id && editDraft;

              return (
                <TableRow key={account.id}>
                  <TableCell>{roleLabel(account.role_slug, roles)}</TableCell>
                  <TableCell>{account.role_slug}</TableCell>
                  <TableCell>
                    {isEditing ? (
                      <input
                        className="form-control ui-input budget-amount-input"
                        type="number"
                        min="0"
                        step="0.01"
                        value={editDraft.allocatedAmount}
                        onChange={(event) => onEditDraftChange({ ...editDraft, allocatedAmount: event.target.value })}
                        disabled={savingKey === `save-account-${account.id}`}
                      />
                    ) : (
                      formatMoney(summary.allocated)
                    )}
                  </TableCell>
                  <TableCell>{formatMoney(summary.spent)}</TableCell>
                  <TableCell>{formatMoney(summary.pending)}</TableCell>
                  <TableCell className={summary.remaining < 0 ? "budget-remaining--negative" : "budget-remaining"}>
                    {formatMoney(summary.remaining)}
                  </TableCell>
                  <TableCell className="budget-notes-cell">
                    {isEditing ? (
                      <textarea
                        className="form-control ui-textarea"
                        rows={2}
                        value={editDraft.notes}
                        onChange={(event) => onEditDraftChange({ ...editDraft, notes: event.target.value })}
                        disabled={savingKey === `save-account-${account.id}`}
                      />
                    ) : (
                      account.notes ?? "No notes"
                    )}
                  </TableCell>
                  <TableCell>
                    {isEditing ? (
                      <div className="budget-row-actions">
                        <Button
                          type="button"
                          size="sm"
                          loading={savingKey === `save-account-${account.id}`}
                          disabled={savingKey === `save-account-${account.id}`}
                          onClick={() => onSave(account.id)}
                        >
                          Save
                        </Button>
                        <Button type="button" size="sm" variant="outline-secondary" onClick={onCancelEdit}>
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <div className="budget-row-actions">
                        <Button type="button" size="sm" variant="outline-secondary" disabled={activeCycle?.year === null} onClick={() => onStartEdit(account)}>
                          Edit
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="danger"
                          onClick={() => onDelete(account)}
                          disabled={activeCycle?.year === null || transactionCount > 0 || savingKey === `delete-account-${account.id}`}
                          title={transactionCount > 0 ? "Cannot delete budget accounts with transactions." : undefined}
                        >
                          Delete
                        </Button>
                        {transactionCount > 0 && (
                          <div className="budget-table-meta">Cannot delete budget accounts with transactions.</div>
                        )}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

function CreateBudgetAccountSection({
  activeCycle,
  roles,
  availableRoles,
  draft,
  savingKey,
  onDraftChange,
  onCreate,
}: {
  activeCycle: BudgetCycle | null;
  roles: BudgetRole[];
  availableRoles: BudgetRole[];
  draft: AccountDraft;
  savingKey: string | null;
  onDraftChange: (draft: AccountDraft) => void;
  onCreate: () => void;
}) {
  return (
    <section className="budget-admin-section">
      <SectionHeader title="Create Budget Account" size="md" />

      {!activeCycle ? (
        <EmptyState compact title="No active budget cycle." />
      ) : roles.length === 0 ? (
        <EmptyState compact title="No roles available." />
      ) : availableRoles.length === 0 ? (
        <EmptyState
          compact
          title="All roles assigned"
          description="Every visible role already has a budget account for this cycle."
        />
      ) : (
        <Card variant="flat" padding="md" className="budget-management-form">
          <div className="budget-form-grid">
            <Select
              id="accountRole"
              label="Role"
              value={draft.roleSlug}
              onChange={(event) => onDraftChange({ ...draft, roleSlug: event.target.value })}
              disabled={savingKey === "create-account"}
            >
              <option value="">Choose a role</option>
              {availableRoles.map((role) => (
                <option key={role.slug} value={role.slug}>
                  {role.name} ({role.slug})
                </option>
              ))}
            </Select>
            <Input
              id="accountAmount"
              label="Allocated amount"
              type="number"
              min="0"
              step="0.01"
              value={draft.allocatedAmount}
              onChange={(event) => onDraftChange({ ...draft, allocatedAmount: event.target.value })}
              disabled={savingKey === "create-account"}
            />
            <Textarea
              id="accountNotes"
              label="Notes"
              className="budget-form-full"
              rows={2}
              value={draft.notes}
              onChange={(event) => onDraftChange({ ...draft, notes: event.target.value })}
              disabled={savingKey === "create-account"}
            />
          </div>
          <Button
            type="button"
            onClick={onCreate}
            loading={savingKey === "create-account"}
            disabled={savingKey === "create-account"}
          >
            {savingKey === "create-account" ? "Creating..." : "Create budget account"}
          </Button>
        </Card>
      )}
    </section>
  );
}
