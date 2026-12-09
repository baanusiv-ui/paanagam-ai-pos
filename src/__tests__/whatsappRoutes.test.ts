import http from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, serverWhatsAppState } from '../../server';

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
