import {describe,it,expect} from 'vitest';
import {projectCommercialFinance,consolidateCashFlow} from '../services/unifiedCashFlow';
import {projectPurchaseFinance} from '../services/purchaseFinanceModel';
import type {FinanceRow} from '../services/ownerFinanceModel';

const at='2026-12-23T04:00:00.000Z';
const day='2026-12-23';
const sale={id:'s1',cashierUid:'u',billNumber:'bill1',createdAt:at,offlinePendingSync:false,paymentStatus:'PAID',totalPaise:50000,paymentSplits:[{method:'CASH',amountPaise:30000},{method:'UPI',amountPaise:20000}]};
const ack={saleId:'s1',actorUid:'u',createdAt:at,financeMode:'COMMERCIAL_V1'};
const journal={id:'je_sale_s1',referenceId:'bill1',totalDebitPaise:50000,totalCreditPaise:50000,lines:[{accountCode:'1010',debitPaise:30000,creditPaise:0},{accountCode:'1040',debitPaise:20000,creditPaise:0},{accountCode:'4000',debitPaise:0,creditPaise:50000}]};
const manual=(id:string,amountPaise:number,direction:'IN'|'OUT',category='OTHER',payee='Owner'):FinanceRow=>({id,seq:1,kind:'ENTRY',entryType:direction==='IN'?'OWNER_CAPITAL':'DAILY',category,direction,amountPaise,paymentMethod:'CASH',occurredOn:day,payee,supplierPhone:'',supplierGstin:'',invoiceRef:'',description:'Record',reversesId:null,reason:'',attachmentName:'',createdBy:'u',createdAt:at});
const purchase=(id:string,account:string)=>projectPurchaseFinance({id,invoiceDate:day,totalPaise:13000,journal:{referenceId:id,lines:[{accountCode:'1200',debitPaise:13000,creditPaise:0},{accountCode:account,debitPaise:0,creditPaise:13000}]}},'Kirana');
describe('unified cash flow',()=>{
 it('reduces available initial capital by paid stock but not credit stock',()=>{
  const empty=projectCommercialFinance([],[],[],[]);
  expect(consolidateCashFlow([manual('a',3000000,'IN'),manual('b',1200000,'OUT')],[purchase('p','1010'),purchase('c','2200')],empty)).toMatchObject({phase:'CAPITAL_FUNDED',availablePaise:1787000,purchasePaidPaise:13000,purchaseCreditPaise:13000,reviewRequired:false});
 });
 it('automatically carries forward capital and adds authorized commercial receipts; clearing is not bank cash',()=>{
  const flows=projectCommercialFinance([sale],[ack],[],[journal]);
  expect(consolidateCashFlow([manual('a',3000000,'IN')],[purchase('p','1010')],flows)).toMatchObject({phase:'OPERATIONAL',availablePaise:3017000,clearingPaise:20000,salesPaise:50000,reviewRequired:false});
 });
 it('excludes known trial bills and flags unknown unmarked bills',()=>{
  const trial={...sale,createdAt:'2026-12-18T00:09:15.924Z'};
  expect(projectCommercialFinance([trial],[],[],[])).toMatchObject({excludedBills:1,firstSaleAt:null,reviewRequired:false,flows:[]});
  expect(projectCommercialFinance([sale],[],[],[])).toMatchObject({unverifiedBills:1,reviewRequired:true,flows:[]});
 });
 it('deducts a recorded refund once on its own date',()=>{
  const r={id:'r1',saleId:'s1',createdAt:'2026-12-24T04:00:00.000Z',totalPaise:10000,settlements:[{method:'CASH',amountPaise:10000}]};
  const refundJournal={id:'je_partial_refund_r1',referenceId:'bill1',totalDebitPaise:10000,totalCreditPaise:10000,lines:[{accountCode:'4000',debitPaise:10000,creditPaise:0},{accountCode:'1010',debitPaise:0,creditPaise:10000}]};
  const refunded={...sale,sharedRefundSummary:{count:1,tenders:{CASH:10000}}};
  const flows=projectCommercialFinance([refunded],[ack],[r],[journal,refundJournal]);
  expect(projectCommercialFinance([refunded],[ack],[r],[journal])).toMatchObject({reviewRequired:true,flows:[]});
  expect(projectCommercialFinance([refunded],[ack],[r],[journal,{...refundJournal,lines:[{accountCode:'4000',debitPaise:10000,creditPaise:0},{accountCode:'1040',debitPaise:0,creditPaise:10000}]}])).toMatchObject({reviewRequired:true,flows:[]});
  expect(consolidateCashFlow([],[],flows)).toMatchObject({salesPaise:50000,refundPaise:10000,cashPaise:20000});
  expect(consolidateCashFlow([],[],flows,'2026-12-24','2026-12-24')).toMatchObject({salesPaise:0,refundPaise:10000,cashPaise:-10000});
 });
 it('requires review for a potentially duplicated manual stock expense',()=>{
  expect(consolidateCashFlow([manual('b',13000,'OUT','RAW_MATERIALS','Kirana')],[purchase('p','1010')],projectCommercialFinance([],[],[],[]))).toMatchObject({duplicateCandidates:1,reviewRequired:true});
 });
});

it('excludes duplicate identities rather than inflating reported cash and refuses inconsistent journal totals',()=>{
 for(const [sales,acks,journals] of [[[sale,sale],[ack],[journal]],[[sale],[ack,ack],[journal]],[[sale],[ack],[journal,journal]]]){
  expect(projectCommercialFinance(sales,acks,[],journals)).toMatchObject({reviewRequired:true,flows:[]});
 }
 expect(projectCommercialFinance([sale],[ack],[],[{...journal,lines:journal.lines.slice(0,2)}])).toMatchObject({reviewRequired:true,flows:[]});
 expect(projectCommercialFinance([{...sale,paymentStatus:'CREDIT'}],[ack],[],[journal])).toMatchObject({reviewRequired:true,flows:[]});
});
