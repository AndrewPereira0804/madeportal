import { test, expect, login, fillExpense, requestsPath, reimbursementsPath, historyPath, requestCard, accountPath, metric } from './fixtures';

const paymentsPath = '/app/tools/treasurer/payments';
const myFinances = '/app/finances';

test('budget totals include every expense beyond the API default row limit', async ({page,data,localDb}) => {
  const result = await localDb.admin.from('budget_transactions').insert(Array.from({length:1001},(_,index) => ({
    submitted_by:data.userId('chair'),budget_account_id:'10000000-0000-4000-8000-000000000006',amount:.01,
    vendor:`${data.tag}-${index}`,description:'Fictional small expense',category:'Supplies',transaction_date:'2026-10-25',
  })));
  expect(result.error).toBeNull();
  await login(page,'chair',accountPath());
  await expect(metric(page,'Pending')).toContainText('$35.01');
  await expect(page.getByRole('row').filter({hasText:data.tag})).toHaveCount(1001);
});

for (const key of ['member','neophyte','alumni'] as const) {
  test(`${key} can submit, edit, and delete an unbudgeted reimbursement`, async ({ page,data }) => {
    await login(page,key,myFinances);
    await page.getByRole('button',{name:'New reimbursement request',exact:true}).click();
    await fillExpense(page,data.tag);
    await page.getByLabel('Related budget or purpose (optional)').fill('Chapter supplies');
    await expect(page.getByRole('button',{name:'House Card',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Submit reimbursement request',exact:true}).click();
    const card = page.locator('.finance-request-card').filter({hasText:data.tag});
    await expect(card).toContainText('Submitted');
    await expect(card).toContainText('No tracked budget');
    await expect.poll(async () => (await data.expenses()).length).toBe(1);
    expect((await data.expenses())[0].submitted_by).toBe(data.userId(key));
    expect((await data.expenses())[0].budget_account_id).toBeNull();
    await card.getByRole('button',{name:'Edit',exact:true}).click();
    await page.getByLabel('Amount',{exact:true}).fill('55.25');
    await page.getByRole('button',{name:'Save changes',exact:true}).click();
    await expect(card).toContainText('$55.25');
    page.once('dialog',dialog => dialog.accept());
    await card.getByRole('button',{name:'Delete',exact:true}).click();
    await expect(card).toHaveCount(0);
    await expect.poll(async () => (await data.expenses()).length).toBe(0);
  });
}

test('treasurer assigns an ordinary member reimbursement to a budget during approval and records payout', async ({page,data}) => {
  await data.expense({budget_account_id:null,submitted_by:data.userId('member')});
  await login(page,'treasurer',requestsPath);
  await requestCard(page,data.tag).getByRole('button',{name:'Approve',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Confirm expense approval'});
  await expect(dialog.getByLabel('Charge to budget')).toHaveValue('');
  await dialog.getByLabel('Charge to budget').selectOption('10000000-0000-4000-8000-000000000006');
  await dialog.getByRole('button',{name:'Approve expense',exact:true}).click();
  await expect(requestCard(page,data.tag)).toHaveCount(0);
  await expect.poll(async () => (await data.expenses())[0].budget_account_id).toBe('10000000-0000-4000-8000-000000000006');
  await page.goto(reimbursementsPath);
  await requestCard(page,data.tag).getByRole('button',{name:'Mark Reimbursed',exact:true}).click();
  await expect(requestCard(page,data.tag)).toHaveCount(0);
  await page.getByRole('button',{name:'Logout',exact:true}).click();
  await login(page,'member',myFinances);
  const card = page.locator('.finance-request-card').filter({hasText:data.tag});
  await expect(card).toContainText('Reimbursed');
  await expect(card).toContainText('Assigned to a tracked budget');
  await expect(card).toContainText('Reimbursement recorded');
  await expect(card.getByRole('button')).toHaveCount(0);
});

test('unbudgeted approvals remain unbudgeted through payout and appear in annual expense totals', async ({page,data}) => {
  await data.expense({budget_account_id:null,submitted_by:data.userId('member')});
  await login(page,'treasurer',requestsPath);
  await requestCard(page,data.tag).getByRole('button',{name:'Approve',exact:true}).click();
  await page.getByRole('dialog',{name:'Confirm expense approval'}).getByRole('button',{name:'Approve expense',exact:true}).click();
  await expect(requestCard(page,data.tag)).toHaveCount(0);
  await page.goto(reimbursementsPath);
  await requestCard(page,data.tag).getByRole('button',{name:'Mark Reimbursed',exact:true}).click();
  await expect(requestCard(page,data.tag)).toHaveCount(0);
  await page.goto(historyPath);
  await expect(requestCard(page,data.tag)).toContainText('No tracked budget');
  await expect(page.locator('.ui-metric-card').filter({hasText:'Unbudgeted spending'})).toContainText('$42.23');
  expect((await data.expenses())[0].budget_account_id).toBeNull();
});

test('denied requests retain the reason in member and treasurer history', async ({page,data}) => {
  await data.expense({budget_account_id:null,submitted_by:data.userId('member')});
  await login(page,'treasurer',requestsPath);
  await requestCard(page,data.tag).getByRole('button',{name:'Deny',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Deny expense request'});
  await expect(dialog.getByRole('button',{name:'Deny expense',exact:true})).toBeDisabled();
  await dialog.getByLabel('Denial reason').fill('Please submit the corrected receipt.');
  await dialog.getByRole('button',{name:'Deny expense',exact:true}).click();
  await expect(requestCard(page,data.tag)).toHaveCount(0);
  await page.goto(historyPath);
  await expect(requestCard(page,data.tag)).toContainText('Please submit the corrected receipt.');
  await page.getByRole('button',{name:'Logout',exact:true}).click();
  await login(page,'member',myFinances);
  const card = page.locator('.finance-request-card').filter({hasText:data.tag});
  await expect(card).toContainText('Denied');
  await expect(card).toContainText('Please submit the corrected receipt.');
  await expect(card.getByRole('button')).toHaveCount(0);
});

test('treasurer issues dues, records partial payments, and the brother sees the remaining balance', async ({page,data}) => {
  await login(page,'treasurer',paymentsPath);
  await page.getByLabel('Brother',{exact:true}).selectOption(data.userId('member'));
  await page.getByLabel('Request title').fill(data.tag);
  await page.getByLabel('Request amount').fill('300');
  await page.getByLabel('Due date',{exact:true}).fill('2026-10-01');
  await page.getByLabel('Request explanation').fill('Fictional chapter dues.');
  await page.getByRole('button',{name:'Create payment request',exact:true}).click();
  const card = page.locator('.finance-request-card').filter({hasText:data.tag});
  await expect(card).toContainText('$300.00');
  await expect(card).toContainText('Overdue');
  await card.getByRole('button',{name:'Record payment',exact:true}).click();
  await card.getByLabel('Payment amount').fill('100');
  await card.getByLabel('Payment method (optional)').fill('Cash');
  await card.getByRole('button',{name:'Save payment',exact:true}).click();
  await expect(card).toContainText('Partially paid');
  await expect(card).toContainText('$200.00');
  await card.getByRole('button',{name:'Record payment',exact:true}).click();
  await card.getByLabel('Payment amount').fill('75');
  await card.getByRole('button',{name:'Save payment',exact:true}).click();
  await expect(card).toContainText('$125.00');
  await expect.poll(async () => (await data.payments()).length).toBe(2);
  await page.getByRole('button',{name:'Logout',exact:true}).click();
  await login(page,'member',`${myFinances}?view=payments`);
  await expect(card).toContainText('Partially paid');
  await expect(card).toContainText('$125.00');
  await expect(card.getByRole('button',{name:'Record payment',exact:true})).toHaveCount(0);
  await page.goto('/app');
  await expect(page.getByText('$125.00',{exact:true})).toBeVisible();
});

test('treasurer corrects a payment then cancels the unpaid request while preserving history', async ({page,data}) => {
  await data.paymentRequest();
  await login(page,'treasurer',paymentsPath);
  const card = page.locator('.finance-request-card').filter({hasText:data.tag});
  await card.getByRole('button',{name:'Record payment',exact:true}).click();
  await card.getByLabel('Payment amount').fill('50');
  await card.getByRole('button',{name:'Save payment',exact:true}).click();
  await expect(card).toContainText('$250.00');
  await card.getByText('Payment history (1)',{exact:true}).click();
  await card.getByRole('button',{name:'Void payment',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Void recorded payment'});
  await dialog.getByLabel('Reason',{exact:true}).fill('Incorrectly recorded receipt.');
  await dialog.getByRole('button',{name:'Void payment',exact:true}).click();
  await expect(dialog).not.toBeVisible();
  await expect(card).toContainText('Incorrectly recorded receipt.');
  await card.getByRole('button',{name:'Cancel request',exact:true}).click();
  const cancellation = page.getByRole('dialog',{name:'Cancel payment request'});
  await cancellation.getByLabel('Reason',{exact:true}).fill('Reissued for the correct term.');
  await cancellation.getByRole('button',{name:'Cancel payment request',exact:true}).click();
  await expect(card).toHaveCount(0);
  await page.getByLabel('Payment request status').selectOption('Cancelled');
  await expect(card).toContainText('Reissued for the correct term.');
  await expect(card.getByRole('button')).toHaveCount(0);
  expect((await data.payments())[0].voided_at).not.toBeNull();
});

test('president cannot access member collection tools or private balances', async ({page,data}) => {
  await data.paymentRequest();
  await login(page,'president','/app/tools/treasurer');
  await page.goto(paymentsPath);
  await expect(page).toHaveURL('/app/tools/treasurer');
  await expect(page.getByText('Brother payment requests',{exact:true})).toHaveCount(0);
  await page.goto(`${myFinances}?view=payments`);
  await expect(page.locator('.finance-request-card').filter({hasText:data.tag})).toHaveCount(0);
});

test('member payment records and forms fit a mobile viewport', async ({page,data}) => {
  await page.setViewportSize({width:390,height:844});
  await data.paymentRequest();
  await login(page,'treasurer',paymentsPath);
  const card = page.locator('.finance-request-card').filter({hasText:data.tag});
  await card.getByRole('button',{name:`View payment request ${data.tag}`,exact:true}).click();
  await card.getByRole('button',{name:'Record payment',exact:true}).click();
  await card.getByLabel('Payment amount').fill('25');
  await card.getByRole('button',{name:'Save payment',exact:true}).click();
  await expect(card).toContainText('$275.00');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({path:'.test-env/member-finances-mobile.png',fullPage:true});
});

test('annual setup defaults to yearly dates and leaves future periods inactive', async ({page,localDb}) => {
  const year = 2091;
  try {
    await login(page,'treasurer','/app/tools/treasurer/cycles');
    await page.getByLabel('Calendar year').fill(String(year));
    await page.getByRole('button',{name:'Set up annual budget',exact:true}).click();
    const row = page.getByRole('row').filter({hasText:String(year)});
    await expect(row).toContainText('2091-01-01 to 2091-12-31');
    await expect(row).toContainText('Future year');
    await page.goto('/app/tools/treasurer/allocations');
    await page.getByLabel('Budget year or historical period').selectOption({label:String(year)});
    await expect(page.getByText('No active budget cycle.',{exact:true})).toHaveCount(0);
  } finally {
    const result = await localDb.admin.from('budget_cycles').delete().eq('year',year);
    expect(result.error).toBeNull();
  }
});
