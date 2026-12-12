import {describe,it,expect} from 'vitest';
import {reviewCashBankEvidence} from '../engines/sharedCashBankEvidence';
import type {PettyBaseline,PettyEvidence,BankEvidence} from '../engines/sharedCashBankEvidence';
import type {Shift,Sale,JournalEntry} from '../types/domain';
const time='2026-12-10T02:00:00Z';
const shift:Shift={id:'s',branchId:'b',cashierUid:'c',cashierName:'C',deviceId:'d',status:'OPEN',openingCashPaise:1000,openingPettyCashPaise:500,openedAt:'2026-12-10T01:00:00Z'};
const sale={id:'bill',createdAt:time,paymentSplits:[{method:'UPI',amountPaise:800}]} as Sale;
const j=(id:string,ref:string,amount:number,debit:string,credit:string):JournalEntry=>({id,branchId:'b',date:time,referenceId:ref,narration:'fixture',postedBy:'p',createdAt:time,totalDebitPaise:amount,totalCreditPaise:amount,lines:[{accountCode:debit,accountName:'fixture',debitPaise:amount,creditPaise:0},{accountCode:credit,accountName:'fixture',debitPaise:0,creditPaise:amount}]});
const baseline:PettyBaseline={shiftId:'s',branchId:'b',openingPaise:500,sourceRef:'opening',preparedBy:'p',reviewedBy:'m'};
const petty:PettyEvidence={id:'expense',branchId:'b',shiftId:'s',kind:'EXPENSE',amountPaise:100,journalId:'expense-journal',sourceRef:'voucher',preparedBy:'p',reviewedBy:'m',createdAt:time};
const bank:BankEvidence={id:'bank',branchId:'b',eventId:'sale:bill',method:'UPI',direction:'CREDIT',amountPaise:800,statementRef:'statement',providerRef:'provider',journalId:'bank-journal',preparedBy:'p',reviewedBy:'m',createdAt:time};
const journals=[j('expense-journal','voucher',100,'6400','1020'),j('bank-journal','statement',800,'1030','1040')];
describe('Cash and bank evidence review',()=>{
 it('never assumes missing opening or statement evidence is reconciled',()=>{
  const v=reviewCashBankEvidence('b',[shift],[sale],[],journals,[],[],[]);
  expect(v.pettyDrawers[0].expectedPettyPaise).toBeNull();expect(v.bank.pendingCreditPaise).toBe(800);expect(v.orphanJournals).toHaveLength(2);expect(v.finalSettlementAllowed).toBe(false);
 });
 it('matches exact original tender and balanced journal; rejects duplicated or mismatched evidence',()=>{
  const v=reviewCashBankEvidence('b',[shift],[sale],[],journals,[baseline],[petty],[bank]);
  expect(v.pettyDrawers[0].expectedPettyPaise).toBe(400);expect(v.bank.matchedCount).toBe(1);expect(v.bank.pendingCount).toBe(0);expect(v.orphanJournals).toHaveLength(0);
  expect(()=>reviewCashBankEvidence('b',[shift],[sale],[],journals,[baseline],[petty],[{...bank,amountPaise:799}])).toThrow();
  expect(()=>reviewCashBankEvidence('b',[shift],[sale],[],journals,[baseline],[petty],[bank,{...bank,id:'second'}])).toThrow();
  expect(()=>reviewCashBankEvidence('b',[shift],[sale],[],journals,[{...baseline,reviewedBy:'p'}],[petty],[bank])).toThrow();
 });
 it('matches drawer replenishment without counting it as operating expense',()=>{
  const replenishment:PettyEvidence={...petty,id:'topup',kind:'REPLENISHMENT',amountPaise:200,journalId:'topup-j',sourceRef:'topup-voucher'};
  const v=reviewCashBankEvidence('b',[shift],[sale],[],[...journals,j('topup-j','topup-voucher',200,'1020','1010')],[baseline],[petty,replenishment],[bank]);
  expect(v.pettyDrawers[0].expensesPaise).toBe(100);expect(v.pettyDrawers[0].expectedPettyPaise).toBe(600);
 });
});
