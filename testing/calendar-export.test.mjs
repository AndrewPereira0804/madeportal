import assert from 'node:assert/strict';
import test from 'node:test';
import { createCalendarExport } from '../src/lib/calendarExport.ts';

const now = new Date('2026-12-14T16:00:00Z');
const event = (patch = {}) => ({ id: 'event-123', title: 'Chapter event', start: '2027-01-05T18:00:00', end: '2027-01-05T20:00:00', ...patch });
const calendar = (events, options = {}) => createCalendarExport(events, { now, ...options });
const unfolded = text => text.replace(/\r\n /g, '');

test('calendar timestamps use New York DST offsets independent of the viewer timezone', () => {
  const previousZone = process.env.TZ;
  try {
    for (const zone of ['UTC', 'America/Los_Angeles', 'Asia/Tokyo']) {
      process.env.TZ = zone;
      const winter = calendar([event()]);
      assert.match(winter, /DTSTART:20270105T230000Z\r\nDTEND:20270106T010000Z/);
      const summer = calendar([event({ start:'2027-07-05T18:00:00',end:'2027-07-05T20:00:00' })]);
      assert.match(summer, /DTSTART:20270705T220000Z\r\nDTEND:20270706T000000Z/);
      const fallback = calendar([event({ start:'2027-11-07T01:30:00',end:'2027-11-07T02:30:00' })]);
      assert.match(fallback, /DTSTART:20271107T053000Z\r\nDTEND:20271107T073000Z/);
    }
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});

test('text escaping prevents injected components and preserves descriptions and mandatory attendance', () => {
  const output = unfolded(calendar([event({ title:'Meet, discuss; plan\\review\r\nBEGIN:VEVENT',
    description:'Line one\r\nLine two\rThird\nFourth\u0000', location:'Room A; second floor',is_mandatory:true })]));
  assert.equal(output.split('\r\n').filter(line => line === 'BEGIN:VEVENT').length, 1);
  assert.ok(output.includes('SUMMARY:Meet\\, discuss\\; plan\\\\review\\nBEGIN:VEVENT\r\n'));
  assert.ok(output.includes('DESCRIPTION:Line one\\nLine two\\nThird\\nFourth\\n\\nAttendance: Mandatory.\r\n'));
  assert.ok(output.includes('LOCATION:Room A\\; second floor\r\n'));
  assert.ok(output.includes('X-MADE-MANDATORY:TRUE\r\n'));
  assert.ok(!output.includes('\u0000'));
});

test('long Unicode lines fold to 75 UTF-8 octets without splitting characters', () => {
  const title = '🎉 Café 東京 '.repeat(30);
  const output = calendar([event({ title })]);
  for (const line of output.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75);
  assert.ok(output.includes('\r\n '));
  assert.ok(unfolded(output).includes(`SUMMARY:${title}\r\n`));
  assert.equal(Buffer.from(output).toString('utf8'), output);
  assert.ok(!output.replace(/\r\n/g, '').includes('\n'));
  assert.ok(output.endsWith('END:VCALENDAR\r\n'));
});

test('event UIDs remain stable across exports and duplicate input rows are emitted once', () => {
  const first = calendar([event(),event()]);
  const second = calendar([event({ title:'Renamed event' })],{now:new Date('2026-12-15T16:00:00Z')});
  const uid = text => text.match(/^UID:(.+)$/m)?.[1];
  assert.equal(uid(first),uid(second));
  assert.equal(first.split('BEGIN:VEVENT').length - 1,1);
  assert.match(first,/DTSTAMP:20261214T160000Z/);
  const injectedId = unfolded(calendar([event({id:'x\r\nBEGIN:VEVENT'})]));
  assert.ok(injectedId.includes('UID:x%0D%0ABEGIN%3AVEVENT@made-portal\r\n'));
});

test('empty selections and invalid dates fail explicitly instead of producing a partial export', () => {
  assert.throws(() => calendar([]),/no events to export/);
  for (const patch of [
    {start:'2027-03-14T02:30:00',end:'2027-03-14T04:00:00'},
    {start:'2027-02-30T18:00:00'}, {end:'invalid'}, {end:'2027-01-05T17:00:00'}, {id:''},
  ]) assert.throws(() => calendar([event(patch)]));
});
