import type { PurchaseBatch } from '../types/domain';
import { planPurchaseAmendment } from '../engines/purchaseAmendmentEngine';

// Read-only server preflight. All receipt, lot and settlement facts must be loaded
// from the authorized transaction, never accepted from the browser.
// The first posting candidate is deliberately limited to untouched credit lots.
export type AmendmentReceipt = {
  id: string; branchId: string; supplierId: string; payment: string;
  totalPaise: number; netPaise: number; taxPaise: number;
  lines: { ingredientId: string; qty: number; netPaise: number }[];
  batches: { id: string; ingredientId: string }[];
};

export function previewUnconsumedCreditAmendment(params: {
  id: string; receipt: AmendmentReceipt; lot: PurchaseBatch;
  actor: { uid: string; branchId: string; role: string };
  outstandingPaise: number; correctedTotalPaise: number; reason: string; now: string;
}) {
  const { id, receipt, lot, actor, outstandingPaise, correctedTotalPaise, reason, now } = params;
  if (actor.role !== 'OWNER' || !actor.uid || !actor.branchId || actor.branchId === 'ALL' ||
      receipt.branchId !== actor.branchId || lot.branchId !== actor.branchId) {
    throw Error('Verified owner and matching branch required.');
  }
  if (!id || !receipt.id || receipt.payment !== 'CREDIT' ||
      receipt.taxPaise !== 0 || receipt.netPaise !== receipt.totalPaise ||
      !Number.isSafeInteger(outstandingPaise) || outstandingPaise !== receipt.totalPaise) {
    throw Error('Only fully unpaid, untaxed credit purchases are eligible for this candidate.');
  }
  if (receipt.lines.length !== 1 || receipt.batches.length !== 1 ||
      receipt.batches[0].id !== lot.id || receipt.batches[0].ingredientId !== lot.ingredientId ||
      receipt.lines[0].ingredientId !== lot.ingredientId ||
      receipt.lines[0].qty !== lot.initialQty || receipt.lines[0].netPaise !== receipt.totalPaise ||
      lot.supplierId !== receipt.supplierId || lot.sourceType !== 'PURCHASE' ||
      lot.status !== 'ACTIVE' || lot.remainingQty !== lot.initialQty ||
      lot.remainingInvoiceValuePaise !== receipt.totalPaise) {
    throw Error('Receipt/lot mismatch or consumed stock; independent reconciliation required.');
  }
  return planPurchaseAmendment({
    id, batch: lot, actor: { ...actor, role: 'OWNER' }, now,
    input: { receiptId: receipt.id, ingredientId: lot.ingredientId,
      originalQty: lot.initialQty, remainingQty: lot.remainingQty,
      originalTotalPaise: receipt.totalPaise, correctedTotalPaise, reason },
  });
}
