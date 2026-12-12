import type {Ingredient,PurchaseBatch,StockMovement} from '../types/domain';
import {assertInventoryBaseline,type InventoryBaselineManifest} from './posInventoryBaseline';
import {istDateKey} from '../utils/navigation';
const branch='branch_valayapatty';
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=200&&!v.includes('/');
function micros(n:number){
  if(!Number.isFinite(n)||Number(n.toFixed(6))!==n||!Number.isSafeInteger(Math.round(n*1e6)))throw Error('Unsafe movement quantity.');
  return BigInt(Math.round(n*1e6));
}
const incoming=new Set(['GRN_IN','PRODUCTION_OUTPUT']);
const outgoing=new Set(['PRODUCTION_CONSUME','PACKING_CONSUME','POS_CONSUME','WASTAGE']);
const zoned=(v:string)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));
export function compareRawStockMovements(input:{branchId:string;day:string;manifest:InventoryBaselineManifest|undefined;ingredients:Ingredient[];lots:PurchaseBatch[];movements:StockMovement[]}){
  if(input.branchId!==branch||!/^\d{4}-\d{2}-\d{2}$/.test(input.day)||!Number.isFinite(Date.parse(input.day))||new Date(input.day+'T00:00:00Z').toISOString().slice(0,10)!==input.day||input.movements.length>5000)throw Error('Invalid stock reconciliation scope.');
  assertInventoryBaseline(input.manifest,branch,input.ingredients,input.lots);
  const byLot=new Map(input.lots.map(l=>[l.id,l]));
  const grouped=new Map<string,StockMovement[]>();
  const ids=new Set<string>(),keys=new Set<string>();
  let outsideRawLotCount=0;
  for(const m of input.movements){
    if(m.branchId!==branch||!id(m.id)||!id(m.idempotencyKey)||ids.has(m.id)||keys.has(m.idempotencyKey)||!id(m.ingredientId)||!zoned(m.createdAt)||istDateKey(m.createdAt)>input.day)throw Error('Invalid or duplicate stock movement.');
    ids.add(m.id);keys.add(m.idempotencyKey);
    const q=micros(m.qtyDeltaBase);
    if(q===0n||(incoming.has(m.movementType)&&q<0n)||(outgoing.has(m.movementType)&&q>0n)||(m.movementType==='POS_REVERSAL'&&q<0n)||(!incoming.has(m.movementType)&&!outgoing.has(m.movementType)&&!['POS_REVERSAL','ADJUSTMENT'].includes(m.movementType)))throw Error('Invalid stock movement direction.');
    const lot=m.batchId?byLot.get(m.batchId):undefined;
    if(!lot){outsideRawLotCount++;continue;}
    if(m.ingredientId!==lot.ingredientId||!zoned(lot.receivedAt)||Date.parse(m.createdAt)<Date.parse(lot.receivedAt))throw Error('Stock movement does not match raw lot.');
    const rows=grouped.get(lot.id)??[];rows.push(m);grouped.set(lot.id,rows);
  }
  let matchedLotCount=0,mismatchedLotCount=0,uncomparableLotCount=0;
  for(const lot of input.lots){
    if(!zoned(lot.receivedAt)||istDateKey(lot.receivedAt)>input.day)throw Error('Invalid raw lot receipt date.');
    const rows=grouped.get(lot.id)??[];
    const receipts=rows.filter(m=>incoming.has(m.movementType));
    const initial=micros(lot.initialQty),remaining=micros(lot.remainingQty);
    // Opening balances need independent baseline evidence; purchase/production
    // lots require exactly one recorded origin matching the original quantity.
    const opening=lot.sourceType==='OPENING';
    const expected=lot.sourceType==='PURCHASE'?'GRN_IN':'PRODUCTION_OUTPUT';
    if((opening&&receipts.length!==0)||(!opening&&(receipts.length!==1||receipts[0].movementType!==expected||micros(receipts[0].qtyDeltaBase)!==initial))){uncomparableLotCount++;continue;}
    const calculated=rows.reduce((n,m)=>n+micros(m.qtyDeltaBase),opening?initial:0n);
    if(calculated===remaining)matchedLotCount++;else mismatchedLotCount++;
  }
  return {status:'candidate_raw_movement_comparison' as const,outletId:'valayapatty-namakkal',day:input.day,lotCount:input.lots.length,matchedLotCount,mismatchedLotCount,uncomparableLotCount,outsideRawLotCount,hasDiscrepancies:mismatchedLotCount>0||uncomparableLotCount>0||outsideRawLotCount>0,sourceCompletenessVerified:false as const,movementReconciliationVerified:false as const,fifoSequenceVerified:false as const,authoritative:false as const};
}
