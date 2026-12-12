import {FinishedGoodsBatch,ProductionBatch,PurchaseBatch,Ingredient,UserRole} from '../types/domain';
import {consumeIngredientFIFO,isBatchEligibleForConsumption} from './fifoEngine';
import {normalizeUnit} from './unitConversionEngine';
import {canExecuteProduction} from '../utils/rbac';

export interface PackingMaterial {ingredientId:string;qtyPerPack:number;}
export interface PackingPlanInput {batchId:string;packs:number;unitsPerPack:number;materials:PackingMaterial[];notes:string;}
export interface PackingPlan {
 id:string;branchId:string;batchId:string;productId:string;batchNumber:string;productionBatchId:string;
 packs:number;unitsPerPack:number;finishedUnits:number;expiryDate:string;plannedBy:string;createdAt:string;notes:string;
 materials:{ingredientId:string;name:string;unit:string;requiredQty:number;availableQty:number;shortageQty:number;estimatedCostPaise:number|null}[];
 estimatedMaterialCostPaise:number|null;status:'PLANNED';
}
const round=(n:number)=>Number(n.toFixed(6));
const validPositive=(n:number)=>Number.isFinite(n)&&n>0&&round(n)===n;
const dayValid=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
export function planPacking(p:{id:string;input:PackingPlanInput;actor:{uid:string;role:UserRole;branchId:string};finished:FinishedGoodsBatch[];production:ProductionBatch[];ingredients:Ingredient[];batches:PurchaseBatch[];prior:PackingPlan[];day:string;now:string}):PackingPlan {
 const {id,input,actor,finished,production,ingredients,batches,prior,day,now}=p;
 if(!id||prior.some(x=>x.id===id)||!actor.uid||!canExecuteProduction(actor.role)||!actor.branchId||actor.branchId==='ALL'||!dayValid(day))throw Error('Authorized production role and specific branch required.');
 const fg=finished.find(x=>x.id===input.batchId&&x.branchId===actor.branchId);
 if(!fg||!fg.productionBatchId||!dayValid(fg.expiryDate)||!isBatchEligibleForConsumption(fg,actor.branchId,day))throw Error('Select an eligible traceable finished-goods batch.');
 const source=production.find(x=>x.id===fg.productionBatchId&&x.branchId===actor.branchId&&x.status==='COMPLETED'&&x.targetType==='FINISHED_PRODUCT'&&x.productId===fg.productId);
 if(!source)throw Error('Completed matching production record required.');
 if(!Number.isSafeInteger(input.packs)||input.packs<=0||!Number.isSafeInteger(input.unitsPerPack)||input.unitsPerPack<=0)throw Error('Pack count and units per pack must be positive whole numbers.');
 const finishedUnits=input.packs*input.unitsPerPack;
 const reserved=prior.filter(x=>x.branchId===actor.branchId&&x.batchId===fg.id).reduce((s,x)=>s+x.finishedUnits,0);
 if(!Number.isSafeInteger(finishedUnits)||finishedUnits>fg.qtyAvailable-reserved)throw Error('Requested packs exceed unplanned finished units.');
 if(!input.materials.length||input.materials.length>100||new Set(input.materials.map(x=>x.ingredientId)).size!==input.materials.length)throw Error('Select 1–100 unique packaging materials.');
 const materials=input.materials.map(m=>{
  const ing=ingredients.find(x=>x.id===m.ingredientId&&x.active!==false&&x.defaultClassification==='PACKAGING');
  if(!ing||!validPositive(m.qtyPerPack))throw Error('Active packaging item and valid quantity per pack required.');
  const requiredQty=round(input.packs*m.qtyPerPack);
  if(!validPositive(requiredQty))throw Error('Invalid packing material quantity.');
  const lots=batches.filter(x=>x.ingredientId===ing.id&&isBatchEligibleForConsumption(x,actor.branchId,day));
  const stock=lots.reduce((s,x)=>s+x.remainingQty,0);
  const previouslyPlanned=prior.filter(x=>x.branchId===actor.branchId).flatMap(x=>x.materials).filter(x=>x.ingredientId===ing.id).reduce((s,x)=>s+x.requiredQty,0);
  const availableQty=round(Math.max(0,stock-previouslyPlanned));
  const shortageQty=round(Math.max(0,requiredQty-availableQty));
  // Preview after earlier local plans, without mutating the input batches.
  const remaining=consumeIngredientFIFO(lots,actor.branchId,ing.id,Math.min(stock,previouslyPlanned),'packing-preview-prior',true,day).updatedBatches;
  const allocation=consumeIngredientFIFO(remaining,actor.branchId,ing.id,requiredQty,'packing-preview',true,day);
  const verified=shortageQty===0&&allocation.shortfallQty===0&&allocation.allocations.length>0&&allocation.allocations.every(a=>Number.isFinite(a.unitCostPaise)&&a.unitCostPaise>0);
  return {ingredientId:ing.id,name:ing.name,unit:normalizeUnit(ing.storageUnit||ing.unit),requiredQty,availableQty,shortageQty,estimatedCostPaise:verified?allocation.totalCostPaise:null};
 });
 const estimatedMaterialCostPaise=materials.every(m=>m.estimatedCostPaise!==null)?materials.reduce((s,m)=>s+m.estimatedCostPaise!,0):null;
 return {id,branchId:actor.branchId,batchId:fg.id,productId:fg.productId,batchNumber:fg.batchNumber,productionBatchId:source.id,packs:input.packs,unitsPerPack:input.unitsPerPack,finishedUnits,expiryDate:fg.expiryDate,plannedBy:actor.uid,createdAt:now,notes:input.notes.trim(),materials,estimatedMaterialCostPaise,status:'PLANNED'};
}
