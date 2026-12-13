import type {compareExportFinancialValues} from './intelligenceExportValueReconciliation';
import type {compareRawStockMovements} from './intelligenceExportStockMovement';
import type {compareFinishedStock} from './intelligenceExportFinishedCoverage';
import type {assessAllocationOrder} from './intelligenceExportAllocationOrder';
import type {StockMovement} from '../types/domain';

export function partitionStockMovements(rawLots:{id:string}[],finishedLots:{id:string}[],movements:StockMovement[]){
 const rawIds=new Set(rawLots.map(l=>l.id)),finishedIds=new Set(finishedLots.map(l=>l.id));
 if(rawIds.size!==rawLots.length||finishedIds.size!==finishedLots.length||[...rawIds].some(id=>finishedIds.has(id)))throw Error('Ambiguous stock lot identity.');
 if(new Set(movements.map(m=>m.id)).size!==movements.length||new Set(movements.map(m=>m.idempotencyKey)).size!==movements.length||movements.some(m=>!m.id||!m.idempotencyKey||m.branchId!=='branch_valayapatty'))throw Error('Invalid or duplicate stock movement evidence.');
 const raw:StockMovement[]=[],finished:StockMovement[]=[];
 let unclassifiedCount=0;
 for(const m of movements){
  if(m.batchId&&rawIds.has(m.batchId))raw.push(m);
  else if(m.batchId&&finishedIds.has(m.batchId))finished.push(m);
  else unclassifiedCount++;
 }
 return {raw,finished,unclassifiedCount};
}

export function summarizeExportReadiness(input:{
 day:string;
 financial:ReturnType<typeof compareExportFinancialValues>;
 raw:ReturnType<typeof compareRawStockMovements>;
 finished:ReturnType<typeof compareFinishedStock>;
 unclassifiedMovementCount:number;
 allocation?:ReturnType<typeof assessAllocationOrder>;
}){
 const {financial,raw,finished,day,unclassifiedMovementCount,allocation}=input;
 if(raw.day!==day||finished.day!==day||!Number.isSafeInteger(unclassifiedMovementCount)||unclassifiedMovementCount<0||[financial,raw,finished].some(r=>r.outletId!=='valayapatty-namakkal'))throw Error('Inconsistent candidate readiness scope.');
 const sharedOnly=Object.values(financial.datasets).some(d=>d.sharedOnlyCount>0);
 const discrepancies=financial.hasLegacyOnlyRecords||sharedOnly||financial.hasValueDiscrepancies||raw.hasDiscrepancies||finished.hasDiscrepancies||unclassifiedMovementCount>0;
 const hasEvidence=financial.hasAnyRecords||raw.lotCount>0||finished.lotCount>0;
 const blockers:string[]=[];
 if(!hasEvidence)blockers.push('NO_BUSINESS_EVIDENCE');
 if(discrepancies)blockers.push('CANDIDATE_DISCREPANCIES');
 if(raw.chronologyRequiresEvidence)blockers.push('AMBIGUOUS_MOVEMENT_ORDER');
 if(allocation?.hasPotentialMismatches)blockers.push('POTENTIAL_FIFO_FEFO_ALLOCATION_MISMATCH');
 if(allocation&&(allocation.raw.ambiguousGroupCount>0||allocation.finished.ambiguousGroupCount>0))blockers.push('ALLOCATION_GROUP_ORDER_AMBIGUOUS');
 if(!allocation)blockers.push('ALLOCATION_DIAGNOSTIC_NOT_RUN');
 blockers.push('PRODUCTION_SOURCE_COMPLETENESS_UNVERIFIED','FULL_VALUE_RECONCILIATION_UNVERIFIED','FIFO_FEFO_ORDER_UNVERIFIED','LIVE_EXPORT_ACCEPTANCE_PENDING');
 return {status:'candidate_readiness_only' as const,outletId:'valayapatty-namakkal',day,hasEvidence,hasDiscrepancies:discrepancies,unclassifiedMovementCount,financial,raw,finished,allocation:allocation??null,blockers,authoritative:false as const,productionExportAllowed:false as const};
}
