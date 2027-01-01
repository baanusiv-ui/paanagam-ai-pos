import { Ingredient, PurchaseBatch, PhysicalStockCount, StockMovement, JournalEntry } from '../types/domain';
import { consumeIngredientFIFO, isBatchEligibleForConsumption } from './fifoEngine';
import { normalizeUnit } from './unitConversionEngine';
import { buildJournalEntryForWastage } from './accountingEngine';

export interface AuditSnapshotRow { ingredientId: string; name: string; unit: string; systemQty: number; fingerprint: string; }
export interface AuditCountInput { ingredientId: string; countedQty: number; reason: string; }
export interface AuditRow extends AuditSnapshotRow { countedQty: number; variance: number; reason: string; lossPaise: number | null; }
export interface StockAuditSession { id: string; branchId: string; countedBy: string; createdAt: string; notes: string; rows: AuditRow[]; status: 'SUBMITTED' | 'APPROVED' | 'REJECTED'; reviewedBy?: string; reviewNote?: string; }

const eligible = (batches: PurchaseBatch[], branchId: string, ingredientId: string, day: string) => batches.filter(b => b.ingredientId === ingredientId && isBatchEligibleForConsumption(b, branchId, day));
const fingerprint = (rows: PurchaseBatch[]) => JSON.stringify(rows.slice().sort((a,b) => a.id.localeCompare(b.id)).map(b => [b.id,b.remainingQty,b.unitCostPaise,b.remainingInvoiceValuePaise ?? null,b.expiryDate ?? '',b.status ?? 'ACTIVE']));
const round = (n: number) => Number(n.toFixed(6));
const validQty = (n: number) => Number.isFinite(n) && n >= 0 && round(n) === n;
const lotTotal = (lots: PurchaseBatch[]) => round(lots.reduce((s,b) => s+b.remainingQty,0));
export function snapshotStock(ingredients: Ingredient[], batches: PurchaseBatch[], branchId: string, day: string): AuditSnapshotRow[] {
  if (!branchId || branchId === 'ALL') throw Error('Select a specific branch.');
  return ingredients.filter(i => i.active !== false).map(i => {
    const lots = eligible(batches, branchId, i.id, day);
    return { ingredientId: i.id, name: i.name, unit: normalizeUnit(i.storageUnit || i.unit), systemQty: lotTotal(lots), fingerprint: fingerprint(lots) };
  });
}
export function submitStockAudit(params: { id: string; branchId: string; countedBy: string; day: string; createdAt: string; notes: string; snapshot: AuditSnapshotRow[]; counts: AuditCountInput[]; batches: PurchaseBatch[] }): StockAuditSession {
  const { id, branchId, countedBy, day, createdAt, notes, snapshot, counts, batches } = params;
  if (!id || !countedBy || !branchId || branchId === 'ALL' || !counts.length) throw Error('Branch, counter and at least one count are required.');
  if (new Set(counts.map(c=>c.ingredientId)).size !== counts.length) throw Error('Duplicate ingredient.');
  const rows = counts.map(c => {
    const row = snapshot.find(r=>r.ingredientId===c.ingredientId);
    if (!row || !validQty(c.countedQty)) throw Error('Invalid physical count.');
    const lots = eligible(batches,branchId,c.ingredientId,day);
    if (fingerprint(lots) !== row.fingerprint || !validQty(row.systemQty) || row.systemQty !== lotTotal(lots)) throw Error('Stock changed during count. Start a fresh count.');
    const variance = round(c.countedQty-row.systemQty);
    if (variance !== 0 && !c.reason.trim()) throw Error('Every variance requires a reason.');
    const known = lots.every(b=>Number.isFinite(b.unitCostPaise) && b.unitCostPaise>0);
    const allocation = variance < 0 && known ? consumeIngredientFIFO(batches,branchId,c.ingredientId,-variance,id,true,day) : null;
    const lossPaise = variance === 0 ? 0 : allocation && allocation.shortfallQty === 0 ? allocation.totalCostPaise : null;
    return {...row,countedQty:c.countedQty,variance,reason:c.reason.trim(),lossPaise};
  });
  return {id,branchId,countedBy,createdAt,notes:notes.trim(),rows,status:'SUBMITTED'};
}

export function planStockAuditApproval(session: StockAuditSession, batches: PurchaseBatch[], reviewer: string, day: string, now: string): { session: StockAuditSession; batches: PurchaseBatch[]; counts: PhysicalStockCount[]; movements: StockMovement[]; journals: JournalEntry[] } {
  if (session.status !== 'SUBMITTED' || !reviewer || reviewer === session.countedBy) throw Error('Independent approval of a submitted session required.');
  if (!session.rows.length || new Set(session.rows.map(r=>r.ingredientId)).size !== session.rows.length) throw Error('Invalid audit rows. Recount.');
  let next = batches.slice();
  const counts: PhysicalStockCount[] = [], movements: StockMovement[] = [], journals: JournalEntry[] = [];
  for (const row of session.rows) {
    const lots = eligible(next,session.branchId,row.ingredientId,day);
    if (fingerprint(lots) !== row.fingerprint || !validQty(row.systemQty) || row.systemQty !== lotTotal(lots)) throw Error('Stock changed after submission. Reject and recount.');
    if (!validQty(row.countedQty) || row.variance !== round(row.countedQty-row.systemQty) || (row.variance !== 0 && (typeof row.reason !== 'string' || !row.reason.trim())) || (row.variance === 0 && row.lossPaise !== 0)) throw Error('Invalid recorded variance. Reject and recount.');
    if (row.variance > 0) throw Error('Surplus needs verified source and valuation before posting. Reject and reconcile.');
    if (row.lossPaise === null) throw Error('Unverified cost: reconcile valuation before approval.');
    const id = session.id + ':' + row.ingredientId;
    let loss = 0;
    if (row.variance < 0) {
      const allocation = consumeIngredientFIFO(next,session.branchId,row.ingredientId,-row.variance,id,true,day);
      if (allocation.shortfallQty !== 0 || allocation.totalCostPaise !== row.lossPaise) throw Error('Stock valuation changed. Recount.');
      next = allocation.updatedBatches;
      loss = allocation.totalCostPaise;
      allocation.allocations.forEach((a,index)=>movements.push({id:id+':'+index,idempotencyKey:'AUDIT_ADJUST:'+id+':'+index,branchId:session.branchId,ingredientId:row.ingredientId,batchId:a.batchId,movementType:'ADJUSTMENT',qtyDeltaBase:-a.qtyUsed,unitCostPaise:a.unitCostPaise,totalCostPaise:a.totalCostPaise,referenceId:id,notes:row.reason,actorUid:reviewer,createdAt:now}));
      const journal = buildJournalEntryForWastage({wastageId:id,branchId:session.branchId,referenceId:id,category:'PHYSICAL_STOCK_SHORTAGE',ingredientName:row.name,lossPaise:loss,postedBy:reviewer});
      if (journal) journals.push(journal);
    }
    counts.push({id,branchId:session.branchId,ingredientId:row.ingredientId,systemQtyBase:row.systemQty,countedQtyBase:row.countedQty,varianceQtyBase:row.variance,varianceCostPaise:loss,countedByUid:session.countedBy,countedAt:session.createdAt});
  }
  return {session:{...session,status:'APPROVED',reviewedBy:reviewer},batches:next,counts,movements,journals};
}
