import {describe,it,expect,vi,afterEach} from 'vitest';
import {projectCustomerReceiptCoverage,publishReceiptCoverage} from './pos-customer-receipt-coverage';
import type {Sale,JournalEntry} from '../types/domain';
const day='2026-12-28',at=day+'T04:00:00.000Z';
const sale=(id:string,phone?:string,valid=true)=>({id,branchId:'branch_valayapatty',cashierUid:'owner',billNumber:'bill-'+id,createdAt:at,offlinePendingSync:false,paymentStatus:'PAID',totalPaise:1500,paymentSplits:[{method:'CASH',amountPaise:1500}],...(phone?{customerPhone:phone,receiptConsent:{purpose:'POS_RECEIPT',capturedAt:at,capturedByUid:valid?'owner':'invalid'}}:{})} as Sale);
const ack=(id:string)=>({saleId:id,actorUid:'owner',createdAt:at,financeMode:'COMMERCIAL_V1'});
const journal=(id:string)=>({id:'je_sale_'+id,referenceId:'bill-'+id,totalDebitPaise:1500,totalCreditPaise:1500,lines:[{accountCode:'1010',debitPaise:1500,creditPaise:0},{accountCode:'4000',debitPaise:0,creditPaise:1500}]} as JournalEntry);
afterEach(()=>vi.unstubAllEnvs());
describe('restricted POS recipient coverage exchange',()=>{
 it('counts exact consented receipt bills and distinct known contacts, never exports phone or consent inference',()=>{
  const rows=[sale('a','+919876543210'),sale('b','+919876543210'),sale('c'),sale('d','+919812345678',false)];
  const result=projectCustomerReceiptCoverage(day,rows,rows.map(r=>ack(r.id)),[],rows.map(r=>journal(r.id)),4);
  expect(result).toEqual({grossVerifiedBills:4,receiptConsentedBills:2,unidentifiedBills:2,distinctConsentedContacts:1});
  expect(JSON.stringify(result)).not.toContain('9876543210');
  expect(projectCustomerReceiptCoverage(day,rows,[],[],rows.map(r=>journal(r.id)),4)).toBeNull();
  expect(projectCustomerReceiptCoverage(day,rows,rows.map(r=>ack(r.id)),[],rows.map(r=>journal(r.id)),3)).toBeNull();
 });
 it('requires all existing release gates and adds only aggregate immutable evidence',async()=>{
  vi.stubEnv('PAANAGAM_SUPABASE_CANDIDATE','1');vi.stubEnv('POS_PBOS_EXCHANGE_REHEARSAL','1');vi.stubEnv('POS_PBOS_CUSTOMER_COVERAGE_REHEARSAL','0');
  const query=vi.fn().mockResolvedValue({rows:[{revision:1}]});
  const c={grossVerifiedBills:1,receiptConsentedBills:0,unidentifiedBills:1,distinctConsentedContacts:0};
  await expect(publishReceiptCoverage(query,day,1,c)).rejects.toThrow('held');
  expect(query).not.toHaveBeenCalled();
  vi.stubEnv('POS_PBOS_CUSTOMER_COVERAGE_REHEARSAL','1');
  await expect(publishReceiptCoverage(query,day,1,{...c,unidentifiedBills:0})).rejects.toThrow('Invalid');
  expect(await publishReceiptCoverage(query,day,1,c)).toBe('published');
  expect(query.mock.calls[0][1]).toEqual(['paanagam','branch_valayapatty',day,1,1,0,1,0]);
  expect(query.mock.calls[0][0]).toContain('on conflict do nothing');
 });
});
