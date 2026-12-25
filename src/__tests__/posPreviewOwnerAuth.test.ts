import { describe, expect, it } from 'vitest';
import {
  createGoogleOwnerHttp,
  ownerOrigins,
  previewOwnerOrigins,
} from '../../supabase-runtime/google-owner-http.mjs';
import {
  createGoogleChallenge,
  publicGoogleChallenge,
} from '../../supabase-runtime/google-proof-exchange.mjs';
import { isPreviewReadOnlyAllowed } from '../../supabase-runtime/cors.mjs';

const PROD_POS = 'https://pos.96degree.co.in';
const PROD_RENDER = 'https://paanagam-pos-supabase-candidate.onrender.com';
const AI_STUDIO_DEV = 'https://ais-dev-pdjbx44yuet7q2ha7drzd6-628429809448.asia-east1.run.app';
const AI_STUDIO_PRE = 'https://ais-pre-pdjbx44yuet7q2ha7drzd6-628429809448.asia-east1.run.app';

function createFixture(previewAuthEnabled: boolean) {
  const issued: Array<{ id: string; browserHash: string }> = [];
  const exchanges: Array<{ id: string; browserSecret: string }> = [];
  const handle = (createGoogleOwnerHttp as any)({
    mode: 'google_only',
    origin: PROD_RENDER,
    previewAuthEnabled,
    createChallenge: (app: string, secret: string, now: number) => createGoogleChallenge(app, secret, now),
    publicChallenge: publicGoogleChallenge,
    now: () => 1700000000,
    store: {
      budget: async () => true,
      issue: async (c: { id: string; browserHash: string }) => {
        issued.push({ id: c.id, browserHash: c.browserHash });
      },
    },
    exchange: async ({ id, browserSecret }: { id: string; browserSecret: string }) => {
      exchanges.push({ id, browserSecret });
      const match = issued.find((c) => c.id === id);
      if (!match) return { ok: false };
      const { createHash } = await import('node:crypto');
      const hash = createHash('sha256').update(browserSecret, 'utf8').digest('hex');
      if (hash !== match.browserHash) return { ok: false };
      return {
        ok: true,
        accessToken: 'a.b.c',
        refreshToken: 'refresh-token-fixture',
      };
    },
  });
  return { handle, issued, exchanges };
}

describe('AI Studio preview Google owner authentication', () => {
  it('keeps ownerOrigins strictly production-only and denies preview origins by default', async () => {
    expect(ownerOrigins).toEqual([PROD_RENDER, PROD_POS]);
    expect(previewOwnerOrigins).toEqual([AI_STUDIO_DEV, AI_STUDIO_PRE]);

    const f = createFixture(false);
    for (const origin of previewOwnerOrigins) {
      const res = await f.handle({
        operation: 'challenge',
        method: 'POST',
        headers: { origin, 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
        body: {},
      });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ORIGIN_DENIED');
    }
  });

  it('uses Partitioned SameSite=None CHIPS cookie bound to exact preview origin when enabled', async () => {
    const f = createFixture(true);
    const chal = await f.handle({
      operation: 'challenge',
      method: 'POST',
      headers: {
        origin: AI_STUDIO_DEV,
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/json',
      },
      body: {},
    });
    expect(chal.status).toBe(200);
    expect(chal.body.ok).toBe(true);
    expect(chal.body.previewReadOnly).toBe(true);
    const setCookie = chal.headers['Set-Cookie'];
    expect(setCookie).toMatch(/^__Host-pos-google-owner-preview=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=300$/);

    const cookiePair = setCookie.split(';')[0];

    // Cross-origin replay from ais-pre MUST fail because secret is hashed with exact origin.
    const replay = await f.handle({
      operation: 'exchange',
      method: 'POST',
      headers: {
        origin: AI_STUDIO_PRE,
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/json',
        cookie: cookiePair,
      },
      body: { id: chal.body.id, credential: 'x.y.z' },
    });
    expect(replay.status).toBe(403);
    expect(replay.body.code).toBe('EXCHANGE_DENIED');

    // Production cookie name cannot satisfy preview exchange.
    const prodCookieReplay = await f.handle({
      operation: 'exchange',
      method: 'POST',
      headers: {
        origin: AI_STUDIO_DEV,
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/json',
        cookie: cookiePair.replace('__Host-pos-google-owner-preview', '__Host-pos-google-owner'),
      },
      body: { id: chal.body.id, credential: 'x.y.z' },
    });
    expect(prodCookieReplay.status).toBe(403);
    expect(prodCookieReplay.body.code).toBe('COOKIE_MISSING');

    // Matching origin succeeds and clears ONLY the preview cookie.
    const ok = await f.handle({
      operation: 'exchange',
      method: 'POST',
      headers: {
        origin: AI_STUDIO_DEV,
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/json',
        cookie: cookiePair,
      },
      body: { id: chal.body.id, credential: 'x.y.z' },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.ok).toBe(true);
    expect(ok.body.previewReadOnly).toBe(true);
    expect(ok.headers['Set-Cookie']).toMatch(/^__Host-pos-google-owner-preview=; .*Max-Age=0$/);
  });

  it('preserves strict same-origin SameSite=Strict enforcement for production origins', async () => {
    const f = createFixture(true);
    const crossSiteProd = await f.handle({
      operation: 'challenge',
      method: 'POST',
      headers: {
        origin: PROD_POS,
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/json',
      },
      body: {},
    });
    expect(crossSiteProd.status).toBe(403);
    expect(crossSiteProd.body.code).toBe('SITE_DENIED');

    const sameOriginProd = await f.handle({
      operation: 'challenge',
      method: 'POST',
      headers: {
        origin: PROD_POS,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
      body: {},
    });
    expect(sameOriginProd.status).toBe(200);
    expect(sameOriginProd.body.previewReadOnly).toBeUndefined();
    expect(sameOriginProd.headers['Set-Cookie']).toMatch(/^__Host-pos-google-owner=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=300$/);
  });

  it('enforces read-only access for AI Studio preview origins', () => {
    // Allowed read-only endpoints
    expect(isPreviewReadOnlyAllowed('GET', '/config', undefined)).toBe(true);
    expect(isPreviewReadOnlyAllowed('GET', '/release', undefined)).toBe(true);
    expect(isPreviewReadOnlyAllowed('GET', '/session', undefined)).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/google-owner/challenge', {})).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/google-owner/exchange', {})).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/finance', { op: 'list' })).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/cashier', { op: 'stock' })).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'catalogue' })).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'recipeCosting' })).toBe(true);

    // Denied writes, billing, posting, and staff/WhatsApp actions
    expect(isPreviewReadOnlyAllowed('POST', '/finance', { op: 'create' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/finance', { op: 'reverse' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/cashier', { op: 'checkout' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/cashier', { op: 'inventoryImport' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'inventoryImport' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'editCatalogue' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'saveMenuDisplay' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'sendDemoReceipt' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'staff' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'purchase' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'purchaseAmendmentPreview' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'purchaseAmendmentSave' })).toBe(false);
  });
});
