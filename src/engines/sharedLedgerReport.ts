import type {Sale,JournalEntry,Shift} from '../types/domain';
import {istDateKey} from '../utils/navigation';
import {checkOriginal} from './sharedPartialRefund';
export type LedgerRefund={id:string;saleId:string;branchId:string;createdAt:string;actorUid?:string;netPaise:number;taxPaise:number;totalPaise:number;cogsPaise:number;settlements:{method:'CASH'|'UPI'|'CARD';amountPaise:number}[]};
const methods=['CASH','UPI','CARD'] as const;
const money=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const sums=()=>({CASH:0,UPI:0,CARD:0});
const validDay=(d:string)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
export function reconcileSharedLedger(branchId:string,sales:Sale[],refunds:LedgerRefund[],journals:JournalEntry[]){
 if(!branchId||branchId==='ALL'||new Set(sales.map(s=>s.id)).size!==sales.length||new Set(refunds.map(r=>r.id)).size!==refunds.length||new Set(journals.map(j=>j.id)).size!==journals.length)throw Error('Invalid ledger identity.');
 const byId=new Map(sales.map(s=>[s.id,s])),journalMap=new Map(journals.map(j=>[j.id,j]));
 const balance=(j:JournalEntry|undefined,ref:string,date:string)=>{
  if(!j||j.branchId!==branchId||j.referenceId!==ref||j.date!==date||!j.lines.length||j.lines.some(l=>!money(l.debitPaise)||!money(l.creditPaise))||j.lines.reduce((n,l)=>n+l.debitPaise,0)!==j.totalDebitPaise||j.lines.reduce((n,l)=>n+l.creditPaise,0)!==j.totalCreditPaise||j.totalDebitPaise!==j.totalCreditPaise)throw Error('Unreconciled journal '+ref);
  return j;
 };
 const account=(j:JournalEntry,code:string)=>j.lines.filter(l=>l.accountCode===code).reduce((n,l)=>n+l.debitPaise-l.creditPaise,0);
 const refundTotals=new Map<string,{net:number;tax:number;cost:number;count:number;tenders:ReturnType<typeof sums>}>();
 const used=new Set<string>();
 for(const s of sales){
  if(s.branchId!==branchId||!s.shiftId||!s.cashierUid||!istDateKey(s.createdAt)||!['PAID','REFUNDED'].includes(s.paymentStatus)||!money(s.subtotalPaise)||!money(s.discountPaise)||s.subtotalPaise-s.discountPaise+s.taxPaise!==s.totalPaise||s.offlinePendingSync)throw Error('Unreconciled original sale.');
  checkOriginal(s,journals);
  balance(journalMap.get('je_sale_'+s.id),s.billNumber,s.createdAt);used.add('je_sale_'+s.id);
  if(s.cogsPaise){balance(journalMap.get('je_cogs_'+s.id),s.billNumber,s.createdAt);used.add('je_cogs_'+s.id);}
  refundTotals.set(s.id,{net:0,tax:0,cost:0,count:0,tenders:sums()});
 }
 for(const r of refunds){
  const s=byId.get(r.saleId),t=refundTotals.get(r.saleId);
  if(!s||!t||r.branchId!==branchId||!istDateKey(r.createdAt)||Date.parse(r.createdAt)<Date.parse(s.createdAt)||![r.netPaise,r.taxPaise,r.totalPaise,r.cogsPaise].every(money)||r.totalPaise<=0||r.netPaise+r.taxPaise!==r.totalPaise||!r.settlements.length||new Set(r.settlements.map(x=>x.method)).size!==r.settlements.length||r.settlements.some(x=>!methods.includes(x.method)||!money(x.amountPaise)||x.amountPaise<=0)||r.settlements.reduce((n,x)=>n+x.amountPaise,0)!==r.totalPaise)throw Error('Invalid refund record.');
  const j=balance(journalMap.get('je_partial_refund_'+r.id),s.billNumber,r.createdAt);used.add(j.id);
  if(j.totalDebitPaise!==r.totalPaise||account(j,'4000')!==r.netPaise||account(j,'2100')!==r.taxPaise||account(j,'1010')!==-r.settlements.filter(x=>x.method==='CASH').reduce((n,x)=>n+x.amountPaise,0)||account(j,'1040')!==-r.settlements.filter(x=>x.method!=='CASH').reduce((n,x)=>n+x.amountPaise,0))throw Error('Refund journal mismatch.');
  if(r.cogsPaise){const w=balance(journalMap.get('je_partial_wst_'+r.id),s.billNumber,r.createdAt);used.add(w.id);if(w.totalDebitPaise!==r.cogsPaise||account(w,'5100')!==r.cogsPaise||account(w,'5000')!==-r.cogsPaise)throw Error('Refund wastage journal mismatch.');}
  t.net+=r.netPaise;t.tax+=r.taxPaise;t.cost+=r.cogsPaise;t.count++;for(const x of r.settlements)t.tenders[x.method]+=x.amountPaise;
 }
 for(const s of sales){
  const t=refundTotals.get(s.id)!,r=s.sharedRefundSummary;
  if(s.paymentStatus==='REFUNDED'&&!r)throw Error('Legacy full refund requires ledger reconciliation.');
  if(t.net!== (r?.netPaise??0)||t.tax!==(r?.taxPaise??0)||t.cost!==(r?.cogsPaise??0)||t.count!==(r?.count??0)||methods.some(m=>t.tenders[m]!== (r?.tenders[m]??0)||t.tenders[m]>(s.paymentSplits.find(x=>x.method===m)?.amountPaise??0))||t.net>s.totalPaise-s.taxPaise||t.tax>s.taxPaise||t.cost>s.cogsPaise||(s.paymentStatus==='REFUNDED'&&t.net+t.tax!==s.totalPaise))throw Error('Refund summary differs from immutable records.');
 }
 if(journals.some(j=>/^(je_sale_|je_cogs_|je_partial_refund_|je_partial_wst_|je_refund_)/.test(j.id)&&!used.has(j.id)))throw Error('Unmatched sales or refund journal.');
 return {sales,refunds};
}
export function dailySharedReport(branchId:string,day:string,sales:Sale[],refunds:LedgerRefund[],journals:JournalEntry[]){
 if(!validDay(day))throw Error('Valid IST business date required.');
 reconcileSharedLedger(branchId,sales,refunds,journals);
 const sold=sales.filter(s=>istDateKey(s.createdAt)===day),returned=refunds.filter(r=>istDateKey(r.createdAt)===day);
 const collected=sums(),returnedTender=sums();
 for(const s of sold)for(const t of s.paymentSplits)collected[t.method as keyof typeof collected]+=t.amountPaise;
 for(const r of returned)for(const t of r.settlements)returnedTender[t.method]+=t.amountPaise;
 const sum=(a:number[])=>a.reduce((n,x)=>n+x,0);
 const subtotalPaise=sum(sold.map(s=>s.subtotalPaise)),discountPaise=sum(sold.map(s=>s.discountPaise)),grossCollectedPaise=sum(sold.map(s=>s.totalPaise)),taxPaise=sum(sold.map(s=>s.taxPaise)),refundPaise=sum(returned.map(r=>r.totalPaise)),refundTaxPaise=sum(returned.map(r=>r.taxPaise)),saleCogsPaise=sum(sold.map(s=>s.cogsPaise)),discardedCostPaise=sum(returned.map(r=>r.cogsPaise));
 const netRevenuePaise=subtotalPaise-discountPaise-sum(returned.map(r=>r.netPaise)),netCogsPaise=saleCogsPaise-discardedCostPaise;
 return {day,branchId,bills:sold.length,refundEvents:returned.length,subtotalPaise,discountPaise,grossCollectedPaise,taxPaise,refundPaise,refundTaxPaise,netCollectionsPaise:grossCollectedPaise-refundPaise,netTaxPaise:taxPaise-refundTaxPaise,netRevenuePaise,netCogsPaise,discardedCostPaise,contributionAfterReturnWastePaise:netRevenuePaise-netCogsPaise-discardedCostPaise,collected,returnedTender};
}
export function shiftSharedReview(shift:Shift,sales:Sale[],refunds:LedgerRefund[]){
 if(!money(shift.openingCashPaise))throw Error('Invalid opening cash.');
 const related=sales.filter(s=>s.shiftId===shift.id);
 if(related.some(s=>s.branchId!==shift.branchId||s.cashierUid!==shift.cashierUid))throw Error('Shift ownership mismatch.');
 const cashSalesPaise=related.flatMap(s=>s.paymentSplits).filter(t=>t.method==='CASH').reduce((n,t)=>n+t.amountPaise,0);
 const relatedRefunds=refunds.filter(r=>related.some(s=>s.id===r.saleId));
 // Refund records identify the original bill, not the paying drawer. Never silently debit the original shift.
 const cashRefundsRequiringAttributionPaise=relatedRefunds.flatMap(r=>r.settlements).filter(t=>t.method==='CASH').reduce((n,t)=>n+t.amountPaise,0);
 return {openingCashPaise:shift.openingCashPaise,cashSalesPaise,openingPlusCashSalesPaise:shift.openingCashPaise+cashSalesPaise,cashRefundsRequiringAttributionPaise,billCount:related.length,finalSettlementAllowed:false as const};
}
