import { PurchaseBatch, JournalEntry, UserRole } from '../types/domain';
import { createBalancedJournalEntry } from './accountingEngine';

export interface PurchaseAmendmentInput {
  receiptId: string;
  ingredientId: string;
  originalQty: number;
  remainingQty: number;
  originalTotalPaise: number;
  correctedTotalPaise: number;
  reason: string;
}

export interface PurchaseAmendmentResult {
  id: string;
  receiptId: string;
  branchId: string;
  ingredientId: string;
  originalQty: number;
  remainingQty: number;
  consumedQty: number;
  originalTotalPaise: number;
  correctedTotalPaise: number;
  originalUnitCostPaise: number;
  correctedUnitCostPaise: number;
  inventoryReductionPaise: number;
  consumedCostReductionPaise: number;
  totalAdjustmentPaise: number;
  reason: string;
  ownerUid: string;
  timestamp: string;
  updatedBatch: PurchaseBatch;
  journal: JournalEntry;
}

export function planPurchaseAmendment(params: {
  id: string;
  batch: PurchaseBatch;
  input: PurchaseAmendmentInput;
  actor: { uid: string; role: UserRole; branchId: string };
  now: string;
}): PurchaseAmendmentResult {
  const { id, batch, input, actor, now } = params;
  if (!['OWNER', 'BRANCH_MANAGER'].includes(actor.role) || actor.branchId !== batch.branchId || batch.branchId === 'ALL') {
    throw Error('Authorized owner or manager role and matching branch required for purchase amendments.');
  }
  if (!input.reason || input.reason.trim().length < 3) {
    throw Error('Detailed amendment reason is required.');
  }
  if (!Number.isSafeInteger(input.correctedTotalPaise) || input.correctedTotalPaise <= 0) {
    throw Error('Valid positive whole-paise corrected total amount required.');
  }
  if (input.originalTotalPaise <= input.correctedTotalPaise) {
    throw Error('Purchase amendment currently supports downward price corrections (reductions).');
  }

  // Price-only correction. Reject stale or inconsistent lot data instead of clamping.
  const originalQty = batch.initialQty;
  const remainingQty = batch.remainingQty;
  if (!input.receiptId || input.ingredientId !== batch.ingredientId ||
      input.originalQty !== originalQty || input.remainingQty !== remainingQty ||
      !Number.isFinite(originalQty) || originalQty <= 0 ||
      !Number.isFinite(remainingQty) || remainingQty < 0 || remainingQty > originalQty ||
      !Number.isFinite(batch.unitCostPaise) || batch.unitCostPaise < 0 ||
      !Number.isSafeInteger(input.originalTotalPaise) ||
      batch.originalInvoiceTotalPaise !== input.originalTotalPaise ||
      batch.remainingInvoiceValuePaise === undefined ||
      !Number.isSafeInteger(batch.remainingInvoiceValuePaise) ||
      batch.remainingInvoiceValuePaise < 0 ||
      batch.remainingInvoiceValuePaise > input.originalTotalPaise ||
      (remainingQty === 0 && batch.remainingInvoiceValuePaise !== 0)) {
    throw Error('Invalid or stale purchase lot valuation.');
  }
  const consumedQty = Number((originalQty - remainingQty).toFixed(6));
  const originalUnitCostPaise = batch.unitCostPaise;
  const correctedUnitCostPaise = Math.round((input.correctedTotalPaise / originalQty) * 10000) / 10000;
  if (correctedUnitCostPaise > originalUnitCostPaise) {
    throw Error('Corrected unit rate cannot exceed original unit rate.');
  }
  // Allocate the exact invoice delta; derive the consumed amount as the residual.
  const correctedRemainingInvoiceValue = Math.round(input.correctedTotalPaise * (remainingQty / originalQty));
  const totalAdjustmentPaise = input.originalTotalPaise - input.correctedTotalPaise;
  const inventoryReductionPaise = batch.remainingInvoiceValuePaise - correctedRemainingInvoiceValue;
  const consumedCostReductionPaise = totalAdjustmentPaise - inventoryReductionPaise;
  if (inventoryReductionPaise < 0 || consumedCostReductionPaise < 0) {
    throw Error('Existing valuation needs independent reconciliation.');
  }

  const updatedBatch: PurchaseBatch = {
    ...batch,
    unitCostPaise: correctedUnitCostPaise,
    unitCostMicroPaise: Math.round(correctedUnitCostPaise * 10000),
    originalInvoiceTotalPaise: input.correctedTotalPaise,
    remainingInvoiceValuePaise: correctedRemainingInvoiceValue,
  };

  // Candidate journal only: caller must verify unpaid supplier settlement and that
  // consumed stock was posted to FIFO COGS (not waste or production), before persistence.
  const journalLines = [
    { accountCode: '2200', accountName: 'Accounts Payable (Suppliers)', debitPaise: totalAdjustmentPaise, creditPaise: 0 },
    ...(inventoryReductionPaise > 0 ? [{ accountCode: '1200', accountName: 'Inventory (FIFO Stock)', debitPaise: 0, creditPaise: inventoryReductionPaise }] : []),
    ...(consumedCostReductionPaise > 0 ? [{ accountCode: '5000', accountName: 'Cost of Goods Sold (FIFO)', debitPaise: 0, creditPaise: consumedCostReductionPaise }] : []),
  ];

  const journal = createBalancedJournalEntry({
    id: 'je_amend_' + id,
    branchId: batch.branchId,
    referenceId: id,
    narration: `Purchase price amendment for ingredient ${input.ingredientId}: ₹${(input.originalTotalPaise / 100).toFixed(2)} -> ₹${(input.correctedTotalPaise / 100).toFixed(2)} (${input.reason})`,
    postedBy: actor.uid,
    lines: journalLines,
  });

  return {
    id,
    receiptId: input.receiptId,
    branchId: batch.branchId,
    ingredientId: input.ingredientId,
    originalQty,
    remainingQty,
    consumedQty,
    originalTotalPaise: input.originalTotalPaise,
    correctedTotalPaise: input.correctedTotalPaise,
    originalUnitCostPaise,
    correctedUnitCostPaise,
    inventoryReductionPaise,
    consumedCostReductionPaise,
    totalAdjustmentPaise,
    reason: input.reason.trim(),
    ownerUid: actor.uid,
    timestamp: now,
    updatedBatch,
    journal: { ...journal, date: now, createdAt: now },
  };
}
