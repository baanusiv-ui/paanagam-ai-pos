import {planSharedProduction} from '../engines/sharedProductionEngine';
import {convertUnitQty,parseUnitOfMeasure} from '../engines/unitConversionEngine';
import type {Ingredient,PurchaseBatch,Product,Recipe} from '../types/domain';
import type {CheckoutActor} from '../engines/sharedCheckoutEngine';
import {previewPremixFifo} from './premixFifoPreview';
import {getReferenceDateDay} from '../engines/fifoEngine';

type Snapshot={status:string;revision?:string;tabs?:Record<string,string[][]>};
export type PremixAcceptanceInput={batchId:string;revision:string;expiryDate:string}&({actualYieldGrams:number;actualYieldQty?:never;yieldUnit?:never}|{actualYieldGrams?:never;actualYieldQty:number;yieldUnit:'g'|'kg'|'ml'|'l'|'nos'});
export function rehearsePremixProduction(p:{snapshot:Snapshot;input:PremixAcceptanceInput;actor:CheckoutActor;ingredients:Ingredient[];batches:PurchaseBatch[];products:Product[];recipes:Recipe[];at:string}){
 const {snapshot,input,actor,ingredients,batches,products,recipes,at}=p;
 if(actor.role!=='OWNER')throw Error('Owner required');
 const preview=previewPremixFifo(snapshot,input,ingredients,batches,actor.branchId,at);
 if(preview.issues.length)return {status:'blocked',issues:preview.issues};
 const output=ingredients.filter(i=>i.id===preview.outputId&&i.active===true&&i.defaultClassification==='SEMI_FINISHED'&&parseUnitOfMeasure(i.storageUnit||i.unit)===preview.yieldUnit);
 const candidates=recipes.filter(r=>r.approved===true&&r.targetType==='SEMI_FINISHED'&&r.semiFinishedIngredientId===preview.outputId);
 if(output.length!==1||candidates.length!==1||output[0].semiFinishedRecipeId!==candidates[0].id)return {status:'blocked',issues:['Approved canonical semi-finished output mapping required']};
 const recipe=candidates[0],expected=recipe.expectedYieldQty??recipe.batchSizeQty;
 if(expected!==preview.theoreticalQty||recipe.batchSizeUnit!==preview.yieldUnit||recipe.ingredients.length!==preview.lines.length)return {status:'blocked',issues:['Approved batch yield or BOM differs from workbook']};
 const seen=new Set<string>();
 for(const line of recipe.ingredients){
  const match=preview.lines.find(x=>x.masterId===line.ingredientId);
  const from=parseUnitOfMeasure(line.unit);
  if(!match||!from||seen.has(line.ingredientId)||line.prepLossPercent!==0||line.cookLossPercent!==0||(line.wastagePercent??0)!==0)return {status:'blocked',issues:['Approved raw BOM differs from workbook']};
  seen.add(line.ingredientId);
  try{if(convertUnitQty({qty:line.qtyPerBatch,fromUnit:from,toUnit:parseUnitOfMeasure(match.unit)!})!==match.quantity)return {status:'blocked',issues:['Approved ingredient quantity differs from workbook']};}
  catch{return {status:'blocked',issues:['Approved ingredient unit differs from workbook']};}
 }
 if(products.some(x=>x.available===true&&(x.id===preview.outputId||x.recipeId===recipe.id||x.resaleIngredientId===preview.outputId)))return {status:'blocked',issues:['Premix must not be independently sellable']};
 const shelf=output[0].shelfLifeDays;
 if(shelf!==undefined){
  const start=Date.parse(getReferenceDateDay(at)+'T00:00:00Z');
  if(!Number.isSafeInteger(shelf)||shelf<1||Date.parse(input.expiryDate)>start+shelf*86400000)return {status:'blocked',issues:['Expiry exceeds approved shelf life']};
 }
 const plan=planSharedProduction({id:'premix-acceptance',input:{recipeId:recipe.id,expectedRecipeVersion:recipe.version,plannedQty:preview.theoreticalQty,actualQty:preview.actualYieldQty,expiryDate:input.expiryDate,notes:'Read-only acceptance rehearsal'},actor,ingredients,batches,products,recipes,day:getReferenceDateDay(at),now:at});
 const consumed=plan.movements.filter(m=>m.movementType==='PRODUCTION_CONSUME');
 const allocations=preview.lines.flatMap(l=>l.lots);
 if(consumed.length!==allocations.length||allocations.some(a=>!consumed.some(m=>m.batchId===a.batchId&&-m.qtyDeltaBase===a.qtyUsed&&m.totalCostPaise===a.totalCostPaise)))return {status:'blocked',issues:['Production lots differ from FIFO preview']};
 const lot=plan.batches.find(x=>x.id==='output-premix-acceptance');
 if(!lot||lot.ingredientId!==preview.outputId||lot.sourceType!=='PRODUCTION'||lot.remainingQty!==preview.actualYieldQty||plan.journal.totalDebitPaise!==plan.journal.totalCreditPaise||plan.record.rawMaterialCostPaise!==preview.batchCostPaise)return {status:'blocked',issues:['Production allocation or ledger differs from FIFO preview']};
 return {status:'rehearsed',expiresAt:lot.expiresAt,recipeId:recipe.id,version:recipe.version,rawCostPaise:plan.record.rawMaterialCostPaise,wasteCostPaise:plan.record.wastageCostPaise,totalCostPaise:plan.record.actualTotalCostPaise,outputValuePaise:lot.originalInvoiceTotalPaise,costPerUnitPaise:plan.record.actualTotalCostPaise/preview.actualYieldQty,unitCostPaise:lot.unitCostPaise,actualYieldGrams:preview.actualYieldGrams,actualYieldQty:preview.actualYieldQty,yieldUnit:preview.yieldUnit,diagnosticOnly:true,postingEnabled:false};
}
