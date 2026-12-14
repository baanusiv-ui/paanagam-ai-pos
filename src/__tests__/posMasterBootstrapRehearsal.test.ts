import {describe,it,expect} from 'vitest';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {validateMasterBootstrap,PosMasterBootstrapRehearsal,PosMasterBootstrapRepository} from '../services/posMasterBootstrapRehearsal';
import {PosRecoveryRehearsalRepository} from '../services/posRecoveryRehearsalRepository';
import {fiveRecoveryPrices} from '../services/productCatalogue';
import {planFirstSemiFinishedReview} from '../services/posFirstSemiFinishedReview';
import type {OpeningStockEvidence} from '../services/posOpeningStockReview';
import type {Supplier} from '../types/domain';

function fixture(){
 const raw=(i:number)=>({id:'raw'+i,name:'Synthetic raw '+i,tamilName:'',category:'fixture',unit:'g',storageUnit:'g',consumptionUnit:'g',storageToConsumptionFactor:1,purchaseUnit:'kg',purchaseToStorageFactor:1000,purchasePricePaise:1000,pricePerStorageUnitPaise:1,defaultClassification:'RAW_MATERIAL',active:true,perishable:false,reorderLevel:0,safetyStock:0});
 const semi=(i:number)=>({id:'semi'+i,name:'Synthetic semi '+i,tamilName:'',category:'fixture',unit:'ml',storageUnit:'ml',consumptionUnit:'ml',storageToConsumptionFactor:1,defaultClassification:'SEMI_FINISHED',semiFinishedRecipeId:'sub'+i,active:true,perishable:true,reorderLevel:0,safetyStock:0});
 const ingredients=[...Array.from({length:6},(_,i)=>raw(i)),{...raw(6),id:'cup',unit:'nos',storageUnit:'nos',consumptionUnit:'nos',purchaseUnit:'pkt',purchaseToStorageFactor:100,purchasePricePaise:100,pricePerStorageUnitPaise:1,defaultClassification:'PACKAGING'},semi(0),semi(1)];
 const line=(ingredientId:string,qtyPerBatch:number,unit:string)=>({ingredientId,qtyPerBatch,unit,prepLossPercent:0,cookLossPercent:0,lineType:'INGREDIENT'});
 const semiFinishedRecipes=[0,1].map(i=>({id:'sub'+i,productId:'semi'+i,semiFinishedIngredientId:'semi'+i,name:'Synthetic sub '+i,targetType:'SEMI_FINISHED',version:1,yieldPortions:1,batchSizeQty:100,batchSizeUnit:'ml',expectedYieldQty:100,actualYieldAvgQty:100,approved:true,packagingCostPaise:0,energyAllocationPaise:0,ingredients:[line('raw'+i,10,'g')]}));
 const products=Object.entries(fiveRecoveryPrices).map(([name,pricePaise],i)=>({id:'p'+i,recipeId:'r'+i,sku:'FIX-'+i,barcode:'',name,tamilName:'',category:'fixture',pricePaise,taxRatePercent:0,taxInclusive:true,productType:'RECIPE',packagingCostPaise:1,description:'Synthetic fixture',allergens:[],isVeg:true,available:false,department:'BEVERAGE',modifiers:[]}));
 const recipes=products.map((p,i)=>({id:p.recipeId,productId:p.id,name:p.name,targetType:'FINISHED_PRODUCT',version:1,yieldPortions:1,approved:false,packagingCostPaise:1,energyAllocationPaise:1,ingredients:i<2?[{...line('semi'+i,10,'ml'),lineType:'SEMI_FINISHED',semiFinishedRecipeId:'sub'+i}]:[line('raw2',1,'g')],orderTypePackaging:{TAKEAWAY:[{...line('cup',1,'nos'),lineType:'PACKAGING'}]}}));
 return {ingredients,semiFinishedRecipes,products,recipes,reviewReference:'synthetic-review'};
}
describe('master bootstrap rehearsal',()=>{
 it('checks the full dependency graph and refuses costs, mappings and approval gaps',()=>{
  expect(validateMasterBootstrap(fixture()).ingredients).toHaveLength(9);
  for(const change of [
   (f:ReturnType<typeof fixture>)=>Object.assign(f.ingredients[0],{pricePerStorageUnitPaise:2}),
   (f:ReturnType<typeof fixture>)=>Object.assign(f.ingredients[0],{purchaseToStorageFactor:1}),
   (f:ReturnType<typeof fixture>)=>Object.assign(f.semiFinishedRecipes[0],{approved:false}),
   (f:ReturnType<typeof fixture>)=>Object.assign(f.semiFinishedRecipes[0],{expectedYieldQty:0}),
   (f:ReturnType<typeof fixture>)=>Object.assign(f.semiFinishedRecipes[0].ingredients[0],{ingredientId:'semi1'}),
   (f:ReturnType<typeof fixture>)=>Object.assign(f.recipes[0].ingredients[0],{semiFinishedRecipeId:'sub1'}),
   (f:ReturnType<typeof fixture>)=>Object.assign(f.products[0],{available:true}),
  ]){const f=fixture();change(f);expect(()=>validateMasterBootstrap(f)).toThrow();}
 });
 it('rejects non-demo project before obtaining a database client',async()=>{
  const app=initializeApp({projectId:'not-demo-project'},'bootstrap-reject');
  try{await expect(new PosMasterBootstrapRehearsal(app).initialize({uid:'owner',role:'OWNER',branchId:'branch_valayapatty'},fixture())).rejects.toThrow('Local demo emulator required');}finally{await deleteApp(app);}
 });
});
const emulator=process.env.FIRESTORE_EMULATOR_HOST;
if(emulator!==undefined&&(!/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(emulator)||process.env.NODE_ENV==='production'))throw Error('Local demo emulator required.');
describe.skipIf(!emulator)('master bootstrap transaction',()=>{
 it('creates only reviewed masters, accepts exact retry, rejects conflicts and reuses inactive catalogue import',async()=>{
  const suffix=crypto.randomUUID().slice(0,8),app=initializeApp({projectId:'demo-pos-master-'+suffix},'master-'+suffix),db=getFirestore(app);
  const owner={uid:'fixture-owner',role:'OWNER',branchId:'branch_valayapatty'};
  try{
   const batch=db.batch();
   batch.set(db.collection('users').doc(owner.uid),{...owner,active:true});
   batch.set(db.collection('admins').doc(owner.uid),{active:true});
   batch.set(db.collection('branches').doc(owner.branchId),{active:true});
   await batch.commit();
   const repo=new PosMasterBootstrapRehearsal(app),f=fixture();
   const liveStyle=new PosMasterBootstrapRepository(db);
   await expect(liveStyle.initialize(owner,f,{preview:false})).rejects.toThrow();
   expect(await liveStyle.initialize(owner,f,{preview:true})).toMatchObject({alreadyInitialized:false,stockCreated:false});
   expect((await db.collection('ingredients').get()).size).toBe(0);
   expect((await db.collection('masterBootstrapRehearsals').get()).size).toBe(0);
   await expect(repo.initialize({...owner,role:'CASHIER'},f)).rejects.toThrow();
   expect((await db.collection('ingredients').get()).size).toBe(0);
   expect(await repo.initialize(owner,f)).toMatchObject({alreadyInitialized:false,stockCreated:false,productionClearance:false});
   expect(await repo.initialize(owner,f)).toMatchObject({alreadyInitialized:true});
   await expect(repo.initialize(owner,{...f,reviewReference:'different-review'})).rejects.toThrow();
   const changed=fixture();changed.recipes[0].energyAllocationPaise=2;
   await expect(repo.initialize(owner,changed)).rejects.toThrow();
   expect((await db.collection('ingredients').get()).size).toBe(9);
   expect((await db.collection('bomRecipes').get()).size).toBe(2);
   expect((await db.collection('products').get()).size).toBe(0);
   expect((await db.collection('posInventory').get()).size).toBe(0);
   await new PosRecoveryRehearsalRepository(app).createInactiveBatch(owner,{products:f.products,recipes:f.recipes});
   expect((await db.collection('products').get()).docs.every(d=>d.data().available===false)).toBe(true);
   expect((await db.collection('bomRecipes').get()).size).toBe(7);
   expect((await db.collection('posInventory').get()).size).toBe(0);
  }finally{await deleteApp(app);}
 },30000);
});

describe('opening to semi-finished manufacturing review',()=>{
 function scenario(){
  const master=fixture();
  const supplier:Supplier={id:'s1',name:'Synthetic supplier',active:true,phone:'',gstin:'',creditDays:0,qualityRating:0,onTimePercent:0,outstandingPaise:0};
  const now='2026-12-01T00:00:00.000Z';
  const opening:OpeningStockEvidence={branchId:'branch_valayapatty',businessDay:'2026-12-01',countedAt:now,sourceRevision:'fixture-count',preparedBy:'fixture-owner',expectedValuePaise:105,
   counts:master.ingredients.slice(0,7).map(i=>({ingredientId:i.id,storageUnit:i.unit,countedQty:i.id==='raw0'?30:i.id==='raw1'?10:0,countReference:'fixture-count-'+i.id})),
   lots:[
    {id:'old',ingredientId:'raw0',supplierId:'s1',batchCode:'A',storageUnit:'g',countedQty:5,capitalizedValuePaise:10,valuationReference:'fixture-A',receivedAt:'2026-11-29T00:00:00.000Z'},
    {id:'new',ingredientId:'raw0',supplierId:'s1',batchCode:'B',storageUnit:'g',countedQty:25,capitalizedValuePaise:75,valuationReference:'fixture-B',receivedAt:'2026-11-30T00:00:00.000Z'},
    {id:'other',ingredientId:'raw1',supplierId:'s1',batchCode:'C',storageUnit:'g',countedQty:10,capitalizedValuePaise:20,valuationReference:'fixture-C',receivedAt:'2026-11-30T00:00:00.000Z'}
   ]};
  return {master,opening,suppliers:[supplier],now,actor:{uid:'fixture-owner',role:'OWNER' as const,branchId:opening.branchId,name:'Fixture owner'},commands:[0,1].map(i=>({id:'make'+i,input:{recipeId:'sub'+i,expectedRecipeVersion:1,plannedQty:100,actualQty:100,expiryDate:opening.businessDay,notes:'Synthetic review'}}))};
 }
 it('consumes oldest raw lots first and reconciles both output lots and balanced journals without posting',()=>{
  const p=scenario(),result=planFirstSemiFinishedReview(p);
  expect(result).toMatchObject({state:'REVIEW_ONLY',stockWritten:false,journalsPosted:false,productionClearance:false,opening:{valuePaise:105},closing:{valuePaise:105}});
  expect(result.batches.find(l=>l.id==='old')?.remainingQty).toBe(0);
  expect(result.batches.find(l=>l.id==='new')?.remainingQty).toBe(20);
  expect(result.batches.find(l=>l.id==='output-make0')).toMatchObject({remainingQty:100,remainingInvoiceValuePaise:25,sourceType:'PRODUCTION'});
  expect(result.batches.find(l=>l.id==='output-make1')).toMatchObject({remainingQty:100,remainingInvoiceValuePaise:20,sourceType:'PRODUCTION'});
  expect(result.journals.every(j=>j.totalDebitPaise===j.totalCreditPaise)).toBe(true);
  expect(p.opening.lots[0].countedQty).toBe(5);
 });
 it('rejects shortages, repeated recipe commands, stale versions and unsupported roles',()=>{
  const p=scenario();p.commands[0].input.plannedQty=400;expect(()=>planFirstSemiFinishedReview(p)).toThrow();
  const q=scenario();q.commands[1].input.recipeId='sub0';expect(()=>planFirstSemiFinishedReview(q)).toThrow();
  const r=scenario();r.commands[0].input.expectedRecipeVersion=2;expect(()=>planFirstSemiFinishedReview(r)).toThrow();
  const s=scenario();expect(()=>planFirstSemiFinishedReview({...s,actor:{...s.actor,role:'CASHIER'}})).toThrow();
 });
});
