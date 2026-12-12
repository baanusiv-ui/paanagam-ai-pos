import {describe,it,expect} from 'vitest';
import type {PurchaseBatch,StockMovement} from '../types/domain';
import type {ValuedFinishedLot} from '../engines/sharedFinishedStock';
import {consumeIngredientFIFO,getReferenceDateDay,isBatchEligibleForConsumption} from '../engines/fifoEngine';
import {consumeFinishedStock} from '../engines/sharedFinishedStock';
import {assessAllocationOrder} from './intelligenceExportAllocationOrder';
const branchId='branch_valayapatty',day='2026-12-20',now='2026-12-20T04:00:00Z';
const lot=(id:string,receivedAt='2026-12-01T00:00:00Z',expiryDate='2026-12-22'):PurchaseBatch=>({id,branchId,ingredientId:'coffee',supplierId:'supplier',batchCode:id,initialQty:10,remainingQty:10,unitCostPaise:2,originalInvoiceTotalPaise:20,remainingInvoiceValuePaise:20,receivedAt,expiryDate,status:'ACTIVE',sourceType:'OPENING'});
const old=lot('old'),early=lot('early','2026-12-02T00:00:00Z','2026-12-21');
const movement=(id:string,batchId:string,qtyDeltaBase:number,patch:Partial<StockMovement>={}):StockMovement=>({id,idempotencyKey:id,branchId,ingredientId:'coffee',batchId,movementType:'POS_CONSUME',qtyDeltaBase,unitCostPaise:2,totalCostPaise:Math.abs(qtyDeltaBase)*2,referenceId:'fixture',actorUid:'fixture',createdAt:now,...patch});
const audit=(rawLots:PurchaseBatch[],rawMovements:StockMovement[])=>assessAllocationOrder({rawLots,rawMovements,finishedLots:[],finishedMovements:[]});
describe('FIFO / FEFO runtime conservation',()=>{
 it('distinguishes receipt order from expiry order',()=>{
  expect(consumeIngredientFIFO([early,old],branchId,'coffee',4,'fixture',false,day).allocations[0].batchId).toBe('old');
  expect(consumeIngredientFIFO([old,early],branchId,'coffee',4,'fixture',true,day).allocations[0].batchId).toBe('early');
 });
 it('conserves six decimal quantities and final invoice residual',()=>{
  const batch={...old,initialQty:0.000003,remainingQty:0.000003,unitCostPaise:1000000,originalInvoiceTotalPaise:3,remainingInvoiceValuePaise:3};
  const a=consumeIngredientFIFO([batch],branchId,'coffee',0.000002,'fixture',true,day);
  expect(a.updatedBatches[0]).toMatchObject({remainingQty:0.000001,remainingInvoiceValuePaise:1});
  const b=consumeIngredientFIFO(a.updatedBatches,branchId,'coffee',0.000001,'fixture',true,day);
  expect(b.updatedBatches[0]).toMatchObject({remainingQty:0,remainingInvoiceValuePaise:0});
  expect(a.totalCostPaise+b.totalCostPaise).toBe(3);
 });
 it('rejects subprecision demand and excludes invalid, future and blocked lots',()=>{
  expect(()=>consumeIngredientFIFO([old],branchId,'coffee',0.0000001,'fixture',true,day)).toThrow();
  const blocked=[{...old,status:'QUARANTINED' as const},lot('future','2026-12-21T00:00:00Z'),lot('invalid','not-a-date')];
  expect(consumeIngredientFIFO(blocked,branchId,'coffee',4,'fixture',true,day)).toMatchObject({allocations:[],shortfallQty:4});
  expect(getReferenceDateDay('2026-12-20T19:00:00Z')).toBe('2026-12-21');
  expect(isBatchEligibleForConsumption({...old,expiryDate:'2026-12-20'},branchId,'2026-12-20T19:00:00Z')).toBe(false);
 });
});
describe('conditional historical FEFO comparison',()=>{
 it('flags a potential earlier-expiry bypass but never certifies history',()=>{
  expect(audit([old,early],[movement('take','old',-4)])).toMatchObject({raw:{comparedGroupCount:1,potentialOrderMismatchCount:1},hasPotentialMismatches:true,authoritative:false});
  expect(audit([old,early],[movement('take','early',-4)])).toMatchObject({raw:{comparedGroupCount:1,potentialOrderMismatchCount:0},fifoFefoSequenceVerified:false});
 });
 it('preserves supplier-specific purchase-only resale scope',()=>{
  const a={...old,sourceType:'PURCHASE' as const},b={...early,sourceType:'PURCHASE' as const,supplierId:'other'};
  const receipts=[movement('receipt-a',a.id,10,{movementType:'GRN_IN',createdAt:a.receivedAt}),movement('receipt-b',b.id,10,{movementType:'GRN_IN',createdAt:b.receivedAt})];
  expect(audit([a,b],[...receipts,movement('take',a.id,-4,{idempotencyKey:'RESALE:fixture'})])).toMatchObject({raw:{comparedGroupCount:1,potentialOrderMismatchCount:0}});
 });
 it('does not invent order for simultaneous receipt and consumption',()=>{
  const a={...old,sourceType:'PURCHASE' as const};
  expect(audit([a],[movement('receipt',a.id,10,{movementType:'GRN_IN',createdAt:a.receivedAt}),movement('take',a.id,-4,{createdAt:a.receivedAt})])).toMatchObject({raw:{comparedGroupCount:0,ambiguousGroupCount:1},requiresTransactionOrderEvidence:true});
 });
});
describe('finished goods FEFO',()=>{
 const finished=(id:string,expiryDate:string):ValuedFinishedLot=>({id,branchId,productId:'product',recipeId:'recipe',batchNumber:id,initialQty:10,qtyAvailable:10,unitCostPaise:2,originalValuePaise:20,remainingValuePaise:20,expiryDate,producedAt:'2026-12-01T00:00:00Z',status:'ACTIVE'});
 it('consumes earliest expiry and rejects negative/fractional demand',()=>{
  const a=finished('late','2026-12-22'),b=finished('early','2026-12-21');
  expect(consumeFinishedStock([a,b],branchId,'product',4,day).allocations[0].lot.id).toBe('early');
  for(const qty of [-1,0.5,NaN])expect(()=>consumeFinishedStock([a,b],branchId,'product',qty,day)).toThrow();
  expect(()=>consumeFinishedStock([a,a],branchId,'product',1,day)).toThrow();
 });
 it('flags possible finished lot priority bypass from production and consumption evidence',()=>{
  const a=finished('late','2026-12-22'),b=finished('early','2026-12-21');
  const finishedMovements=[movement('produce-a',a.id,10,{ingredientId:'product',movementType:'PRODUCTION_OUTPUT',createdAt:a.producedAt}),movement('produce-b',b.id,10,{ingredientId:'product',movementType:'PRODUCTION_OUTPUT',createdAt:b.producedAt}),movement('take',a.id,-4,{ingredientId:'product'})];
  expect(assessAllocationOrder({rawLots:[],rawMovements:[],finishedLots:[a,b],finishedMovements})).toMatchObject({finished:{comparedGroupCount:1,potentialOrderMismatchCount:1},authoritative:false});
 });
});
