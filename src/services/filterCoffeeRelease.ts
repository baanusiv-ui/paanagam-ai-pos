import { createHash } from 'node:crypto';
import type { Ingredient, Product, PurchaseBatch, Recipe, ProductionBatch, JournalEntry } from '../types/domain';
import type { CheckoutActor } from '../engines/sharedCheckoutEngine';
import { planSharedProduction } from '../engines/sharedProductionEngine';
import { decoctionExpiry, getReferenceDateDay, isBatchEligibleForConsumption } from '../engines/fifoEngine';
import {pendingPreparedCoffeeCups,type PreparedCoffeeProduction} from '../engines/preparedCoffeeOrder';
import { verifySemiFinishedStock } from '../engines/sharedSemiFinishedStock';
import type { ValuedFinishedLot } from '../engines/sharedFinishedStock';
import { assertFinishedInventoryDigest, assertInventoryBaseline, reconcileInventoryBaseline, type InventoryBaselineManifest } from './posInventoryBaseline';

export const coffeeReleaseIds = Object.freeze({
  product: 'prod_filter_kaapi', decoction: 'ing_coffee_decoction',
  batchRecipe: 'rec_sf_coffee_decoction_v1', drinkRecipe: 'rec_filter_kaapi_v1',
  powder: 'ing_coffee_powder', water: 'ing_water', milk: 'ing_milk', sugar: 'ing_sugar'
});
const branch = 'branch_valayapatty';
const roundQty=(n:number)=>Number(n.toFixed(6));
const qty = (n:number) => Number.isFinite(n) && n > 0 && n <= 100000 && Number(n.toFixed(6)) === n;
const canonical = (s:string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const same = (a:unknown,b:unknown) => JSON.stringify(a) === JSON.stringify(b);
export type UnusedCoffeeReleaseInput={
  powderGrams:number;waterMl:number;actualYieldMl:number;preparedAt:string;
  refrigerated:true;rawNotAlreadyDeducted:true;allOutputRemaining:true;publishWeb:boolean;
};
export type PreparedCoffeeReleaseInput=Omit<UnusedCoffeeReleaseInput,'allOutputRemaining'>&{
 allOutputAccountedFor:true;preparedUnbilledCups:number;remainingDecoctionMl:number;
};
export type FilterCoffeeReleaseInput=UnusedCoffeeReleaseInput|PreparedCoffeeReleaseInput;
export type FilterCoffeeReleaseSnapshot={
  ingredients:Ingredient[];products:Product[];recipes:Recipe[];lots:PurchaseBatch[];
  finished:ValuedFinishedLot[];production:ProductionBatch[];productionJournals:JournalEntry[];
  manifest:InventoryBaselineManifest
};
export function validateFilterCoffeeReleaseInput(input:unknown):input is FilterCoffeeReleaseInput {
  if(!input||typeof input!=='object'||Array.isArray(input))return false;
  const x=input as FilterCoffeeReleaseInput;
  const keys=Object.keys(x).sort().join(',');
  if('allOutputRemaining' in x){
    if(keys!=='actualYieldMl,allOutputRemaining,powderGrams,preparedAt,publishWeb,rawNotAlreadyDeducted,refrigerated,waterMl'||x.allOutputRemaining!==true)return false;
  }else{
    if(keys!=='actualYieldMl,allOutputAccountedFor,powderGrams,preparedAt,preparedUnbilledCups,publishWeb,rawNotAlreadyDeducted,refrigerated,remainingDecoctionMl,waterMl'||x.allOutputAccountedFor!==true||
       !Number.isSafeInteger(x.preparedUnbilledCups)||x.preparedUnbilledCups<1||x.preparedUnbilledCups>50||
       !Number.isFinite(x.remainingDecoctionMl)||x.remainingDecoctionMl<0||roundQty(x.remainingDecoctionMl)!==x.remainingDecoctionMl||
       x.actualYieldMl!==roundQty(x.remainingDecoctionMl+x.preparedUnbilledCups*20))return false;
  }
  if(!qty(x.powderGrams)||!qty(x.waterMl)||!qty(x.actualYieldMl)||
    x.waterMl!==roundQty(x.powderGrams*5)||x.actualYieldMl>roundQty(x.powderGrams*3.2)||
    x.refrigerated!==true||x.rawNotAlreadyDeducted!==true||typeof x.publishWeb!=='boolean'||
    typeof x.preparedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x.preparedAt)||!Number.isFinite(Date.parse(x.preparedAt)))return false;
  return new Date(x.preparedAt).toISOString()===x.preparedAt;
}
const line=(ingredientId:string,qtyPerBatch:number,unit:'g'|'ml')=>({ingredientId,qtyPerBatch,unit,prepLossPercent:0,cookLossPercent:0});
export function planInitialFilterCoffeeRelease(s:FilterCoffeeReleaseSnapshot, input:FilterCoffeeReleaseInput,actor:CheckoutActor,asOf:string){
  if(actor.role!=='OWNER'||actor.branchId!==branch||!actor.uid||!validateFilterCoffeeReleaseInput(input))throw Error('Verified owner and exact measured batch required');
  const at=Date.parse(input.preparedAt),now=Date.parse(asOf),expiry=decoctionExpiry(input.preparedAt);
  // The owner-confirmed first 100 g batch crossed midnight while awaiting approval.
  // Permit only this measured unpaid 3-cup batch, still within 24 hours; keep its real expiry.
  const confirmedOvernight='preparedUnbilledCups' in input&&input.powderGrams===100&&input.waterMl===500&&input.actualYieldMl===320&&input.preparedUnbilledCups===3&&input.remainingDecoctionMl===260;
  if(!Number.isFinite(now)||at>now||now-at>24*3600000||now>=Date.parse(expiry)||
     (getReferenceDateDay(input.preparedAt)!==getReferenceDateDay(asOf)&&!confirmedOvernight))throw Error('Record a non-expired refrigerated batch within the approved preparation window');
  assertInventoryBaseline(s.manifest,branch,s.ingredients,s.lots);assertFinishedInventoryDigest(s.manifest,s.finished);
  verifySemiFinishedStock(s.lots,s.ingredients,s.recipes,s.production,s.productionJournals,branch);
  const ids=coffeeReleaseIds;
  const matches=s.products.filter(p=>p.id===ids.product);
  const beforeProduct=matches[0];
  if(matches.length!==1||canonical(beforeProduct.name)!=='filter coffee'||beforeProduct.available!==false||
     beforeProduct.recipeId||beforeProduct.pricePaise!==2000||beforeProduct.productType!=='RECIPE'||
     s.products.some(p=>p.id!==ids.product&&canonical(p.name)==='filter coffee')||
     s.recipes.some(r=>r.productId===ids.product||r.semiFinishedIngredientId===ids.decoction||[ids.batchRecipe,ids.drinkRecipe].includes(r.id as any))||
     s.ingredients.some(i=>i.id===ids.decoction||canonical(i.name)==='coffee decoction')||
     s.lots.some(l=>l.ingredientId===ids.decoction))throw Error('Existing coffee master, recipe or production conflict; review instead of overriding');
  for(const [id,name,unit] of [[ids.powder,'coffee powder','g'],[ids.water,'water','ml'],[ids.milk,'milk','ml'],[ids.sugar,'sugar','g']] as const){
    const i=s.ingredients.filter(m=>m.id===id&&canonical(m.name)===name&&m.active===true&&(m.storageUnit||m.unit)===unit&&
       m.defaultClassification==='RAW_MATERIAL'&&!m.semiFinishedRecipeId);
    if(i.length!==1||s.ingredients.filter(x=>canonical(x.name)===name).length!==1)throw Error('Reconcile raw master: '+name);
  }
  const ingredient:Ingredient={id:ids.decoction,name:'Coffee Decoction',tamilName:'காபி டிகாக்ஷன்',unit:'ml',storageUnit:'ml',category:'Premix',
    perishable:true,shelfLifeDays:2,reorderLevel:0,safetyStock:0,active:true,defaultClassification:'SEMI_FINISHED',semiFinishedRecipeId:ids.batchRecipe};
  const batch:Recipe={id:ids.batchRecipe,productId:ids.decoction,targetType:'SEMI_FINISHED',name:'Coffee Decoction',version:1,
    semiFinishedIngredientId:ids.decoction,batchSizeQty:800,batchSizeUnit:'ml',expectedYieldQty:800,approved:true,yieldPortions:1,
    packagingCostPaise:0,energyAllocationPaise:0,ingredients:[line(ids.powder,250,'g'),line(ids.water,1250,'ml')]};
  const drink:Recipe={id:ids.drinkRecipe,productId:ids.product,name:'Filter Coffee',targetType:'FINISHED_PRODUCT',version:1,approved:true,yieldPortions:1,
    packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{...line(ids.decoction,20,'ml'),lineType:'SEMI_FINISHED',semiFinishedRecipeId:batch.id},
      line(ids.milk,70,'ml'),line(ids.sugar,5,'g')]};
  const afterProduct={...beforeProduct,recipeId:drink.id,available:true,isPublic:input.publishWeb};
  const ingredients=[...s.ingredients,ingredient],recipes=[...s.recipes,batch,drink],products=s.products.map(p=>p.id===ids.product?afterProduct:p);
  const requestId=createHash('sha256').update(JSON.stringify([branch,ids.product,input])).digest('hex').slice(0,48);
  const productionId='coffee_'+requestId;
  const result=planSharedProduction({id:productionId,actor,input:{recipeId:batch.id,expectedRecipeVersion:1,plannedQty:roundQty(input.powderGrams*3.2),actualQty:input.actualYieldMl,
      expiryDate:getReferenceDateDay(expiry),notes:'Owner reviewed first prepared Coffee Decoction batch'},ingredients,batches:s.lots,products,recipes,day:getReferenceDateDay(input.preparedAt),now:input.preparedAt});
  const output=result.batches.find(l=>l.id==='output-'+productionId);
  if(!output||output.remainingQty!==input.actualYieldMl||output.expiresAt!==expiry||result.finished)throw Error('Production output mismatch');
  const rawChanges=result.batches.flatMap(l=>{const prior=s.lots.find(x=>x.id===l.id);return prior&&!same(prior,l)?[{before:prior,after:l}]:[];});
  const sum=(id:string)=>rawChanges.filter(c=>c.before.ingredientId===id).reduce((n,c)=>n+(c.before.remainingQty-c.after.remainingQty),0);
  if(!rawChanges.length||rawChanges.some(c=>![ids.powder,ids.water].includes(c.before.ingredientId as any))||
     Math.abs(sum(ids.powder)-input.powderGrams)>1e-6||Math.abs(sum(ids.water)-input.waterMl)>1e-6)throw Error('Raw consumption mismatch');
  const production:PreparedCoffeeProduction='preparedUnbilledCups' in input?{...result.record,pendingPreparedCoffeeCups:input.preparedUnbilledCups,measuredBulkMl:input.remainingDecoctionMl}:result.record;
  verifySemiFinishedStock(result.batches,ingredients,recipes,[...s.production,production],[...s.productionJournals,result.journal],branch);
  const next=reconcileInventoryBaseline(branch,ingredients,result.batches);
  if(next.lotCount!==s.manifest.lotCount+1||next.valuePaise!==s.manifest.valuePaise-result.record.wastageCostPaise)throw Error('Production valuation mismatch');
  const available=(id:string)=>result.batches.filter(l=>l.ingredientId===id&&isBatchEligibleForConsumption(l,branch,asOf)).reduce((n,l)=>n+l.remainingQty,0);
  const portions=Math.floor(Math.min(available(ids.decoction)/20,available(ids.milk)/70,available(ids.sugar)/5));
  if(portions<1||('preparedUnbilledCups' in input&&portions<input.preparedUnbilledCups))throw Error('Insufficient verified ingredients for the prepared order');
  return {requestId,input,beforeManifest:s.manifest,afterManifest:{...s.manifest,...next},beforeProduct,afterProduct,ingredient,batchRecipe:batch,
    drinkRecipe:drink,rawChanges,production,outputLot:output,movements:result.movements,journal:result.journal,portions};
}

// Public visibility is derived from verified, usable stock, never from the
// product flag alone. No prices, lots or provenance leave this function.
export function filterCoffeeHasStock(product:Product & {isPublic?:boolean},ingredients:Ingredient[],recipes:Recipe[],lots:PurchaseBatch[],production:ProductionBatch[],journals:JournalEntry[],asOf:string):boolean {
  try {
    const i=coffeeReleaseIds;
    const recipe=recipes.find(r=>r.id===i.drinkRecipe);
    if(product.id!==i.product||product.available!==true||product.isPublic!==true||product.recipeId!==i.drinkRecipe||
      !recipe||recipe.productId!==i.product||recipe.approved!==true||recipe.yieldPortions!==1||recipe.ingredients.length!==3)return false;
    const expected=[[i.decoction,20,'ml'],[i.milk,70,'ml'],[i.sugar,5,'g']] as const;
    for(const [id,amount,unit] of expected){
      const master=ingredients.find(m=>m.id===id);
      const lines=recipe.ingredients.filter(l=>l.ingredientId===id);
      if(!master||master.active!==true||(master.storageUnit||master.unit)!==unit||lines.length!==1)return false;
      const l=lines[0];
      if(l.qtyPerBatch!==amount||l.unit!==unit||l.prepLossPercent!==0||l.cookLossPercent!==0||
        (l.wastagePercent??0)!==0||l.substitutes?.length||
        (id===i.decoction&&(master.defaultClassification!=='SEMI_FINISHED'||master.semiFinishedRecipeId!==i.batchRecipe||l.lineType!=='SEMI_FINISHED'||l.semiFinishedRecipeId!==i.batchRecipe))||
        (id!==i.decoction&&(master.defaultClassification!=='RAW_MATERIAL'||master.semiFinishedRecipeId||l.semiFinishedRecipeId)))return false;
    }
    verifySemiFinishedStock(lots,ingredients,recipes,production,journals,branch);
    if(pendingPreparedCoffeeCups(lots,production,branch)>0)return false;
    return expected.every(([id,amount])=>lots.filter(l=>l.ingredientId===id&&isBatchEligibleForConsumption(l,branch,asOf)).reduce((a,l)=>a+l.remainingQty,0)>=amount);
  }catch{return false;}
}
