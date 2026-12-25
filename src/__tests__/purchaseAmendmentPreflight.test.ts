import { describe, it, expect } from 'vitest';
import type { PurchaseBatch } from '../types/domain';
import { previewUnconsumedCreditAmendment, previewUnconsumedPaidRecordingError, previewConsumedPaidRecordingError } from '../services/purchaseAmendmentPreflight';

describe('purchase amendment server preflight candidate', () => {
  const lot: PurchaseBatch = { id:'lot', branchId:'b', supplierId:'s',
    ingredientId:'ing_water', batchCode:'W1', initialQty:20000, remainingQty:20000,
    unitCostPaise:2.5, originalInvoiceTotalPaise:50000, remainingInvoiceValuePaise:50000,
    receivedAt:'2026-12-17T00:00:00Z', sourceType:'PURCHASE', status:'ACTIVE' };
  const receipt = { id:'r', branchId:'b', supplierId:'s', payment:'CREDIT',
    totalPaise:50000, netPaise:50000, taxPaise:0,
    lines:[{ingredientId:'ing_water',qty:20000,netPaise:50000}],
    batches:[{id:'lot',ingredientId:'ing_water'}] };
  const input = { id:'amend', receipt, lot, actor:{uid:'owner',branchId:'b',role:'OWNER'},
    outstandingPaise:50000, correctedTotalPaise:2500, reason:'Correct water can price',
    now:'2026-12-25T00:00:00Z' };
  it('plans exact credit adjustment without mutating the original lot', () => {
    const plan = previewUnconsumedCreditAmendment(input);
    expect(plan.updatedBatch.remainingQty).toBe(20000);
    expect(plan.updatedBatch.remainingInvoiceValuePaise).toBe(2500);
    expect(plan.inventoryReductionPaise).toBe(47500);
    expect(plan.consumedCostReductionPaise).toBe(0);
    expect(plan.journal.totalDebitPaise).toBe(plan.journal.totalCreditPaise);
    expect(lot.remainingInvoiceValuePaise).toBe(50000);
  });
  it('rejects paid, partly settled, taxed, consumed, mismatched and unauthorized purchases', () => {
    for (const patch of [
      {receipt:{...receipt,payment:'CASH'}}, {outstandingPaise:25000},
      {receipt:{...receipt,taxPaise:100}}, {lot:{...lot,remainingQty:19999}},
      {receipt:{...receipt,batches:[{id:'other',ingredientId:'ing_water'}]}},
      {actor:{...input.actor,role:'BRANCH_MANAGER'}}, {actor:{...input.actor,branchId:'other'}}
    ]) expect(() => previewUnconsumedCreditAmendment({...input,...patch})).toThrow();
  });
  it('previews only verified original payment recording errors using the actual payment account', () => {
    for (const payment of ['CASH','UPI','BANK']) {
      const code = payment === 'CASH' ? '1010' : '1030';
      const paid = {...receipt, payment, journal:{referenceId:receipt.id,lines:[
        {accountCode:'1200',debitPaise:50000,creditPaise:0},
        {accountCode:code,debitPaise:0,creditPaise:50000},
      ]}};
      const evidence = {receiptId:receipt.id,branchId:'b',payment,actualPaidPaise:2500,
        reference:'verified-payment-record',verifiedBy:'reviewer',kind:'ORIGINAL_PAYMENT_RECORDING_ERROR' as const};
      const params = {...input,receipt:paid,evidence};
      const plan = previewUnconsumedPaidRecordingError(params);
      expect(plan.journal.lines[0]).toMatchObject({accountCode:code,debitPaise:47500});
      expect(plan.journal.totalDebitPaise).toBe(plan.journal.totalCreditPaise);
      expect(plan.updatedBatch.remainingQty).toBe(20000);
      expect(() => previewUnconsumedPaidRecordingError({...params,evidence:{...evidence,verifiedBy:'owner'}})).toThrow();
      expect(() => previewUnconsumedPaidRecordingError({...params,evidence:{...evidence,actualPaidPaise:50000}})).toThrow();
      expect(() => previewUnconsumedPaidRecordingError({...params,receipt:{...paid,journal:{...paid.journal,referenceId:'other'}}})).toThrow();
    }
  });
});

describe('partially consumed cash water purchase', () => {
 const lot: PurchaseBatch = {id:'lot',branchId:'b',supplierId:'s',ingredientId:'ing_water',batchCode:'W1',initialQty:20000,remainingQty:19950,unitCostPaise:2.5,originalInvoiceTotalPaise:50000,remainingInvoiceValuePaise:49875,receivedAt:'2026-12-25T00:00:00Z',sourceType:'PURCHASE',status:'ACTIVE'};
 const receipt={id:'r',branchId:'b',supplierId:'s',payment:'CASH',totalPaise:50000,netPaise:50000,taxPaise:0,lines:[{ingredientId:'ing_water',qty:20000,netPaise:50000}],batches:[{id:'lot',ingredientId:'ing_water'}],journal:{referenceId:'r',lines:[{accountCode:'1200',debitPaise:50000,creditPaise:0},{accountCode:'1010',debitPaise:0,creditPaise:50000}]}};
 const params={id:'amend',receipt,lot,actor:{uid:'owner',branchId:'b',role:'OWNER'},correctedTotalPaise:2500,reason:'Correct water can price',now:'2026-12-25T00:00:00Z',evidence:{receiptId:'r',branchId:'b',payment:'CASH',actualPaidPaise:2500,reference:'payment-proof',verifiedBy:'reviewer',kind:'ORIGINAL_PAYMENT_RECORDING_ERROR' as const},consumption:{lotId:'lot',quantity:50,postedCostPaise:125,accountCode:'5000' as const,reference:'verified-sale'}};
 it('balances cash, inventory and consumed FIFO cost without mutating the lot',()=>{
  const plan=previewConsumedPaidRecordingError(params);
  expect(plan.updatedBatch.remainingQty).toBe(19950);
  expect(plan.updatedBatch.remainingInvoiceValuePaise).toBe(2494);
  expect(plan.journal.lines).toEqual(expect.arrayContaining([expect.objectContaining({accountCode:'1010',debitPaise:47500}),expect.objectContaining({accountCode:'1200',creditPaise:47381}),expect.objectContaining({accountCode:'5000',creditPaise:119})]));
  expect(plan.journal.totalDebitPaise).toBe(plan.journal.totalCreditPaise);
  expect(lot.remainingInvoiceValuePaise).toBe(49875);
 });
 it('rejects stale consumption, incorrect payment and self-verified evidence',()=>{
  expect(()=>previewConsumedPaidRecordingError({...params,consumption:{...params.consumption,quantity:49}})).toThrow();
  expect(()=>previewConsumedPaidRecordingError({...params,consumption:{...params.consumption,postedCostPaise:124}})).toThrow();
  expect(()=>previewConsumedPaidRecordingError({...params,evidence:{...params.evidence,actualPaidPaise:50000}})).toThrow();
  expect(()=>previewConsumedPaidRecordingError({...params,evidence:{...params.evidence,verifiedBy:'owner'}})).toThrow();
 });
});
