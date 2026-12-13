import type {Sale,JournalEntry,JournalLine} from '../types/domain';
import type {CheckoutActor} from './sharedCheckoutEngine';
import {canApprovePurchase} from './procurementEngine';
import {createBalancedJournalEntry} from './accountingEngine';
export type RefundTender='CASH'|'UPI'|'CARD';
export type PartialRefundInput={lines:{index:number;qty:number}[];settlements:{method:RefundTender;amountPaise:number;reference:string}[];reason:string;disposition:'DISCARDED_NO_RESTOCK'};
const methods:RefundTender[]=['CASH','UPI','CARD'];
const money=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const allocated=(amount:number,qty:number,total:number)=>Number(BigInt(amount)*BigInt(qty)/BigInt(total));
function totalsFor(sale:Sale,quantities:number[]){
 if(quantities.length!==sale.items.length)throw Error('Refund line count mismatch.');
 return sale.items.reduce((a,l,i)=>{
  if(!Number.isSafeInteger(l.qty)||l.qty<=0||!money(l.lineTotalPaise)||!money(l.taxPaise)||l.taxPaise>l.lineTotalPaise||!money(l.fifoCostPaise)||!money(quantities[i])||quantities[i]>l.qty)throw Error('Invalid original sale or refund quantities.');
  return {netPaise:a.netPaise+allocated(l.lineTotalPaise-l.taxPaise,quantities[i],l.qty),taxPaise:a.taxPaise+allocated(l.taxPaise,quantities[i],l.qty),cogsPaise:a.cogsPaise+allocated(l.fifoCostPaise,quantities[i],l.qty)};
 },{netPaise:0,taxPaise:0,cogsPaise:0});
}
export function checkOriginal(sale:Sale,journals:JournalEntry[]){
 const totals=totalsFor(sale,sale.items.map(i=>i.qty));
 if(!money(sale.totalPaise)||sale.totalPaise<=0||totals.netPaise+totals.taxPaise!==sale.totalPaise||totals.taxPaise!==sale.taxPaise||totals.cogsPaise!==sale.cogsPaise||!sale.paymentSplits.length||sale.paymentSplits.some(s=>!methods.includes(s.method as RefundTender)||!money(s.amountPaise)||s.amountPaise<=0)||new Set(sale.paymentSplits.map(s=>s.method)).size!==sale.paymentSplits.length||sale.paymentSplits.reduce((n,s)=>n+s.amountPaise,0)!==sale.totalPaise)throw Error('Original sale does not reconcile.');
 const revenue=journals.find(j=>j.id==='je_sale_'+sale.id);
 const sums=(code:string,side:'debitPaise'|'creditPaise')=>revenue?.lines.filter(l=>l.accountCode===code).reduce((n,l)=>n+l[side],0);
 if(!revenue||revenue.branchId!==sale.branchId||revenue.referenceId!==sale.billNumber||revenue.totalDebitPaise!==sale.totalPaise||revenue.totalCreditPaise!==sale.totalPaise||revenue.lines.some(l=>!money(l.debitPaise)||!money(l.creditPaise)||!['1010','1040','4000','2100'].includes(l.accountCode))||sums('1010','debitPaise')!==sale.paymentSplits.filter(s=>s.method==='CASH').reduce((n,s)=>n+s.amountPaise,0)||sums('1040','debitPaise')!==sale.paymentSplits.filter(s=>s.method!=='CASH').reduce((n,s)=>n+s.amountPaise,0)||sums('4000','creditPaise')!==totals.netPaise||sums('2100','creditPaise')!==totals.taxPaise||sums('1010','creditPaise')!==0||sums('1040','creditPaise')!==0||sums('4000','debitPaise')!==0||sums('2100','debitPaise')!==0)throw Error('Original payment journal mismatch.');
 const cogs=journals.find(j=>j.id==='je_cogs_'+sale.id);
 if(sale.cogsPaise>0&&(!cogs||cogs.branchId!==sale.branchId||cogs.referenceId!==sale.billNumber||cogs.totalDebitPaise!==sale.cogsPaise||cogs.totalCreditPaise!==sale.cogsPaise||cogs.lines.some(l=>!money(l.debitPaise)||!money(l.creditPaise)||!['5000','1200','1210'].includes(l.accountCode))||cogs.lines.filter(l=>l.accountCode==='5000').reduce((n,l)=>n+l.debitPaise-l.creditPaise,0)!==sale.cogsPaise||cogs.lines.filter(l=>['1200','1210'].includes(l.accountCode)).reduce((n,l)=>n+l.creditPaise-l.debitPaise,0)!==sale.cogsPaise))throw Error('Original COGS journal mismatch.');
}
export function planSharedPartialRefund(id:string,sale:Sale,journals:JournalEntry[],actor:CheckoutActor,input:PartialRefundInput,now:string){
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)||!actor.uid||!canApprovePurchase(actor.role)||actor.branchId!==sale.branchId||sale.paymentStatus!=='PAID'||sale.refundedAt||!input||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>500||input.disposition!=='DISCARDED_NO_RESTOCK')throw Error('Authorized manager and discarded-goods refund required.');
 checkOriginal(sale,journals);
 const prev=sale.sharedRefundSummary??{quantities:sale.items.map(()=>0),netPaise:0,taxPaise:0,cogsPaise:0,tenders:{},count:0};
 const prior=totalsFor(sale,prev.quantities);
 if(!money(prev.count)||prev.count>=200||prior.netPaise!==prev.netPaise||prior.taxPaise!==prev.taxPaise||prior.cogsPaise!==prev.cogsPaise||Object.keys(prev.tenders).some(m=>!methods.includes(m as RefundTender))||methods.some(m=>!money(prev.tenders[m]??0)||(prev.tenders[m]??0)>(sale.paymentSplits.find(s=>s.method===m)?.amountPaise??0))||methods.reduce((n,m)=>n+(prev.tenders[m]??0),0)!==prior.netPaise+prior.taxPaise)throw Error('Prior refund summary requires reconciliation.');
 if(!Array.isArray(input.lines)||!input.lines.length||input.lines.length>sale.items.length||new Set(input.lines.map(l=>l.index)).size!==input.lines.length)throw Error('Select unique original invoice lines.');
 const quantities=prev.quantities.slice();
 for(const l of input.lines){if(!Number.isSafeInteger(l.index)||l.index<0||l.index>=quantities.length||!Number.isSafeInteger(l.qty)||l.qty<=0||quantities[l.index]+l.qty>sale.items[l.index].qty)throw Error('Refund exceeds original line quantity.');quantities[l.index]+=l.qty;}
 const cumulative=totalsFor(sale,quantities),net=cumulative.netPaise-prior.netPaise,tax=cumulative.taxPaise-prior.taxPaise,cost=cumulative.cogsPaise-prior.cogsPaise,total=net+tax;
 if(!money(net)||!money(tax)||!money(cost)||!money(total)||total<=0)throw Error('Refund must have a positive reconciled amount.');
 if(!Array.isArray(input.settlements)||!input.settlements.length||input.settlements.length>3||new Set(input.settlements.map(s=>s.method)).size!==input.settlements.length||input.settlements.some(s=>!methods.includes(s.method)||!money(s.amountPaise)||s.amountPaise<=0||typeof s.reference!=='string'||!s.reference.trim()||s.reference.length>100)||input.settlements.reduce((n,s)=>n+s.amountPaise,0)!==total)throw Error('Exact refund settlement and references required.');
 const tenders={...prev.tenders};
 for(const s of input.settlements){const used=(tenders[s.method]??0)+s.amountPaise;if(used>(sale.paymentSplits.find(p=>p.method===s.method)?.amountPaise??0))throw Error('Refund exceeds original payment method balance.');tenders[s.method]=used;}
 const revenue:JournalLine[]=[];
 if(net)revenue.push({accountCode:'4000',accountName:'Cafe & Online Food Sales',debitPaise:net,creditPaise:0});
 if(tax)revenue.push({accountCode:'2100',accountName:'GST Output Tax Payable',debitPaise:tax,creditPaise:0});
 for(const s of input.settlements)revenue.push({accountCode:s.method==='CASH'?'1010':'1040',accountName:s.method==='CASH'?'Cash in Hand (Sales Drawer)':'UPI & Card Clearing Receivable',debitPaise:0,creditPaise:s.amountPaise});
 const base={branchId:sale.branchId,referenceId:sale.billNumber,postedBy:actor.uid};
 const entries=[createBalancedJournalEntry({...base,id:'je_partial_refund_'+id,narration:'Refund '+sale.billNumber,lines:revenue})];
 if(cost)entries.push(createBalancedJournalEntry({...base,id:'je_partial_wst_'+id,narration:'Discarded returned goods '+sale.billNumber,lines:[{accountCode:'5100',accountName:'Inventory Wastage & Variance Loss',debitPaise:cost,creditPaise:0},{accountCode:'5000',accountName:'Cost of Goods Sold (FIFO)',debitPaise:0,creditPaise:cost}]}));
 const complete=quantities.every((q,i)=>q===sale.items[i].qty);
 const next:Sale={...sale,sharedRefundSummary:{quantities,...cumulative,tenders,count:prev.count+1},...(complete?{paymentStatus:'REFUNDED',kdsStatus:'CANCELLED',refundedAt:now,cancellationReason:input.reason.trim(),stockReversalApplied:'WASTAGE_LOGGED'}:{})};
 return {sale:next,journals:entries.map(j=>({...j,date:now,createdAt:now})),record:{id,saleId:sale.id,billNumber:sale.billNumber,branchId:sale.branchId,actorUid:actor.uid,createdAt:now,lines:input.lines.map(l=>({index:l.index,qty:l.qty,productId:sale.items[l.index].productId})),settlements:input.settlements.map(s=>({method:s.method,amountPaise:s.amountPaise,reference:s.reference.trim()})),netPaise:net,taxPaise:tax,totalPaise:total,cogsPaise:cost,reason:input.reason.trim(),disposition:input.disposition,settlementStatus:'EMULATOR_RECORDED_NOT_PROVIDER_VERIFIED' as const}};
}
