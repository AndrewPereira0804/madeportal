import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadEnv } from 'vite';
import { checkDeployment, requiredContract } from '../scripts/check-deployment.mjs';

const env = { VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY: 'sb_publishable_fixture' };
const ready = { contract: requiredContract, ready: true, issues: [] };
const reply = body => async () => Response.json(body);

test('checks the exact frontend project, anonymously and without writes or redirects', async () => {
  assert.match(await checkDeployment(env, async (url, options) => {
    assert.equal(url.href, 'https://example.supabase.co/rest/v1/rpc/portal_release_readiness');
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.apikey, env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(ready);
  }), /Database ready/);
});

test('rejects old schemas, unsupported contracts and malformed success responses', async () => {
  for (const body of [null, [], {}, { ...ready, contract: 'old' }, { ...ready, ready: false },
    { ...ready, issues: ['column:public.events.is_mandatory'] }, { ...ready, issues: null },
    { ...ready, ready: 'true' }]) {
    await assert.rejects(checkDeployment(env, reply(body)), /incompatible/);
  }
  await assert.rejects(checkDeployment(env, async () => new Response('not JSON')), /incompatible/);
});

test('missing RPC, forbidden keys, HTTP failures, timeouts and network errors block deployment', async () => {
  for (const status of [401, 403, 404, 500, 503]) {
    await assert.rejects(checkDeployment(env, async () => new Response('private server details', { status })),
      error => error.message.includes(`HTTP ${status}`) && !error.message.includes('private server details'));
  }
  for (const error of [new Error('secret-bearing network failure'), new DOMException('timeout','TimeoutError')]) {
    await assert.rejects(checkDeployment(env, async () => { throw error; }),
      failure => /Deployment blocked/.test(failure.message) && !failure.message.includes(error.message));
  }
});

test('invalid environment or privileged keys fail before any request', async () => {
  const jwt = role => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.fixture`;
  for (const config of [{}, { ...env, VITE_SUPABASE_URL: 'http://example.supabase.co' },
    { ...env, VITE_SUPABASE_URL: 'https://example.supabase.co/path' },
    { ...env, VITE_SUPABASE_URL: 'https://user:pass@example.supabase.co' },
    { ...env, VITE_SUPABASE_URL: 'https://example.supabase.co?key=private' },
    { ...env, VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY: 'sb_secret_private' },
    { ...env, VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY: jwt('service_role') }]) {
    await assert.rejects(checkDeployment(config, () => { assert.fail('must not make a request'); }));
  }
  await checkDeployment({ ...env, VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY: jwt('anon') }, async (_, options) => {
    assert.equal(options.headers.Authorization, `Bearer ${jwt('anon')}`);
    return Response.json(ready);
  });
});

test('production Vite environment resolves production files with the same precedence as the build', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'portal-deployment-'));
  try {
    writeFileSync(path.join(directory,'.env'), 'VITE_SUPABASE_URL=https://base.supabase.co\n');
    writeFileSync(path.join(directory,'.env.production'), 'VITE_SUPABASE_URL=https://production.supabase.co\n');
    writeFileSync(path.join(directory,'.env.test'), 'VITE_SUPABASE_URL=http://127.0.0.1:55431\n');
    assert.equal(loadEnv('production',directory,'VITE_').VITE_SUPABASE_URL,
      process.env.VITE_SUPABASE_URL || 'https://production.supabase.co');
  } finally { rmSync(directory, { recursive: true }); }
});

test('Vercel cannot build the app without the gate; CI runs gate and database regression tests', () => {
  const pkg = JSON.parse(readFileSync('package.json','utf8'));
  const vercel = JSON.parse(readFileSync('vercel.json','utf8'));
  assert.equal(vercel.buildCommand, 'npm run build:deploy');
  assert.equal(pkg.scripts['build:deploy'], 'npm run check:deployment && npm run build');
  assert.equal(pkg.scripts['check:deployment'], 'node scripts/check-deployment.mjs');
  const workflow = readFileSync('.github/workflows/playwright.yml','utf8');
  assert.match(workflow,/npm run test:deployment/);
  assert.match(workflow,/npm run test:rls/);
});
