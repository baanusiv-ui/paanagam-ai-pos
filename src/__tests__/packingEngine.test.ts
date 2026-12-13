import {describe,it,expect} from 'vitest';
import {FinishedGoodsBatch,ProductionBatch,PurchaseBatch,Ingredient} from '../types/domain';
import {planPacking} from '../engines/packingEngine';
const day='2026-12-10',now=day+'T12:00:00Z';
const fg:FinishedGoodsBatch={id:'fg',branchId:'b',productId:'p',recipeId:'r',batchNumber:'FG1',initialQty:20,qtyAvailable:20,unitCostPaise:100,expiryDate:'2026-12-11',producedAt:now,productionBatchId:'prod'};
const production:ProductionBatch={id:'prod',batchNumber:'FG1',branchId:'b',targetType:'FINISHED_PRODUCT',productId:'p',semiFinishedRecipeId:'r',semiFinishedIngredientId:'',plannedQtyBase:20,actualYieldQtyBase:20,wastageQtyBase:0,unit:'nos',rawMaterialCostPaise:2000,overheadCostPaise:0,actualTotalCostPaise:2000,unitCostPaise:100,wastageCostPaise:0,expiryDate:fg.expiryDate,status:'COMPLETED',createdByUid:'staff',createdByName:'Staff',createdAt:now};
const ing:Ingredient={id:'box',name:'Box',tamilName:'',category:'Packaging',unit:'nos',defaultClassification:'PACKAGING',perishable:false,reorderLevel:1,safetyStock:1};
const lot:PurchaseBatch={id:'lot',branchId:'b',ingredientId:'box',supplierId:'s',batchCode:'L1',initialQty:10,remainingQty:10,unitCostPaise:200,receivedAt:now};
const args={id:'plan',input:{batchId:'fg',packs:4,unitsPerPack:2,materials:[{ingredientId:'box',qtyPerPack:1}],notes:''},actor:{uid:'staff',role:'KITCHEN_STAFF' as const,branchId:'b'},finished:[fg],production:[production],ingredients:[ing],batches:[lot],prior:[],day,now};
describe('Packing plans',()=>{
 it('links finished lot and expiry and calculates additional material cost without stock mutation',()=>{
  const p=planPacking(args);expect(p.finishedUnits).toBe(8);expect(p.expiryDate).toBe(fg.expiryDate);expect(p.materials[0].requiredQty).toBe(4);expect(p.estimatedMaterialCostPaise).toBe(800);expect(fg.qtyAvailable).toBe(20);expect(lot.remainingQty).toBe(10);
 });
 it('prevents local overplanning and identifies packaging shortages',()=>{
  const p=planPacking(args);
  const second=planPacking({...args,id:'p2',prior:[p],input:{...args.input,packs:6,materials:[{ingredientId:'box',qtyPerPack:2}]}});
  expect(second.materials[0].shortageQty).toBe(6);expect(second.estimatedMaterialCostPaise).toBeNull();
  expect(()=>planPacking({...args,id:'p2',prior:[p],input:{...args.input,packs:7}})).toThrow();
 });
 it('rejects expired batches, missing production provenance, invalid roles and nonpackaging materials',()=>{
  expect(()=>planPacking({...args,finished:[{...fg,expiryDate:'2026-12-09'}]})).toThrow();
  expect(()=>planPacking({...args,production:[]})).toThrow();
  expect(()=>planPacking({...args,actor:{...args.actor,role:'CASHIER'}})).toThrow();
  expect(()=>planPacking({...args,ingredients:[{...ing,defaultClassification:'RAW_MATERIAL'}]})).toThrow();
  expect(()=>planPacking({...args,actor:{...args.actor,branchId:'other'}})).toThrow();
 });
});
