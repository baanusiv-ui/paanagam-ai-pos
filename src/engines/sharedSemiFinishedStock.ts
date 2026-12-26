import {decoctionExpiry,isCoffeeDecoction} from './fifoEngine';
import type {Ingredient,PurchaseBatch,ProductionBatch,Recipe,JournalEntry,RecipeIngredientLine} from '../types/domain';
import {normalizeUnit} from './unitConversionEngine';
import {resolveSemiFinishedRecipe} from './bomEngine';
const money=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
export function verifySemiFinishedStock(batches:PurchaseBatch[],ingredients:Ingredient[],recipes:Recipe[],production:ProductionBatch[],journals:JournalEntry[],branchId:string){
 const ids=new Set<string>();
 for(const l of batches){
  if(l.branchId!==branchId)throw Error('Cross-outlet stock in shared checkout.');
  const ing=ingredients.find(i=>i.id===l.ingredientId);
  if(!ing)throw Error('Unknown lot ingredient.');
  const isSemi=ing.defaultClassification==='SEMI_FINISHED'||!!ing.semiFinishedRecipeId||recipes.some(r=>r.targetType==='SEMI_FINISHED'&&r.semiFinishedIngredientId===ing.id);
  if(!isSemi&&l.sourceType!=='PRODUCTION')continue;
  const matching=recipes.filter(r=>r.targetType==='SEMI_FINISHED'&&r.semiFinishedIngredientId===ing.id&&r.approved);
  const recipe=matching[0],source=production.find(p=>p.id===l.productionBatchId),journal=journals.find(j=>j.id==='je_prod_'+l.productionBatchId);
  if(isCoffeeDecoction(ing.name)||l.expiresAt!==undefined||source?.expiresAt!==undefined){
   if(!source||source.createdAt!==l.receivedAt||source.expiresAt!==l.expiresAt||l.expiresAt!==decoctionExpiry(source.createdAt))throw Error('Unverified production expiry');
  }
  if(!isSemi||l.sourceType!=='PRODUCTION'||l.supplierId!=='INTERNAL_KITCHEN'||!l.productionBatchId||ids.has(l.productionBatchId)||matching.length!==1||!recipe||!ing.semiFinishedRecipeId||ing.semiFinishedRecipeId!==recipe.id||!source||source.status!=='COMPLETED'||source.targetType!=='SEMI_FINISHED'||source.branchId!==branchId||source.semiFinishedRecipeId!==recipe.id||source.semiFinishedIngredientId!==ing.id||source.recipeVersion!==recipe.version||source.batchNumber!==l.batchCode||source.actualYieldQtyBase!==l.initialQty||normalizeUnit(source.unit)!==normalizeUnit(ing.storageUnit||ing.unit)||source.expiryDate!==l.expiryDate||!l.expiryDate||!/^\d{4}-\d{2}-\d{2}$/.test(l.expiryDate)||!Number.isFinite(Date.parse(l.expiryDate))||!Number.isFinite(l.initialQty)||l.initialQty<=0||!Number.isFinite(l.remainingQty)||l.remainingQty<0||l.remainingQty>l.initialQty||!money(l.originalInvoiceTotalPaise)||l.originalInvoiceTotalPaise<=0||!money(l.remainingInvoiceValuePaise)||l.remainingInvoiceValuePaise>l.originalInvoiceTotalPaise||(l.remainingQty===0&&l.remainingInvoiceValuePaise!==0)||l.originalInvoiceTotalPaise!==source.actualTotalCostPaise-source.wastageCostPaise||!Number.isFinite(l.unitCostPaise)||l.unitCostPaise<=0||Math.abs(l.unitCostPaise-l.originalInvoiceTotalPaise/l.initialQty)>0.0001||!journal||journal.branchId!==branchId||journal.referenceId!==source.batchNumber||journal.totalDebitPaise!==journal.totalCreditPaise||journal.lines.filter(x=>x.accountCode==='1210').reduce((s,x)=>s+x.debitPaise-x.creditPaise,0)!==l.originalInvoiceTotalPaise)throw Error('Unreconciled semi-finished lot '+l.id);
  if(normalizeUnit(ing.storageUnit||ing.unit)==='nos'&&(!Number.isSafeInteger(l.initialQty)||!Number.isSafeInteger(l.remainingQty)||!Number.isSafeInteger(source!.plannedQtyBase)||!Number.isSafeInteger(source!.wastageQtyBase)))throw Error('Fractional counted semi-finished lot '+l.id);
  ids.add(l.productionBatchId);
 }
}
export function validateStockedRecipeLine(line:RecipeIngredientLine,ingredients:Ingredient[],recipes:Recipe[]){
 const ing=ingredients.find(x=>x.id===line.ingredientId&&x.active!==false);
 if(!ing||!Number.isFinite(line.qtyPerBatch)||line.qtyPerBatch<=0||line.substitutes?.length||[line.prepLossPercent,line.cookLossPercent,line.wastagePercent??0].some(n=>!Number.isFinite(n)||n<0||n>90))throw Error('Unsupported or invalid BOM line.');
 const sub=resolveSemiFinishedRecipe(line,recipes,ingredients);
 const semi=!!sub||!!line.semiFinishedRecipeId||!!ing.semiFinishedRecipeId||ing.defaultClassification==='SEMI_FINISHED'||line.lineType==='SEMI_FINISHED'||line.roleInRecipe==='SEMI_FINISHED';
 if(semi&&(!sub||!sub.approved||sub.targetType!=='SEMI_FINISHED'||sub.semiFinishedIngredientId!==ing.id||ing.semiFinishedRecipeId!==sub.id||line.lineType==='PACKAGING'||line.roleInRecipe==='PACKAGING'||line.roleInRecipe==='CONSUMABLE'))throw Error('Semi-finished BOM mapping is not verified.');
}
