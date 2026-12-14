import assert from 'node:assert/strict';
import test from 'node:test';
import { eventOverlapsCalendarDay, formatCalendarDate, getChapterDate, getChapterWeekStart, shiftCalendarDate } from '../src/lib/calendarWeek.ts';

test('chapter day and week turn over at New York midnight, independent of viewer timezone', () => {
  assert.equal(getChapterDate(new Date('2027-01-03T04:59:59Z')), '2027-01-02');
  assert.equal(getChapterWeekStart(new Date('2027-01-03T04:59:59Z')), '2026-12-27');
  assert.equal(getChapterWeekStart(new Date('2027-01-03T05:00:00Z')), '2027-01-03');
  assert.equal(getChapterWeekStart(new Date('2027-07-04T04:00:00Z')), '2027-07-04');
});

test('week navigation crosses DST, month, year and leap day using calendar days', () => {
  for (const [day, offset, expected] of [
    ['2027-03-14', 7, '2027-03-21'], ['2027-11-07', -7, '2027-10-31'],
    ['2026-12-27', 7, '2027-01-03'], ['2028-02-28', 1, '2028-02-29'],
  ]) assert.equal(shiftCalendarDate(day, offset), expected);
  assert.match(formatCalendarDate('2027-01-03', { weekday: 'long', day: 'numeric' }), /Sunday/);
  assert.throws(() => shiftCalendarDate('2027-02-29', 1), /Invalid/);
});

test('multi-day events appear on overlapping days, with an exclusive midnight end', () => {
  const event = { start: '2027-03-13T23:00:00', end: '2027-03-15T00:00:00' };
  assert.equal(eventOverlapsCalendarDay(event, '2027-03-12'), false);
  assert.equal(eventOverlapsCalendarDay(event, '2027-03-13'), true);
  assert.equal(eventOverlapsCalendarDay(event, '2027-03-14'), true);
  assert.equal(eventOverlapsCalendarDay(event, '2027-03-15'), false);
  assert.equal(eventOverlapsCalendarDay({ start: '2027-03-14 00:00:00', end: '2027-03-14 01:00:00' }, '2027-03-14'), true);
});
