import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { localClients } from '../local-clients.mjs';
import { checkDeployment } from '../../scripts/check-deployment.mjs';

test('the deployment gate reaches the fully migrated database through the anonymous REST API', async () => {
  const anon = localClients().client();
  assert.match(await checkDeployment({
    VITE_SUPABASE_URL: anon.supabaseUrl,
    VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY: anon.supabaseKey,
  }), /Database ready/);
});

test('readiness rejects missing v1.2 objects and drifted permissions, RLS, defaults and triggers', async t => {
  localClients(); // Refuse hosted/remote databases before any transactional DDL.
  const candidates = process.platform === 'win32' ? [path.join(process.env.LOCALAPPDATA || '', 'Programs/DockerDesktop/resources/bin/docker.exe'),
    'C:/Program Files/Docker/Docker/resources/bin/docker.exe'] : [];
  const docker = candidates.find(candidate => existsSync(candidate)) || 'docker';
  const scenarios = [
    ['missing v1.2 objects', `ALTER TABLE public.events RENAME COLUMN is_mandatory TO hidden_mandatory;
      ALTER TABLE public.budget_cycles RENAME COLUMN year TO hidden_year;
      ALTER TABLE public.member_payment_requests RENAME TO hidden_requests;
      ALTER TABLE public.member_payments RENAME TO hidden_payments;
      ALTER TABLE public.finance_activity RENAME TO hidden_activity;`, 'column:public.events.is_mandatory'],
    ['RLS disabled', 'ALTER TABLE public.member_payments DISABLE ROW LEVEL SECURITY;', 'table-security:public.member_payments'],
    ['missing column grant', 'REVOKE SELECT ON public.events FROM authenticated; REVOKE SELECT (is_mandatory) ON public.events FROM authenticated;', 'column:public.events.is_mandatory'],
    ['anonymous finance access', 'GRANT SELECT ON public.member_payments TO anon;', 'table-security:public.member_payments'],
    ['changed default', 'ALTER TABLE public.events ALTER COLUMN is_mandatory SET DEFAULT true;', 'mandatory-event-default'],
    ['disabled guard', 'ALTER TABLE public.budget_accounts DISABLE TRIGGER guard_budget_account_period;', 'trigger:public.budget_accounts.guard_budget_account_period'],
    ['anonymous payment RPC', 'GRANT EXECUTE ON FUNCTION public.void_member_payment(uuid,text) TO anon;', 'rpc:public.void_member_payment(uuid,text)'],
  ];
  for (const [name, change, expected] of scenarios) await t.test(name, async () => {
    const output = execFileSync(docker,['exec','-i','supabase_db_portal-tests','psql','-X','-qAt','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'], {
      input: `BEGIN; ${change} SET LOCAL ROLE anon; SELECT public.portal_release_readiness(); ROLLBACK;`,
      encoding: 'utf8', windowsHide: true,
    });
    const result = JSON.parse(output.trim());
    assert.equal(result.ready, false);
    assert.ok(result.issues.includes(expected), JSON.stringify(result));
    await assert.rejects(checkDeployment({ VITE_SUPABASE_URL:'http://127.0.0.1:55431',
      VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY:'sb_publishable_fixture' }, async () => Response.json(result)), /Deployment blocked/);
  });
  const { data, error } = await localClients().client().rpc('portal_release_readiness');
  assert.equal(error, null);
  assert.equal(data.ready, true, 'transactional drift tests must leave the database intact');
});
