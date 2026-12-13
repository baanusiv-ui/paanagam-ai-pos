import type {Ingredient,PurchaseBatch,Product,Recipe,ProductionBatch,JournalEntry,StockMovement} from '../types/domain';
import type {CheckoutActor} from './sharedCheckoutEngine';
import {canExecuteProduction} from '../utils/rbac';
import {planPacking} from './packingEngine';
import type {PackingPlanInput} from './packingEngine';
import {verifyFinishedStock} from './sharedFinishedStock';
import type {ValuedFinishedLot} from './sharedFinishedStock';
import {consumeIngredientFIFO,getBatchRemainingValuePaise} from './fifoEngine';
import {createBalancedJournalEntry} from './accountingEngine';
export function planSharedPacking(p:{id:string;input:PackingPlanInput;actor:CheckoutActor;ingredients:Ingredient[];batches:PurchaseBatch[];finished:ValuedFinishedLot[];production:ProductionBatch[];journals:JournalEntry[];products:Product[];recipes:Recipe[];day:string;now:string}){
 const {id,input,actor,ingredients,batches,finished,production,journals,products,recipes,day,now}=p;
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)||!canExecuteProduction(actor.role)||!actor.uid||actor.branchId==='ALL')throw Error('Authorized packing actor required.');
 verifyFinishedStock(finished,production,journals,actor.branchId);
 const lot=finished.find(l=>l.id===input.batchId);
 if(!lot||lot.packing||lot.qtyAvailable!==lot.initialQty||lot.remainingValuePaise!==lot.originalValuePaise||input.unitsPerPack!==1||input.packs!==lot.initialQty)throw Error('Pack the entire untouched lot once, one existing sale unit per pack.');
 const product=products.find(x=>x.id===lot.productId),recipe=recipes.find(x=>x.id===lot.recipeId&&x.approved&&x.productId===lot.productId),source=production.find(x=>x.id===lot.productionBatchId);
 const policy=product?.sharedPackingPolicy;
 if(!product||product.productType==='RESALE'||product.recipeId!==lot.recipeId||!recipe||!source||!policy||!Number.isSafeInteger(policy.recipeVersion)||policy.recipeVersion!==recipe.version||source.recipeVersion!==recipe.version||!policy.materials.length||product.packagingCostPaise!==0||recipe.packagingCostPaise!==0||product.modifierBomRules?.length)throw Error('Verified recipe version and approved packing material policy required.');
 const lines=[...recipe.ingredients,...Object.values(recipe.orderTypePackaging??{}).flat()];
 if(lines.some(l=>l.lineType==='PACKAGING'||l.roleInRecipe==='PACKAGING'||l.semiFinishedRecipeId||l.lineType==='SEMI_FINISHED'||l.roleInRecipe==='SEMI_FINISHED'||ingredients.find(i=>i.id===l.ingredientId)?.defaultClassification==='PACKAGING'||policy.materials.some(m=>m.ingredientId===l.ingredientId))||Object.values(recipe.orderTypePackaging??{}).some(x=>x.length>0))throw Error('Existing BOM packaging or unresolved nested recipe; cannot double-charge packing.');
 const sort=(a:{ingredientId:string;qtyPerPack:number}[])=>JSON.stringify(a.slice().sort((a,b)=>a.ingredientId.localeCompare(b.ingredientId)).map(x=>[x.ingredientId,x.qtyPerPack]));
 if(sort(policy.materials)!==sort(input.materials))throw Error('Packing materials must match the approved policy.');
 const preview=planPacking({id,input,actor,finished,production,ingredients,batches,prior:[],day,now});
 if(preview.estimatedMaterialCostPaise===null||preview.estimatedMaterialCostPaise<=0||preview.materials.some(m=>m.shortageQty>0))throw Error('Insufficient verified packaging stock.');
 let next=batches.slice();const movements:StockMovement[]=[];
 for(const m of preview.materials){
  const result=consumeIngredientFIFO(next,actor.branchId,m.ingredientId,m.requiredQty,id,true,day);
  if(result.shortfallQty||result.totalCostPaise!==m.estimatedCostPaise||result.allocations.some(a=>a.qtyUsed<=0||!Number.isSafeInteger(a.totalCostPaise)||a.totalCostPaise<0))throw Error('Packing allocation no longer reconciles.');
  next=result.updatedBatches;
  for(const a of result.allocations){const key='pack-'+id+'-'+movements.length;movements.push({id:key,idempotencyKey:key,branchId:actor.branchId,ingredientId:m.ingredientId,batchId:a.batchId,movementType:'PACKING_CONSUME',qtyDeltaBase:-a.qtyUsed,unitCostPaise:a.unitCostPaise,totalCostPaise:a.totalCostPaise,referenceId:id,actorUid:actor.uid,createdAt:now});}
 }
 const cost=movements.reduce((s,m)=>s+m.totalCostPaise,0);
 const value=(a:PurchaseBatch[])=>a.reduce((s,l)=>s+getBatchRemainingValuePaise(l),0);
 if(!Number.isSafeInteger(cost)||cost!==preview.estimatedMaterialCostPaise||value(batches)-value(next)!==cost||!Number.isSafeInteger(lot.remainingValuePaise+cost))throw Error('Packing cost conservation failed.');
 const packed:ValuedFinishedLot={...lot,remainingValuePaise:lot.remainingValuePaise+cost,packing:{id,costPaise:cost,packedUnits:input.packs}};
 const journal={...createBalancedJournalEntry({id:'je_pack_'+id,branchId:actor.branchId,referenceId:lot.id,narration:'Additional packing material capitalization '+lot.batchNumber,postedBy:actor.uid,lines:[{accountCode:'1210',accountName:'Semi-Finished Production Inventory',debitPaise:cost,creditPaise:0},{accountCode:'1200',accountName:'Inventory (FIFO Stock)',debitPaise:0,creditPaise:cost}]}),date:now,createdAt:now};
 const finishedLots=finished.map(l=>l.id===lot.id?packed:l);
 verifyFinishedStock(finishedLots,production,[...journals,journal],actor.branchId);
 return {batches:next,finishedLots,movements,journal,record:{...preview,status:'PACKED' as const,materialCostPaise:cost,postedAt:now,journalId:journal.id}};
}
