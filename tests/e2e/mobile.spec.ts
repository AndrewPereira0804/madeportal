import type { Page } from '@playwright/test';
import { test, expect, login } from './fixtures';

test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

const phoneNavigation = (page: Page) => page.getByRole('navigation', { name: 'Phone navigation', exact: true });
const moreDestinations = (page: Page) => page.getByRole('navigation', { name: 'More destinations', exact: true });

async function expectNoHorizontalOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() =>
    Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
  ), { message: 'The phone page should fit the viewport without horizontal scrolling' }).toBeLessThanOrEqual(1);
}

test('phone navigation exposes five destinations and a personal Today home', async ({ page }) => {
  await login(page, 'member');
  const navigation = phoneNavigation(page);
  await expect(navigation).toBeVisible();
  await expect(navigation.getByRole('link')).toHaveText(['Home', 'Calendar', 'Posts', 'Finances', 'More']);
  await expect(navigation.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await expect(page.locator('.dashboard-hero')).toHaveCount(0);
  await expect(page.getByLabel('Portal overview', { exact: true })).toHaveCount(0);
  const weekly = page.getByRole('region', { name: 'Weekly calendar', exact: true });
  await expect(weekly).toHaveCount(1);
  await expect(weekly).toHaveAttribute('aria-busy', 'false');
  for (const width of [430, 320, 700, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await expect(weekly).toHaveCount(1);
    await expect(weekly).toHaveAttribute('aria-busy', 'false');
  }
  await expect(page.locator('.phone-finance-values')).toHaveCount(1);

  for (const destination of [
    { tab: 'Calendar', path: '/app/scheduling', heading: 'Calendar' },
    { tab: 'Posts', path: '/app/announcements', heading: 'Announcements' },
    { tab: 'Finances', path: '/app/finances', heading: 'My Finances' },
    { tab: 'More', path: '/app/more', heading: 'More' },
  ]) {
    await navigation.getByRole('link', { name: destination.tab, exact: true }).click();
    await expect(page).toHaveURL(destination.path);
    await expect(page.getByRole('heading', { name: destination.heading, exact: true })).toBeVisible();
    await expect(navigation.getByRole('link', { name: destination.tab, exact: true })).toHaveAttribute('aria-current', 'page');
  }

  const destinations = moreDestinations(page);
  await expect(page.getByText('Loading your tools...', { exact: true })).toHaveCount(0);
  await expect(destinations.locator('a[href="/app/directory"]')).toBeVisible();
  await expect(destinations.locator('a[href="/app/account"]')).toBeVisible();
  await expect(destinations.locator('a[href="/app/wait-ons"]')).toBeVisible();
  await expect(destinations.getByRole('link', { name: /Officer tools/ })).toHaveCount(0);
  await expect(destinations.getByRole('link', { name: /Management/ })).toHaveCount(0);
});

test('phone directory opens one profile and restores its searched list through Back', async ({ page }) => {
  await login(page, 'member', '/app/directory');
  const search = page.getByRole('searchbox', { name: 'Search members', exact: true });
  await expect(search).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Filter by major', { exact: true })).toBeHidden();
  await page.locator('.directory-phone-filters > summary').click();
  await expect(page.getByLabel('Filter by major', { exact: true })).toBeVisible();
  await page.locator('.directory-phone-filters > summary').click();

  await search.fill('other-member');
  const member = page.locator('.directory-page .phone-list').getByRole('button', { name: /^Test other-member\b/ });
  await expect(member).toBeVisible();
  await member.click();
  await expect(page).toHaveURL(/\/app\/directory\?member=[a-f0-9-]+$/);
  await expect(page.getByRole('heading', { name: 'Test other-member', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible();
  await expect(search).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Basic info', exact: true })).toHaveCount(0);
  await expect(phoneNavigation(page).getByRole('link', { name: 'More', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Back to directory', exact: true }).click();
  await expect(page).toHaveURL('/app/directory');
  await expect(search).toHaveValue('other-member');

  await member.click();
  await expect(page.getByRole('heading', { name: 'Test other-member', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/app/directory');
  await expect(search).toHaveValue('other-member');
  await expect(member).toBeVisible();

  await phoneNavigation(page).getByRole('link', { name: 'More', exact: true }).click();
  await moreDestinations(page).locator('a[href="/app/account"]').click();
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to profile', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible();
});

test('phone posts use excerpts and query details for Home links and Read more', async ({ page, data, localDb }) => {
  const title = `${data.tag} phone post`;
  const body = `${'A full chapter update with information for the week. '.repeat(12)}MOBILE FULL POST END`;
  const inserted = await localDb.admin.from('announcements').insert({
    title, body, author_id: data.userId('admin'), visibility: 'active',
  }).select('id').single();
  expect(inserted.error).toBeNull();
  if (!inserted.data) throw new Error('Could not create the disposable phone announcement');
  const postId = String(inserted.data.id);
  try {
    await login(page, 'member');
    await page.locator('.phone-home').getByRole('link').filter({ hasText: title }).click();
    await expect(page).toHaveURL(`/app/announcements?post=${postId}`);
    await expect(page.locator('article.announcement-card')).toHaveCount(1);
    await expect(page.locator('.announcement-content')).toHaveText(body);
    await expect(page.getByRole('region', { name: `Replies to ${title}`, exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator('.announcement-content')).toHaveText(body);
    await page.getByRole('button', { name: 'Back to posts', exact: true }).click();
    await expect(page).toHaveURL('/app/announcements');

    const post = page.locator('article.announcement-card').filter({ hasText: title });
    await expect(post.locator('.announcement-content')).not.toContainText('MOBILE FULL POST END');
    await expect(post.getByRole('region', { name: `Replies to ${title}`, exact: true })).toHaveCount(0);
    await post.getByRole('button', { name: 'Read more', exact: true }).click();
    await expect(page).toHaveURL(`/app/announcements?post=${postId}`);
    await expect(page.locator('article.announcement-card')).toHaveCount(1);
    await expect(page.locator('.announcement-content')).toHaveText(body);
    await page.goBack();
    await expect(page).toHaveURL('/app/announcements');
    await expect(post.getByRole('button', { name: 'Read more', exact: true })).toBeVisible();
  } finally {
    const cleanup = await localDb.admin.from('announcements').delete().eq('id', postId);
    expect(cleanup.error, 'Could not clean up the disposable phone announcement').toBeNull();
  }
});

test('phone calendar keeps filters behind a disclosure and omits the month grid', async ({ page }) => {
  await login(page, 'member', '/app/scheduling');
  await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Month View', exact: true })).toHaveCount(0);
  await expect(page.locator('.calendar-grid')).toHaveCount(0);
  await expect(page.getByLabel('Event type', { exact: true })).toHaveCount(0);
  const filters = page.getByRole('button', { name: 'Filters', exact: true });
  await expect(filters).toHaveAttribute('aria-expanded', 'false');
  await filters.click();
  await expect(filters).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel('Schedule', { exact: true })).toBeVisible();
  await page.getByLabel('Event type', { exact: true }).selectOption('party');
  await expect(page.getByLabel('Event type', { exact: true })).toHaveValue('party');
  await filters.click();
  await expect(filters).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByLabel('Event type', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Filtered events', { exact: true })).toBeVisible();
});

test('phone payment requests open a focused detail and Back preserves the payments view', async ({ page, data }) => {
  const request = await data.paymentRequest();
  await login(page, 'member', '/app/finances?view=payments');
  const balances = page.getByRole('region', { name: 'Your finance balances', exact: true });
  await expect(balances.getByText('You owe', { exact: true })).toBeVisible();
  await expect(balances.getByText('Awaiting reimbursement', { exact: true })).toBeVisible();
  const payment = page.getByRole('button', { name: `View payment request ${request.title}`, exact: true });
  await payment.click();
  await expect(page).toHaveURL(`/app/finances?view=payments&payment=${request.id}`);
  await expect(balances).toHaveCount(0);
  await expect(page.getByRole('button', { name: '← Back to payment requests', exact: true })).toBeVisible();
  await expect(page.locator('.finance-request-card')).toHaveCount(1);
  await page.goBack();
  await expect(page).toHaveURL('/app/finances?view=payments');
  await expect(payment).toBeVisible();
  await expect(balances).toBeVisible();
});

for (const width of [320, 375, 430]) {
  test(`phone member pages fit a ${width}px portrait viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await login(page, 'member');
    await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    for (const destination of [
      { tab: 'Calendar', heading: 'Calendar' }, { tab: 'Posts', heading: 'Announcements' },
      { tab: 'Finances', heading: 'My Finances' }, { tab: 'More', heading: 'More' },
    ]) {
      await phoneNavigation(page).getByRole('link', { name: destination.tab, exact: true }).click();
      await expect(page.getByRole('heading', { name: destination.heading, exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
    for (const destination of [
      { path: '/app/directory', heading: 'Member Directory' },
      { path: '/app/account', heading: 'Account' }, { path: '/app/wait-ons', heading: 'Wait-ons' },
    ]) {
      await phoneNavigation(page).getByRole('link', { name: 'More', exact: true }).click();
      await moreDestinations(page).locator(`a[href="${destination.path}"]`).click();
      await expect(page.getByRole('heading', { name: destination.heading, exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  });
}

test('phone treasurer links explain that annual budget setup requires a larger screen', async ({ page }) => {
  await login(page, 'treasurer', '/app/tools/treasurer/cycles');
  const notice = page.getByText('Open the portal on a desktop or larger screen to manage annual budgets and allocations.', { exact: true });
  await expect(notice).toBeVisible();
  await expect(page.getByLabel('Calendar year', { exact: true })).toHaveCount(0);
  await page.goto('/app/tools/treasurer/allocations');
  await expect(notice).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create budget account', exact: true })).toHaveCount(0);
});
