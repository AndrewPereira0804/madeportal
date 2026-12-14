import assert from 'node:assert/strict';
import test from 'node:test';
import { applicationContext, ok } from './helpers.mjs';

test('mandatory events preserve event permissions and audience restrictions', async t => {
  const c = await applicationContext();
  const { actors: a, eventPayload, make, deniedChange, deniedInsert, hidden } = c;
  try {
    await t.test('existing callers can omit the flag and receive a non-mandatory event', async () => {
      const row = await make('events', eventPayload('recorder'), a.recorder);
      assert.equal(row.is_mandatory, false);
    });

    await t.test('recorder and the assigned chair can create and change mandatory status', async () => {
      for (const [key, type] of [['recorder', 'house_meeting'], ['chair', 'party']]) {
        const row = await make('events', eventPayload(key, type, { is_mandatory: true }), a[key]);
        assert.equal(row.is_mandatory, true);
        const changed = ok(await a[key].from('events').update({ is_mandatory: false }).eq('id', row.id).select('*'));
        assert.equal(changed.length, 1);
        assert.equal(changed[0].is_mandatory, false);
        assert.equal(changed[0].created_by, row.created_by);
        assert.equal(changed[0].start, row.start);
        assert.equal(changed[0].end, row.end);
      }
    });

    await t.test('ordinary members, inactive accounts, and other chairs cannot change the flag', async () => {
      const row = await make('events', eventPayload('recorder', 'house_meeting', { is_mandatory: false }), a.recorder);
      for (const key of ['member', 'chair', 'pending', 'suspended']) {
        await deniedChange(a[key], 'events', { id: row.id }, { is_mandatory: true });
      }
      for (const key of ['member', 'pending', 'suspended']) {
        await deniedInsert(a[key], 'events', eventPayload(key, 'party', { is_mandatory: true }));
      }
      await deniedInsert(a.chair, 'events', eventPayload('chair', 'house_meeting', { is_mandatory: true }));
    });

    await t.test('mandatory status does not grant alumni or neophytes access to private events', async () => {
      const privateEvent = await make('events', eventPayload('recorder', 'party', { is_mandatory: true }), a.recorder);
      const memberRows = ok(await a.member.from('events').select('id,is_mandatory').eq('id', privateEvent.id));
      assert.deepEqual(memberRows, [{ id: privateEvent.id, is_mandatory: true }]);
      for (const key of ['alumni', 'neophyte', 'anonymous', 'pending', 'suspended']) {
        await hidden(a[key], 'events', { id: privateEvent.id });
      }

      const sharedEvent = await make('events', eventPayload('recorder', 'party', {
        is_mandatory: true, visible_to_alum: true, visible_to_neophyte: true,
      }), a.recorder);
      for (const key of ['alumni', 'neophyte']) {
        const rows = ok(await a[key].from('events').select('id,is_mandatory').eq('id', sharedEvent.id));
        assert.deepEqual(rows, [{ id: sharedEvent.id, is_mandatory: true }]);
      }
    });
  } finally {
    await c.cleanup();
  }
});
