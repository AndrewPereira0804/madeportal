import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewSchemaAdditions } from './schema-additions.mjs';

const definition = { type: 'boolean', not_null: true, default: 'false', identity: '', generated: '' };
const addition = { name: 'public.events.is_mandatory', definition, grantsLike: 'public.events.event_tags' };
const peer = { kind: 'column', name: 'public.events.event_tags', definition: { type: 'text[]' } };
const grants = name => ['SELECT', 'INSERT', 'UPDATE'].map(privilege => ({
  kind: 'column_grant', name: `public.events.${name}.authenticated.${privilege}`, definition: 'NO',
}));
const rows = [peer, ...grants('event_tags'), { kind: 'column', name: addition.name, definition }, ...grants('is_mandatory')];

test('only the explicitly reviewed additive column and equivalent grants are excluded from the old fingerprint', () => {
  assert.deepEqual(reviewSchemaAdditions(rows, [addition]), [peer, ...grants('event_tags')]);
  assert.deepEqual(reviewSchemaAdditions(rows), rows);
});

test('missing column, changed default, widened grants and missing grants are rejected', () => {
  assert.throws(() => reviewSchemaAdditions(rows.filter(row => row.name !== addition.name), [addition]), /definition/);
  assert.throws(() => reviewSchemaAdditions(rows.map(row => row.name === addition.name ? { ...row, definition: { ...definition, default: 'true' } } : row), [addition]), /definition/);
  assert.throws(() => reviewSchemaAdditions([...rows, { kind: 'column_grant', name: `${addition.name}.anon.UPDATE`, definition: 'NO' }], [addition]), /grants/);
  assert.throws(() => reviewSchemaAdditions(rows.filter(row => row.name !== `${addition.name}.authenticated.UPDATE`), [addition]), /grants/);
});

test('other schema changes remain subject to the original fingerprint check', () => {
  const unrelated = { kind: 'column', name: 'public.events.unreviewed', definition };
  assert.ok(reviewSchemaAdditions([...rows, unrelated], [addition]).includes(unrelated));
});
