import type { PurchaseBatch } from '../types/domain';
import { planPurchaseAmendment } from '../engines/purchaseAmendmentEngine';
import { createBalancedJournalEntry, DEFAULT_CHART_OF_ACCOUNTS } from '../engines/accountingEngine';

// Read-only server preflight. All receipt, lot and settlement facts must be loaded
// from the authorized transaction, never accepted from the browser.
// The first posting candidate is deliberately limited to untouched credit lots.
export type AmendmentReceipt = {
  id: string; branchId: string; supplierId: string; payment: string;
  totalPaise: number; netPaise: number; taxPaise: number;
  lines: { ingredientId: string; qty: number; netPaise: number }[];
  batches: { id: string; ingredientId: string }[];
  journal?: { referenceId?: string; lines: { accountCode: string; debitPaise: number; creditPaise: number }[] };
};

type PreviewInput = {
  id: string; receipt: AmendmentReceipt; lot: PurchaseBatch;
  actor: { uid: string; branchId: string; role: string };
  correctedTotalPaise: number; reason: string; now: string;
};
function previewVerifiedLot(params: PreviewInput, allowConsumed = false) {
  const { id, receipt, lot, actor, correctedTotalPaise, reason, now } = params;
  if (actor.role !== 'OWNER' || !actor.uid || !actor.branchId || actor.branchId === 'ALL' ||
      receipt.branchId !== actor.branchId || lot.branchId !== actor.branchId) {
    throw Error('Verified owner and matching branch required.');
  }
  if (!id || !receipt.id || receipt.taxPaise !== 0 || receipt.netPaise !== receipt.totalPaise) {
    throw Error('Only untaxed purchases with a reconciled invoice are eligible.');
  }
  if (receipt.lines.length !== 1 || receipt.batches.length !== 1 ||
      receipt.batches[0].id !== lot.id || receipt.batches[0].ingredientId !== lot.ingredientId ||
      receipt.lines[0].ingredientId !== lot.ingredientId ||
      receipt.lines[0].qty !== lot.initialQty || receipt.lines[0].netPaise !== receipt.totalPaise ||
      lot.supplierId !== receipt.supplierId || lot.sourceType !== 'PURCHASE' ||
      lot.status !== 'ACTIVE' || (!allowConsumed && (lot.remainingQty !== lot.initialQty ||
      lot.remainingInvoiceValuePaise !== receipt.totalPaise))) {
    throw Error('Receipt/lot mismatch or consumed stock; independent reconciliation required.');
  }
  return planPurchaseAmendment({
    id, batch: lot, actor: { ...actor, role: 'OWNER' }, now,
    input: { receiptId: receipt.id, ingredientId: lot.ingredientId,
      originalQty: lot.initialQty, remainingQty: lot.remainingQty,
      originalTotalPaise: receipt.totalPaise, correctedTotalPaise, reason },
  });
}

export function previewUnconsumedCreditAmendment(params: PreviewInput & { outstandingPaise: number }) {
  const { receipt, outstandingPaise } = params;
  if (receipt.payment !== 'CREDIT' || !Number.isSafeInteger(outstandingPaise) ||
      outstandingPaise !== receipt.totalPaise) {
    throw Error('Only fully unpaid credit purchases are eligible for this candidate.');
  }
  return previewVerifiedLot(params);
}

// A bookkeeping error is not a supplier refund. Evidence must be independently
// verified and read from the server; the browser must not supply these facts.
// This only prepares a journal candidate, never a cash movement or database write.
export function previewUnconsumedPaidRecordingError(params: PreviewInput & {
  evidence: { receiptId: string; branchId: string; payment: string; actualPaidPaise: number;
    reference: string; verifiedBy: string; kind: 'ORIGINAL_PAYMENT_RECORDING_ERROR' };
}) {
  const { receipt, evidence, actor, correctedTotalPaise } = params;
  const accountCode = receipt.payment === 'CASH' ? '1010' :
    ['UPI','BANK'].includes(receipt.payment) ? '1030' : '';
  if (!accountCode || evidence.kind !== 'ORIGINAL_PAYMENT_RECORDING_ERROR' ||
      evidence.receiptId !== receipt.id || evidence.branchId !== receipt.branchId ||
      evidence.payment !== receipt.payment || evidence.actualPaidPaise !== correctedTotalPaise ||
      !evidence.reference.trim() || !evidence.verifiedBy.trim() || evidence.verifiedBy === actor.uid) {
    throw Error('Independent evidence of the original payment recording error required.');
  }
  const lines = receipt.journal?.lines;
  if (receipt.journal?.referenceId !== receipt.id || !lines || lines.length !== 2 ||
      !lines.some(l => l.accountCode === '1200' && l.debitPaise === receipt.totalPaise && l.creditPaise === 0) ||
      !lines.some(l => l.accountCode === accountCode && l.creditPaise === receipt.totalPaise && l.debitPaise === 0)) {
    throw Error('Original payment journal does not match the purchase.');
  }
  const plan = previewVerifiedLot(params);
  const account = DEFAULT_CHART_OF_ACCOUNTS.find(a => a.code === accountCode);
  if (!account) throw Error('Original payment account is unavailable.');
  const journal = createBalancedJournalEntry({
    id: plan.journal.id, branchId: plan.branchId, referenceId: plan.id,
    narration: 'Original payment recording correction: ' + plan.reason,
    postedBy: actor.uid,
    lines: [
      { accountCode, accountName: account.name, debitPaise: plan.totalAdjustmentPaise, creditPaise: 0 },
      { accountCode: '1200', accountName: 'Inventory (FIFO Stock)', debitPaise: 0, creditPaise: plan.inventoryReductionPaise },
    ],
  });
  return { ...plan, evidenceReference: evidence.reference, verifiedBy: evidence.verifiedBy,
    journal: { ...journal, date: params.now, createdAt: params.now } };
}

// Read-only candidate for partially consumed paid purchases. Evidence must be
// independently loaded and verified by the server; never trust browser input.
export function previewConsumedPaidRecordingError(params: PreviewInput & {
  evidence: { receiptId: string; branchId: string; payment: string; actualPaidPaise: number;
    reference: string; verifiedBy: string; kind: 'ORIGINAL_PAYMENT_RECORDING_ERROR' };
  consumption: { lotId: string; quantity: number; postedCostPaise: number; accountCode: '5000'; reference: string };
}) {
  const {receipt, lot, actor, evidence, consumption, correctedTotalPaise} = params;
  const accountCode = receipt.payment === 'CASH' ? '1010' : ['UPI','BANK'].includes(receipt.payment) ? '1030' : '';
  if (!accountCode || evidence.kind !== 'ORIGINAL_PAYMENT_RECORDING_ERROR' || evidence.receiptId !== receipt.id ||
      evidence.branchId !== receipt.branchId || evidence.payment !== receipt.payment || evidence.actualPaidPaise !== correctedTotalPaise ||
      !evidence.reference.trim() || !evidence.verifiedBy.trim() || evidence.verifiedBy === actor.uid) throw Error('Independent payment evidence required.');
  const lines = receipt.journal?.lines;
  if (receipt.journal?.referenceId !== receipt.id || !lines || lines.length !== 2 ||
      !lines.some(l => l.accountCode === '1200' && l.debitPaise === receipt.totalPaise && l.creditPaise === 0) ||
      !lines.some(l => l.accountCode === accountCode && l.creditPaise === receipt.totalPaise && l.debitPaise === 0)) throw Error('Original payment journal mismatch.');
  const plan = previewVerifiedLot(params, true);
  if (plan.consumedQty <= 0 || consumption.lotId !== lot.id || consumption.quantity !== plan.consumedQty ||
      consumption.accountCode !== '5000' || !consumption.reference.trim() ||
      consumption.postedCostPaise !== receipt.totalPaise - lot.remainingInvoiceValuePaise!) throw Error('Verified FIFO consumption evidence required.');
  const account = DEFAULT_CHART_OF_ACCOUNTS.find(a => a.code === accountCode);
  if (!account) throw Error('Original payment account unavailable.');
  const journal = createBalancedJournalEntry({id:plan.journal.id,branchId:plan.branchId,referenceId:plan.id,
    narration:'Original payment recording correction: '+plan.reason,postedBy:actor.uid,lines:[
      {accountCode,accountName:account.name,debitPaise:plan.totalAdjustmentPaise,creditPaise:0},
      ...(plan.inventoryReductionPaise>0?[{accountCode:'1200',accountName:'Inventory (FIFO Stock)',debitPaise:0,creditPaise:plan.inventoryReductionPaise}]:[]),
      ...(plan.consumedCostReductionPaise>0?[{accountCode:'5000',accountName:'Cost of Goods Sold (FIFO)',debitPaise:0,creditPaise:plan.consumedCostReductionPaise}]:[])
    ]});
  return {...plan,evidenceReference:evidence.reference,verifiedBy:evidence.verifiedBy,consumptionReference:consumption.reference,
    journal:{...journal,date:params.now,createdAt:params.now}};
}
