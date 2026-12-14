import {describe,it,expect} from 'vitest';
import type {Ingredient,Supplier} from '../types/domain';
import {planOpeningStockReview,type OpeningStockEvidence} from '../services/posOpeningStockReview';
const ingredients:Ingredient[]=[...Array.from({length:7},(_,n):Ingredient=>({id:'i'+n,name:'Fixture '+n,tamilName:'',unit:n===6?'nos':'g',defaultClassification:n===6?'PACKAGING':'RAW_MATERIAL',category:'fixture',perishable:n===0,active:true,reorderLevel:0,safetyStock:0})),...Array.from({length:2},(_,n):Ingredient=>({id:'semi'+n,name:'Fixture semi '+n,tamilName:'',unit:'ml',defaultClassification:'SEMI_FINISHED',semiFinishedRecipeId:'sub'+n,category:'fixture',perishable:true,active:true,reorderLevel:0,safetyStock:0}))];
const supplier:Supplier={id:'s1',name:'Synthetic supplier',active:true,phone:'',gstin:'',creditDays:0,qualityRating:0,onTimePercent:0,outstandingPaise:0};
function evidence():OpeningStockEvidence{return {branchId:'branch_valayapatty',businessDay:'2026-12-01',countedAt:'2026-12-01T00:00:00.000Z',sourceRevision:'fixture-count-1',preparedBy:'fixture-owner',counts:ingredients.slice(0,7).map((i,n)=>({ingredientId:i.id,storageUnit:i.unit,countedQty:n===0?10:0,countReference:'count-'+n})),lots:[{id:'lot1',ingredientId:'i0',supplierId:'s1',batchCode:'B1',storageUnit:'g',countedQty:10,capitalizedValuePaise:501,valuationReference:'fixture-invoice',receivedAt:'2026-11-30T00:00:00.000Z',expiryDate:'2026-12-02'}],expectedValuePaise:501};}
describe('opening stock evidence review',()=>{
 it('reconciles measured base-unit counts and preserves exact integer paise lot value',()=>{
  const plan=planOpeningStockReview(evidence(),ingredients,[supplier]);
  expect(plan).toMatchObject({state:'REVIEW_ONLY',stockWritten:false,productionClearance:false,independentVerificationRequired:true,journalApprovalRequired:true,baseline:{lotCount:1,valuePaise:501}});
  expect(plan.batches[0]).toMatchObject({initialQty:10,remainingQty:10,unitCostPaise:50.1,originalInvoiceTotalPaise:501,remainingInvoiceValuePaise:501,sourceType:'OPENING'});
 });
 it('blocks incomplete or inconsistent evidence, including semi-finished stock',()=>{
  const changes:Array<(e:OpeningStockEvidence)=>void>=[
   e=>{e.counts.pop();},e=>{e.counts[0].countedQty=11;},e=>{e.expectedValuePaise=500;},
   e=>{e.lots[0].ingredientId='semi0';},e=>{e.lots[0].expiryDate=undefined;},
   e=>{e.lots[0].expiryDate='2026-11-30';},e=>{e.lots[0].supplierId='missing';},
   e=>{e.lots[0].valuationReference='';},e=>{e.lots[0].storageUnit='kg';},
   e=>{e.lots[0].receivedAt='2026-12-02T00:00:00.000Z';},
   e=>{e.lots.push({...e.lots[0],id:'lot2'});e.counts[0].countedQty=20;e.expectedValuePaise=1002;},
   e=>{e.businessDay='2026-12-02';},
  ];
  for(const change of changes){const e=evidence();change(e);expect(()=>planOpeningStockReview(e,ingredients,[supplier])).toThrow();}
  expect(()=>planOpeningStockReview(evidence(),ingredients,[{...supplier,active:false}])).toThrow();
 });
});
