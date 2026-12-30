import type {Ingredient,PurchaseBatch,Product,Recipe,ProductionBatch,StockMovement} from '../types/domain';
import type {CheckoutActor} from './sharedCheckoutEngine';
import type {ValuedFinishedLot} from './sharedFinishedStock';
import {canExecuteProduction} from '../utils/rbac';
import {normalizeUnit} from './unitConversionEngine';
import {explodeAndConsumeBomForOrder,resolveSemiFinishedRecipe} from './bomEngine';
import {validateStockedRecipeLine} from './sharedSemiFinishedStock';
import {decoctionExpiry,isCoffeeDecoction,getBatchRemainingValuePaise} from './fifoEngine';
import {buildJournalEntryForProductionBatch} from './accountingEngine';
export type SharedProductionInput={recipeId:string;expectedRecipeVersion?:number;plannedQty:number;actualQty:number;expiryDate:string;notes:string};
const positive=(n:number)=>Number.isFinite(n)&&n>0&&Number(n.toFixed(6))===n;
const money=(n:number)=>Number.isSafeInteger(n)&&n>=0;
export function planSharedProduction(p:{id:string;input:SharedProductionInput;actor:CheckoutActor;ingredients:Ingredient[];batches:PurchaseBatch[];products:Product[];recipes:Recipe[];day:string;now:string}){
 const {id,input,actor,ingredients,batches,products,recipes,day,now}=p;
 if(batches.some(l=>l.id==='output-'+id||l.productionBatchId===id))throw Error('Production batch already exists.');
 if(!id||!actor.uid||!actor.branchId||actor.branchId==='ALL'||!canExecuteProduction(actor.role)||!positive(input.plannedQty)||!positive(input.actualQty)||input.actualQty>input.plannedQty||typeof input.notes!=='string'||input.notes.length>500||!/^\d{4}-\d{2}-\d{2}$/.test(input.expiryDate)||!Number.isFinite(Date.parse(input.expiryDate))||new Date(input.expiryDate+'T00:00:00Z').toISOString().slice(0,10)!==input.expiryDate||input.expiryDate<day)throw Error('Valid production actor, yield and expiry required.');
 const recipe=recipes.find(r=>r.id===input.recipeId&&r.approved);
 if(!recipe||(input.expectedRecipeVersion!==undefined&&input.expectedRecipeVersion!==recipe.version)||!Number.isSafeInteger(recipe.version)||recipe.version<=0||!positive(recipe.yieldPortions)||!recipe.ingredients.length||recipe.packagingCostPaise!==0||Object.values(recipe.orderTypePackaging??{}).some(x=>x.length))throw Error('Approved versioned unpacked recipe required.');
 const semi=recipe.targetType==='SEMI_FINISHED';
 const ingredient=semi?ingredients.find(i=>i.id===recipe.semiFinishedIngredientId&&i.active!==false&&i.semiFinishedRecipeId===recipe.id&&i.defaultClassification==='SEMI_FINISHED'):undefined;
 const product=semi?undefined:products.find(x=>x.id===recipe.productId&&x.recipeId===recipe.id&&x.productType!=='RESALE');
 if(semi?!ingredient:!product||!Number.isSafeInteger(input.plannedQty)||!Number.isSafeInteger(input.actualQty))throw Error('Verified output mapping required.');
 const timed=ingredient&&isCoffeeDecoction(ingredient.name);
 const expiry=timed?{expiresAt:decoctionExpiry(now)}:{};
 if(ingredient){
  if(timed&&(ingredient.shelfLifeDays!==2||!ingredient.perishable||normalizeUnit(ingredient.storageUnit||ingredient.unit)!=='ml'))throw Error('Coffee Decoction requires 48 hours and perishable ml storage.');
  if(products.some(p=>p.available===true&&(p.id===ingredient.id||p.resaleIngredientId===ingredient.id||p.recipeId===recipe.id)))throw Error('Semi-finished output cannot be independently sold.');
  if(recipes.filter(r=>r.approved&&r.targetType==='SEMI_FINISHED'&&r.semiFinishedIngredientId===ingredient.id).length!==1)throw Error('Ambiguous semi-finished production mapping.');
  const life=ingredient.shelfLifeDays;
  if(life!==undefined&&(!Number.isSafeInteger(life)||life<1||Date.parse(input.expiryDate)>Date.parse(day)+life*86400000))throw Error('Expiry exceeds shelf life.');
 }
 if(new Set(recipe.ingredients.map(l=>l.ingredientId)).size!==recipe.ingredients.length)throw Error('Duplicate production ingredient.');
 // First production slice only handles direct raw-material BOMs, without recursive or packaging allocation.
 for(const l of recipe.ingredients){
  validateStockedRecipeLine(l,ingredients,recipes);
  if(resolveSemiFinishedRecipe(l,recipes,ingredients)||l.isOptional||l.lineType==='PACKAGING'||l.roleInRecipe==='PACKAGING'||l.orderTypes?.length||l.sizeVariant||ingredients.find(i=>i.id===l.ingredientId)?.defaultClassification==='PACKAGING')throw Error('Complex production BOM requires further reconciliation.');
 }
 const expected=semi?(recipe.expectedYieldQty??recipe.batchSizeQty??0):recipe.yieldPortions;
 if(!positive(expected)||semi&&(!recipe.batchSizeUnit||normalizeUnit(recipe.batchSizeUnit)!==normalizeUnit(ingredient!.storageUnit||ingredient!.unit)))throw Error('Verified production yield unit required.');
 const outputUnit=semi?normalizeUnit(ingredient!.storageUnit||ingredient!.unit):'nos';
 if(outputUnit==='nos'&&(!Number.isSafeInteger(expected)||!Number.isSafeInteger(input.plannedQty)||!Number.isSafeInteger(input.actualQty)))throw Error('Whole counted production yield required.');
 const portionCount=input.plannedQty/expected*recipe.yieldPortions;
 const batchNumber='PROD-'+day.replace(/-/g,'')+'-'+id;
 const r=explodeAndConsumeBomForOrder({recipe,portionCount,orderType:'DINE_IN',sizeVariant:'REGULAR',recipes,ingredients,batches,branchId:actor.branchId,referenceId:batchNumber,idempotencyPrefix:'PROD:'+id,actorUid:actor.uid,referenceDateIso:now,stockedSemiFinishedOnly:true});
 const raw=r.ingredientCostPaise+r.consumablesCostPaise+r.packagingCostPaise;
 const value=(lots:PurchaseBatch[])=>lots.reduce((s,l)=>s+getBatchRemainingValuePaise(l),0);
 if(r.shortfalls.length||!r.allocations.length||!money(raw)||raw<=0||r.allocations.some(a=>batches.find(l=>l.id===a.batchId)?.sourceType==='PRODUCTION')||value(batches)-value(r.updatedBatches)!==raw)throw Error('Raw material allocation does not reconcile.');
 const overhead=Math.round(((recipe.labourAllocationPaise??0)+(recipe.electricityFuelAllocationPaise??recipe.energyAllocationPaise))*portionCount);
 const total=raw+overhead,wasteQty=Number((input.plannedQty-input.actualQty).toFixed(6)),waste=Math.round(total*wasteQty/input.plannedQty),net=total-waste;
 if(!money(overhead)||!money(total)||!money(waste)||!money(net)||net<=0)throw Error('Invalid production valuation.');
 const outputId='output-'+id,unitCost=net/input.actualQty,outputKey=semi?ingredient!.id:product!.id,unit=outputUnit;
 const record:ProductionBatch={...expiry,id,recipeVersion:recipe.version,batchNumber,branchId:actor.branchId,targetType:semi?'SEMI_FINISHED':'FINISHED_PRODUCT',...(product?{productId:product.id}:{}),semiFinishedRecipeId:recipe.id,semiFinishedIngredientId:outputKey,plannedQtyBase:input.plannedQty,actualYieldQtyBase:input.actualQty,wastageQtyBase:wasteQty,unit,rawMaterialCostPaise:raw,overheadCostPaise:overhead,actualTotalCostPaise:total,unitCostPaise:unitCost,wastageCostPaise:waste,expiryDate:input.expiryDate,status:'COMPLETED',notes:input.notes.trim(),createdByUid:actor.uid,createdByName:actor.name,createdAt:now};
 const output:PurchaseBatch|undefined=semi?{...expiry,id:outputId,branchId:actor.branchId,ingredientId:outputKey,supplierId:'INTERNAL_KITCHEN',batchCode:batchNumber,initialQty:input.actualQty,remainingQty:input.actualQty,unitCostPaise:unitCost,unitCostMicroPaise:Math.round(unitCost*10000),originalInvoiceTotalPaise:net,remainingInvoiceValuePaise:net,receivedAt:now,expiryDate:input.expiryDate,sourceType:'PRODUCTION',status:'ACTIVE',productionBatchId:id,idempotencyKey:'PROD_OUTPUT:'+id}:undefined;
 const finished:ValuedFinishedLot|undefined=!semi?{id:outputId,branchId:actor.branchId,productId:outputKey,recipeId:recipe.id,batchNumber,initialQty:input.actualQty,qtyAvailable:input.actualQty,unitCostPaise:unitCost,expiryDate:input.expiryDate,status:'ACTIVE',productionBatchId:id,producedAt:now,originalValuePaise:net,remainingValuePaise:net}:undefined;
 const moves:StockMovement[]=r.movements.map((m,i)=>({...m,id:'prod-'+id+'-'+i,movementType:'PRODUCTION_CONSUME',createdAt:now}));
 moves.push({id:'prod-output-'+id,idempotencyKey:'PROD_OUTPUT:'+id,branchId:actor.branchId,ingredientId:outputKey,batchId:outputId,movementType:'PRODUCTION_OUTPUT',qtyDeltaBase:input.actualQty,unitCostPaise:unitCost,totalCostPaise:net,referenceId:batchNumber,actorUid:actor.uid,createdAt:now});
 const j=buildJournalEntryForProductionBatch({batchId:id,batchNumber,branchId:actor.branchId,semiFinishedName:recipe.name||outputKey,rawMaterialCostPaise:raw,overheadCostPaise:overhead,wastageCostPaise:waste,postedBy:actor.uid});
 if(!j||j.totalDebitPaise!==total)throw Error('Production journal did not reconcile.');
 return {record,batches:output?[...r.updatedBatches,output]:r.updatedBatches,finished,movements:moves,journal:{...j,date:now,createdAt:now}};
}
