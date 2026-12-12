import { CartLineInput, calculatePosTotals } from './posEngine';
import { UserRole } from '../types/domain';
export type BillAdjustment = {kind:'FIXED';amountPaise:number;reason:string} | {kind:'COMPLIMENTARY';reason:string};
export interface AdjustmentActor {uid:string;role:UserRole;branchId:string;}
export const canApproveAdjustment=(role:UserRole)=>['OWNER','SUPER_ADMIN','ADMIN','BRANCH_MANAGER','FRANCHISE_OWNER'].includes(role);
const money=(n:number)=>Number.isSafeInteger(n)&&n>=0;
export function planBillAdjustment(lines:CartLineInput[],adjustment:BillAdjustment){
 if(!lines.length||lines.some(l=>!Number.isInteger(l.qty)||l.qty<=0||!money(l.product.pricePaise)||!Number.isFinite(l.product.taxRatePercent)||l.product.taxRatePercent<0||l.product.taxRatePercent>100))throw Error('Valid cart required.');
 if(!adjustment.reason.trim()||adjustment.reason.trim().length>500)throw Error('Enter an adjustment reason (maximum 500 characters).');
 const original=calculatePosTotals(lines,0,0);
 if(!money(original.subtotalPaise)||!money(original.totalPaise)||original.subtotalPaise<=0)throw Error('Positive valid taxable subtotal required.');
 const base=original.items.map(i=>i.lineTotalPaise-i.taxPaise);
 if(base.some(n=>!money(n)))throw Error('Invalid cart valuation.');
 // Complimentary issue is not a taxable discount. Leave tax treatment unresolved.
 if(adjustment.kind==='COMPLIMENTARY')return {kind:adjustment.kind,originalSubtotalPaise:original.subtotalPaise,originalTotalPaise:original.totalPaise,discountPaise:null,taxPaise:null,totalPaise:null,lines:[],reason:adjustment.reason.trim(),requiresTaxReview:true};
 const discount=adjustment.amountPaise;
 if(!money(discount)||discount<=0||discount>=original.subtotalPaise)throw Error('Fixed taxable discount must be positive and below the subtotal. Use complimentary review for a free bill.');
 // Allocate exact integer paise proportionately, distributing remainder by largest fraction.
 const denominator=BigInt(original.subtotalPaise),amount=BigInt(discount);
 const parts=base.map((n,i)=>({i,paise:Number(BigInt(n)*amount/denominator),remainder:BigInt(n)*amount%denominator}));
 let residual=discount-parts.reduce((s,p)=>s+p.paise,0);
 const ranked=parts.slice().sort((a,b)=>a.remainder===b.remainder?a.i-b.i:a.remainder>b.remainder?-1:1);
 for(const p of ranked){if(residual<=0)break;if(p.paise<base[p.i]){p.paise++;residual--;}}
 if(residual!==0)throw Error('Discount allocation failed.');
 const adjusted=original.items.map((item,i)=>{
  const discountPaise=parts[i].paise,taxablePaise=base[i]-discountPaise;
  const taxPaise=Math.round(taxablePaise*item.taxRatePercent/100);
  return {productId:item.productId,name:item.name,originalTaxablePaise:base[i],discountPaise,taxablePaise,taxPaise,totalPaise:taxablePaise+taxPaise,taxRatePercent:item.taxRatePercent};
 });
 const taxPaise=adjusted.reduce((s,l)=>s+l.taxPaise,0),totalPaise=adjusted.reduce((s,l)=>s+l.totalPaise,0);
 if(!money(taxPaise)||!money(totalPaise)||totalPaise!==original.subtotalPaise-discount+taxPaise)throw Error('Adjusted totals do not reconcile.');
 return {kind:adjustment.kind,originalSubtotalPaise:original.subtotalPaise,originalTotalPaise:original.totalPaise,discountPaise:discount,taxPaise,totalPaise,lines:adjusted,reason:adjustment.reason.trim(),requiresTaxReview:false};
}
export function assertIndependentAdjustmentApproval(requester:AdjustmentActor,reviewer:AdjustmentActor){
 if(!requester.uid||!reviewer.uid||requester.uid===reviewer.uid||!requester.branchId||requester.branchId==='ALL'||requester.branchId!==reviewer.branchId||!canApproveAdjustment(reviewer.role))throw Error('Independent authorized reviewer in matching branch required.');
}
