import type {Product} from '../types/domain';
import type {CheckoutInput} from './sharedCheckoutEngine';
import {resolveUnitPriceForSize} from './posEngine';
// A price snapshot, not an authorization or inventory reservation.
export function checkoutQuoteFingerprint(input:Pick<CheckoutInput,'lines'|'orderType'|'discountPercent'|'adjustmentApprovalId'>,products:Product[],gstRevision?:string){
 if(!Array.isArray(input.lines)||!input.lines.length||input.lines.length>50)throw Error('Invalid checkout quote.');
 return JSON.stringify([input.orderType,input.discountPercent,input.adjustmentApprovalId??null,input.lines.map(l=>{
  const product=products.find(p=>p.id===l.productId);
  if(!product||!product.available||!Number.isSafeInteger(l.qty)||l.qty<=0||!Array.isArray(l.modifierIds)||l.modifierIds.length)throw Error('Unverified checkout quote item.');
  return [product.id,l.qty,l.sizeVariant??'REGULAR',resolveUnitPriceForSize(product,l.sizeVariant),product.taxRatePercent,product.taxInclusive,product.recipeId??null,product.productType??null,product.resaleIngredientId??null,product.resaleSupplierId??null,product.resaleStorageQtyPerSale??null,...(product.inventoryTracking?[product.inventoryTracking]:[])];
 }),...(gstRevision?['GST_DORMANT',gstRevision]:[])]);
}
