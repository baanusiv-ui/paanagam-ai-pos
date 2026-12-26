import {describe,it,expect} from 'vitest';
import {rehearsePremixProduction} from '../services/premixProductionAcceptance';
import type {Ingredient,Recipe,PurchaseBatch} from '../types/domain';
const revision='b'.repeat(64),branchId='branch_valayapatty',at='2026-12-24T00:00:00Z';
const fixture=()=>{
 const ingredient=(id:string,name:string):Ingredient=>({id,name,unit:'g',storageUnit:'g',category:'Raw materials',perishable:false,reorderLevel:0,safetyStock:0,active:true} as Ingredient);
 const ingredients=[ingredient('ing_salt','Salt'),{...ingredient('ing_powder','Powder'),defaultClassification:'SEMI_FINISHED' as const,semiFinishedRecipeId:'recipe_pm002'}];
 const batches:PurchaseBatch[]=[{id:'lot_1',branchId,ingredientId:'ing_salt',supplierId:'s1',batchCode:'L1',initialQty:100,remainingQty:100,unitCostPaise:10,originalInvoiceTotalPaise:1000,remainingInvoiceValuePaise:1000,receivedAt:'2026-12-20T00:00:00Z',status:'ACTIVE',sourceType:'PURCHASE'}];
 const recipes:Recipe[]=[{id:'recipe_pm002',productId:'ing_powder',name:'Powder',targetType:'SEMI_FINISHED',semiFinishedIngredientId:'ing_powder',version:1,approved:true,batchSizeQty:10,batchSizeUnit:'g',expectedYieldQty:10,yieldPortions:1,packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{ingredientId:'ing_salt',qtyPerBatch:10,unit:'g',prepLossPercent:0,cookLossPercent:0}]}];
 return {snapshot:{status:'ok',revision,tabs:{Ingredients:[['ing_salt','Salt','g','Raw materials'],['ing_powder','Powder','g','Premix']],'Premix BOM':[['PM002','ing_salt','Salt','g','10','REVIEW'],['PM002','ing_powder','Theoretical output','g','10','Trial']]}},input:{batchId:'PM002',revision,actualYieldGrams:8,expiryDate:'2026-12-24'},actor:{uid:'owner',role:'OWNER' as const,branchId,name:'Owner'},ingredients,batches,products:[],recipes,at};
};
describe('premix production acceptance',()=>{
 it('rehearses an approved production lot, preserves stock and separates waste cost',()=>{
  const f=fixture(),before=structuredClone(f);
  const r=rehearsePremixProduction(f);
  expect(r.status).toBe('rehearsed');
  expect(r.rawCostPaise).toBe(100);
  expect(r.wasteCostPaise).toBe(20);
  expect(r.outputValuePaise).toBe(80);
  expect(r.unitCostPaise).toBe(10);
  expect(r.postingEnabled).toBe(false);
  expect(f).toEqual(before);
 });
 it('blocks unapproved or mismatched recipes, missing canonical mapping and shortages',()=>{
  const a=fixture();a.recipes[0].approved=false;expect(rehearsePremixProduction(a).status).toBe('blocked');
  const b=fixture();b.recipes[0].ingredients[0].qtyPerBatch=9;expect(rehearsePremixProduction(b).status).toBe('blocked');
  const c=fixture();c.ingredients[1].semiFinishedRecipeId='other';expect(rehearsePremixProduction(c).status).toBe('blocked');
  const d=fixture();d.batches[0].remainingQty=1;d.batches[0].remainingInvoiceValuePaise=10;expect(rehearsePremixProduction(d).status).toBe('blocked');
 });
});

it('rejects duplicate production IDs and stale versions before allocation',async()=>{
 const {planSharedProduction}=await import('../engines/sharedProductionEngine');
 const f=fixture();
 const args={...f,id:'repeat',day:'2026-12-24',now:at,input:{recipeId:f.recipes[0].id,expectedRecipeVersion:1,plannedQty:10,actualQty:8,expiryDate:'2026-12-24',notes:''}};
 const first=planSharedProduction(args);
 expect(()=>planSharedProduction({...args,batches:first.batches})).toThrow(/already exists/);
 expect(()=>planSharedProduction({...args,input:{...args.input,expectedRecipeVersion:2}})).toThrow(/versioned/);
 const {fifoServingCost}=await import('../../supabase-runtime/recipe-costing.mjs');
 const recipe={...f.recipes[0],id:'drink',productId:'drink',targetType:'FINISHED_PRODUCT',ingredients:[{...f.recipes[0].ingredients[0],ingredientId:'ing_powder',qtyPerBatch:4}]};
 const params={recipe,recipes:[...f.recipes,recipe],ingredients:f.ingredients,batches:first.batches,production:[first.record],journals:[first.journal],outletId:branchId,asOfDate:'2026-12-24'};
 expect(fifoServingCost(params)).toBe(50);
 expect(fifoServingCost({...params,batches:[]})).toBeNull();
});

it('reconciles mixed liquid production, waste and actual usable cost',()=>{
 const f=fixture(),output=f.ingredients[1],recipe=f.recipes[0];
 output.unit=output.storageUnit='ml';output.shelfLifeDays=1;
 recipe.batchSizeUnit='ml';recipe.batchSizeQty=recipe.expectedYieldQty=800;
 recipe.ingredients[0].qtyPerBatch=250;
 f.ingredients.push({...f.ingredients[0],id:'water',name:'Water',unit:'ml',storageUnit:'ml'});
 recipe.ingredients.push({...recipe.ingredients[0],ingredientId:'water',qtyPerBatch:1250,unit:'ml'});
 f.batches[0].initialQty=f.batches[0].remainingQty=250;
 f.batches[0].originalInvoiceTotalPaise=f.batches[0].remainingInvoiceValuePaise=2500;
 f.batches.push({...f.batches[0],id:'water_lot',ingredientId:'water',initialQty:1250,remainingQty:1250,unitCostPaise:1,originalInvoiceTotalPaise:1250,remainingInvoiceValuePaise:1250});
 f.snapshot.tabs.Ingredients=[['ing_salt','Salt','g','Raw materials'],['water','Water','ml','Raw materials'],['ing_powder','Powder','ml','Premix']];
 f.snapshot.tabs['Premix BOM']=[['PM002','ing_salt','Salt','g','250'],['PM002','water','Water','ml','1250'],['PM002','ing_powder','Theoretical output','ml','800']];
 const input={revision,batchId:'PM002',actualYieldQty:750,yieldUnit:'ml' as const,expiryDate:'2026-12-25'};
 expect(rehearsePremixProduction({...f,input})).toMatchObject({status:'rehearsed',totalCostPaise:3750,costPerUnitPaise:5,wasteCostPaise:234,outputValuePaise:3516,postingEnabled:false});
 expect(rehearsePremixProduction({...f,input:{...input,expiryDate:'2026-12-26'}}).status).toBe('blocked');
});
