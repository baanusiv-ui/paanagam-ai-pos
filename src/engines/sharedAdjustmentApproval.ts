import type {Product,Shift} from '../types/domain';
import type {CheckoutActor,CheckoutInput} from './sharedCheckoutEngine';
import type {BillAdjustment} from './billAdjustmentEngine';
import {assertIndependentAdjustmentApproval,planBillAdjustment} from './billAdjustmentEngine';
import {validateCanonicalCart} from './posEngine';
import {canAccessModule} from '../utils/rbac';
export type AdjustmentCart=Pick<CheckoutInput,'txId'|'shiftId'|'orderType'|'lines'|'discountPercent'>;
export type SharedAdjustmentReview={id:string;requester:CheckoutActor;cart:AdjustmentCart;cartFingerprint:string;adjustment:BillAdjustment;status:'SUBMITTED'|'APPROVED'|'TAX_REVIEW_REQUIRED'|'REJECTED'|'CONSUMED';createdAt:string;reviewer?:CheckoutActor;reviewedAt?:string;reviewNote?:string;consumedAt?:string;quote:ReturnType<typeof planBillAdjustment>};
const validId=(s:unknown)=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
export function adjustmentQuote(cart:AdjustmentCart,products:Product[],adjustment:BillAdjustment){
 if(!validId(cart.txId)||!validId(cart.shiftId)||!['DINE_IN','TAKEAWAY'].includes(cart.orderType)||cart.discountPercent!==0||!Array.isArray(cart.lines)||!cart.lines.length||cart.lines.length>50)throw Error('Valid single-adjustment cart required.');
 if(!adjustment||!['FIXED','COMPLIMENTARY'].includes(adjustment.kind)||typeof adjustment.reason!=='string')throw Error('Invalid adjustment.');
 const lines=validateCanonicalCart(cart.lines.map(l=>{
  const product=products.find(p=>p.id===l.productId);
  if(!product||!Array.isArray(l.modifierIds)||l.modifierIds.length||product.modifierBomRules?.length)throw Error('Unsupported adjustment cart item or modifier.');
  return {product,qty:l.qty,selectedModifiers:[],sizeVariant:l.sizeVariant,orderType:cart.orderType};
 }),products,true);
 // Canonical ordered cart and commercial snapshot; no reliance on caller-supplied totals.
 const cartFingerprint=JSON.stringify([cart.txId,cart.shiftId,cart.orderType,cart.discountPercent,lines.map(l=>[l.product.id,l.qty,l.sizeVariant??'REGULAR',l.product.pricePaise,l.product.taxRatePercent,l.product.taxInclusive,l.product.recipeId??null,l.product.productType??'RECIPE',l.product.sizeOptions?.map(s=>[s.variant,s.pricePaise])??[],l.product.resaleIngredientId??null,l.product.resaleSupplierId??null,l.product.resaleStorageQtyPerSale??null])]);
 return {cartFingerprint,quote:planBillAdjustment(lines,adjustment)};
}
export function submitSharedAdjustment(id:string,requester:CheckoutActor,cart:AdjustmentCart,products:Product[],shift:Shift,adjustment:BillAdjustment,now:string):SharedAdjustmentReview{
 if(!validId(id)||!validId(requester.uid)||!validId(requester.branchId)||requester.branchId==='ALL'||!canAccessModule(requester.role,'pos_billing')||!shift||shift.id!==cart.shiftId||shift.branchId!==requester.branchId||shift.cashierUid!==requester.uid||shift.status!=='OPEN')throw Error('Open authorized cashier shift required.');
 const cleanCart:AdjustmentCart={txId:cart.txId,shiftId:cart.shiftId,orderType:cart.orderType,discountPercent:cart.discountPercent,lines:cart.lines.map(l=>({productId:l.productId,qty:l.qty,modifierIds:l.modifierIds,...(l.sizeVariant?{sizeVariant:l.sizeVariant}:{})}))};
 const cleanAdjustment:BillAdjustment=adjustment.kind==='FIXED'?{kind:'FIXED',amountPaise:adjustment.amountPaise,reason:adjustment.reason.trim()}:{kind:'COMPLIMENTARY',reason:adjustment.reason.trim()};
 const quoted=adjustmentQuote(cleanCart,products,cleanAdjustment);
 return {id,requester,cart:cleanCart,...quoted,adjustment:cleanAdjustment,status:'SUBMITTED',createdAt:now};
}
export function reviewSharedAdjustment(review:SharedAdjustmentReview,reviewer:CheckoutActor,decision:'APPROVE'|'REJECT',note:string,now:string):SharedAdjustmentReview{
 assertIndependentAdjustmentApproval(review.requester,reviewer);
 if(review.status!=='SUBMITTED'||!['APPROVE','REJECT'].includes(decision)||typeof note!=='string'||note.length>500||(decision==='REJECT'&&!note.trim()))throw Error('Invalid review decision.');
 return {...review,reviewer,reviewedAt:now,reviewNote:note.trim(),status:decision==='REJECT'?'REJECTED':review.adjustment.kind==='COMPLIMENTARY'?'TAX_REVIEW_REQUIRED':'APPROVED'};
}
export function assertApprovedFixedAdjustment(review:SharedAdjustmentReview|undefined,actor:CheckoutActor,cart:AdjustmentCart,products:Product[],now:string){
 if(!review||review.status!=='APPROVED'||review.adjustment.kind!=='FIXED'||!review.reviewer||review.requester.uid!==actor.uid||review.requester.branchId!==actor.branchId||review.requester.role!==actor.role||!review.reviewedAt)throw Error('Approved fixed discount required.');
 assertIndependentAdjustmentApproval(actor,review.reviewer);
 const age=Date.parse(now)-Date.parse(review.reviewedAt);
 if(!Number.isFinite(age)||age<0||age>15*60*1000)throw Error('Adjustment approval expired.');
 const q=adjustmentQuote(cart,products,review.adjustment);
 if(q.cartFingerprint!==review.cartFingerprint||JSON.stringify(q.quote)!==JSON.stringify(review.quote))throw Error('Approved cart or price changed.');
 return review.adjustment;
}
