import { pathToFileURL } from 'node:url';
import { loadEnv } from 'vite';

export const requiredContract = 'portal-v1.2';

// These are the same production-mode Vite variables used by the deployed client.
// No service-role key, database password, or migration writes belong in a build.
export function deploymentConfig(env) {
  let url;
  try { url = new URL(env.VITE_SUPABASE_URL); } catch { /* handled below */ }
  const local = url?.hostname === '127.0.0.1' && url.port === '55431';
  if (!url || (!local && url.protocol !== 'https:') ||
      (local && url.protocol !== 'http:') || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/') {
    throw new Error('Set VITE_SUPABASE_URL to the target Supabase project URL.');
  }
  const key = env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY;
  let legacyAnon = false;
  if (key && !key.startsWith('sb_publishable_')) {
    try { legacyAnon = JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role === 'anon'; } catch { /* invalid key */ }
  }
  if (!key || (!key.startsWith('sb_publishable_') && !legacyAnon)) {
    throw new Error('Set VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY to a public publishable/anon key.');
  }
  return { url, key, legacyAnon };
}

export async function checkDeployment(env, request = fetch) {
  const { url, key, legacyAnon } = deploymentConfig(env);
  const headers = { apikey: key };
  if (legacyAnon) headers.Authorization = `Bearer ${key}`;
  let response;
  try {
    response = await request(new URL('/rest/v1/rpc/portal_release_readiness', url), {
      method: 'GET', headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error('Database readiness could not be reached. Deployment blocked; check the target project and retry.');
  }
  if (!response.ok) {
    // Never echo a server response: it may contain credentials or user content.
    throw new Error(`Database readiness returned HTTP ${response.status}. Deployment blocked; apply the readiness migration and check the public API key.`);
  }
  let result;
  try { result = await response.json(); } catch { /* invalid response fails closed */ }
  if (result?.contract !== requiredContract || result.ready !== true ||
      !Array.isArray(result.issues) || result.issues.length !== 0) {
    const issues = Array.isArray(result?.issues)
      ? result.issues.filter(issue => typeof issue === 'string' && /^[a-zA-Z0-9_.:(), -]{1,200}$/.test(issue)).slice(0,60)
      : [];
    throw new Error(`Database is incompatible with ${requiredContract}. Deployment blocked; apply and verify the target's release migrations first.${issues.length ? '\n' + issues.join('\n') : ''}`);
  }
  return `Database ready for ${requiredContract}: ${url.origin}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 2) throw new Error('Usage: node scripts/check-deployment.mjs (production-mode Vite environment).');
    console.log(await checkDeployment(loadEnv('production', process.cwd(), 'VITE_')));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
