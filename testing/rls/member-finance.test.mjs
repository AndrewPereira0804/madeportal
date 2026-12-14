import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { applicationContext, ok, permissionDenied } from './helpers.mjs';

test('member finances through the real local Supabase API', async t => {
  const c = await applicationContext();
  const { admin, actors: a, users: u, recordIds: ids, make, hidden, deniedChange, deniedInsert, track } = c;
  const readRequest = async id => ok(await admin.from('member_payment_requests').select('*').eq('id', id).single());
  const readExpense = async id => ok(await admin.from('budget_transactions').select('*').eq('id', id).single());
  const requestInput = (patch = {}) => ({ p_id: randomUUID(), p_member_id: u.member.id, p_title: c.tag,
    p_description: 'Fictional dues for testing', p_category: 'dues', p_amount: 300, p_due_date: '2026-10-01', ...patch });
  async function request(patch = {}, actor = a.treasurer) {
    const input = requestInput(patch);
    track('member_payment_requests', [{ id: input.p_id }]);
    ok(await actor.rpc('create_member_payment_request', input));
    return readRequest(input.p_id);
  }
  const paymentInput = (row, amount, patch = {}) => ({ p_id: randomUUID(), p_request_id: row.id, p_amount: amount,
    p_payment_date: '2026-10-25', p_method: 'Cash', p_reference: 'Local fixture', ...patch });
  async function pay(row, amount, patch = {}, actor = a.treasurer) {
    const input = paymentInput(row, amount, patch);
    track('member_payments', [{ id: input.p_id }]);
    ok(await actor.rpc('record_member_payment', input));
    return ok(await admin.from('member_payments').select('*').eq('id', input.p_id).single());
  }
  const expenseInput = (key, patch = {}) => ({ submitted_by: u[key].id, budget_account_id: null, amount: 42.23,
    vendor: c.tag, category: 'Supplies', description: 'Member reimbursement', transaction_date: '2026-10-25', ...patch });
  try {
    for (const key of ['member', 'neophyte', 'alumni']) {
      await t.test(`${key} submits and edits an unbudgeted reimbursement and retains access after approval`, async () => {
        const row = await make('budget_transactions', expenseInput(key), a[key]);
        assert.equal(row.reporting_year, 2026);
        assert.equal(row.budget_account_id, null);
        ok(await a[key].from('budget_transactions').update({ amount: 50, budget_suggestion: 'Community service' }).eq('id', row.id));
        ok(await a.treasurer.from('budget_transactions').update({ status: 'approved' }).eq('id', row.id));
        assert.equal(ok(await a[key].from('budget_transactions').select('*').eq('id', row.id).single()).status, 'approved');
        await hidden(a['other-member'], 'budget_transactions', { id: row.id });
        await deniedChange(a[key], 'budget_transactions', { id: row.id }, { amount: 1 });
        ok(await a.treasurer.from('budget_transactions').update({ status: 'reimbursed' }).eq('id', row.id));
        const paid = await readExpense(row.id);
        assert.equal(paid.reimbursed_by, u.treasurer.id);
        assert.ok(paid.reimbursed_at);
        assert.equal(paid.budget_account_id, null);
        assert.equal(ok(await a[key].from('budget_transactions').select('status').eq('id', row.id).single()).status, 'reimbursed');
      });
    }
    await t.test('members cannot impersonate submitters, attach unauthorized budgets, or forge House Card expenses', async () => {
      await deniedInsert(a.member, 'budget_transactions', expenseInput('other-member'));
      await deniedInsert(a.member, 'budget_transactions', expenseInput('member', { budget_account_id: ids.socialBudget }));
      await deniedInsert(a.member, 'budget_transactions', expenseInput('member', { is_house_card: true }));
      await deniedInsert(a.member, 'budget_transactions', expenseInput('member', { reporting_year: 2040 }));
      const row = await make('budget_transactions', expenseInput('member'), a.member);
      await deniedChange(a.member, 'budget_transactions', { id: row.id }, { budget_account_id: ids.socialBudget });
      await deniedChange(a.member, 'budget_transactions', { id: row.id }, { status: 'approved' });
    });
    for (const key of ['pending', 'suspended']) await t.test(`${key} cannot submit expenses`, async () => {
      await deniedInsert(a[key], 'budget_transactions', expenseInput(key));
    });
    await t.test('budget assignment and approval are atomic and count spending once through payout', async () => {
      const row = await make('budget_transactions', expenseInput('member'), a.member);
      const approved = ok(await a.treasurer.from('budget_transactions').update({ budget_account_id: ids.socialBudget, status: 'approved' })
        .eq('id', row.id).eq('updated_at', row.updated_at).select('*').single());
      assert.equal(approved.approved_by, u.treasurer.id);
      assert.equal(approved.budget_account_id, ids.socialBudget);
      assert.ok(approved.approved_at);
      const spending = async () => ok(await admin.from('budget_transactions').select('amount').eq('id', row.id).in('status', ['approved','reimbursed']))
        .reduce((total, entry) => total + Number(entry.amount), 0);
      assert.equal(await spending(), 42.23);
      ok(await a.treasurer.from('budget_transactions').update({ status: 'reimbursed' }).eq('id', row.id));
      assert.equal(await spending(), 42.23);
      assert.equal(ok(await a.member.from('budget_transactions').select('status').eq('id', row.id).single()).status, 'reimbursed');
    });
    await t.test('a submitted owner without budget access cannot change the assigned reporting year by editing its date', async () => {
      const row = await make('budget_transactions', expenseInput('member', { budget_account_id: ids.socialBudget }));
      const oldYear = row.reporting_year;
      ok(await a.member.from('budget_transactions').update({ transaction_date: '2028-01-01' }).eq('id', row.id));
      assert.equal((await readExpense(row.id)).reporting_year, oldYear);
      await deniedChange(a.member, 'budget_transactions', { id: row.id }, { reporting_year: 2040, transaction_date: '2029-01-01' });
    });
    await t.test('unbudgeted expense date edits update their reporting year', async () => {
      const row = await make('budget_transactions', expenseInput('member'), a.member);
      ok(await a.member.from('budget_transactions').update({ transaction_date: '2025-12-30' }).eq('id', row.id));
      assert.equal((await readExpense(row.id)).reporting_year, 2025);
    });
    await t.test('denial requires a reason and retains a locked request visible to its owner', async () => {
      const row = await make('budget_transactions', expenseInput('member'), a.member);
      const empty = await a.treasurer.from('budget_transactions').update({ status: 'denied', denial_reason: ' ' }).eq('id', row.id);
      assert.equal(empty.error?.code, 'P0001');
      assert.equal((await readExpense(row.id)).status, 'submitted');
      ok(await a.treasurer.from('budget_transactions').update({ status: 'denied', denial_reason: 'Duplicate receipt' }).eq('id', row.id));
      const denied = ok(await a.member.from('budget_transactions').select('*').eq('id', row.id).single());
      assert.equal(denied.denial_reason, 'Duplicate receipt'); assert.equal(denied.denied_by, u.treasurer.id); assert.ok(denied.denied_at);
      await deniedChange(a.treasurer, 'budget_transactions', { id: row.id });
      await deniedChange(a.treasurer, 'budget_transactions', { id: row.id }, { status: 'submitted' });
    });
    await t.test('legacy periods and allocations remain readable but cannot be edited', async () => {
      const cycle = await make('budget_cycles', { name: 'Preserved legacy period', start_date: '2024-08-01', end_date: '2025-07-31', is_active: true });
      const account = await make('budget_accounts', { cycle_id: cycle.id, role_slug: 'pr', allocated_amount: 250 });
      assert.equal(ok(await a.treasurer.from('budget_cycles').select('*').eq('id', cycle.id).single()).year, null);
      await deniedChange(a.treasurer, 'budget_cycles', { id: cycle.id }, { year: 2024 });
      await deniedChange(a.treasurer, 'budget_accounts', { id: account.id }, { allocated_amount: 500 });
    });
    await t.test('annual periods are unique and assignments cannot move budget accounts between years', async () => {
      const year = 2050;
      const row = await make('budget_cycles', { year, name: 'ignored', start_date: '2050-04-01', end_date: '2050-08-01' }, a.treasurer);
      assert.equal(row.start_date, '2050-01-01'); assert.equal(row.end_date, '2050-12-31');
      const duplicate = await a.treasurer.from('budget_cycles').insert({ year, name: 'another', start_date: '2050-01-01', end_date: '2050-12-31' });
      assert.equal(duplicate.error?.code, '23505');
      await deniedChange(a.treasurer, 'budget_accounts', { id: ids.socialBudget }, { cycle_id: row.id });
    });
    for (const key of ['treasurer','admin']) await t.test(`${key} can issue charges with server attribution`, async () => {
      const row = await request({}, a[key]);
      assert.equal(row.created_by, u[key].id); assert.equal(Number(row.amount), 300);
    });
    for (const key of ['member','chair','president','recorder','alumni','neophyte','pending','suspended','anonymous']) {
      await t.test(`${key} cannot issue or record member charges`, async () => {
        permissionDenied(await a[key].rpc('create_member_payment_request', requestInput()));
        permissionDenied(await a[key].rpc('record_member_payment', paymentInput({ id: randomUUID() }, 10)));
        permissionDenied(await a[key].rpc('cancel_member_payment_request', { p_id: randomUUID(), p_updated_at: new Date().toISOString(), p_reason: 'forged' }));
        permissionDenied(await a[key].rpc('void_member_payment', { p_id: randomUUID(), p_reason: 'forged' }));
      });
    }
    await t.test('charge recipients must be active brothers and amounts must be exact positive cents', async () => {
      for (const key of ['alumni','neophyte','pending','suspended']) assert.equal((await a.treasurer.rpc('create_member_payment_request', requestInput({ p_member_id: u[key].id }))).error?.code, 'P0001');
      for (const p_amount of [0,-1,0.001,100.001]) assert.equal((await a.treasurer.rpc('create_member_payment_request', requestInput({ p_amount }))).error?.code, 'P0001');
    });
    await t.test('brothers read their own charges and payments; peers and presidents cannot read them', async () => {
      const row = await request(); const payment = await pay(row, 100);
      assert.equal(ok(await a.member.from('member_payment_requests').select('*').eq('id', row.id)).length, 1);
      assert.equal(ok(await a.member.from('member_payments').select('*').eq('id', payment.id)).length, 1);
      for (const key of ['other-member','president','chair','pending','suspended','anonymous']) {
        await hidden(a[key], 'member_payment_requests', { id: row.id });
        await hidden(a[key], 'member_payments', { id: payment.id });
      }
      assert.equal(ok(await a.admin.from('member_payment_requests').select('id').eq('id', row.id)).length, 1);
    });
    await t.test('even application admins cannot bypass the payment functions with raw writes', async () => {
      const row = await request(); const payment = await pay(row, 20);
      for (const key of ['member','treasurer','admin']) {
        await deniedChange(a[key], 'member_payment_requests', { id: row.id }, { amount: 1, member_id: u['other-member'].id });
        await deniedChange(a[key], 'member_payment_requests', { id: row.id });
        await deniedChange(a[key], 'member_payments', { id: payment.id }, { amount: 299 });
        await deniedChange(a[key], 'member_payments', { id: payment.id });
        await deniedInsert(a[key], 'member_payments', { request_id: row.id, amount: 1, payment_date: '2026-10-25' });
      }
    });
    await t.test('partial payments retain individual records and cannot exceed the balance', async () => {
      const row = await request(); await pay(row,100); await pay(row,75);
      const payments = ok(await a.member.from('member_payments').select('amount').eq('request_id',row.id));
      assert.equal(Number(row.amount) - payments.reduce((sum,p) => sum + Number(p.amount),0),125);
      const tooMuch = await a.treasurer.rpc('record_member_payment', paymentInput(row,125.01));
      assert.equal(tooMuch.error?.code,'P0001');
      await pay(row,125);
      assert.equal((await a.treasurer.rpc('record_member_payment',paymentInput(row,.01))).error?.code,'P0001');
    });
    await t.test('retries with the same request or payment ID create exactly one record', async () => {
      const input = requestInput(); track('member_payment_requests',[{ id:input.p_id }]);
      ok(await a.treasurer.rpc('create_member_payment_request',input)); ok(await a.treasurer.rpc('create_member_payment_request',input));
      const row = await readRequest(input.p_id); const payment = paymentInput(row,100); track('member_payments',[{ id:payment.p_id }]);
      ok(await a.treasurer.rpc('record_member_payment',payment)); ok(await a.treasurer.rpc('record_member_payment',payment));
      assert.equal(ok(await admin.from('member_payments').select('id').eq('request_id',row.id)).length,1);
      assert.equal((await a.treasurer.rpc('record_member_payment',{ ...payment,p_amount:101 })).error?.code,'P0001');
      assert.equal((await a.treasurer.rpc('create_member_payment_request',{ ...input,p_amount:301 })).error?.code,'P0001');
    });
    await t.test('simultaneous officers cannot overpay the same request', async () => {
      const row = await request({ p_amount:100 });
      const first = paymentInput(row,80), second = paymentInput(row,80);
      track('member_payments',[{id:first.p_id},{id:second.p_id}]);
      const results = await Promise.all([a.treasurer.rpc('record_member_payment',first),a.admin.rpc('record_member_payment',second)]);
      assert.equal(results.filter(r => !r.error).length,1);
      assert.equal(results.find(r => r.error).error.code,'P0001');
      assert.equal(ok(await admin.from('member_payments').select('amount').eq('request_id',row.id)).reduce((sum,p) => sum+Number(p.amount),0),80);
    });
    await t.test('voids require reasons, preserve the payment, and restore its outstanding amount', async () => {
      const row = await request(); const payment = await pay(row,100);
      assert.equal((await a.treasurer.rpc('void_member_payment',{p_id:payment.id,p_reason:' '})).error?.code,'P0001');
      ok(await a.treasurer.rpc('void_member_payment',{p_id:payment.id,p_reason:'Recorded the wrong amount'}));
      const corrected = ok(await a.member.from('member_payments').select('*').eq('id',payment.id).single());
      assert.equal(corrected.voided_by,u.treasurer.id); assert.ok(corrected.voided_at); assert.equal(Number(corrected.amount),100);
      await pay(row,300);
      assert.equal(ok(await admin.from('member_payments').select('id').eq('request_id',row.id)).length,2);
    });
    await t.test('cancellation is versioned, requires a reason, and rejects recorded payments', async () => {
      const row = await request(); await pay(row,1);
      assert.equal((await a.treasurer.rpc('cancel_member_payment_request',{p_id:row.id,p_updated_at:row.updated_at,p_reason:'Old view'})).error?.code,'P0001');
      const current = await readRequest(row.id);
      assert.equal((await a.treasurer.rpc('cancel_member_payment_request',{p_id:row.id,p_updated_at:current.updated_at,p_reason:'Has payment'})).error?.code,'P0001');
      const unpaid = await request();
      assert.equal((await a.treasurer.rpc('cancel_member_payment_request',{p_id:unpaid.id,p_updated_at:unpaid.updated_at,p_reason:''})).error?.code,'P0001');
      ok(await a.treasurer.rpc('cancel_member_payment_request',{p_id:unpaid.id,p_updated_at:unpaid.updated_at,p_reason:'Reissued correctly'}));
      assert.equal((await readRequest(unpaid.id)).cancelled_by,u.treasurer.id);
      assert.equal((await a.treasurer.rpc('record_member_payment',paymentInput(unpaid,1))).error?.code,'P0001');
    });
    await t.test('finance activity is attributed, owner-visible, and append-only for application accounts', async () => {
      const row = await request(); const payment = await pay(row,100);
      const activity = ok(await a.member.from('finance_activity').select('*').eq('request_id',row.id));
      assert.equal(activity.length,2); assert.ok(activity.every(entry => entry.actor_id === u.treasurer.id));
      assert.equal(activity.find(entry => entry.payment_id).payment_id,payment.id);
      await hidden(a['other-member'],'finance_activity',{request_id:row.id});
      await deniedChange(a.treasurer,'finance_activity',{id:activity[0].id},{action:'forged'});
      await deniedChange(a.admin,'finance_activity',{id:activity[0].id});
    });
    await t.test('former brothers retain their own history while active and revoked treasurers immediately lose authority', async () => {
      const row = await request();
      try {
        ok(await admin.from('user_roles').insert({user_id:u.member.id,role_slug:'alum'}));
        ok(await admin.from('user_roles').delete().eq('user_id',u.member.id).eq('role_slug','brother'));
        assert.equal(ok(await a.member.from('member_payment_requests').select('id').eq('id',row.id)).length,1);
      } finally {
        ok(await admin.from('user_roles').insert({user_id:u.member.id,role_slug:'brother'}));
        ok(await admin.from('user_roles').delete().eq('user_id',u.member.id).eq('role_slug','alum'));
      }
      try {
        ok(await admin.from('user_roles').delete().eq('user_id',u.treasurer.id).eq('role_slug','treasurer'));
        permissionDenied(await a.treasurer.rpc('create_member_payment_request',requestInput()));
        await hidden(a.treasurer,'member_payment_requests',{id:row.id});
      } finally { ok(await admin.from('user_roles').insert({user_id:u.treasurer.id,role_slug:'treasurer'})); }
    });
  } finally { await c.cleanup(); }
});
