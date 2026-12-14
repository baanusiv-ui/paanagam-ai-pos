import {describe,it,expect} from 'vitest';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {validateMasterBootstrap,PosMasterBootstrapRehearsal} from '../services/posMasterBootstrapRehearsal';
import {PosRecoveryRehearsalRepository} from '../services/posRecoveryRehearsalRepository';
import {fiveRecoveryPrices} from '../services/productCatalogue';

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
