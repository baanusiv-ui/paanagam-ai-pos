import {createHash} from 'node:crypto';
import type {Ingredient,PurchaseBatch} from '../types/domain';
import type {ValuedFinishedLot} from '../engines/sharedFinishedStock';
import {normalizeUnit} from '../engines/unitConversionEngine';
export interface InventoryBaselineManifest {
 branchId:string;state:'RECONCILED_READ_ONLY';sourceRevision:string;digest:string;lotCount:number;valuePaise:number;preparedBy:string;verifiedBy:string;legacyWritesFrozen:boolean;finishedDigest?:string;
}
const safeId=(s:unknown)=>typeof s==='string'&&s.length>0&&s.length<=200&&!s.includes('/');
const qty=(n:number)=>Number.isFinite(n)&&n>=0&&Number(n.toFixed(6))===n;
const day=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
export function reconcileInventoryBaseline(branchId:string,ingredients:Ingredient[],lots:PurchaseBatch[]){
 if(!safeId(branchId)||branchId==='ALL'||lots.length>1000||ingredients.length>500)throw Error('Invalid or oversized inventory baseline.');
 if(new Set(lots.map(l=>l.id)).size!==lots.length||new Set(ingredients.map(i=>i.id)).size!==ingredients.length)throw Error('Duplicate lot or ingredient identifier.');
 const master=new Map(ingredients.map(i=>[i.id,i]));
 const rows=lots.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(l=>{
  const i=master.get(l.ingredientId);
  if(!safeId(l.id)||l.branchId!==branchId||!i||!safeId(l.ingredientId)||!safeId(l.supplierId)||!l.batchCode?.trim()||!qty(l.initialQty)||!qty(l.remainingQty)||l.initialQty<=0||l.remainingQty>l.initialQty||!Number.isFinite(l.unitCostPaise)||l.unitCostPaise<=0||!Number.isSafeInteger(l.originalInvoiceTotalPaise)||l.originalInvoiceTotalPaise!<=0||!Number.isSafeInteger(l.remainingInvoiceValuePaise)||l.remainingInvoiceValuePaise!<0||l.remainingInvoiceValuePaise!>l.originalInvoiceTotalPaise!||(l.remainingQty===0&&l.remainingInvoiceValuePaise!==0)||!Number.isFinite(Date.parse(l.receivedAt))||!['ACTIVE','QUARANTINED','REJECTED','EXPIRED'].includes(l.status??'ACTIVE')||!['PURCHASE','PRODUCTION','OPENING'].includes(l.sourceType??'')||(i.perishable&&!l.expiryDate)||(l.expiryDate&&!day(l.expiryDate)))throw Error('Unreconciled inventory lot: '+l.id);
  return [l.id,l.ingredientId,l.supplierId,l.batchCode,l.initialQty,l.remainingQty,l.unitCostPaise,l.unitCostMicroPaise??null,l.originalInvoiceTotalPaise,l.remainingInvoiceValuePaise,l.receivedAt,l.expiryDate??null,l.status??'ACTIVE',l.sourceType,l.productionBatchId??null,l.idempotencyKey??null,normalizeUnit(i.storageUnit||i.unit),...(l.expiresAt===undefined?[]:[l.expiresAt])];
 });
 const valuePaise=lots.reduce((s,l)=>s+l.remainingInvoiceValuePaise!,0);
 if(!Number.isSafeInteger(valuePaise))throw Error('Invalid reconciled inventory valuation.');
 const units=ingredients.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(i=>[i.id,normalizeUnit(i.storageUnit||i.unit),i.active!==false,i.perishable===true]);
 const digest=createHash('sha256').update(JSON.stringify([branchId,units,rows])).digest('hex');
 return {digest,lotCount:lots.length,valuePaise};
}
export function assertInventoryBaseline(manifest:InventoryBaselineManifest|undefined,branchId:string,ingredients:Ingredient[],lots:PurchaseBatch[]){
 if(!manifest||manifest.state!=='RECONCILED_READ_ONLY'||manifest.branchId!==branchId||manifest.legacyWritesFrozen!==true||!manifest.sourceRevision||!manifest.preparedBy||!manifest.verifiedBy||manifest.preparedBy===manifest.verifiedBy)throw Error('Reconciled read-only inventory baseline and independent verification required.');
 const actual=reconcileInventoryBaseline(branchId,ingredients,lots);
 if(actual.digest!==manifest.digest||actual.lotCount!==manifest.lotCount||actual.valuePaise!==manifest.valuePaise)throw Error('Inventory baseline no longer matches the verified reconciliation.');
 return actual;
}

export function finishedInventoryDigest(lots:ValuedFinishedLot[]){
 const rows=lots.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(l=>[l.id,l.branchId,l.productId,l.recipeId,l.batchNumber,l.productionBatchId??null,l.initialQty,l.qtyAvailable,l.unitCostPaise,l.originalValuePaise,l.remainingValuePaise,l.expiryDate,l.producedAt,l.status??'ACTIVE',l.packing?[l.packing.id,l.packing.costPaise,l.packing.packedUnits]:null]);
 return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}
export function assertFinishedInventoryDigest(manifest:InventoryBaselineManifest|undefined,lots:ValuedFinishedLot[]){
 if((lots.length||manifest?.finishedDigest!==undefined)&&manifest?.finishedDigest!==finishedInventoryDigest(lots))throw Error('Finished stock reconciliation digest missing or changed.');
}
