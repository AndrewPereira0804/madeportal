import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateBudgetSummary, getBudgetYear } from '../src/lib/budget.ts';

test('annual selection changes at New York midnight, including when the viewer is in another timezone', () => {
  assert.equal(getBudgetYear(new Date('2027-01-01T04:59:59Z')),2026);
  assert.equal(getBudgetYear(new Date('2027-01-01T05:00:00Z')),2027);
  assert.equal(getBudgetYear(new Date('2026-12-31T23:00:00-08:00')),2027);
});

test('budget spending includes assigned approvals once and excludes unbudgeted, denied, voided, and other-budget expenses', () => {
  const account = { id:'tracked', allocated_amount:100 };
  const expense = (status,amount,budget_account_id='tracked') => ({status,amount,budget_account_id});
  const transactions = [expense('approved',10.1),expense('reimbursed',20.2),expense('submitted',5.05),
    expense('denied',900),expense('voided',800),expense('approved',700,null),expense('approved',600,'other')];
  assert.deepEqual(calculateBudgetSummary([account],transactions),{allocated:100,spent:30.3,pending:5.05,remaining:64.65});
  transactions[0].status='reimbursed';
  assert.equal(calculateBudgetSummary([account],transactions).spent,30.3);
});

test('spending beyond an allocation remains visible as a negative available balance', () => {
  assert.deepEqual(calculateBudgetSummary([{id:'a',allocated_amount:10}],
    [{budget_account_id:'a',status:'approved',amount:12.25}]),{allocated:10,spent:12.25,pending:0,remaining:-2.25});
});
