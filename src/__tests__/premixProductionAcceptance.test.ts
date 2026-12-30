import {describe,it,expect} from 'vitest';
import {rehearsePremixProduction} from '../services/premixProductionAcceptance';
import type {Ingredient,Recipe,PurchaseBatch,Product,Shift} from '../types/domain';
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

it('traces one Filter Coffee serving to verified decoction, milk and sugar without changing stock or price',async()=>{
 const {planSharedProduction}=await import('../engines/sharedProductionEngine');
 const {buildRecipeCostingSnapshot}=await import('../../supabase-runtime/recipe-costing.mjs');
 const f=fixture(),productionRecipe=f.recipes[0];
 const raw=(id:string,name:string,unit:'g'|'ml'):Ingredient=>({...f.ingredients[0],id,name,unit,storageUnit:unit});
 const ingredients=[raw('powder','Coffee powder','g'),raw('water','Water','ml'),raw('milk','Milk','ml'),raw('sugar','Sugar','g'),
  {...raw('decoction','Coffee Decoction','ml'),perishable:true,shelfLifeDays:2,defaultClassification:'SEMI_FINISHED' as const,semiFinishedRecipeId:productionRecipe.id}];
 const line=(ingredientId:string,qtyPerBatch:number,unit:'g'|'ml')=>({ingredientId,qtyPerBatch,unit,prepLossPercent:0,cookLossPercent:0});
 const batch:Recipe={...productionRecipe,productId:'decoction',name:'Coffee Decoction',semiFinishedIngredientId:'decoction',batchSizeQty:800,batchSizeUnit:'ml',expectedYieldQty:800,ingredients:[line('powder',250,'g'),line('water',1250,'ml')]};
 const drink:Recipe={id:'coffee_recipe',productId:'prod_filter_kaapi',name:'Filter Coffee',approved:true,targetType:'FINISHED_PRODUCT',version:1,yieldPortions:1,energyAllocationPaise:0,packagingCostPaise:0,ingredients:[line('decoction',20,'ml'),line('milk',70,'ml'),line('sugar',5,'g')]};
 const recipes=[batch,drink];
 const lot=(ingredientId:string,qty:number,rate:number):PurchaseBatch=>({...f.batches[0],id:'lot_'+ingredientId,batchCode:ingredientId,ingredientId,remainingQty:qty,initialQty:qty,unitCostPaise:rate,originalInvoiceTotalPaise:qty*rate,remainingInvoiceValuePaise:qty*rate});
 const batches=[lot('powder',500,11),lot('water',2500,1),lot('milk',210,6),lot('sugar',100,4)];
 const plan=planSharedProduction({id:'coffee_fixture',actor:f.actor,products:[],ingredients,recipes,batches,day:'2026-12-24',now:at,input:{recipeId:batch.id,expectedRecipeVersion:1,plannedQty:800,actualQty:800,expiryDate:'2026-12-26',notes:''}});
 const {isBatchEligibleForConsumption}=await import('../engines/fifoEngine');
 const output=plan.batches.find(l=>l.ingredientId==='decoction')!;
 expect(output.expiresAt).toBe('2026-12-26T00:00:00.000Z');
 expect(isBatchEligibleForConsumption(output,branchId,'2026-12-26T05:29:59.999+05:30')).toBe(true);
 expect(isBatchEligibleForConsumption(output,branchId,'2026-12-26T05:30:00+05:30')).toBe(false);
 expect(isBatchEligibleForConsumption(output,branchId,'2026-12-26')).toBe(false);
 const product={id:drink.productId,recipeId:drink.id,name:drink.name,pricePaise:2000,available:true};
 const before=structuredClone(plan.batches);
 const price=(stock:PurchaseBatch[])=>buildRecipeCostingSnapshot({outletId:branchId,book:undefined,rawProducts:[product],production:[plan.record],journals:[plan.journal],recipes,ingredients,batches:stock,filterProductId:drink.productId,filterRecipeId:undefined,asOfDate:'2026-12-24'}).items[0];
 expect(price(plan.batches)).toMatchObject({ingredientCostPerServingPaise:540,suggestedSellingPricePaise:1620,currentSellingPricePaise:2000,suggestedSellingPriceRequiresOwnerApproval:true});
 for(const id of ['milk','sugar','decoction'])expect(price(plan.batches.filter(l=>l.ingredientId!==id)).suggestedSellingPricePaise).toBeNull();
 expect(plan.batches).toEqual(before);
 expect(product.pricePaise).toBe(2000);

 // A real shared-checkout rehearsal, not just a cost estimate: raw inputs are
 // deducted once at production and remain unchanged when a cup is billed.
 const {planSharedCheckout}=await import('../engines/sharedCheckoutEngine');
 const saleProduct:Product={...product,name:'Filter Coffee',sku:product.id,barcode:'',tamilName:'',category:'Coffee',taxRatePercent:0,taxInclusive:false,packagingCostPaise:0,description:'',allergens:[],isVeg:true,department:'BEVERAGE',modifiers:[]};
 const actor={uid:'cashier',role:'CASHIER' as const,branchId,name:'Cashier'};
 const shift:Shift={id:'coffee_shift',branchId,cashierUid:actor.uid,cashierName:actor.name,deviceId:'demo',status:'OPEN',openingCashPaise:0,openingPettyCashPaise:0,openedAt:at};
 const input={txId:'coffee_sale_demo',shiftId:shift.id,orderType:'DINE_IN' as const,lines:[{productId:product.id,qty:1,modifierIds:[]}],discountPercent:0,payments:[{method:'CASH' as const,amountPaise:2000}]};
 const args={input,actor,shift,products:[saleProduct],recipes,ingredients,batches:plan.batches,finishedStockPresent:false,production:[plan.record],productionJournals:[plan.journal],billNumber:'COFFEE-TEST',day:'2026-12-24',now:at};
 const sale=planSharedCheckout(args);
 const balance=(stock:PurchaseBatch[],id:string)=>stock.find(l=>l.ingredientId===id)?.remainingQty;
 expect(balance(plan.batches,'powder')).toBe(250);
 expect(balance(plan.batches,'water')).toBe(1250);
 expect(balance(sale.batches,'powder')).toBe(250);
 expect(balance(sale.batches,'water')).toBe(1250);
 expect(balance(sale.batches,'decoction')).toBe(780);
 expect(balance(sale.batches,'milk')).toBe(140);
 expect(balance(sale.batches,'sugar')).toBe(95);
 expect(sale.movements.map(m=>[m.ingredientId,m.qtyDeltaBase])).toEqual([['decoction',-20],['milk',-70],['sugar',-5]]);
 expect(sale.sale.totalPaise).toBe(2000);
 expect(sale.sale.cogsPaise).toBe(540);
 expect(()=>planSharedCheckout({...args,batches:plan.batches.filter(l=>l.ingredientId!=='decoction')})).toThrow(/Insufficient or unverified stock/);
 expect(()=>planSharedCheckout({...args,now:output.expiresAt!,day:'2026-12-26'})).toThrow(/Insufficient or unverified stock/);
 expect(plan.batches).toEqual(before);
});
