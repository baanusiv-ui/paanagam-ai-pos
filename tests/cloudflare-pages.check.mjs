import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, cp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../deploy/cloudflare/worker.mjs';
import originGateway from '../deploy/cloudflare/origin-gateway.mjs';

const env = {
  POS_PROXY_ENABLED: '1',
  ASSETS: { fetch: async () => new Response('<html>POS</html>', { headers: { 'Content-Type': 'text/html' } }) },
};
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('preview and disabled production binding cannot reach the POS origin', async () => {
  globalThis.fetch = async () => assert.fail('unexpected upstream access');
  for (const [url, bindings] of [
    ['https://preview.paanagam-pos.pages.dev/api/transactions', env],
    ['https://pos.96degree.co.in/api/transactions', {}],
  ]) {
    const response = await worker.fetch(new Request(url), bindings);
    assert.equal(response.status, 503);
    assert.match(response.headers.get('Cache-Control'), /no-store/);
  }
});

test('production proxy preserves request semantics and denies caching', async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(url.href, 'https://paanagam-pos-supabase-candidate.onrender.com/api/transactions?branch=b1&branch=b2');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.get('authorization'), 'Bearer synthetic');
    assert.equal(options.headers.get('x-idempotency-key'), 'synthetic-id');
    assert.equal(options.headers.get('x-forwarded-host'), 'pos.96degree.co.in');
    assert.equal(options.headers.get('x-forwarded-for'), null);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.cache, 'no-store');
    assert.equal(await new Response(options.body).text(), '{"test":true}');
    return Response.json({ duplicate: true }, { status: 409, headers: { 'Cache-Control': 'public, max-age=600' } });
  };
  const response = await worker.fetch(new Request('https://pos.96degree.co.in/api/transactions?branch=b1&branch=b2', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer synthetic',
      'Content-Type': 'application/json',
      'X-Idempotency-Key': 'synthetic-id',
      'X-Forwarded-Host': 'spoof.invalid',
      'X-Forwarded-For': '192.0.2.1',
    },
    body: '{"test":true}',
  }), env);
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { duplicate: true });
  for (const header of ['Cache-Control', 'CDN-Cache-Control', 'Cloudflare-CDN-Cache-Control']) {
    assert.match(response.headers.get(header), /no-store/);
  }
});

test('preview app shell has security headers and must revalidate', async () => {
  const response = await worker.fetch(new Request('https://branch.paanagam-pos.pages.dev/billing'), env);
  assert.match(response.headers.get('Content-Security-Policy'), /connect-src 'self'/);
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(response.headers.get('Cache-Control'), 'no-cache');
});

test('Meta webhook GET forwards challenge unchanged and never caches', async () => {
  const query = '?hub.mode=subscribe&hub.verify_token=synthetic%2Btoken&hub.challenge=123456';
  globalThis.fetch = async (url, options) => {
    assert.equal(url.pathname, '/api/webhooks/whatsapp');
    assert.equal(url.search, query);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    return new Response('123456', { status: 200 });
  };
  const res = await worker.fetch(new Request('https://pos.96degree.co.in/api/webhooks/whatsapp' + query), env);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '123456');
  assert.match(res.headers.get('cache-control'), /no-store/);
});

test('Meta webhook POST preserves raw bytes, signature and rejection', async () => {
  const payload = new TextEncoder().encode('{ "entry": [], "object": "whatsapp_business_account" }\n');
  const signature = 'sha256=' + 'a'.repeat(64);
  globalThis.fetch = async (url, options) => {
    assert.equal(url.pathname, '/api/webhooks/whatsapp');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.get('x-hub-signature-256'), signature);
    assert.deepEqual(new Uint8Array(await new Response(options.body).arrayBuffer()), payload);
    return Response.json({ error: 'Invalid signature' }, { status: 401 });
  };
  const res = await worker.fetch(new Request('https://pos.96degree.co.in/api/webhooks/whatsapp', {
    method: 'POST', headers: {'x-hub-signature-256': signature, 'content-type': 'application/json'}, body: payload,
  }), env);
  assert.equal(res.status, 401);
  assert.match(res.headers.get('cache-control'), /no-store/);
});

test('upstream redirects are not automatically followed and status is preserved', async () => {
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(options.redirect, 'manual');
    return new Response(null, { status: 307, headers: { location: '/api/auth/session' } });
  };
  const res = await worker.fetch(new Request('https://pos.96degree.co.in/api/health'), env);
  assert.equal(calls, 1);
  assert.equal(res.status, 307);
  assert.equal(res.headers.get('location'), '/api/auth/session');
  assert.match(res.headers.get('cache-control'), /no-store/);
});

test('origin gateway rejects unrelated hosts and redirects HTTP without contacting upstream', async () => {
  globalThis.fetch = async () => assert.fail('unexpected upstream access');
  const invalid = await originGateway.fetch(new Request('https://other.invalid/api/health'));
  assert.equal(invalid.status, 404);
  const redirect = await originGateway.fetch(new Request('http://pos.96degree.co.in/api/health?x=1'));
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), 'https://pos.96degree.co.in/api/health?x=1');
});

test('origin gateway preserves signed bytes and authorization, strips spoofed headers and disables cache', async () => {
  const raw = '{ "entry": [] }\n';
  const signature = 'sha256=' + 'a'.repeat(64);
  globalThis.fetch = async (url, options) => {
    assert.equal(url.href, 'https://paanagam-pos-supabase-candidate.onrender.com/api/webhooks/whatsapp?x=1&x=2');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.get('x-hub-signature-256'), signature);
    assert.equal(options.headers.get('authorization'), 'Bearer synthetic');
    assert.equal(options.headers.get('x-forwarded-host'), 'pos.96degree.co.in');
    assert.equal(options.headers.get('x-forwarded-proto'), 'https');
    for (const k of ['connection','x-hop','forwarded','x-forwarded-for']) assert.equal(options.headers.get(k), null);
    assert.equal(await new Response(options.body).text(), raw);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.cache, 'no-store');
    return new Response('rejected', { status: 401, headers: { 'Cache-Control': 'public', Connection: 'x-hop', 'x-hop': 'remove' } });
  };
  const res = await originGateway.fetch(new Request('https://pos.96degree.co.in/api/webhooks/whatsapp?x=1&x=2', {
    method: 'POST', body: raw, headers: { 'x-hub-signature-256': signature, Authorization: 'Bearer synthetic', Connection: 'x-hop', 'x-hop': 'remove', Forwarded: 'host=spoof.invalid', 'X-Forwarded-For': '192.0.2.1' }
  }));
  assert.equal(res.status, 401);
  assert.equal(await res.text(), 'rejected');
  assert.equal(res.headers.get('x-hop'), null);
  for (const k of ['cache-control','cdn-cache-control','cloudflare-cdn-cache-control']) assert.match(res.headers.get(k), /no-store/);
});

test('origin gateway preserves verification query and exact challenge', async () => {
  const query = '?hub.mode=subscribe&hub.verify_token=synthetic%2Btoken&hub.challenge=123456';
  globalThis.fetch = async (url, options) => {
    assert.equal(url.pathname, '/api/webhooks/whatsapp');
    assert.equal(url.search, query);
    assert.equal(options.method, 'GET');
    assert.equal(options.body, null);
    return new Response('123456');
  };
  const res = await originGateway.fetch(new Request('https://pos.96degree.co.in/api/webhooks/whatsapp' + query));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '123456');
  assert.match(res.headers.get('cache-control'), /no-store/);
});

test('origin gateway rewrites only origin redirects and handles upstream failure', async () => {
  for (const [location, expected] of [
    ['https://paanagam-pos-supabase-candidate.onrender.com/login?x=1', 'https://pos.96degree.co.in/login?x=1'],
    ['/login', '/login'],
    ['https://example.invalid/login', 'https://example.invalid/login']
  ]) {
    globalThis.fetch = async (_url, options) => {
      assert.equal(options.redirect, 'manual');
      return new Response(null, { status: 307, headers: { Location: location } });
    };
    const res = await originGateway.fetch(new Request('https://pos.96degree.co.in/api/health'));
    assert.equal(res.status, 307);
    assert.equal(res.headers.get('location'), expected);
  }
  globalThis.fetch = async () => { throw new Error('synthetic upstream failure'); };
  const failed = await originGateway.fetch(new Request('https://pos.96degree.co.in/api/health'));
  assert.equal(failed.status, 502);
  assert.match(failed.headers.get('cache-control'), /no-store/);
});

test('production navigation and assets bypass the legacy static shell', async () => {
  const calls = [];
  const bindings = { ...env, ASSETS: { fetch: async () => assert.fail('legacy shell served') } };
  globalThis.fetch = async (url, options) => {
    calls.push(url.href);
    assert.equal(options.redirect, 'manual');
    return new Response('supabase-only', { headers: { 'Content-Type': 'text/html' } });
  };
  for (const path of ['/', '/billing', '/index.html', '/assets/app.js', '/api/candidate/session']) {
    const res = await worker.fetch(new Request('https://pos.96degree.co.in' + path), bindings);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'supabase-only');
  }
  assert.deepEqual(calls, ['/', '/supabase-candidate.html', '/supabase-candidate.html', '/assets/app.js', '/api/candidate/session'].map(p => 'https://paanagam-pos-supabase-candidate.onrender.com' + p));
});

test('unavailable Supabase origin never falls back to Firebase or old assets', async () => {
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls++;
    assert.equal(url.origin, 'https://paanagam-pos-supabase-candidate.onrender.com');
    throw new Error('synthetic unavailable');
  };
  const bindings = { ...env, ASSETS: { fetch: async () => assert.fail('legacy shell served') } };
  assert.equal((await worker.fetch(new Request('https://pos.96degree.co.in/'), bindings)).status, 502);
  assert.equal(calls, 1);
  assert.equal((await worker.fetch(new Request('https://pos.96degree.co.in/'), {...bindings, POS_PROXY_ENABLED:'0'})).status, 503);
  assert.equal(calls, 1);
});

test('Pages packaging produces a self-contained worker that serves Supabase routes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pos-pages-package-'));
  try {
    await mkdir(join(dir, 'dist'));
    await writeFile(join(dir, 'dist/index.html'), '<html>preview</html>');
    await mkdir(join(dir, 'deploy'));
    await cp(fileURLToPath(new URL('../deploy/cloudflare', import.meta.url)), join(dir, 'deploy/cloudflare'), { recursive: true });
    execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/package-cloudflare-pages.mjs', import.meta.url))], { cwd: dir });
    const js = await readFile(join(dir, 'dist/_worker.js'), 'utf8');
    const packaged = (await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))).default;
    globalThis.fetch = async (url) => {
      assert.equal(url.origin, 'https://paanagam-pos-supabase-candidate.onrender.com');
      return new Response('supabase');
    };
    assert.equal(await (await packaged.fetch(new Request('https://pos.96degree.co.in/'), env)).text(), 'supabase');
    assert.equal((await packaged.fetch(new Request('https://preview.paanagam-pos.pages.dev/api/transactions'), env)).status, 503);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
