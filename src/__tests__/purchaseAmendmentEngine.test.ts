import { describe, it, expect } from 'vitest';
import { planPurchaseAmendment } from '../engines/purchaseAmendmentEngine';
import { PurchaseBatch } from '../types/domain';
import { computeTrialBalance } from '../engines/accountingEngine';

describe('Purchase Price Amendment Engine & Water Correction', () => {
  const batch: PurchaseBatch = {
    id: 'batch_water_1',
    branchId: 'branch_valayapatty',
    ingredientId: 'ing_water',
    supplierId: 'sup_water',
    batchCode: 'W-2026-12',
    initialQty: 20,
    remainingQty: 19.95,
    unitCostPaise: 2500, // ₹25 per litre incorrectly
    originalInvoiceTotalPaise: 50000, // ₹500 incorrectly
    remainingInvoiceValuePaise: 19.95 * 2500,
    receivedAt: '2026-12-20T10:00:00Z',
    status: 'ACTIVE',
    sourceType: 'PURCHASE',
  };

  it('corrects approved water purchase from ₹500 to ₹25 (₹1.25/L) with exact splits', () => {
    const result = planPurchaseAmendment({
      id: 'amend_water_001',
      batch,
      input: {
        receiptId: 'rcpt_water_1',
        ingredientId: 'ing_water',
        originalQty: 20,
        remainingQty: 19.95,
        originalTotalPaise: 50000, // ₹500
        correctedTotalPaise: 2500,  // ₹25
        reason: 'Approved water purchase rate correction from 25/L to 1.25/L',
      },
      actor: { uid: 'owner_1', role: 'OWNER', branchId: 'branch_valayapatty' },
      now: '2026-12-24T12:00:00Z',
    });

    expect(result.correctedUnitCostPaise).toBe(125); // ₹1.25
    expect(result.totalAdjustmentPaise).toBe(47500); // ₹475 reduction
    expect(result.inventoryReductionPaise).toBe(47381); // 19.95 * 23.75 = 473.81
    expect(result.consumedCostReductionPaise).toBe(119); // 0.05 * 23.75 = 1.19
    expect(result.updatedBatch.remainingInvoiceValuePaise).toBe(2494); // 19.95 * 1.25 = 24.9375 -> 2494
    expect(computeTrialBalance([result.journal]).balanced).toBe(true);
    expect(result.journal.totalDebitPaise).toBe(47500);
    expect(result.journal.totalCreditPaise).toBe(47500);
  });

  it('preserves whole-paise valuation and uses the canonical FIFO COGS account', () => {
    const input = { receiptId: 'r', ingredientId: batch.ingredientId,
      originalQty: 20000, remainingQty: 19950, originalTotalPaise: 50000,
      correctedTotalPaise: 2500, reason: 'Correct 20 litre water can' };
    const lot = { ...batch, initialQty: 20000, remainingQty: 19950, unitCostPaise: 2.5 };
    const result = planPurchaseAmendment({ id: 'ml', batch: lot, input,
      actor: { uid: 'owner_1', role: 'OWNER', branchId: lot.branchId }, now: '2026-12-24T12:00:00Z' });
    expect(result.correctedUnitCostPaise).toBe(0.125);
    expect(result.updatedBatch.remainingInvoiceValuePaise).toBe(2494);
    expect(result.inventoryReductionPaise + result.consumedCostReductionPaise).toBe(47500);
    expect(result.journal.lines.some(line => line.accountCode === '5000')).toBe(true);
    expect(result.journal.lines.some(line => line.accountCode === '5100')).toBe(false);
    for (const invalid of [{ remainingQty: 19951 }, { ingredientId: 'wrong' }, { originalTotalPaise: 50001 }, { correctedTotalPaise: 1.5 }]) {
      expect(() => planPurchaseAmendment({ id: 'invalid', batch: lot,
        input: { ...input, ...invalid },
        actor: { uid: 'owner_1', role: 'OWNER', branchId: lot.branchId }, now: '2026-12-24T12:00:00Z' })).toThrow();
    }
  });

  it('blocks unauthorized users and invalid price increases', () => {
    expect(() =>
      planPurchaseAmendment({
        id: 'amend_unauth',
        batch,
        input: {
          receiptId: 'rcpt_water_1',
          ingredientId: 'ing_water',
          originalQty: 20,
          remainingQty: 19.95,
          originalTotalPaise: 2500,
          correctedTotalPaise: 50000, // Increase price
          reason: 'Invalid increase',
        },
        actor: { uid: 'cashier_1', role: 'CASHIER', branchId: 'branch_valayapatty' },
        now: '2026-12-24T12:00:00Z',
      })
    ).toThrow();
  });
});
