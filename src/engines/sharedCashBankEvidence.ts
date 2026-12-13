import type {JournalEntry,Sale,Shift} from '../types/domain';
import type {LedgerRefund} from './sharedLedgerReport';
import {istDateKey} from '../utils/navigation';
const money=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const token=(s:unknown):s is string=>typeof s==='string'&&s.trim().length>0&&s.length<=128;
const sum=(a:number[])=>a.reduce((n,x)=>n+x,0);
export type PettyEvidence={id:string;branchId:string;shiftId:string;kind:'EXPENSE'|'REPLENISHMENT';amountPaise:number;journalId:string;sourceRef:string;preparedBy:string;reviewedBy:string;createdAt:string};
export type PettyBaseline={shiftId:string;branchId:string;openingPaise:number;sourceRef:string;preparedBy:string;reviewedBy:string};
export type BankEvidence={id:string;branchId:string;eventId:string;method:'UPI'|'CARD';direction:'CREDIT'|'DEBIT';amountPaise:number;statementRef:string;providerRef:string;journalId:string;preparedBy:string;reviewedBy:string;createdAt:string};
const independent=(r:{preparedBy:string;reviewedBy:string})=>token(r.preparedBy)&&token(r.reviewedBy)&&r.preparedBy!==r.reviewedBy;
const date=(s:string)=>Number.isFinite(Date.parse(s));
function exactJournal(j:JournalEntry|undefined,branch:string,ref:string,amount:number,debit:string,credit:string){
 return !!j&&j.branchId===branch&&j.referenceId===ref&&j.totalDebitPaise===amount&&j.totalCreditPaise===amount&&j.lines.length===2&&j.lines.some(l=>l.accountCode===debit&&l.debitPaise===amount&&l.creditPaise===0)&&j.lines.some(l=>l.accountCode===credit&&l.creditPaise===amount&&l.debitPaise===0);
}
function unique(values:string[]){return new Set(values).size===values.length;}
export function reviewCashBankEvidence(branch:string,shifts:Shift[],sales:Sale[],refunds:LedgerRefund[],journals:JournalEntry[],baselines:PettyBaseline[],petty:PettyEvidence[],bank:BankEvidence[]){
 if(!branch||branch==='ALL'||!unique(shifts.map(s=>s.id))||!unique(baselines.map(r=>r.shiftId))||!unique(petty.map(r=>r.id))||!unique(bank.map(r=>r.id))||!unique(petty.map(r=>r.sourceRef))||!unique(bank.map(r=>r.statementRef))||!unique(bank.map(r=>r.providerRef))||!unique([...petty,...bank].map(r=>r.journalId)))throw Error('Duplicate or invalid settlement evidence identity.');
 const journalMap=new Map(journals.map(j=>[j.id,j]));
 for(const b of baselines){
  const s=shifts.find(s=>s.id===b.shiftId);
  if(!s||s.branchId!==branch||b.branchId!==branch||!money(b.openingPaise)||b.openingPaise!==s.openingPettyCashPaise||!independent(b)||!token(b.sourceRef))throw Error('Unverified petty cash opening baseline.');
 }
 for(const r of petty){
  const s=shifts.find(s=>s.id===r.shiftId),j=journalMap.get(r.journalId);
  const expenseCode=j?.lines.find(l=>l.debitPaise===r.amountPaise)?.accountCode;
  if(!s||s.branchId!==branch||r.branchId!==branch||!baselines.some(b=>b.shiftId===r.shiftId)||!independent(r)||!money(r.amountPaise)||r.amountPaise<=0||!token(r.sourceRef)||!date(r.createdAt)||Date.parse(r.createdAt)<Date.parse(s.openedAt)||(s.closedAt&&Date.parse(r.createdAt)>Date.parse(s.closedAt))||!j||j.date!==r.createdAt||
   !(r.kind==='EXPENSE'&&['6100','6200','6300','6400','6500'].includes(expenseCode??'')&&exactJournal(j,branch,r.sourceRef,r.amountPaise,expenseCode!,'1020')||r.kind==='REPLENISHMENT'&&exactJournal(j,branch,r.sourceRef,r.amountPaise,'1020','1010')))throw Error('Petty cash evidence or journal mismatch.');
 }
 const electronic=[...sales.flatMap(s=>s.paymentSplits.filter(t=>t.method==='UPI'||t.method==='CARD').map(t=>({eventId:'sale:'+s.id,method:t.method as 'UPI'|'CARD',direction:'CREDIT' as const,amountPaise:t.amountPaise,createdAt:s.createdAt}))),...refunds.flatMap(r=>r.settlements.filter(t=>t.method==='UPI'||t.method==='CARD').map(t=>({eventId:'refund:'+r.id,method:t.method as 'UPI'|'CARD',direction:'DEBIT' as const,amountPaise:t.amountPaise,createdAt:r.createdAt})))];
 const key=(r:{eventId:string;method:string})=>r.eventId+':'+r.method;
 if(!unique(electronic.map(key))||!unique(bank.map(key)))throw Error('Duplicate electronic settlement.');
 for(const r of bank){
  const e=electronic.find(e=>key(e)===key(r)),j=journalMap.get(r.journalId);
  if(!e||r.branchId!==branch||!independent(r)||!token(r.statementRef)||!token(r.providerRef)||!money(r.amountPaise)||r.amountPaise<=0||r.amountPaise!==e.amountPaise||r.direction!==e.direction||!date(r.createdAt)||Date.parse(r.createdAt)<Date.parse(e.createdAt)||!j||j.date!==r.createdAt||!exactJournal(j,branch,r.statementRef,r.amountPaise,r.direction==='CREDIT'?'1030':'1040',r.direction==='CREDIT'?'1040':'1030'))throw Error('Bank evidence or clearing journal mismatch.');
 }
 const used=new Set([...petty,...bank].map(r=>r.journalId));
 const orphanJournals=journals.filter(j=>!used.has(j.id)&&j.lines.some(l=>l.accountCode==='1020'||l.accountCode==='1030'&&j.lines.some(x=>x.accountCode==='1040'))).map(j=>j.id);
 const pettyDrawers=shifts.map(s=>{
  const b=baselines.find(b=>b.shiftId===s.id),entries=petty.filter(r=>r.shiftId===s.id).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)||a.id.localeCompare(b.id));
  const expensesPaise=sum(entries.filter(r=>r.kind==='EXPENSE').map(r=>r.amountPaise)),replenishmentsPaise=sum(entries.filter(r=>r.kind==='REPLENISHMENT').map(r=>r.amountPaise));
  let balance=b?.openingPaise??null;
  if(balance!==null)for(const r of entries){balance+=r.kind==='EXPENSE'?-r.amountPaise:r.amountPaise;if(!money(balance))throw Error('Negative or unsafe petty cash balance.');}
  return {shiftId:s.id,openingPaise:b?.openingPaise??null,expensesPaise,replenishmentsPaise,expectedPettyPaise:balance,status:b?'EVIDENCE_REVIEW_ONLY':'OPENING_SOURCE_REQUIRED'};
 });
 const pending=electronic.filter(e=>!bank.some(r=>key(r)===key(e)));
 return {pettyDrawers,bank:{matchedCount:bank.length,pendingCount:pending.length,pendingCreditPaise:sum(pending.filter(e=>e.direction==='CREDIT').map(e=>e.amountPaise)),pendingDebitPaise:sum(pending.filter(e=>e.direction==='DEBIT').map(e=>e.amountPaise)),pending:pending.map(e=>({...e,businessDate:istDateKey(e.createdAt)})),status:'EVIDENCE_REVIEW_ONLY'},orphanJournals,finalSettlementAllowed:false as const};
}
