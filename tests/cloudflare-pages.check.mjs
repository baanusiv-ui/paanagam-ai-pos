import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../deploy/cloudflare/worker.mjs';

const env = {
  POS_PROXY_ENABLED: '1',
  ASSETS: { fetch: async () => new Response('<html>POS</html>', { headers: { 'Content-Type': 'text/html' } }) },
};
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('preview and disabled production binding cannot reach Cloud Run', async () => {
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
    assert.equal(url.href, 'https://paanagampos-1000670241728.asia-southeast1.run.app/api/transactions?branch=b1&branch=b2');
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
