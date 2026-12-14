import type { Ingredient, JournalEntry, PurchaseBatch, Sale, StockMovement } from '../types/domain';
import type { LedgerRefund } from '../engines/sharedLedgerReport';
import type { ValuedFinishedLot } from '../engines/sharedFinishedStock';
import type { InventoryBaselineManifest } from './posInventoryBaseline';
import type { summarizeExportReadiness } from './intelligenceExportReadiness';
import { projectSalesCandidate, projectInventoryCandidate } from './intelligenceExportProjection';
import { parseUnitOfMeasure } from '../engines/unitConversionEngine';
import { istDateKey } from '../utils/navigation';

const BRANCH='branch_valayapatty';
const safeId=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=200&&!s.includes('/');
const add=(a:number,b:number)=>{const n=a+b;if(!Number.isSafeInteger(n))throw Error('Unsafe aggregate integer.');return n;};
const micros=(q:number)=>{const n=Math.round(q*1e6);if(!Number.isFinite(q)||Number(q.toFixed(6))!==q||!Number.isSafeInteger(n))throw Error('Unsafe movement quantity.');return n;};

// Gross demand is based on original posted line quantities, including later
// refunded sales. Refund records in this contract do not identify returned lines.
export function grossProductDemand(sales:Sale[],day:string) {
  const byProduct=new Map<string,number>();
  for(const s of sales){
    if(s.branchId!==BRANCH||!istDateKey(s.createdAt)||s.offlinePendingSync||!['PAID','REFUNDED'].includes(s.paymentStatus))throw Error('Invalid demand source.');
    if(istDateKey(s.createdAt)!==day)continue;
    if(!Array.isArray(s.items)||!s.items.length||s.items.length>500)throw Error('Missing or oversized sale lines.');
    let total=0;
    for(const item of s.items){
      if(!safeId(item.productId)||!Number.isSafeInteger(item.qty)||item.qty<=0||!Number.isSafeInteger(item.lineTotalPaise)||item.lineTotalPaise<0)throw Error('Invalid product demand line.');
      total=add(total,item.lineTotalPaise);
      byProduct.set(item.productId,add(byProduct.get(item.productId)??0,item.qty));
    }
    if(total!==s.totalPaise)throw Error('Sale line totals do not reconcile.');
  }
  return [...byProduct].sort(([a],[b])=>a.localeCompare(b)).map(([productId,grossUnitsSold])=>({productId,grossUnitsSold}));
}

export function dailyMovementTotals(input:{day:string;ingredients:Ingredient[];rawLots:PurchaseBatch[];finishedLots:ValuedFinishedLot[];movements:StockMovement[]}) {
  const raw=new Map(input.rawLots.map(l=>[l.id,l]));
  const finished=new Map(input.finishedLots.map(l=>[l.id,l]));
  const master=new Map(input.ingredients.map(i=>[i.id,i]));
  const seen=new Set<string>(),keys=new Set<string>();
  const rows=new Map<string,{kind:'ingredient'|'finished_product';itemId:string;unit:string;movementType:StockMovement['movementType'];deltaMicros:number}>();
  if(raw.size!==input.rawLots.length||finished.size!==input.finishedLots.length||master.size!==input.ingredients.length||[...raw.keys()].some(id=>finished.has(id)))throw Error('Ambiguous movement identity.');
  for(const m of input.movements){
    if(m.branchId!==BRANCH||!safeId(m.id)||!safeId(m.idempotencyKey)||seen.has(m.id)||keys.has(m.idempotencyKey)||!istDateKey(m.createdAt))throw Error('Invalid movement source.');
    seen.add(m.id);keys.add(m.idempotencyKey);
    const r=m.batchId?raw.get(m.batchId):undefined,f=m.batchId?finished.get(m.batchId):undefined;
    if((!r&&!f)||(r&&(r.branchId!==BRANCH||r.ingredientId!==m.ingredientId))||(f&&(f.branchId!==BRANCH||f.productId!==m.ingredientId)))throw Error('Unclassified movement.');
    const i=r?master.get(r.ingredientId):undefined;
    const unit=f?'nos':i?parseUnitOfMeasure(i.storageUnit||i.unit):null;
    if(!unit||!safeId(m.ingredientId))throw Error('Unknown movement unit.');
    const q=micros(m.qtyDeltaBase);
    if(q===0)throw Error('Invalid movement quantity.');
    if(istDateKey(m.createdAt)!==input.day)continue;
    const kind=f?'finished_product':'ingredient';
    const key=JSON.stringify([kind,m.ingredientId,unit,m.movementType]);
    const row=rows.get(key)??{kind,itemId:m.ingredientId,unit,movementType:m.movementType,deltaMicros:0};
    row.deltaMicros=add(row.deltaMicros,q);rows.set(key,row);
  }
  return [...rows].sort(([a],[b])=>a.localeCompare(b)).map(([,r])=>({kind:r.kind,itemId:r.itemId,unit:r.unit,movementType:r.movementType,quantityDelta:r.deltaMicros/1e6}));
}

type Snapshot={
  branchId:string;day:string;readiness:ReturnType<typeof summarizeExportReadiness>;
  manifest:InventoryBaselineManifest|undefined;ingredients:Ingredient[];rawLots:PurchaseBatch[];
  finishedLots:ValuedFinishedLot[];movements:StockMovement[];sales:Sale[];refunds:LedgerRefund[];journals:JournalEntry[];
};

// Internal emulator rehearsal only. This produces an allowlisted projection of
// existing records, not a grant to publish production or certify coverage.
export function buildReconciledExportSnapshot(input:Snapshot) {
  const {readiness,branchId,day}=input;
  if(branchId!==BRANCH||readiness.outletId!=='valayapatty-namakkal'||readiness.day!==day||!readiness.hasEvidence||readiness.hasDiscrepancies||
    readiness.raw.chronologyRequiresEvidence||!readiness.allocation||readiness.allocation.hasPotentialMismatches||
    readiness.allocation.raw.ambiguousGroupCount>0||readiness.allocation.finished.ambiguousGroupCount>0||readiness.unclassifiedMovementCount!==0)throw Error('Export source reconciliation is incomplete.');
  const sales=projectSalesCandidate({branchId,day,sales:input.sales,refunds:input.refunds,journals:input.journals});
  const inventory=projectInventoryCandidate({branchId,day,manifest:input.manifest,ingredients:input.ingredients,lots:input.rawLots});
  const demand=grossProductDemand(input.sales,day);
  const movements=dailyMovementTotals(input);
  return {
    status:'candidate_snapshot_reconciled' as const,authoritative:false as const,productionExportAllowed:false as const,
    outletId:'valayapatty-namakkal',day,currency:'INR',monetaryUnit:'integer_paise',timezone:'Asia/Kolkata',
    sales:{totals:sales.totals,productDemand:demand,productDemandBasis:'gross_posted_units_before_refunds' as const},
    inventory:{coverage:inventory.coverage,snapshotKind:inventory.snapshotKind,historicalBalanceVerified:false as const,rows:inventory.rows,dailyMovements:movements},
    blockers:[...readiness.blockers]
  };
}
