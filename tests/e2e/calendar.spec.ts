import { readFile } from 'node:fs/promises';
import type { Download } from '@playwright/test';
import { test, expect, login } from './fixtures';

// Calendar dates must follow the chapter even when a member travels elsewhere.
test.use({ timezoneId: 'America/Los_Angeles' });

function chapterToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (key: string) => parts.find(value => value.type === key)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function shiftDay(day: string, offset: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function dayLabel(day: string) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
  });
}

async function downloadedCalendar(download: Download) {
  const path = await download.path();
  expect(path).not.toBeNull();
  if (!path) throw new Error('The calendar download was not saved.');
  // Unfold before checking property values; long titles may span content lines.
  return (await readFile(path, 'utf8')).replace(/\r\n[ \t]/g, '');
}

test('an event manager creates and edits mandatory events with chapter date/time validation', async ({ page, localDb, data }) => {
  const title = `${data.tag} mandatory event`;
  const springYear = Number(chapterToday().slice(0, 4)) + 1;
  const marchFirst = new Date(`${springYear}-03-01T12:00:00Z`);
  const springSunday = 8 + ((7 - marchFirst.getUTCDay()) % 7);
  const springDay = `${springYear}-03-${String(springSunday).padStart(2, '0')}`;
  const rows = async () => {
    const result = await localDb.admin.from('events').select('*').like('title', `${data.tag}%`);
    expect(result.error).toBeNull();
    return result.data ?? [];
  };
  try {
    await login(page, 'president', '/app/tools/rec/other-events');
    await page.getByLabel('Event title', { exact: true }).fill(title);
    await page.getByLabel('Start', { exact: true }).fill(`${springDay}T02:30`);
    await page.getByLabel('End', { exact: true }).fill(`${springDay}T04:00`);
    await page.getByLabel('Mandatory event', { exact: true }).check();
    await page.getByRole('button', { name: 'Create event', exact: true }).click();
    await expect(page.getByText(/Choose a valid time in America\/New_York|Enter valid start and end times/).first()).toBeVisible();
    expect(await rows()).toHaveLength(0);

    await page.getByLabel('Start', { exact: true }).fill(`${springDay}T01:30`);
    await page.getByLabel('End', { exact: true }).fill(`${springDay}T01:00`);
    await page.getByRole('button', { name: 'Create event', exact: true }).click();
    await expect(page.getByText('End date/time must be after start date/time.', { exact: true })).toBeVisible();
    expect(await rows()).toHaveLength(0);

    await page.getByLabel('End', { exact: true }).fill(`${springDay}T03:30`);
    await page.getByRole('button', { name: 'Create event', exact: true }).click();
    const card = page.locator('article.event-detail-card').filter({ hasText: title });
    await expect(card.getByText('Mandatory', { exact: true })).toBeVisible();
    await expect.poll(async () => (await rows()).length).toBe(1);
    expect((await rows())[0]).toMatchObject({
      is_mandatory: true, start: `${springDay}T01:30:00`, end: `${springDay}T03:30:00`,
    });

    await card.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.getByLabel('Start', { exact: true })).toHaveValue(`${springDay}T01:30`);
    await expect(page.getByLabel('Mandatory event', { exact: true })).toBeChecked();
    await page.getByLabel('Description', { exact: true }).fill('Updated chapter event');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(card).toContainText('Updated chapter event');
    expect((await rows())[0].is_mandatory).toBe(true);

    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await login(page, 'member', '/app/scheduling');
    await expect(page.locator('.agenda-event-card').filter({ hasText: title }).first().getByText('Mandatory', { exact: true })).toBeVisible();
  } finally {
    const cleanup = await localDb.admin.from('events').delete().like('title', `${data.tag}%`);
    expect(cleanup.error).toBeNull();
  }
});

test('dashboard weeks include overlapping events, exclude midnight endings, and navigate on mobile', async ({ page, localDb, data }) => {
  const today = chapterToday();
  const sunday = shiftDay(today, -new Date(`${today}T12:00:00Z`).getUTCDay());
  const monday = shiftDay(sunday, 1);
  const priorSaturday = shiftDay(sunday, -1);
  const nextMonday = shiftDay(sunday, 8);
  const overnight = `${data.tag} overnight`;
  const ended = `${data.tag} ended at boundary`;
  const nextWeek = `${data.tag} next week`;
  const result = await localDb.admin.from('events').insert([
    { title: overnight, start: `${sunday}T23:00:00`, end: `${monday}T01:00:00`, is_mandatory: true },
    { title: ended, start: `${priorSaturday}T21:00:00`, end: `${sunday}T00:00:00`, is_mandatory: false },
    { title: nextWeek, start: `${nextMonday}T12:00:00`, end: `${nextMonday}T13:00:00`, is_mandatory: false },
  ].map(event => ({
    created_by: data.userId('admin'), event_type: 'other', event_tags: ['other'],
    visible_to_alum: false, visible_to_neophyte: false, ...event,
  })));
  expect(result.error).toBeNull();
  try {
    await login(page, 'member');
    const weekly = page.getByRole('region', { name: 'Weekly calendar', exact: true });
    await expect(weekly.getByText(overnight, { exact: true })).toHaveCount(2);
    await expect(weekly.getByRole('region', { name: dayLabel(sunday), exact: true })).toContainText(overnight);
    await expect(weekly.getByRole('region', { name: dayLabel(monday), exact: true })).toContainText(overnight);
    await expect(weekly.getByText(ended, { exact: true })).toHaveCount(0);
    await expect(weekly.getByText(nextWeek, { exact: true })).toHaveCount(0);
    await weekly.getByRole('button', { name: 'Next week', exact: true }).click();
    await expect(weekly.getByText(nextWeek, { exact: true })).toBeVisible();
    await expect(weekly.getByText(overnight, { exact: true })).toHaveCount(0);
    await weekly.getByRole('button', { name: 'Previous week', exact: true }).click();
    await expect(weekly.getByText(overnight, { exact: true })).toHaveCount(2);
    await weekly.getByRole('button', { name: 'Next week', exact: true }).click();
    await weekly.getByRole('button', { name: 'This week', exact: true }).click();
    await expect(weekly.getByText(overnight, { exact: true })).toHaveCount(2);
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(weekly.getByRole('button', { name: 'Next week', exact: true })).toBeVisible();
    expect(await weekly.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  } finally {
    const cleanup = await localDb.admin.from('events').delete().like('title', `${data.tag}%`);
    expect(cleanup.error).toBeNull();
  }
});

test('calendar downloads contain only the selected month, event type, and authorized audience', async ({ page, localDb, data }) => {
  const today = chapterToday();
  const nextMonth = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const tomorrowMonth = nextMonth.toISOString().slice(0, 10);
  const included = `${data.tag} visible party`;
  const other = `${data.tag} other type`;
  const hidden = `${data.tag} private party`;
  const later = `${data.tag} next month`;
  const result = await localDb.admin.from('events').insert([
    { title: included, event_type: 'party', event_tags: ['party'], visible_to_alum: true, is_mandatory: true, start: `${today}T12:00:00`, end: `${today}T13:00:00` },
    { title: other, event_type: 'other', event_tags: ['other'], visible_to_alum: true, is_mandatory: false, start: `${today}T12:00:00`, end: `${today}T13:00:00` },
    { title: hidden, event_type: 'party', event_tags: ['party'], visible_to_alum: false, is_mandatory: true, start: `${today}T12:00:00`, end: `${today}T13:00:00` },
    { title: later, event_type: 'party', event_tags: ['party'], visible_to_alum: true, is_mandatory: false, start: `${tomorrowMonth}T12:00:00`, end: `${tomorrowMonth}T13:00:00` },
  ].map(event => ({ created_by: data.userId('admin'), description: 'Notes, with; punctuation\nSecond line', visible_to_neophyte: false, ...event })));
  expect(result.error).toBeNull();
  try {
    await login(page, 'alumni', '/app/scheduling');
    await page.getByRole('button', { name: 'Month View', exact: true }).click();
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await page.getByLabel('Event type', { exact: true }).selectOption('party');
    const [monthDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export this month (.ics)', exact: true }).click(),
    ]);
    expect(monthDownload.suggestedFilename()).toBe(`made-portal-${today.slice(0, 7)}.ics`);
    const month = await downloadedCalendar(monthDownload);
    expect(month).toContain('BEGIN:VCALENDAR\r\n');
    expect(month).toContain(`SUMMARY:${included}\r\n`);
    for (const excluded of [other, hidden, later]) expect(month).not.toContain(excluded);

    const card = page.getByRole('region', { name: 'Selected day details', exact: true })
      .locator('.agenda-event-card').filter({ hasText: included });
    await expect(card.getByText('Mandatory', { exact: true })).toBeVisible();
    await card.locator('.agenda-event-button').click();
    const [eventDownload] = await Promise.all([
      page.waitForEvent('download'),
      card.getByRole('button', { name: `Add ${included} to calendar (.ics)`, exact: true }).click(),
    ]);
    const event = await downloadedCalendar(eventDownload);
    expect(event.match(/BEGIN:VEVENT\r\n/g)).toHaveLength(1);
    expect(event).toContain(`SUMMARY:${included}\r\n`);
    expect(event).toContain('Notes\\, with\\; punctuation\\nSecond line');
  } finally {
    const cleanup = await localDb.admin.from('events').delete().like('title', `${data.tag}%`);
    expect(cleanup.error).toBeNull();
  }
});
