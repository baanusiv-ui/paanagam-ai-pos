import {describe,it,expect} from 'vitest';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import type {Ingredient,Product,Recipe} from '../types/domain';
import {fiveRecoveryPrices} from '../services/productCatalogue';
import {PosRecoveryRehearsalRepository,validateRecoveryBom} from '../services/posRecoveryRehearsalRepository';
const branchId='branch_valayapatty';
const ingredient:Ingredient={id:'fixture_raw',name:'Synthetic ingredient',tamilName:'',unit:'g',defaultClassification:'RAW_MATERIAL',category:'fixture',perishable:false,reorderLevel:0,safetyStock:0,active:true};
const products:Product[]=Object.entries(fiveRecoveryPrices).map(([name,pricePaise],i)=>({
 id:'fixture_p'+i,sku:'FIX-'+i,barcode:'',name,tamilName:'',category:'Fixture',pricePaise,taxRatePercent:0,taxInclusive:true,recipeId:'fixture_r'+i,productType:'RECIPE',packagingCostPaise:0,description:'Synthetic emulator fixture only',allergens:[],isVeg:true,available:false,department:'BEVERAGE',modifiers:[]
}));
const recipes:Recipe[]=products.map(p=>({id:p.recipeId!,productId:p.id,name:p.name,targetType:'FINISHED_PRODUCT',version:1,yieldPortions:1,approved:false,packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{ingredientId:ingredient.id,qtyPerBatch:2,unit:'g',prepLossPercent:0,cookLossPercent:0}]}));
describe('five product complete BOM validation',()=>{
 it('requires explicit ingredients and valid units, quantities, costs and identity',()=>{
  expect(validateRecoveryBom(recipes,products,[ingredient])).toEqual(recipes);
  for(const changes of [
   {ingredients:[]},{approved:true},{energyAllocationPaise:undefined},{productId:'other'},
   {ingredients:[{...recipes[0].ingredients[0],qtyPerBatch:0}]},
   {ingredients:[{...recipes[0].ingredients[0],unit:'unknown'}]},
   {ingredients:[{...recipes[0].ingredients[0],unit:'ml'}]},
   {ingredients:[{...recipes[0].ingredients[0],ingredientId:'missing'}]},
  ])expect(()=>validateRecoveryBom([{...recipes[0],...changes},...recipes.slice(1)],products,[ingredient])).toThrow();
  expect(()=>validateRecoveryBom(recipes,products,[{...ingredient,active:false}])).toThrow();
 });
});
describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('atomic inactive catalogue/BOM rehearsal',()=>{
 it('requires owner, persists all five full BOMs, rejects duplicate replay and never creates stock',async()=>{
  const suffix=crypto.randomUUID().slice(0,8),app=initializeApp({projectId:'demo-pos-recovery-'+suffix},'recovery-'+suffix),db=getFirestore(app);
  const owner={uid:'fixture-owner',role:'OWNER',branchId};
  try{
   await db.collection('users').doc(owner.uid).set({...owner,active:true});
   await db.collection('branches').doc(branchId).set({active:true});
   await db.collection('admins').doc(owner.uid).set({active:true});
   await db.collection('ingredients').doc(ingredient.id).set(ingredient);
   const repo=new PosRecoveryRehearsalRepository(db);
   await expect(repo.createInactiveBatch({...owner,role:'CASHIER'},{products,recipes})).rejects.toThrow();
   await expect(repo.createInactiveBatch(owner,{products,recipes:[{...recipes[0],ingredients:[]},...recipes.slice(1)]})).rejects.toThrow();
   expect((await db.collection('products').get()).size).toBe(0);
   const results=await Promise.allSettled([repo.createInactiveBatch(owner,{products,recipes}),new PosRecoveryRehearsalRepository(db).createInactiveBatch(owner,{products,recipes})]);
   expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
   expect((await db.collection('products').get()).size).toBe(5);
   expect((await db.collection('products').get()).docs.every(d=>d.data().available===false)).toBe(true);
   const readback=await db.collection('bomRecipes').get();
   expect(readback.size).toBe(5);
   for(const d of readback.docs)expect(d.data()).toEqual(recipes.find(r=>r.id===d.id));
   await expect(new PosRecoveryRehearsalRepository(db).createInactiveBatch(owner,{products,recipes})).rejects.toThrow();
   expect((await db.collection('posInventory').doc(branchId).collection('lots').get()).empty).toBe(true);
   expect((await db.collection('ingredients').get()).size).toBe(1);
  }finally{await deleteApp(app);}
 });
});
