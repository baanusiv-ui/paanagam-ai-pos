import {describe,it,expect} from 'vitest';
import type {JournalEntry,ProductionBatch,StockMovement} from '../types/domain';
import type {ValuedFinishedLot} from '../engines/sharedFinishedStock';
import {finishedInventoryDigest,type InventoryBaselineManifest} from './posInventoryBaseline';
import {compareFinishedStock} from './intelligenceExportFinishedCoverage';
const branchId='branch_valayapatty',day='2026-12-20',now='2026-12-19T05:00:00Z';
const lot={id:'output-p',branchId,productId:'fixture-product',recipeId:'recipe',batchNumber:'batch',initialQty:10,qtyAvailable:6,unitCostPaise:20,originalValuePaise:200,remainingValuePaise:120,expiryDate:'2026-12-21',productionBatchId:'p',producedAt:now,status:'ACTIVE'} as ValuedFinishedLot;
const production=[{id:'p',branchId,status:'COMPLETED',targetType:'FINISHED_PRODUCT',productId:lot.productId,actualYieldQtyBase:10,expiryDate:lot.expiryDate,semiFinishedRecipeId:lot.recipeId,actualTotalCostPaise:220,wastageCostPaise:20}] as ProductionBatch[];
const journals=[{id:'je_prod_p',branchId,totalDebitPaise:200,totalCreditPaise:200,lines:[{accountCode:'1210',debitPaise:200,creditPaise:0},{accountCode:'1200',debitPaise:0,creditPaise:200}]}] as JournalEntry[];
const movements=[{id:'origin',idempotencyKey:'origin',branchId,batchId:lot.id,ingredientId:lot.productId,movementType:'PRODUCTION_OUTPUT',qtyDeltaBase:10,totalCostPaise:200,createdAt:now},{id:'sale',idempotencyKey:'sale',branchId,batchId:lot.id,ingredientId:lot.productId,movementType:'POS_CONSUME',qtyDeltaBase:-4,totalCostPaise:80,createdAt:now}] as StockMovement[];
function compare(patch:Partial<Parameters<typeof compareFinishedStock>[0]>={}){
 const manifest={branchId,state:'RECONCILED_READ_ONLY',sourceRevision:'fixture',preparedBy:'one',verifiedBy:'two',legacyWritesFrozen:true,finishedDigest:finishedInventoryDigest([lot])} as InventoryBaselineManifest;
 return compareFinishedStock({branchId,day,manifest,lots:[lot],production,journals,movements,...patch});
}
describe('finished goods candidate evidence',()=>{
 it('matches separate finished quantities and value without certifying authority',()=>{
  expect(compare()).toMatchObject({matchedLotCount:1,hasDiscrepancies:false,authoritative:false,fefoSequenceVerified:false});
 });
 it('detects consumption value and quantity mismatches',()=>{
  expect(compare({movements:[movements[0],{...movements[1],totalCostPaise:70}]})).toMatchObject({mismatchedLotCount:1,hasDiscrepancies:true});
  expect(compare({movements:[movements[0],{...movements[1],qtyDeltaBase:-3}]})).toMatchObject({mismatchedLotCount:1});
 });
 it('flags missing origin and unlinked finished production',()=>{
  expect(compare({movements:[movements[1]],production:[...production,{...production[0],id:'other'}]})).toMatchObject({uncomparableLotCount:1,unlinkedProductionCount:1,hasDiscrepancies:true});
 });
 it('rejects duplicate, foreign and altered evidence',()=>{
  expect(()=>compare({movements:[...movements,movements[0]]})).toThrow();
  expect(()=>compare({movements:[{...movements[0],branchId:'foreign'},movements[1]]})).toThrow();
  expect(()=>compare({lots:[{...lot,qtyAvailable:5}]})).toThrow();
  expect(()=>compare({journals:[]})).toThrow();
 });
});
