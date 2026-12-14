import { test, expect, login, requestsPath, requestCard, fillExpense } from './fixtures';

test.use({ viewport: { width: 375, height: 812 } });

test('new reimbursement and payment drafts survive crossing the phone breakpoint', async ({ page }) => {
  await login(page, 'member', '/app/finances');
  await page.getByRole('button', { name: 'New reimbursement request', exact: true }).click();
  await page.getByLabel('Vendor', { exact: true }).fill('Unsaved reimbursement draft');
  for (const width of [844, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await expect(page.getByLabel('Vendor', { exact: true })).toHaveValue('Unsaved reimbursement draft');
  }
  await page.getByRole('navigation', { name: 'Phone navigation' }).getByRole('link', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Logout', exact: true }).click();
  await login(page, 'treasurer', '/app/tools/treasurer/payments');
  await page.getByRole('button', { name: 'New payment request', exact: true }).click();
  await page.getByLabel('Request title', { exact: true }).fill('Unsaved payment draft');
  for (const width of [844, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await expect(page.getByLabel('Request title', { exact: true })).toHaveValue('Unsaved payment draft');
  }
});

test('native Back from a treasurer edit restores the review queue', async ({ page, data }) => {
  await data.expense();
  await login(page, 'treasurer', requestsPath);
  await requestCard(page, data.tag).getByRole('button', { name: `Review expense ${data.tag}`, exact: true }).click();
  await requestCard(page, data.tag).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Amount', { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(requestsPath);
  await expect(page.getByLabel('Amount', { exact: true })).toHaveCount(0);
  await expect(requestCard(page, data.tag).getByRole('button', { name: `Review expense ${data.tag}`, exact: true })).toBeVisible();
});

test('a reimbursement finishing after Back does not navigate away from the restored list', async ({ page, data }) => {
  await login(page, 'member', '/app/more');
  await page.getByRole('navigation', { name: 'Phone navigation' }).getByRole('link', { name: 'Finances', exact: true }).click();
  await page.getByRole('button', { name: 'New reimbursement request', exact: true }).click();
  await fillExpense(page, data.tag);
  let release!: () => void;
  let held!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const pending = new Promise<void>(resolve => { held = resolve; });
  await page.route('http://127.0.0.1:55431/rest/v1/budget_transactions?*', async route => {
    if (route.request().method() === 'POST') { held(); await gate; }
    await route.continue();
  });
  try {
    await page.getByRole('button', { name: 'Submit reimbursement request', exact: true }).click();
    await pending;
    await page.goBack();
    await expect(page).toHaveURL('/app/finances');
    release();
    await expect.poll(async () => (await data.expenses()).length).toBe(1);
    await expect(page.getByRole('button', { name: `View reimbursement ${data.tag}`, exact: true })).toBeVisible();
    await expect(page).toHaveURL('/app/finances');
  } finally { release(); }
});
