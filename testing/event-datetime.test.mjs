import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import {
  eventDateTimeToInstant,
  formatEventDateTime,
  getEventDateTimeRangeError,
  isEventEndAfterStart,
  toEventDateTimeInputValue,
  toEventTimestamp,
} from '../src/lib/eventDateTime.ts';

test('stored New York wall times resolve to the correct winter and summer instants', () => {
  assert.equal(eventDateTimeToInstant('2026-12-14T18:00')?.toISOString(), '2026-12-14T23:00:00.000Z');
  assert.equal(eventDateTimeToInstant('2026-07-14 18:00:00')?.toISOString(), '2026-07-14T22:00:00.000Z');
  assert.equal(eventDateTimeToInstant('2026-07-14T18:00:12.345678')?.toISOString(), '2026-07-14T22:00:12.345Z');
  assert.equal(toEventTimestamp('2026-07-14T18:00'), '2026-07-14T18:00:00');
  assert.equal(toEventDateTimeInputValue('2026-07-14T22:00:00Z'), '2026-07-14T18:00');
});

test('spring gaps and invalid calendar fields are rejected without normalization', () => {
  for (const value of ['2027-03-14T02:30', '2026-02-29T18:00', '2026-04-31T18:00', '2026-13-01T18:00', '2026-12-14T24:00', '2026-12-14T18:60', '2026-12-14', 'invalid']) {
    assert.equal(eventDateTimeToInstant(value), null, value);
    assert.equal(isEventEndAfterStart(value, '2027-12-14T19:00'), false, value);
  }
  assert.match(getEventDateTimeRangeError('2027-03-14T02:30', '2027-03-14T03:30'), /daylight saving time/);
  assert.equal(isEventEndAfterStart('2027-03-14T01:30', '2027-03-14T03:30'), true);
});

test('fall-back repeats use the first occurrence consistently with calendar exports', () => {
  assert.equal(eventDateTimeToInstant('2026-11-01T01:30')?.toISOString(), '2026-11-01T05:30:00.000Z');
  const elapsed = eventDateTimeToInstant('2026-11-01T02:30') - eventDateTimeToInstant('2026-11-01T01:30');
  assert.equal(elapsed, 2 * 60 * 60 * 1000);
  assert.equal(isEventEndAfterStart('2026-11-01T01:30', '2026-11-01T01:15'), false);
});

test('range validation rejects equal or reversed times and accepts overnight events', () => {
  assert.equal(getEventDateTimeRangeError('2026-12-14T18:00', '2026-12-14T18:00'), 'End date/time must be after start date/time.');
  assert.equal(isEventEndAfterStart('2026-12-14T18:00', '2026-12-14T17:00'), false);
  assert.equal(isEventEndAfterStart('2026-12-14T23:30', '2026-12-15T00:30'), true);
  assert.equal(formatEventDateTime('2026-02-30T12:00'), 'Time not set');
});

test('input conversion, display, and instant resolution do not depend on the viewer timezone', () => {
  const moduleUrl = new URL('../src/lib/eventDateTime.ts', import.meta.url).href;
  const source = `import { eventDateTimeToInstant, formatEventDateTime, toEventDateTimeInputValue } from ${JSON.stringify(moduleUrl)};
    process.stdout.write(JSON.stringify({
      instant: eventDateTimeToInstant('2026-07-14T18:00').toISOString(),
      display: formatEventDateTime('2026-07-14T18:00', {hour:'numeric',minute:'2-digit'}),
      input: toEventDateTimeInputValue('2026-07-14T22:00:00Z'),
    }));`;
  for (const timezone of ['America/Los_Angeles', 'Asia/Tokyo', 'UTC']) {
    const result = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', source], {
      env: { ...process.env, TZ: timezone }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { instant: '2026-07-14T22:00:00.000Z', display: '6:00 PM', input: '2026-07-14T18:00' });
  }
});
