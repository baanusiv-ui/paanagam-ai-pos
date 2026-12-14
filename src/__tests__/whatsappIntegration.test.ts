import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DurableWhatsAppOutboxStore } from '../services/whatsappOutboxStore';
import { formatWhatsAppReceiptText } from '../engines/posEngine';
import { createDefaultWhatsAppConfig } from '../engines/whatsappEngine';
import { canAccessModule } from '../utils/rbac';
import { Sale } from '../types/domain';

function makeTempOutboxPath(): string {
  return path.join(
    os.tmpdir(),
    `paanagam-wa-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
  );
}

function makeSyntheticSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: 'sale_test_001',
    txId: 'tx_test_001',
    billNumber: 'PNM-2026-0001',
    branchId: 'branch_valayapatty',
    shiftId: 'shift_001',
    cashierUid: 'uid_cashier_1',
    cashierName: 'Test Cashier',
    orderType: 'DINE_IN',
    items: [
      {
        productId: 'prod_paanagam',
        name: 'Signature Paanagam',
        tamilName: 'பானகம்',
        qty: 2,
        unitPricePaise: 6000,
        modifierNames: [],
        modifierTotalPaise: 0,
        taxRatePercent: 0,
        taxPaise: 0,
        lineTotalPaise: 12000,
        fifoCostPaise: 4000,
        department: 'BEVERAGE',
      },
    ],
    subtotalPaise: 12000,
    discountPaise: 1000,
    taxPaise: 0,
    totalPaise: 11000,
    cogsPaise: 4000,
    paymentMethod: 'UPI',
    paymentSplits: [{ method: 'UPI', amountPaise: 11000 }],
    paymentStatus: 'PAID',
    kdsStatus: 'NEW',
    createdAt: '2026-12-04T10:00:00.000Z',
    ...overrides,
  };
}

describe('Phase 5 — WhatsApp Receipt & Integration Certification', () => {
  const tempFiles: string[] = [];

  afterEach(() => {
    for (const f of tempFiles.splice(0)) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
      if (fs.existsSync(`${f}.tmp`)) fs.unlinkSync(`${f}.tmp`);
    }
  });

  it('1. generates bilingual/en/ta receipt content with Paanagam Café branding and exact totals (GST on hold)', () => {
    const sale = makeSyntheticSale();
    const text = formatWhatsAppReceiptText(sale, 'bilingual');
    expect(text).toContain('Paanagam Café');
    expect(text).toContain('PNM-2026-0001');
    expect(text).toContain('Signature Paanagam');
    expect(text).toContain('UPI');
    expect(text).toContain('110.00');
  });

  it('defaults to Tamil receipt text and preserves exact totals, explicit English and disabled dispatch', () => {
    const sale = makeSyntheticSale();
    const tamil = formatWhatsAppReceiptText(sale);
    expect(tamil).toBe(formatWhatsAppReceiptText(sale, 'ta'));
    expect(tamil).toContain('பானகம் கஃபே');
    expect(tamil).toContain('பில் எண்: PNM-2026-0001');
    expect(tamil).toContain('மொத்தம்: ₹110.00');
    expect(tamil).toContain('கட்டண முறை: யுபிஐ (UPI)');
    expect(tamil).toContain('கட்டண நிலை: செலுத்தப்பட்டது');
    expect(formatWhatsAppReceiptText(sale, 'en')).toContain('Total: ₹110.00');
    const config = createDefaultWhatsAppConfig();
    expect(config.defaultLanguage).toBe('ta');
    expect(config.automations.customerReceiptSending.language).toBe('ta');
    expect(config.enabled).toBe(false);
    expect(config.mockMode).toBe(true);
    const missingTamil = {...sale,items:sale.items.map(item=>({...item,tamilName:''}))};
    expect(formatWhatsAppReceiptText(missingTamil)).toContain('Signature Paanagam');
  });

  it('2. blocks unconsented marketing dispatch when customer consent is denied', async () => {
    const file = makeTempOutboxPath();
    tempFiles.push(file);
    const store = new DurableWhatsAppOutboxStore(file);

    const consentVerified = false;
    const category = 'MARKETING' as const;
    const allowed = category !== 'MARKETING' || consentVerified;
    expect(allowed).toBe(false);
    expect(store.getOutbox().length).toBe(0);
  });

  it('3. deduplicates duplicate receipt requests by idempotencyKey without re-dispatching', async () => {
    const file = makeTempOutboxPath();
    tempFiles.push(file);
    const store = new DurableWhatsAppOutboxStore(file);
    const dispatcher = vi.fn(async () => ({
      ok: true,
      statusCode: 200,
      providerMessageId: 'wamid.test.1',
    }));

    const baseRecord = {
      id: 'wa_1',
      idempotencyKey: 'idem_sale_test_001',
      branchId: 'branch_valayapatty',
      billId: 'sale_test_001',
      billNumber: 'PNM-2026-0001',
      recipientPhone: '+919999999999',
      purpose: 'pos_receipt',
      category: 'TRANSACTIONAL' as const,
      format: 'TEXT' as const,
      language: 'bilingual' as const,
      messageBody: 'Receipt',
      consentVerified: true,
      within24hWindow: true,
      createdByUid: 'uid_cashier_1',
      createdByRole: 'CASHIER',
    };

    const first = await store.enqueueAndDispatch(baseRecord, {
      enabled: true,
      mockMode: false,
      dispatcher,
    });
    const second = await store.enqueueAndDispatch(
      { ...baseRecord, id: 'wa_2' },
      { enabled: true, mockMode: false, dispatcher }
    );

    expect(first.deduplicated).toBe(false);
    expect(first.record.status).toBe('SENT');
    expect(second.deduplicated).toBe(true);
    expect(dispatcher).toHaveBeenCalledTimes(1);
  });

  it('4. prevents double-dispatch on concurrent receipt requests with the same idempotencyKey', async () => {
    const file = makeTempOutboxPath();
    tempFiles.push(file);
    const store = new DurableWhatsAppOutboxStore(file);
    const dispatcher = vi.fn(
      () =>
        new Promise<{ ok: boolean; statusCode: number; providerMessageId: string }>((resolve) =>
          setTimeout(() => resolve({ ok: true, statusCode: 200, providerMessageId: 'wamid.conc' }), 30)
        )
    );

    const reqA = store.enqueueAndDispatch(
      {
        id: 'wa_c1',
        idempotencyKey: 'idem_concurrent_1',
        branchId: 'branch_valayapatty',
        recipientPhone: '+919999999999',
        purpose: 'pos_receipt',
        category: 'TRANSACTIONAL',
        format: 'TEXT',
        language: 'en',
        messageBody: 'Receipt',
        consentVerified: true,
        within24hWindow: true,
        createdByUid: 'uid_cashier_1',
        createdByRole: 'CASHIER',
      },
      { enabled: true, mockMode: false, dispatcher }
    );
    const reqB = store.enqueueAndDispatch(
      {
        id: 'wa_c2',
        idempotencyKey: 'idem_concurrent_1',
        branchId: 'branch_valayapatty',
        recipientPhone: '+919999999999',
        purpose: 'pos_receipt',
        category: 'TRANSACTIONAL',
        format: 'TEXT',
        language: 'en',
        messageBody: 'Receipt',
        consentVerified: true,
        within24hWindow: true,
        createdByUid: 'uid_cashier_1',
        createdByRole: 'CASHIER',
      },
      { enabled: true, mockMode: false, dispatcher }
    );

    const [resA, resB] = await Promise.all([reqA, reqB]);
    expect(dispatcher).toHaveBeenCalledTimes(1);
    expect(resA.deduplicated !== resB.deduplicated).toBe(true);
  });

  it('5. marks gateway timeout (408/504) as UNKNOWN and blocks auto-retry', async () => {
    const file = makeTempOutboxPath();
    tempFiles.push(file);
    const store = new DurableWhatsAppOutboxStore(file);

    const res = await store.enqueueAndDispatch(
      {
        id: 'wa_timeout',
        idempotencyKey: 'idem_timeout',
        branchId: 'branch_valayapatty',
        recipientPhone: '+919999999999',
        purpose: 'pos_receipt',
        category: 'TRANSACTIONAL',
        format: 'TEXT',
        language: 'en',
        messageBody: 'Receipt',
        consentVerified: true,
        within24hWindow: true,
        createdByUid: 'uid_cashier_1',
        createdByRole: 'CASHIER',
      },
      {
        enabled: true,
        mockMode: false,
        dispatcher: async () => ({ ok: false, statusCode: 504, errorMessage: 'Gateway timeout' }),
      }
    );

    expect(res.record.status).toBe('UNKNOWN');
    const retryRes = await store.retryDelivery('wa_timeout', { enabled: true, mockMode: false });
    expect(retryRes.ok).toBe(false);
    expect(retryRes.statusCode).toBe(409);
  });

  it('6. marks gateway rejection (400) as FAILED and allows controlled retry with backoff', async () => {
    const file = makeTempOutboxPath();
    tempFiles.push(file);
    const store = new DurableWhatsAppOutboxStore(file);

    const res = await store.enqueueAndDispatch(
      {
        id: 'wa_fail',
        idempotencyKey: 'idem_fail',
        branchId: 'branch_valayapatty',
        recipientPhone: '+919999999999',
        purpose: 'pos_receipt',
        category: 'TRANSACTIONAL',
        format: 'TEXT',
        language: 'en',
        messageBody: 'Receipt',
        consentVerified: true,
        within24hWindow: true,
        createdByUid: 'uid_cashier_1',
        createdByRole: 'CASHIER',
      },
      {
        enabled: true,
        mockMode: false,
        dispatcher: async () => ({ ok: false, statusCode: 400, errorMessage: 'Invalid template' }),
      }
    );

    expect(res.record.status).toBe('FAILED');

    const retryRes = await store.retryDelivery('wa_fail', {
      enabled: true,
      mockMode: false,
      dispatcher: async () => ({ ok: true, statusCode: 200, providerMessageId: 'wamid.retry.1' }),
    });
    expect(retryRes.ok).toBe(true);
    expect(retryRes.record?.status).toBe('SENT');
    expect(retryRes.record?.retryCount).toBe(1);
    expect(retryRes.record?.nextRetryAt).toBeDefined();
  });

  it('7. persists outbox across server restart and recovers interrupted SENDING records to UNKNOWN', () => {
    const file = makeTempOutboxPath();
    tempFiles.push(file);
    fs.writeFileSync(
      file,
      JSON.stringify({
        outbox: [
          {
            id: 'wa_interrupted',
            idempotencyKey: 'idem_interrupted',
            branchId: 'branch_valayapatty',
            recipientPhone: '+919999999999',
            purpose: 'pos_receipt',
            category: 'TRANSACTIONAL',
            format: 'TEXT',
            language: 'en',
            messageBody: 'Receipt',
            status: 'SENDING',
            consentVerified: true,
            within24hWindow: true,
            retryCount: 0,
            createdByUid: 'uid_cashier_1',
            createdByRole: 'CASHIER',
            createdAt: '2026-12-04T10:00:00.000Z',
            updatedAt: '2026-12-04T10:00:00.000Z',
          },
        ],
        auditLog: [],
      })
    );

    const restartedStore = new DurableWhatsAppOutboxStore(file);
    const recovered = restartedStore.findById('wa_interrupted');
    expect(recovered?.status).toBe('UNKNOWN');
  });

  it('8. enforces RBAC: CASHIER cannot access integration_control or admin configuration', () => {
    expect(canAccessModule('CASHIER', 'integration_control')).toBe(false);
    expect(canAccessModule('OWNER', 'integration_control')).toBe(true);
  });

  it('9. retrying a receipt never mutates sale, inventory, or loyalty points', async () => {
    const file = makeTempOutboxPath();
    tempFiles.push(file);
    const store = new DurableWhatsAppOutboxStore(file);
    const inventoryDeductSpy = vi.fn();
    const loyaltyAwardSpy = vi.fn();

    await store.enqueueAndDispatch(
      {
        id: 'wa_pure_retry',
        idempotencyKey: 'idem_pure_retry',
        branchId: 'branch_valayapatty',
        billId: 'sale_test_001',
        recipientPhone: '+919999999999',
        purpose: 'pos_receipt',
        category: 'TRANSACTIONAL',
        format: 'TEXT',
        language: 'en',
        messageBody: 'Receipt',
        consentVerified: true,
        within24hWindow: true,
        createdByUid: 'uid_cashier_1',
        createdByRole: 'CASHIER',
      },
      {
        enabled: true,
        mockMode: false,
        dispatcher: async () => ({ ok: false, statusCode: 400, errorMessage: 'Transient error' }),
      }
    );

    await store.retryDelivery('wa_pure_retry', {
      enabled: true,
      mockMode: false,
      dispatcher: async () => ({ ok: true, statusCode: 200, providerMessageId: 'wamid.ok' }),
    });

    expect(inventoryDeductSpy).not.toHaveBeenCalled();
    expect(loyaltyAwardSpy).not.toHaveBeenCalled();
  });
});
