import {describe,it,expect} from 'vitest';
import {projectPurchaseFinance,summarizePurchases} from '../services/purchaseFinanceModel';
const receipt=(id:string,account:string,payment?:string)=>({id,invoiceDate:'2026-12-23',invoiceNumber:'',totalPaise:13000,payment,journal:{referenceId:id,lines:[{accountCode:'1200',debitPaise:13000,creditPaise:0},{accountCode:account,debitPaise:0,creditPaise:13000}]}});
describe('purchase finance projection',()=>{
 it('shows existing cash purchase without a new expense or journal',()=>{
  const r=projectPurchaseFinance(receipt('cash','1010','CASH'),'Kirana');
  expect(r).toMatchObject({cashPaise:13000,bankPaise:0,payablePaise:0,totalPaise:13000,method:'Cash'});
  expect(summarizePurchases([r,r])).toMatchObject({count:1,totalPaise:13000,paidPaise:13000});
 });
 it('separates supplier credit from paid purchases and handles date filters',()=>{
  const credit=projectPurchaseFinance(receipt('credit','2200'),'Supplier');
  const upi=projectPurchaseFinance(receipt('upi','1030','UPI'),'Supplier');
  expect(summarizePurchases([credit,upi])).toMatchObject({count:2,totalPaise:26000,paidPaise:13000,payablePaise:13000});
  expect(summarizePurchases([credit,upi],'2026-12-24').totalPaise).toBe(0);
 });
 it('flags an unknown or inconsistent journal instead of inventing payment',()=>{
  const r=projectPurchaseFinance(receipt('unknown','9999'),'Supplier');
  expect(r).toMatchObject({cashPaise:0,bankPaise:0,payablePaise:0,unclassifiedPaise:13000,method:'Review journal'});
  const bad=receipt('bad','1010');bad.journal.referenceId='other';
  expect(projectPurchaseFinance(bad,'Supplier').unclassifiedPaise).toBe(13000);
 });
});

it('splits a refundable deposit without reducing the actual cash outflow',()=>{
 const r={...receipt('water','1010','CASH'),totalPaise:50000,refundableDepositPaise:47500};
 r.journal.lines=[{accountCode:'1200',debitPaise:2500,creditPaise:0},{accountCode:'1300',debitPaise:47500,creditPaise:0},{accountCode:'1010',creditPaise:50000,debitPaise:0}];
 const row=projectPurchaseFinance(r,'Water');
 expect(summarizePurchases([row,row])).toMatchObject({count:1,paidPaise:2500,totalPaise:2500,depositPaise:47500,cashPaise:50000,unclassifiedPaise:0});
 expect(projectPurchaseFinance({...r,refundableDepositPaise:25},'Water').unclassifiedPaise).toBe(50000);
});
