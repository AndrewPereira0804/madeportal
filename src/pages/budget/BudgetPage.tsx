import { useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import {
  canAccessBudgetAccount,
  canAccessBudgets,
  canManageBudgets,
} from "../../auth/roleAccess";
import useRoles from "../../auth/useRoles";
import BudgetAccountTable from "../../components/budget/BudgetAccountTable";
import BudgetSummaryCards from "../../components/budget/BudgetSummaryCards";
import { Button, Card, EmptyState, PageHeader, SectionHeader, Select } from "../../components/ui";
import { calculateBudgetSummary, getBudgetYear, type BudgetAccount, type BudgetCycle, type BudgetTransaction } from "../../lib/budget";
import { getAllBudgetCycles, getBudgetAccountsForCycle, getTransactionsForAccounts } from "../../lib/budgetQueries";

function getCycleLabel(cycle: BudgetCycle) {
  if (cycle.name) {
    return cycle.name;
  }

  if (cycle.start_date && cycle.end_date) {
    return `${cycle.start_date} to ${cycle.end_date}`;
  }

  return `Cycle ${cycle.id}`;
}

type BudgetPageProps = {
  eyebrow?: string;
  title?: string;
  adminPath?: string;
};

export default function BudgetPage({
  eyebrow = "Massachusetts Delta finance",
  title = "Budget overview",
  adminPath = "/app/tools/treasurer",
}: BudgetPageProps = {}) {
  const { roles, loading: rolesLoading } = useRoles();
  const [cycle, setCycle] = useState<BudgetCycle | null>(null);
  const [cycles, setCycles] = useState<BudgetCycle[]>([]);
  const [selectedCycleId, setSelectedCycleId] = useState("");
  const [accounts, setAccounts] = useState<BudgetAccount[]>([]);
  const [transactions, setTransactions] = useState<BudgetTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;

    async function loadBudget() {
      setLoading(true);
      setErrorMessage(null);

      try {
        const nextCycles = await getAllBudgetCycles();
        if (!ignore) setCycles(nextCycles);
        const activeCycle = nextCycles.find(cycle => selectedCycleId ? cycle.id === selectedCycleId : cycle.is_active) ?? null;
        if (!activeCycle) {
          if (!ignore) {
            setCycle(null);
            setAccounts([]);
            setTransactions([]);
          }
          return;
        }

        const budgetAccounts = await getBudgetAccountsForCycle(activeCycle.id);
        const accountsAvailableToUser = canManageBudgets(roles)
          ? budgetAccounts
          : budgetAccounts.filter((account) => canAccessBudgetAccount(roles, account.role_slug));
        const budgetTransactions = await getTransactionsForAccounts(
          accountsAvailableToUser.map((account) => account.id)
        );

        if (!ignore) {
          setCycle(activeCycle);
          setAccounts(accountsAvailableToUser);
          setTransactions(budgetTransactions);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "An unexpected error occurred.";
        if (!ignore) {
          setCycle(null);
          setAccounts([]);
          setTransactions([]);
          setErrorMessage(`Could not load budgets: ${message}`);
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    }

    if (rolesLoading || !canAccessBudgets(roles)) {
      return;
    }

    void loadBudget();

    return () => {
      ignore = true;
    };
  }, [roles, rolesLoading, selectedCycleId]);

  const hasBudgetAdminAccess = canManageBudgets(roles);
  const visibleAccounts = useMemo(
    () =>
      hasBudgetAdminAccess
        ? accounts
        : accounts.filter((account) => canAccessBudgetAccount(roles, account.role_slug)),
    [accounts, hasBudgetAdminAccess, roles]
  );
  const visibleAccountIds = useMemo(
    () => new Set(visibleAccounts.map((account) => account.id)),
    [visibleAccounts]
  );
  const visibleTransactions = useMemo(
    () => transactions.filter((transaction) => transaction.budget_account_id !== null && visibleAccountIds.has(transaction.budget_account_id)),
    [transactions, visibleAccountIds]
  );
  const summary = useMemo(
    () => calculateBudgetSummary(visibleAccounts, visibleTransactions),
    [visibleAccounts, visibleTransactions]
  );

  if (!rolesLoading && !canAccessBudgets(roles)) {
    return <Navigate to="/app" replace />;
  }

  return (
    <Card className="budget-page">
      <PageHeader
        eyebrow={eyebrow}
        title={title}
        subtitle={cycle ? `Active cycle: ${getCycleLabel(cycle)}` : "Budget overview."}
        bordered
        actions={
          hasBudgetAdminAccess ? (
            <Button to={adminPath} variant="outline-secondary">
              Treasurer Tools
            </Button>
          ) : undefined
        }
      />

      <Select label="Budget year or historical period" value={selectedCycleId} onChange={event => setSelectedCycleId(event.target.value)}>
        <option value="">Current year ({getBudgetYear()})</option>
        {cycles.map(period => <option key={period.id} value={period.id}>{period.name}{period.year === null ? " (historical period)" : ""}</option>)}
      </Select>

      {(loading || rolesLoading) && (
        <div className="budget-loading">
          <div className="spinner-border spinner-border-sm text-primary" role="status" />
          <span>Loading budget dashboard...</span>
        </div>
      )}

      {errorMessage && <div className="accounts-alert budget-alert">{errorMessage}</div>}

      {!loading && !errorMessage && !cycle && (
        <EmptyState
          title="No active budget cycle"
          description="Contact the Treasurer to confirm when budgets will be available."
        />
      )}

      {!loading && !errorMessage && cycle && (
        <>
          <BudgetSummaryCards summary={summary} />

          <SectionHeader
            title="Budget accounts"
            description={`Showing ${visibleAccounts.length} account${visibleAccounts.length === 1 ? "" : "s"} available to you.`}
          />

          {visibleAccounts.length === 0 ? (
            <EmptyState
              compact
              title="No budget account assigned"
              description="Your budget role does not have an account in this cycle. Contact the Treasurer to confirm your allocation."
            />
          ) : (
            <BudgetAccountTable accounts={visibleAccounts} transactions={visibleTransactions} />
          )}
        </>
      )}
    </Card>
  );
}
