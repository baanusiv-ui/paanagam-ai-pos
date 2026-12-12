import type {JournalEntry,ProductionBatch,StockMovement} from '../types/domain';
import {verifyFinishedStock,type ValuedFinishedLot} from '../engines/sharedFinishedStock';
import {assertFinishedInventoryDigest,type InventoryBaselineManifest} from './posInventoryBaseline';
import {istDateKey} from '../utils/navigation';
const branch='branch_valayapatty';
const money=(n:number)=>Number.isSafeInteger(n)&&n>=0;
const zoned=(v:string)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));
const distinct=(rows:{id:string}[])=>rows.every(r=>typeof r.id==='string'&&r.id.length>0)&&new Set(rows.map(r=>r.id)).size===rows.length;
export function compareFinishedStock(input:{branchId:string;day:string;manifest:InventoryBaselineManifest|undefined;lots:ValuedFinishedLot[];production:ProductionBatch[];journals:JournalEntry[];movements:StockMovement[]}){
 const {lots,production,journals,movements,manifest,day}=input;
 if(input.branchId!==branch||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day||lots.length>500||production.length>500||journals.length>5000||movements.length>5000)throw Error('Invalid finished stock comparison scope.');
 if(!manifest||manifest.branchId!==branch||manifest.state!=='RECONCILED_READ_ONLY'||manifest.legacyWritesFrozen!==true||!manifest.preparedBy||!manifest.verifiedBy||manifest.preparedBy===manifest.verifiedBy||!manifest.sourceRevision)throw Error('Independent finished stock baseline required.');
 assertFinishedInventoryDigest(manifest,lots);
 if(![lots,production,journals,movements].every(distinct)||new Set(movements.map(m=>m.idempotencyKey)).size!==movements.length||movements.some(m=>!m.idempotencyKey)||[lots,production,journals,movements].some(rows=>rows.some(r=>r.branchId!==branch)))throw Error('Invalid or duplicate finished stock evidence.');
 verifyFinishedStock(lots,production,journals,branch);
 let matchedLotCount=0,mismatchedLotCount=0,uncomparableLotCount=0;
 for(const lot of lots){
  if(!zoned(lot.producedAt)||istDateKey(lot.producedAt)>day)throw Error('Invalid finished stock production date.');
  const related=movements.filter(m=>m.batchId===lot.id);
  if(related.some(m=>m.ingredientId!==lot.productId||!zoned(m.createdAt)||Date.parse(m.createdAt)<Date.parse(lot.producedAt)||istDateKey(m.createdAt)>day||!Number.isSafeInteger(m.qtyDeltaBase)||!money(m.totalCostPaise)))throw Error('Invalid finished stock movement.');
  const origins=related.filter(m=>m.movementType==='PRODUCTION_OUTPUT');
  if(origins.length!==1||origins[0].qtyDeltaBase!==lot.initialQty||origins[0].totalCostPaise!==lot.originalValuePaise||related.some(m=>m.movementType!=='PRODUCTION_OUTPUT'&&(m.movementType!=='POS_CONSUME'||m.qtyDeltaBase>=0))){uncomparableLotCount++;continue;}
  const consumed=related.filter(m=>m.movementType==='POS_CONSUME');
  const quantity=BigInt(lot.initialQty)+consumed.reduce((n,m)=>n+BigInt(m.qtyDeltaBase),0n);
  const value=BigInt(lot.originalValuePaise)+BigInt(lot.packing?.costPaise??0)-consumed.reduce((n,m)=>n+BigInt(m.totalCostPaise),0n);
  if(quantity===BigInt(lot.qtyAvailable)&&value===BigInt(lot.remainingValuePaise))matchedLotCount++;else mismatchedLotCount++;
 }
 const linked=new Set(lots.map(l=>l.productionBatchId));
 const unlinkedProductionCount=production.filter(p=>p.status==='COMPLETED'&&p.targetType==='FINISHED_PRODUCT'&&!linked.has(p.id)).length;
 return {status:'candidate_finished_stock_comparison' as const,outletId:'valayapatty-namakkal',day,lotCount:lots.length,matchedLotCount,mismatchedLotCount,uncomparableLotCount,unlinkedProductionCount,hasDiscrepancies:mismatchedLotCount>0||uncomparableLotCount>0||unlinkedProductionCount>0,sourceCompletenessVerified:false as const,fefoSequenceVerified:false as const,authoritative:false as const};
}
