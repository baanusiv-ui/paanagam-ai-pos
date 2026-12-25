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
  if (!Number.isFinite(input.correctedTotalPaise) || input.correctedTotalPaise < 0) {
    throw Error('Valid non-negative corrected total amount required.');
  }
  if (input.originalTotalPaise <= input.correctedTotalPaise) {
    throw Error('Purchase amendment currently supports downward price corrections (reductions).');
  }

  const originalQty = batch.initialQty;
  const remainingQty = Math.min(originalQty, Math.max(0, batch.remainingQty));
  const consumedQty = Number((originalQty - remainingQty).toFixed(6));

  const originalUnitCostPaise = batch.unitCostPaise;
  const correctedUnitCostPaise = Math.round((input.correctedTotalPaise / originalQty) * 10000) / 10000;
  const unitCostDeltaPaise = originalUnitCostPaise - correctedUnitCostPaise;

  if (unitCostDeltaPaise < 0) {
    throw Error('Corrected unit rate cannot exceed original unit rate in price reduction amendments.');
  }

  const inventoryReductionPaise = Math.round(remainingQty * unitCostDeltaPaise);
  const consumedCostReductionPaise = Math.round(consumedQty * unitCostDeltaPaise);
  const totalAdjustmentPaise = inventoryReductionPaise + consumedCostReductionPaise;

  const correctedRemainingInvoiceValue = Math.max(0, (batch.remainingInvoiceValuePaise ?? (remainingQty * originalUnitCostPaise)) - inventoryReductionPaise);

  const updatedBatch: PurchaseBatch = {
    ...batch,
    unitCostPaise: correctedUnitCostPaise,
    unitCostMicroPaise: Math.round(correctedUnitCostPaise * 10000),
    originalInvoiceTotalPaise: input.correctedTotalPaise,
    remainingInvoiceValuePaise: correctedRemainingInvoiceValue,
  };

  const journalLines = [
    { accountCode: '2200', accountName: 'Accounts Payable (Suppliers)', debitPaise: totalAdjustmentPaise, creditPaise: 0 },
    ...(inventoryReductionPaise > 0 ? [{ accountCode: '1200', accountName: 'Inventory (FIFO Stock)', debitPaise: 0, creditPaise: inventoryReductionPaise }] : []),
    ...(consumedCostReductionPaise > 0 ? [{ accountCode: '5100', accountName: 'Cost of Goods Sold (COGS)', debitPaise: 0, creditPaise: consumedCostReductionPaise }] : []),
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
