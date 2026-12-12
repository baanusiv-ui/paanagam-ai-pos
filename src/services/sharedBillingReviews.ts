import type {AdjustmentCart,SharedAdjustmentReview} from '../engines/sharedAdjustmentApproval';
import type {RefundTender,PartialRefundInput} from '../engines/sharedPartialRefund';
import {request} from './sharedCheckoutTransport';
export type ReviewSummary=Pick<SharedAdjustmentReview,'id'|'cart'|'adjustment'|'status'|'quote'|'createdAt'>&{requesterUid:string;reviewedAt:string|null};
export type RefundSale={id:string;billNumber:string;createdAt:string;paymentStatus:string;totalPaise:number;items:{index:number;name:string;qty:number;netPaise:number;taxPaise:number;refundedQty:number}[];tenders:{method:RefundTender;remainingPaise:number}[]};
export async function readReviews(branch:string):Promise<ReviewSummary[]>{const d=await request(branch,'ADJUSTMENT_CONTEXT');if(d.ok!==true||!Array.isArray(d.reviews))throw Error('Review context unavailable.');return d.reviews;}
export async function readRefundSales(branch:string):Promise<RefundSale[]>{const d=await request(branch,'REFUND_CONTEXT');if(d.ok!==true||!Array.isArray(d.sales))throw Error('Refund context unavailable.');return d.sales;}
export function refundPreview(sale:RefundSale,lines:PartialRefundInput['lines']){
 if(new Set(lines.map(l=>l.index)).size!==lines.length)throw Error('Duplicate refund line.');
 let net=0,tax=0;
 for(const l of lines){
  const i=sale.items.find(x=>x.index===l.index);
  if(!i||!Number.isSafeInteger(l.qty)||l.qty<=0||l.qty+i.refundedQty>i.qty)throw Error('Invalid refund quantity.');
  const delta=(p:number)=>Number(BigInt(p)*BigInt(i.refundedQty+l.qty)/BigInt(i.qty)-BigInt(p)*BigInt(i.refundedQty)/BigInt(i.qty));
  net+=delta(i.netPaise);tax+=delta(i.taxPaise);
 }
 return {netPaise:net,taxPaise:tax,totalPaise:net+tax};
}
export function reviewCartMatches(review:ReviewSummary,cart:AdjustmentCart){return JSON.stringify(review.cart)===JSON.stringify(cart);}
