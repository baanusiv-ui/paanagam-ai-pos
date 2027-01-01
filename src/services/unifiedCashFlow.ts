import {effectiveRows,summarize,type FinanceRow} from './ownerFinanceModel';
import {summarizePurchases,type PurchaseFinanceRow} from './purchaseFinanceModel';

export type CommercialFlow={id:string;date:string;at:string;kind:'SALE'|'REFUND';cashPaise:number;clearingPaise:number;upiPaise:number;otherDigitalPaise:number};
export type CommercialFinance={flows:CommercialFlow[];excludedBills:number;unverifiedBills:number;firstSaleAt:string|null;reviewRequired:boolean};
type Doc=Record<string,any>;
const money=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const duplicate=(rows:Doc[],key:(r:Doc)=>unknown)=>new Set(rows.map(key)).size!==rows.length;
function verifiedJournal(j:Doc|undefined,total:number){
 return !!j&&Array.isArray(j.lines)&&j.lines.length>0&&j.lines.every((l:Doc)=>money(l.debitPaise)&&money(l.creditPaise)&&!(l.debitPaise&&l.creditPaise))&&
  j.totalDebitPaise===total&&j.totalCreditPaise===total&&j.lines.reduce((n:number,l:Doc)=>n+l.debitPaise,0)===total&&j.lines.reduce((n:number,l:Doc)=>n+l.creditPaise,0)===total;
}
const net=(j:Doc,code:string)=>j.lines.filter((l:Doc)=>l.accountCode===code).reduce((n:number,l:Doc)=>n+l.debitPaise-l.creditPaise,0);
const trialDates=new Set(['2026-12-18T00:09:15.924Z','2026-12-18T00:11:46.427Z']);
const dateOf=(at:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at));
function tenderFlow(id:string,at:string,kind:'SALE'|'REFUND',splits:Doc[],total:number):CommercialFlow{
 if(!id||!Number.isFinite(Date.parse(at))||!money(total)||total===0||!Array.isArray(splits)||new Set(splits.map(s=>s.method)).size!==splits.length||splits.some(s=>!money(s.amountPaise)||s.amountPaise===0||!['CASH','UPI','CARD','ONLINE'].includes(s.method))||splits.reduce((n,s)=>n+s.amountPaise,0)!==total)throw Error('Tender needs review');
 const sign=kind==='SALE'?1:-1;
 const sum=(m:string)=>sign*splits.filter(s=>s.method===m).reduce((n,s)=>n+s.amountPaise,0);
 return {id,date:dateOf(at),at,kind,cashPaise:sum('CASH'),upiPaise:sum('UPI'),clearingPaise:sign*total-sum('CASH'),otherDigitalPaise:sum('CARD')+sum('ONLINE')};
}
// Commercial provenance is an immutable server-written checkout acknowledgement, never a browser flag.
// Unmarked bills are excluded, not guessed commercial from the calendar.
export function projectCommercialFinance(sales:Doc[],acks:Doc[],refunds:Doc[],journals:Doc[]):CommercialFinance{
 const result:CommercialFinance={flows:[],excludedBills:0,unverifiedBills:0,firstSaleAt:null,reviewRequired:false};
 // Ambiguous identity is never counted twice, even in an explicitly flagged report.
 if(duplicate(sales,s=>s.id)||duplicate(sales.filter(s=>typeof s.billNumber==='string'&&s.billNumber.trim()),s=>s.billNumber)||duplicate(acks,a=>a.saleId)||duplicate(refunds,r=>r.id)||duplicate(journals,j=>j.id)){
  return {...result,reviewRequired:true,unverifiedBills:sales.length};
 }
 if(refunds.some(r=>!sales.some(s=>s.id===r.saleId)))result.reviewRequired=true;
 for(const s of sales){
  if(trialDates.has(s.createdAt)){result.excludedBills++;continue;}
  const a=acks.find(a=>a.saleId===s.id&&a.actorUid===s.cashierUid&&a.createdAt===s.createdAt&&a.financeMode==='COMMERCIAL_V1');
  if(!a){result.unverifiedBills++;continue;}
  try{
   const flow=tenderFlow(s.id,s.createdAt,'SALE',s.paymentSplits,s.totalPaise);
   const j=journals.find(j=>j.id==='je_sale_'+s.id&&j.referenceId===s.billNumber);
   if(typeof s.billNumber!=='string'||!s.billNumber.trim()||s.offlinePendingSync!==false||!['PAID','REFUNDED'].includes(s.paymentStatus)||!verifiedJournal(j,s.totalPaise)||!j||net(j,'1010')!==flow.cashPaise||net(j,'1040')!==flow.clearingPaise)throw Error('Sale journal mismatch');
   const rs=refunds.filter(r=>r.saleId===s.id);
   const back=rs.map(r=>{
    const f=tenderFlow(r.id,r.createdAt,'REFUND',r.settlements,r.totalPaise);
    const j=journals.find(j=>j.id==='je_partial_refund_'+r.id&&j.referenceId===s.billNumber);
    if(Date.parse(r.createdAt)<Date.parse(s.createdAt)||r.totalPaise<=0||!verifiedJournal(j,r.totalPaise)||!j||
       net(j,'1010')!==f.cashPaise||net(j,'1040')!==f.clearingPaise)throw Error('Refund journal mismatch');
    return f;
   });
   const totals=back.reduce((t,r)=>({cash:t.cash-r.cashPaise,upi:t.upi-r.upiPaise,other:t.other-r.otherDigitalPaise}),{cash:0,upi:0,other:0});
   const summary=s.sharedRefundSummary;
   if(rs.length!==(summary?.count??0)||totals.cash!==(summary?.tenders?.CASH??0)||totals.upi!==(summary?.tenders?.UPI??0)||totals.other!==(summary?.tenders?.CARD??0)+(summary?.tenders?.ONLINE??0)||totals.cash>flow.cashPaise||totals.upi>flow.upiPaise||totals.other>flow.otherDigitalPaise||(s.paymentStatus==='REFUNDED'&&totals.cash+totals.upi+totals.other!==s.totalPaise))throw Error('Refund needs reconciliation');
   result.flows.push(flow,...back);
   if(!result.firstSaleAt||flow.at<result.firstSaleAt)result.firstSaleAt=flow.at;
  }catch{result.reviewRequired=true;}
 }
 if(new Set(result.flows.map(f=>f.kind+':'+f.id)).size!==result.flows.length)result.reviewRequired=true;
 if(result.unverifiedBills)result.reviewRequired=true;
 return result;
}
export function consolidateCashFlow(manual:FinanceRow[],purchases:PurchaseFinanceRow[],commercial:CommercialFinance,from='',to=''){
 const inPeriod=(d:string)=>(!from||d>=from)&&(!to||d<=to);
 const active=effectiveRows(manual).filter(r=>inPeriod(r.occurredOn));
 const ledger=summarize(active);
 const purchase=summarizePurchases(purchases,from,to);
 const flows=commercial.flows.filter(f=>inPeriod(f.date));
 const sum=(kind:'SALE'|'REFUND')=>flows.filter(f=>f.kind===kind).reduce((n,f)=>n+f.cashPaise+f.clearingPaise,0);
 const cashSales=flows.reduce((n,f)=>n+f.cashPaise,0),clearing=flows.reduce((n,f)=>n+f.clearingPaise,0);
 const cash=ledger.byMethod.CASH.balancePaise-purchase.cashPaise+cashSales;
 const bank=ledger.byMethod.BANK.balancePaise+ledger.byMethod.UPI.balancePaise-purchase.bankPaise;
 const duplicateCandidates=active.filter(r=>r.direction==='OUT'&&r.category==='RAW_MATERIALS'&&purchases.some(p=>inPeriod(p.date)&&p.date===r.occurredOn&&p.totalPaise===r.amountPaise&&p.supplier.trim().toLowerCase()===r.payee.trim().toLowerCase())).length;
 const reviewRequired=commercial.reviewRequired||purchase.unclassifiedPaise>0||duplicateCandidates>0;
 return {phase:commercial.firstSaleAt?'OPERATIONAL':'CAPITAL_FUNDED',capitalPaise:ledger.investedPaise,manualOutPaise:ledger.spentPaise,depositPaidPaise:purchase.depositPaise,purchasePaidPaise:purchase.paidPaise,purchaseCreditPaise:purchase.payablePaise,salesPaise:sum('SALE'),refundPaise:-sum('REFUND'),cashPaise:cash,bankAndUpiPaise:bank,clearingPaise:clearing,availablePaise:cash+bank,netIncludingClearingPaise:cash+bank+clearing,reviewRequired,duplicateCandidates};
}
