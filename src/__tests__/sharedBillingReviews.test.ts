import {describe,it,expect} from 'vitest';
import {refundPreview} from '../services/sharedBillingReviews';
import type {RefundSale} from '../services/sharedBillingReviews';
describe('Refund UI preview conservation',()=>{
 it('allocates cumulative remainder exactly and rejects excess or duplicate lines',()=>{
  const sale:RefundSale={id:'s',billNumber:'B',createdAt:'',paymentStatus:'PAID',totalPaise:105,items:[{index:0,name:'Tea',qty:3,refundedQty:1,netPaise:100,taxPaise:5}],tenders:[{method:'CASH',remainingPaise:71}]};
  expect(refundPreview(sale,[{index:0,qty:2}])).toEqual({netPaise:67,taxPaise:4,totalPaise:71});
  expect(()=>refundPreview(sale,[{index:0,qty:3}])).toThrow();
  expect(()=>refundPreview(sale,[{index:0,qty:1},{index:0,qty:1}])).toThrow();
 });
});
