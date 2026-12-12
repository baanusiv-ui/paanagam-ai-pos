import type {FinishedGoodsBatch,ProductionBatch,JournalEntry} from '../types/domain';
import {isBatchEligibleForConsumption} from './fifoEngine';
export type ValuedFinishedLot=FinishedGoodsBatch&{originalValuePaise:number;remainingValuePaise:number;packing?:{id:string;costPaise:number;packedUnits:number}};
const money=(n:number)=>Number.isSafeInteger(n)&&n>=0;
export function verifyFinishedStock(lots:ValuedFinishedLot[],production:ProductionBatch[],journals:JournalEntry[],branch:string){
 if(new Set(lots.map(l=>l.id)).size!==lots.length||new Set(lots.map(l=>l.productionBatchId)).size!==lots.length)throw Error('Duplicate finished lot or production source.');
 for(const l of lots){
  const source=production.find(p=>p.id===l.productionBatchId),journal=journals.find(j=>j.id==='je_prod_'+l.productionBatchId);
  if(!source||source.branchId!==branch||source.status!=='COMPLETED'||source.targetType!=='FINISHED_PRODUCT'||source.productId!==l.productId||l.branchId!==branch||source.actualYieldQtyBase!==l.initialQty||source.expiryDate!==l.expiryDate||source.semiFinishedRecipeId!==l.recipeId||!/^\d{4}-\d{2}-\d{2}$/.test(l.expiryDate)||!Number.isFinite(Date.parse(l.expiryDate))||!Number.isFinite(Date.parse(l.producedAt))||!Number.isSafeInteger(l.initialQty)||l.initialQty<=0||!Number.isSafeInteger(l.qtyAvailable)||l.qtyAvailable<0||l.qtyAvailable>l.initialQty||!Number.isFinite(l.unitCostPaise)||l.unitCostPaise<=0||!money(l.originalValuePaise)||l.originalValuePaise<=0||!money(l.remainingValuePaise)||l.remainingValuePaise>l.originalValuePaise+(l.packing?.costPaise??0)||(l.qtyAvailable===0&&l.remainingValuePaise!==0)||l.originalValuePaise!==source.actualTotalCostPaise-source.wastageCostPaise||Math.abs(l.unitCostPaise-l.originalValuePaise/l.initialQty)>0.0001||!journal||journal.branchId!==branch||journal.totalDebitPaise!==journal.totalCreditPaise||journal.lines.filter(x=>x.accountCode==='1210').reduce((s,x)=>s+x.debitPaise-x.creditPaise,0)!==l.originalValuePaise)throw Error('Unreconciled finished lot '+l.id);
  if(l.packing){
   const pk=l.packing,j=journals.find(x=>x.id==='je_pack_'+pk.id);
   if(!pk.id||!money(pk.costPaise)||pk.costPaise<=0||!Number.isSafeInteger(l.originalValuePaise+pk.costPaise)||pk.packedUnits!==l.initialQty||!j||j.branchId!==branch||j.referenceId!==l.id||j.totalDebitPaise!==pk.costPaise||j.totalCreditPaise!==pk.costPaise||j.lines.length!==2||!j.lines.some(x=>x.accountCode==='1210'&&x.debitPaise===pk.costPaise&&x.creditPaise===0)||!j.lines.some(x=>x.accountCode==='1200'&&x.creditPaise===pk.costPaise&&x.debitPaise===0))throw Error('Unreconciled packing provenance '+l.id);
  }
 }
}
export function consumeFinishedStock(lots:ValuedFinishedLot[],branch:string,productId:string,qty:number,day:string){
 if(!Number.isSafeInteger(qty)||qty<0||!branch||branch==='ALL'||!productId)throw Error('Invalid finished stock demand.');
 if(new Set(lots.map(l=>l.id)).size!==lots.length)throw Error('Duplicate finished stock lot.');
 let remaining=qty;const updates=new Map<string,ValuedFinishedLot>(),allocations:{lot:ValuedFinishedLot;qty:number;costPaise:number}[]=[];
 for(const l of lots.filter(l=>l.productId===productId&&isBatchEligibleForConsumption(l,branch,day)).sort((a,b)=>a.expiryDate.localeCompare(b.expiryDate)||a.producedAt.localeCompare(b.producedAt)||a.id.localeCompare(b.id))){
  if(remaining===0)break;
  if(!Number.isSafeInteger(l.qtyAvailable)||l.qtyAvailable<=0||!money(l.remainingValuePaise))throw Error('Invalid finished stock balance.');
  const take=Math.min(remaining,l.qtyAvailable),costPaise=take===l.qtyAvailable?l.remainingValuePaise:Math.round(l.remainingValuePaise*take/l.qtyAvailable);
  if(!money(costPaise)||costPaise<=0||costPaise>l.remainingValuePaise)throw Error('Unverified finished stock value.');
  updates.set(l.id,{...l,qtyAvailable:l.qtyAvailable-take,remainingValuePaise:l.remainingValuePaise-costPaise});allocations.push({lot:l,qty:take,costPaise});remaining-=take;
 }
 if(remaining!==0)throw Error('Insufficient eligible finished goods; fresh BOM fallback is disabled.');
 return {lots:lots.map(l=>updates.get(l.id)??l),allocations,costPaise:allocations.reduce((s,a)=>s+a.costPaise,0)};
}
