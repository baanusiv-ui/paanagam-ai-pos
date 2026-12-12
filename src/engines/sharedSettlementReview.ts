import type {Shift,Sale} from '../types/domain';
import type {CheckoutActor} from './sharedCheckoutEngine';
import type {LedgerRefund} from './sharedLedgerReport';
import {canApproveAdjustment} from './billAdjustmentEngine';
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const money=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
export type DrawerAttribution={refundId:string;branchId:string;shiftId:string;cashPaise:number;refundActorUid:string;cashierUid:string;reviewerUid:string;evidenceRef:string;reviewedAt:string};
export function cashRefundAmount(r:LedgerRefund){return r.settlements.filter(t=>t.method==='CASH').reduce((n,t)=>n+t.amountPaise,0);}
export function refundWithinDrawer(r:LedgerRefund,s:Shift){
 const time=Date.parse(r.createdAt),open=Date.parse(s.openedAt),close=s.closedAt?Date.parse(s.closedAt):Infinity;
 return r.branchId===s.branchId&&Number.isFinite(time)&&Number.isFinite(open)&&time>=open&&time<=close&&(s.status==='OPEN'&&!s.closedAt||s.status==='CLOSED'&&!!s.closedAt&&Number.isFinite(close)&&close>=open);
}
export function planDrawerAttribution(actor:CheckoutActor,refund:LedgerRefund,shift:Shift,evidenceRef:string,now:string):DrawerAttribution{
 const cashPaise=cashRefundAmount(refund);
 if(!id(actor.uid)||!canApproveAdjustment(actor.role)||!id(refund.actorUid)||!id(shift.cashierUid)||actor.uid===refund.actorUid||actor.uid===shift.cashierUid||actor.branchId!==refund.branchId||!refundWithinDrawer(refund,shift)||!money(cashPaise)||cashPaise<=0||typeof evidenceRef!=='string'||!evidenceRef.trim()||evidenceRef.length>100||!Number.isFinite(Date.parse(now))||Date.parse(now)<Date.parse(refund.createdAt))throw Error('Independent reviewer, eligible paying shift and test evidence reference required.');
 return {refundId:refund.id,branchId:actor.branchId,shiftId:shift.id,cashPaise,refundActorUid:refund.actorUid!,cashierUid:shift.cashierUid,reviewerUid:actor.uid,evidenceRef:evidenceRef.trim(),reviewedAt:now};
}
export function validateDrawerAttributions(branch:string,refunds:LedgerRefund[],shifts:Shift[],rows:DrawerAttribution[]){
 if(new Set(rows.map(x=>x.refundId)).size!==rows.length)throw Error('Duplicate drawer attribution.');
 for(const row of rows){
  const r=refunds.find(x=>x.id===row.refundId),s=shifts.find(x=>x.id===row.shiftId);
  if(!r||!s||row.branchId!==branch||!refundWithinDrawer(r,s)||r.branchId!==branch||!money(row.cashPaise)||row.cashPaise<=0||row.cashPaise!==cashRefundAmount(r)||row.refundActorUid!==r.actorUid||row.cashierUid!==s.cashierUid||!id(row.reviewerUid)||row.reviewerUid===row.refundActorUid||row.reviewerUid===row.cashierUid||typeof row.evidenceRef!=='string'||!row.evidenceRef.trim()||row.evidenceRef.length>100||!Number.isFinite(Date.parse(row.reviewedAt))||Date.parse(row.reviewedAt)<Date.parse(r.createdAt))throw Error('Unreconciled drawer attribution.');
 }
}
export function drawerReview(shift:Shift,sales:Sale[],refunds:LedgerRefund[],rows:DrawerAttribution[]){
 const related=sales.filter(s=>s.shiftId===shift.id);
 if(!money(shift.openingCashPaise)||related.some(s=>s.branchId!==shift.branchId||s.cashierUid!==shift.cashierUid))throw Error('Invalid drawer opening or sale ownership.');
 const cashSales=related.flatMap(s=>s.paymentSplits).filter(t=>t.method==='CASH').reduce((n,t)=>n+t.amountPaise,0);
 const attributed=rows.filter(r=>r.shiftId===shift.id).reduce((n,r)=>n+r.cashPaise,0);
 const pending=refunds.filter(r=>!rows.some(x=>x.refundId===r.id)&&cashRefundAmount(r)>0&&refundWithinDrawer(r,shift)).reduce((n,r)=>n+cashRefundAmount(r),0);
 const subtotal=shift.openingCashPaise+cashSales-attributed;
 if(![cashSales,attributed,pending,shift.openingCashPaise+cashSales].every(money)||!Number.isSafeInteger(subtotal))throw Error('Unsafe drawer reconciliation amount.');
 return {attributedCashRefundPaise:attributed,unattributedEligibleCashRefundPaise:pending,drawerSubtotalPaise:subtotal,finalSettlementAllowed:false as const};
}
