import {describe,it,expect} from 'vitest';
import type {StockMovement} from '../types/domain';
import {partitionStockMovements,summarizeExportReadiness} from './intelligenceExportReadiness';
import {compareExportFinancialValues} from './intelligenceExportValueReconciliation';
import {compareRawStockMovements} from './intelligenceExportStockMovement';
import {compareFinishedStock} from './intelligenceExportFinishedCoverage';
import {reconcileInventoryBaseline} from './posInventoryBaseline';
const branchId='branch_valayapatty',day='2026-12-20';
const movement=(id:string,batchId?:string)=>({id,idempotencyKey:id,branchId,batchId} as StockMovement);
const manifest={branchId,state:'RECONCILED_READ_ONLY' as const,sourceRevision:'fixture',preparedBy:'one',verifiedBy:'two',legacyWritesFrozen:true,...reconcileInventoryBaseline(branchId,[],[])};
const empty={legacy:[],shared:[]};
const financial=compareExportFinancialValues(branchId,{sales:empty,refunds:empty,journals:empty});
const raw=compareRawStockMovements({branchId,day,manifest,ingredients:[],lots:[],movements:[]});
const finished=compareFinishedStock({branchId,day,manifest,lots:[],production:[],journals:[],movements:[]});
describe('consolidated export readiness',()=>{
 it('separates raw and finished movements and counts unknown references',()=>{
  const a=movement('a','raw'),b=movement('b','finished'),c=movement('c','missing');
  expect(partitionStockMovements([{id:'raw'}],[{id:'finished'}],[a,b,c])).toEqual({raw:[a],finished:[b],unclassifiedCount:1});
 });
 it('rejects overlapping lot identities and duplicate evidence across stock categories',()=>{
  expect(()=>partitionStockMovements([{id:'same'}],[{id:'same'}],[])).toThrow();
  expect(()=>partitionStockMovements([{id:'raw'}],[{id:'finished'}],[movement('a','raw'),movement('a','finished')])).toThrow();
 });
 it('never promotes empty or clean rehearsal evidence',()=>{
  const result=summarizeExportReadiness({day,financial,raw,finished,unclassifiedMovementCount:0});
  expect(result).toMatchObject({hasEvidence:false,hasDiscrepancies:false,authoritative:false,productionExportAllowed:false});
  expect(result.blockers).toContain('NO_BUSINESS_EVIDENCE');
  expect(result.blockers).toContain('FIFO_FEFO_ORDER_UNVERIFIED');
 });
 it('surfaces unclassified movement and ambiguous sequence blockers',()=>{
  const result=summarizeExportReadiness({day,financial,raw:{...raw,chronologyRequiresEvidence:true},finished,unclassifiedMovementCount:1});
  expect(result.hasDiscrepancies).toBe(true);
  expect(result.blockers).toContain('AMBIGUOUS_MOVEMENT_ORDER');
  expect(result.blockers).toContain('CANDIDATE_DISCREPANCIES');
 });
 it('rejects mixed snapshot dates',()=>{
  expect(()=>summarizeExportReadiness({day,financial,raw,finished:{...finished,day:'2026-12-21'},unclassifiedMovementCount:0})).toThrow();
 });
});
