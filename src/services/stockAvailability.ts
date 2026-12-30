import {isBatchEligibleForConsumption,isBatchExpired,getReferenceDateDay} from '../engines/fifoEngine';
import type {Ingredient,PurchaseBatch} from '../types/domain';

/** Read-only projection from a single scoped ledger snapshot. An expired lot
 * may still have a recorded balance; it must never appear as usable stock.
 * No quantity or status is changed by this projection. */
export function confirmedExpired(lot:PurchaseBatch,asOf:string){
 if(lot.status==='EXPIRED')return true;
 try{
  if(lot.expiryDate&&(typeof lot.expiryDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(lot.expiryDate)))return false;
  if(lot.expiryDate)getReferenceDateDay(lot.expiryDate);
  if(lot.expiresAt!==undefined){
   if(!lot.expiryDate||!lot.expiresAt.includes('T'))return false;
   getReferenceDateDay(lot.expiresAt);
  }
  return isBatchExpired(lot,asOf);
 }catch{return false;}
}
export function projectStockAvailability(ingredients:Ingredient[],lots:PurchaseBatch[],branchId:string,asOf:string){
 getReferenceDateDay(asOf);
 if(!asOf.includes('T'))throw Error('Stock projection requires a timestamp');
 return ingredients.map(i=>{
  const recorded=lots.filter(l=>l.ingredientId===i.id&&l.branchId===branchId&&Number.isFinite(l.remainingQty)&&l.remainingQty>0);
  const sum=(rows:PurchaseBatch[])=>rows.reduce((n,l)=>n+l.remainingQty,0);
  const quantity=sum(recorded.filter(l=>isBatchEligibleForConsumption(l,branchId,asOf)));
  const expiredQuantity=sum(recorded.filter(l=>confirmedExpired(l,asOf)));
  const recordedQuantity=sum(recorded);
  return {id:i.id,name:i.name,unit:i.storageUnit||i.unit,quantity,recordedQuantity,expiredQuantity,unavailableQuantity:Math.max(0,recordedQuantity-quantity)};
 });
}
