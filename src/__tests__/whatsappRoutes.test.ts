import http from 'http';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { app, firestoreOutboxRepo, serverWhatsAppState } from '../../server';

describe('Phase 5B — Express WhatsApp Route Integration Tests', () => {
  let server: http.Server;
  let baseUrl = '';
  let cashierTokenBranchA = '';

  beforeAll(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const authRes = await fetch(`${baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        demoRole: 'CASHIER',
        demoUid: 'uid_route_test_cashier',
        branchId: 'branch_valayapatty',
      }),
    });
    const authData = (await authRes.json()) as { token?: string };
    cashierTokenBranchA = authData.token || '';
    expect(authRes.status).toBe(200);
    expect(cashierTokenBranchA.length).toBeGreaterThan(0);
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('denies an unsigned request and a cashier session at the catalogue import route', async () => {
    const path = baseUrl + '/api/pos/catalogue/recovery-import';
    expect((await fetch(path, {method:'POST'})).status).toBe(401);
    expect((await fetch(path, {
      method:'POST',
      headers:{Authorization:'Bearer '+cashierTokenBranchA},
    })).status).toBe(403);
  });

  it('keeps the signed analytics handshake available but fails closed for unwired exports', async () => {
    const secret = 'synthetic-analytics-test';
    vi.stubEnv('INTELLIGENCE_HMAC_SECRET', secret);
    try {
      const signed = (path: string, nonce = randomUUID()) => {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const scope = 'paanagam-cafe:valayapatty-namakkal', keyId = 'pbos-pos-export-v1';
        const canonical = [timestamp, nonce, keyId, scope, 'GET', path, createHash('sha256').update('').digest('hex')].join('.');
        return { 'x-timestamp': timestamp, 'x-nonce': nonce, 'x-key-id': keyId, 'x-tenant-scope': scope, 'x-signature': createHmac('sha256', secret).update(canonical).digest('hex') };
      };
      const path = '/api/v1/intelligence-export/handshake';
      const headers = signed(path);
      expect((await fetch(baseUrl + path, { headers: { ...headers, 'x-signature': 'invalid' } })).status).toBe(401);
      const handshake = await fetch(baseUrl + path, { headers });
      expect(handshake.status).toBe(200);
      expect(handshake.headers.get('cache-control')).toBe('no-store');
      expect(await handshake.json()).toMatchObject({
        status: 'ok', service: 'paanagam-ai-pos', orgId: 'paanagam-cafe', outletId: 'valayapatty-namakkal',
        timezone: 'Asia/Kolkata', currency: 'INR', monetaryUnit: 'integer_paise', readOnly: true, exportContractVersion: 1,
        authentication: { scheme: 'HMAC-SHA256', keyId: 'pbos-pos-export-v1', timestampToleranceSeconds: 300, replayProtection: 'instance_local' },
        salesExport: { status: 'unavailable', authoritative: false },
        inventoryExport: { status: 'unavailable', authoritative: false },
      });
      expect((await fetch(baseUrl + path, { headers })).status).toBe(401);
      for (const dataset of ['sales', 'inventory']) {
        const route = '/api/v1/intelligence-export/' + dataset;
        const result = await fetch(baseUrl + route, { headers: signed(route) });
        expect(result.status).toBe(503);
        expect(await result.json()).toMatchObject({ status: 'unavailable', dataset });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('exposes incoming orders with the canonical cashier review status and preserves the legacy acknowledgement', async () => {
    const auth = await fetch(baseUrl + '/api/auth/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ demoRole: 'OWNER', demoUid: 'inbound_order_test_owner', branchId: 'branch_valayapatty' }),
    });
    expect(auth.status).toBe(200);
    const { token } = await auth.json() as { token: string };
    const externalOrderId = 'inbox-status-' + Date.now();
    const path = baseUrl + '/api/intelligence/orders/inbound';
    const order = { externalOrderId, customerPhone: 'synthetic-customer', items: [{ productId: 'test-product', qty: 1 }], totalPaise: 1000, branchId: 'branch_valayapatty' };
    const response = await fetch(path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(order),
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ status: 'PENDING_POS_REVIEW' });
    const inbox = await fetch(path, { headers: { Authorization: 'Bearer ' + cashierTokenBranchA } });
    expect(inbox.status).toBe(200);
    const { orders } = await inbox.json() as { orders: Array<{ externalOrderId: string; status: string }> };
    expect(orders.find(o => o.externalOrderId === externalOrderId)).toMatchObject({ status: 'PENDING_REVIEW' });
    expect((await fetch(path)).status).toBe(401);
  });

  it('rejects changes to the deployment-managed WhatsApp sender before applying preferences', async () => {
    const auth = await fetch(baseUrl + '/api/auth/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ demoRole: 'OWNER', demoUid: 'sender_config_test_owner', branchId: 'branch_valayapatty' }),
    });
    expect(auth.status).toBe(200);
    const { token } = await auth.json() as { token: string };
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const path = baseUrl + '/api/integrations/whatsapp/config';
    const before = { displayNumber: serverWhatsAppState.displayNumber, enabled: serverWhatsAppState.enabled, mockMode: serverWhatsAppState.mockMode };
    const result = await fetch(path, {
      method: 'POST', headers, body: JSON.stringify({ displayNumber: '000', enabled: !before.enabled, mockMode: !before.mockMode }),
    });
    expect(result.status).toBe(400);
    expect(serverWhatsAppState).toMatchObject(before);
    expect((await fetch(path, {
      method: 'POST', headers, body: JSON.stringify({ displayNumber: before.displayNumber.replace(/\D/g, '') }),
    })).status).toBe(200);
    expect(serverWhatsAppState.displayNumber).toBe(before.displayNumber);
    expect((await fetch(path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + cashierTokenBranchA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayNumber: before.displayNumber }),
    })).status).toBe(403);
  });

  it('verifies POS Meta permissions for management and denies unauthorized status requests', async () => {
    const auth = await fetch(baseUrl + '/api/auth/session', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ demoRole: 'OWNER', demoUid: 'meta_test_owner', branchId: 'branch_valayapatty' }),
    });
    const { token } = await auth.json() as { token: string };
    expect(auth.status).toBe(200);
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const path = '/api/integrations/whatsapp/status';
    expect((await fetch(baseUrl + path)).status).toBe(401);
    expect((await fetch(baseUrl + path, { headers: { Authorization: 'Bearer ' + cashierTokenBranchA } })).status).toBe(403);
    expect((await fetch(baseUrl + '/api/intelligence/status', { headers })).status).toBe(200);
    expect((await fetch(baseUrl + '/api/intelligence/status', { headers: { Authorization: 'Bearer ' + cashierTokenBranchA } })).status).toBe(403);

    const previous = { mockMode: serverWhatsAppState.mockMode, tokenStatus: serverWhatsAppState.tokenStatus,
      backendReachable: serverWhatsAppState.backendReachable, lastHealthCheckAt: serverWhatsAppState.lastHealthCheckAt };
    serverWhatsAppState.mockMode = false;
    vi.stubEnv('WHATSAPP_ACCESS_TOKEN', 'synthetic-token');
    vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', '1001');
    vi.stubEnv('WHATSAPP_WABA_ID', '1002');
    vi.stubEnv('META_APP_ID', '1003');
    vi.stubEnv('META_APP_SECRET', 'synthetic-secret');
    const real = globalThis.fetch;
    let accepted = true;
    let providerAppId = '1003';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
      const parsed = new URL(String(url));
      if (parsed.hostname !== 'graph.facebook.com') return real(url, options);
      expect(options?.method).toBeUndefined();
      return Response.json(parsed.pathname.endsWith('/debug_token')
        ? { data: { app_id: providerAppId, is_valid: accepted, scopes: ['whatsapp_business_management','whatsapp_business_messaging'] } }
        : { data: [{ id: '1001', display_phone_number: serverWhatsAppState.displayNumber, verified_name: serverWhatsAppState.displayName }] });
    });
    try {
      const reconnect = baseUrl + '/api/integrations/whatsapp/reconnect';
      expect((await fetch(reconnect, { method: 'POST', headers })).status).toBe(200);
      const state = await (await fetch(baseUrl + path, { headers })).json();
      expect(state).toMatchObject({ routingChannel: 'META_CLOUD_API', tokenStatus: 'VALID', readPermissionReady: true });
      providerAppId = '9999';
      expect((await fetch(reconnect, { method: 'POST', headers })).status).toBe(503);
      expect(await (await fetch(baseUrl + path, { headers })).json()).toMatchObject({ sendPermissionReady: false });
      providerAppId = '1003';
      accepted = false;
      expect((await fetch(reconnect, { method: 'POST', headers })).status).toBe(503);
      expect(await (await fetch(baseUrl + path, { headers })).json()).toMatchObject({ sendPermissionReady: false });
    } finally {
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
      Object.assign(serverWhatsAppState, previous);
    }
  });

  it.skipIf(!process.env.FIRESTORE_EMULATOR_HOST).each([['text', 'SENT'], ['template', 'SENT'], ['rejected', 'FAILED'],
    ['server error', 'UNKNOWN'], ['missing message ID', 'UNKNOWN'], ['timeout', 'UNKNOWN'],
    ['pdf document', 'SENT'], ['pdf template', 'SENT'], ['pdf upload failure', 'FAILED']])(
    'dispatches through Meta once for %s and persists %s', async (scenario, status) => {
      const previous = { enabled: serverWhatsAppState.enabled, mockMode: serverWhatsAppState.mockMode };
      Object.assign(serverWhatsAppState, { enabled: true, mockMode: false });
      vi.stubEnv('WHATSAPP_ACCESS_TOKEN', 'synthetic-token');
      vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', '1001');
      vi.stubEnv('WHATSAPP_WABA_ID', '1002');
      vi.stubEnv('WHATSAPP_PDF_RECEIPT_TEMPLATE', 'approved_document_template');
      const pdf = scenario.startsWith('pdf');
      let uploads = 0;
      const repo = firestoreOutboxRepo!;
      const liveFetch = globalThis.fetch;
      let calls = 0;
      const provider = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
        if (new URL(String(url)).hostname !== 'graph.facebook.com') return liveFetch(url, options);
        if (String(url).endsWith('/media')) {
          uploads++;
          expect(options?.body).toBeInstanceOf(FormData);
          const file = (options?.body as FormData).get('file') as File;
          expect(file.type).toBe('application/pdf');
          expect((await file.text()).startsWith('%PDF-')).toBe(true);
          if (scenario === 'pdf upload failure') return Response.json({}, { status: 503 });
          return Response.json({ id: '10000' });
        }
        calls++;
        const body = JSON.parse(String(options?.body));
        expect(body.type).toBe(scenario === 'template' || scenario === 'pdf template' ? 'template' : pdf ? 'document' : 'text');
        if (scenario === 'pdf document') expect(body.document.id).toBe('10000');
        if (scenario === 'pdf template') expect(body.template).toMatchObject({
          name: 'approved_document_template',
          components: [{ type: 'header', parameters: [{ type: 'document', document: { id: '10000' } }] }],
        });
        expect(body.biz_opaque_callback_data).toMatch(/^wa_/);
        if (scenario === 'timeout') throw new Error('synthetic timeout');
        if (scenario === 'rejected') return Response.json({ error: { code: 100 } }, { status: 400 });
        if (scenario === 'server error') return Response.json({ error: { code: 2 } }, { status: 500 });
        if (scenario === 'missing message ID') return Response.json({});
        return Response.json({ messages: [{ id: 'wamid.synthetic' }] });
      });
      let claimed: Awaited<ReturnType<typeof repo.claimCreateOrGet>>['record'] | undefined;
      const claim = vi.spyOn(repo, 'claimCreateOrGet').mockImplementation(async (record, initialStatus) => {
        if (claimed) return { deduplicated: true, record: claimed };
        claimed = { ...record, status: initialStatus, retryCount: 0, createdAt: '', updatedAt: '' };
        return { deduplicated: false, record: claimed };
      });
      const finish = vi.spyOn(repo, 'finishDispatch').mockImplementation(async (_id, patch) => (claimed = { ...claimed!, ...patch }));
      try {
        const body = JSON.stringify({
          recipientPhone: '+919999999999', messageBody: 'Synthetic receipt', consentVerified: true,
          format: pdf ? 'PDF' : scenario === 'template' ? 'TEMPLATE' : 'TEXT',
          within24hWindow: !['template', 'pdf template'].includes(scenario),
          idempotencyKey: 'synthetic-meta-' + scenario,
        });
        const send = () => fetch(baseUrl + '/api/integrations/whatsapp/receipts', {
          method: 'POST', headers: { Authorization: 'Bearer ' + cashierTokenBranchA, 'Content-Type': 'application/json' }, body,
        });
        const result = await send();
        expect(await result.json()).toMatchObject({ message: { status } });
        expect(await (await send()).json()).toMatchObject({ deduplicated: true, message: { status } });
        expect(calls).toBe(scenario === 'pdf upload failure' ? 0 : 1);
        expect(uploads).toBe(pdf ? 1 : 0);
        expect(finish).toHaveBeenCalledTimes(1);
        const get = vi.spyOn(repo, 'getById').mockResolvedValue(claimed!);
        const retryClaim = vi.spyOn(repo, 'claimRetry').mockImplementation(async () => ({
          ok: true, statusCode: 200, record: { ...claimed!, status: 'SENDING', retryCount: 1 },
        }));
        try {
          const retry = await fetch(baseUrl + '/api/integrations/whatsapp/retry', {
            method: 'POST', headers: { Authorization: 'Bearer ' + cashierTokenBranchA, 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: claimed!.id }),
          });
          expect(retry.status).toBe(status === 'FAILED' ? 200 : 409);
          expect(retryClaim).toHaveBeenCalledTimes(status === 'FAILED' ? 1 : 0);
          expect(calls).toBe(scenario === 'pdf upload failure' ? 0 : status === 'FAILED' ? 2 : 1);
        } finally {
          retryClaim.mockRestore();
          get.mockRestore();
        }
      } finally {
        claim.mockRestore(); finish.mockRestore(); provider.mockRestore();
        vi.unstubAllEnvs(); Object.assign(serverWhatsAppState, previous);
      }
    });

  it.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('requires a valid webhook signature and reconciles the internal outbox ID', async () => {
    vi.stubEnv('META_APP_SECRET', 'synthetic-webhook-secret');
    vi.stubEnv('WHATSAPP_WABA_ID', '1002');
    vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', '1001');
    const repo = firestoreOutboxRepo!;
    const reconcile = vi.spyOn(repo, 'reconcileProviderStatus').mockResolvedValue(undefined);
    const save = vi.spyOn(repo, 'saveInbound').mockResolvedValue(undefined);
    const id = 'wa_00000000-0000-4000-8000-000000000001';
    const body = JSON.stringify({ entry: [{ id: '1002', changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: '1001' },
      statuses: [{ id: 'wamid.synthetic', status: 'delivered', biz_opaque_callback_data: id }],
      messages: [{ id: 'wamid.inbound', from: '919999999999', type: 'text', timestamp:'1760000000', text: { body: 'Synthetic inbound' } }],
    } }] }] });
    const sign = (value: string) => 'sha256=' + createHmac('sha256', value).update(body).digest('hex');
    const callback = (signature: string) => fetch(baseUrl + '/api/webhooks/whatsapp', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature }, body,
    });
    try {
      expect((await callback(sign('incorrect'))).status).toBe(401);
      expect(reconcile).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect((await callback(sign('synthetic-webhook-secret'))).status).toBe(200);
      expect(reconcile).toHaveBeenCalledWith('wamid.synthetic', 'DELIVERED', id);
      expect(save).toHaveBeenCalledWith(expect.objectContaining({ providerMessageId: 'wamid.inbound', text: 'Synthetic inbound', wabaId:'1002',phoneNumberId:'1001',providerTimestampSeconds:'1760000000' }));
    } finally {
      reconcile.mockRestore();
      save.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('1. rejects unauthenticated requests to /api/integrations/whatsapp/messages with 401', async () => {
    const res = await fetch(`${baseUrl}/api/integrations/whatsapp/messages`);
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('blocks cashier access to global analytics and privileged integration endpoints', async () => {
    const headers = { Authorization: `Bearer ${cashierTokenBranchA}`, 'Content-Type': 'application/json' };
    for (const path of ['/api/intelligence/analysis/all', '/api/intelligence/telemetry/pos_daily_sales_summaries', '/api/intelligence/whatsapp/status/nonexistent']) {
      const res = await fetch(baseUrl + path, { headers });
      expect(res.status).toBe(403);
    }
    for (const path of ['/api/intelligence/telemetry/push', '/api/intelligence/data/snapshot', '/api/intelligence/data/download', '/api/intelligence/orders/inbound', '/api/intelligence/whatsapp-inbound', '/api/intelligence/whatsapp/outbox']) {
      const res = await fetch(baseUrl + path, { method: 'POST', headers, body: '{}' });
      expect(res.status).toBe(403);
    }
  });

  it('2. denies cross-branch access on GET /api/integrations/whatsapp/messages/:id with 403', async () => {
    serverWhatsAppState.outbox.unshift({
      id: 'wa_other_branch',
      idempotencyKey: 'idem_other_branch',
      branchId: 'branch_other',
      recipientPhone: '+919999999999',
      purpose: 'pos_receipt',
      category: 'TRANSACTIONAL',
      format: 'TEXT',
      language: 'en',
      messageBody: 'Receipt',
      status: 'SENT',
      consentVerified: true,
      within24hWindow: true,
      retryCount: 0,
      createdByUid: 'uid_other',
      createdByRole: 'CASHIER',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const res = await fetch(`${baseUrl}/api/integrations/whatsapp/messages/wa_other_branch`, {
      headers: { Authorization: `Bearer ${cashierTokenBranchA}` },
    });
    expect(res.status).toBe(403);
  });

  it('3. blocks retry of UNKNOWN status with 409 on POST /api/integrations/whatsapp/retry', async () => {
    serverWhatsAppState.outbox.unshift({
      id: 'wa_route_unknown',
      idempotencyKey: 'idem_route_unknown',
      branchId: 'branch_valayapatty',
      recipientPhone: '+919999999999',
      purpose: 'pos_receipt',
      category: 'TRANSACTIONAL',
      format: 'TEXT',
      language: 'en',
      messageBody: 'Receipt',
      status: 'UNKNOWN',
      consentVerified: true,
      within24hWindow: true,
      retryCount: 0,
      createdByUid: 'uid_route_test_cashier',
      createdByRole: 'CASHIER',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const res = await fetch(`${baseUrl}/api/integrations/whatsapp/retry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cashierTokenBranchA}`,
      },
      body: JSON.stringify({ id: 'wa_route_unknown' }),
    });
    expect(res.status).toBe(409);
  });

  it('4. retries FAILED status on POST /api/integrations/whatsapp/retry and returns 200', async () => {
    serverWhatsAppState.outbox.unshift({
      id: 'wa_route_failed',
      idempotencyKey: 'idem_route_failed',
      branchId: 'branch_valayapatty',
      recipientPhone: '+919999999999',
      purpose: 'pos_receipt',
      category: 'TRANSACTIONAL',
      format: 'TEXT',
      language: 'en',
      messageBody: 'Receipt',
      status: 'FAILED',
      consentVerified: true,
      within24hWindow: true,
      retryCount: 0,
      createdByUid: 'uid_route_test_cashier',
      createdByRole: 'CASHIER',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const res = await fetch(`${baseUrl}/api/integrations/whatsapp/retry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cashierTokenBranchA}`,
      },
      body: JSON.stringify({ id: 'wa_route_failed' }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok?: boolean; message?: { retryCount?: number } };
    expect(data.ok).toBe(true);
    expect(data.message?.retryCount).toBe(1);
  });
});
