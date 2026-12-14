import type {Ingredient,PurchaseBatch,Supplier} from '../types/domain';
import {normalizeUnit} from '../engines/unitConversionEngine';
import {reconcileInventoryBaseline} from './posInventoryBaseline';

const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(s);
const ref=(s:unknown):s is string=>typeof s==='string'&&s.trim().length>0&&s.length<=150;
const qty=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&Number(n.toFixed(6))===n;
const money=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const day=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const instant=(s:string)=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const unique=(s:string[])=>new Set(s).size===s.length;
export interface OpeningCountEvidence {ingredientId:string;storageUnit:string;countedQty:number;countReference:string}
export interface OpeningLotEvidence {id:string;ingredientId:string;supplierId:string;batchCode:string;storageUnit:string;countedQty:number;capitalizedValuePaise:number;valuationReference:string;receivedAt:string;expiryDate?:string}
export interface OpeningStockEvidence {branchId:string;countedAt:string;businessDay:string;sourceRevision:string;preparedBy:string;counts:OpeningCountEvidence[];lots:OpeningLotEvidence[];expectedValuePaise:number}

/** Pure first-opening review, not a stock writer or approval. Never create
 * opening semi-finished stock: actual manufacture must consume raw lots. */
export function planOpeningStockReview(input:OpeningStockEvidence,ingredients:Ingredient[],suppliers:Supplier[]){
 if(input.branchId!=='branch_valayapatty'||!instant(input.countedAt)||!day(input.businessDay)||
 new Date(Date.parse(input.countedAt)+330*60000).toISOString().slice(0,10)!==input.businessDay||
 !ref(input.sourceRevision)||!id(input.preparedBy)||!money(input.expectedValuePaise)||
 !Array.isArray(input.counts)||!Array.isArray(input.lots)||input.lots.length>1000||
 ingredients.length!==9||!unique(ingredients.map(i=>i.id))||!unique(suppliers.map(s=>s.id)))throw Error('Explicit scoped opening count and valuation evidence required.');
 const direct=ingredients.filter(i=>i.active===true&&['RAW_MATERIAL','PACKAGING'].includes(String(i.defaultClassification))&&!i.semiFinishedRecipeId);
 const semi=ingredients.filter(i=>i.active===true&&i.defaultClassification==='SEMI_FINISHED'&&!!i.semiFinishedRecipeId);
 if(direct.length!==7||semi.length!==2||input.counts.length!==direct.length||
 !unique(input.counts.map(c=>c.ingredientId))||!unique(input.lots.map(l=>l.id)))throw Error('Exact direct material count coverage and unique lots required.');
 const totals=new Map<string,number>();
 for(const c of input.counts){
  const i=direct.find(x=>x.id===c.ingredientId);
  if(!i||!qty(c.countedQty)||!ref(c.countReference)||c.storageUnit!==normalizeUnit(i.storageUnit||i.unit))throw Error('Count evidence and storage unit required.');
  totals.set(c.ingredientId,0);
 }
 const batches:PurchaseBatch[]=[],lotKeys:string[]=[];
 let totalValue=0;
 for(const l of input.lots){
  const i=direct.find(x=>x.id===l.ingredientId);
  if(!i||!totals.has(l.ingredientId)||!id(l.id)||!id(l.supplierId)||!suppliers.some(s=>s.id===l.supplierId&&s.active===true)||
  !ref(l.batchCode)||!ref(l.valuationReference)||l.storageUnit!==normalizeUnit(i.storageUnit||i.unit)||
  !qty(l.countedQty)||l.countedQty<=0||!money(l.capitalizedValuePaise)||l.capitalizedValuePaise<=0||
  !instant(l.receivedAt)||l.receivedAt>input.countedAt||
  (i.perishable&&!l.expiryDate)||(l.expiryDate!==undefined&&(!day(l.expiryDate)||l.expiryDate<input.businessDay)))throw Error('Valid supplier, counted lot, receipt date, capitalized value and expiry evidence required.');
  const unitCostPaise=l.capitalizedValuePaise/l.countedQty;
  const unitCostMicroPaise=Math.round(unitCostPaise*10000);
  if(!Number.isFinite(unitCostPaise)||!Number.isSafeInteger(unitCostMicroPaise)||unitCostMicroPaise<=0)throw Error('Unsupported lot unit valuation.');
  lotKeys.push(JSON.stringify([l.ingredientId,l.supplierId,l.batchCode.trim().toUpperCase()]));
  totals.set(l.ingredientId,Number((totals.get(l.ingredientId)!+l.countedQty).toFixed(6)));
  totalValue+=l.capitalizedValuePaise;
  batches.push({id:l.id,branchId:input.branchId,ingredientId:l.ingredientId,supplierId:l.supplierId,batchCode:l.batchCode.trim(),initialQty:l.countedQty,remainingQty:l.countedQty,unitCostPaise,unitCostMicroPaise,originalInvoiceTotalPaise:l.capitalizedValuePaise,remainingInvoiceValuePaise:l.capitalizedValuePaise,receivedAt:l.receivedAt,...(l.expiryDate?{expiryDate:l.expiryDate}:{}),sourceType:'OPENING',status:'ACTIVE'});
 }
 if(!unique(lotKeys)||input.counts.some(c=>totals.get(c.ingredientId)!==c.countedQty)||!money(totalValue)||totalValue!==input.expectedValuePaise)throw Error('Physical counts, unique supplier lots and source valuation must reconcile.');
 const baseline=reconcileInventoryBaseline(input.branchId,ingredients,batches);
 return {batches,baseline,sourceRevision:input.sourceRevision,preparedBy:input.preparedBy,state:'REVIEW_ONLY' as const,independentVerificationRequired:true,journalApprovalRequired:true,productionClearance:false,stockWritten:false};
}
