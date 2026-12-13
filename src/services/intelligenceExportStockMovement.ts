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
  let impossibleChronologyLotCount=0,ambiguousChronologyLotCount=0;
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
    // Group simultaneous events: timestamps alone cannot establish their order.
    // A boundary violation at the end of a timestamp group is conclusive;
    // a violation only under some possible intra-group orders is ambiguous.
    const timeline=new Map<number,{positive:bigint;negative:bigint}>();
    for(const m of rows){
      const t=Date.parse(m.createdAt),q=micros(m.qtyDeltaBase);
      const g=timeline.get(t)??{positive:0n,negative:0n};
      if(q>0n)g.positive+=q;else g.negative+=q;
      timeline.set(t,g);
    }
    let balance=opening?initial:0n,impossible=false,ambiguous=false;
    for(const [,g] of [...timeline].sort((a,b)=>a[0]-b[0])){
      const next=balance+g.positive+g.negative;
      if(next<0n||next>initial)impossible=true;
      else if(balance+g.negative<0n||balance+g.positive>initial)ambiguous=true;
      balance=next;
    }
    if(impossible)impossibleChronologyLotCount++;
    else if(ambiguous)ambiguousChronologyLotCount++;
    if(balance===remaining)matchedLotCount++;else mismatchedLotCount++;
  }
  return {status:'candidate_raw_movement_comparison' as const,outletId:'valayapatty-namakkal',day:input.day,lotCount:input.lots.length,matchedLotCount,mismatchedLotCount,uncomparableLotCount,outsideRawLotCount,impossibleChronologyLotCount,ambiguousChronologyLotCount,hasDiscrepancies:mismatchedLotCount>0||uncomparableLotCount>0||outsideRawLotCount>0||impossibleChronologyLotCount>0,chronologyRequiresEvidence:ambiguousChronologyLotCount>0,sourceCompletenessVerified:false as const,movementReconciliationVerified:false as const,fifoSequenceVerified:false as const,authoritative:false as const};
}
