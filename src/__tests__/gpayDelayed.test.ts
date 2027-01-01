import {it,expect,vi} from 'vitest';
import {suggest,validateUpi,checkoutEnabled,pendingUpi,merchant} from '../../supabase-runtime/gpay-delayed.mjs';
const b={bill:'a',merchant:'m',amount:1500,at:1000000,reference:null};
const h={reference:'123456789012',merchant:'m',amount:1500,receivedAt:900000000,paymentAt:1000000};
it('uses payment time even for an alert days later and holds amount-only matches',()=>{
 expect(suggest(h,[b]).bill).toBe('a');
 expect(suggest({...h,paymentAt:null},[b]).reason).toBe('PAYMENT_TIME_UNKNOWN');
 expect(suggest({...h,paymentAt:1120001},[b]).reason).toBe('NO_MATCH');
 expect(suggest(h,[b,{...b,bill:'c'}]).reason).toBe('AMBIGUOUS');
 expect(suggest({...h,merchant:'other'},[b]).reason).toBe('NO_MATCH');
 expect(suggest({...h,conflict:true},[b]).reason).toBe('REFERENCE_CONFLICT');
});
it('prefers exact reference without accepting wrong value or refunded sales',()=>{
 const exact={...b,reference:h.reference};
 expect(suggest({...h,paymentAt:null},[exact,b]).reason).toBe('EXACT_REFERENCE');
 for(const delta of [{amount:100},{review:true},{link:true}])
  expect(suggest(h,[{...exact,...delta},b]).reason).toBe('REFERENCE_MISMATCH');
});
it('fails closed without independent phone release',()=>{
 expect(checkoutEnabled({} as NodeJS.ProcessEnv)).toBe(false);
 expect(()=>validateUpi({payments:[{method:'CASH',amountPaise:1500}]})).toThrow();
});

it('keeps the independent release gates closed unless every explicit flag is present',()=>{
 const merchantId='SYNTHETIC_TEST_MERCHANT';
 const base={POS_GPAY_MERCHANT_ID:merchantId,POS_GPAY_RECONCILIATION_ENABLED:'1',POS_GPAY_PHONE_UPI:'cashier-confirmed-v2'};
 expect(checkoutEnabled(base)).toBe(true);
 for(const key of Object.keys(base))expect(checkoutEnabled({...base,[key]:''})).toBe(false);
 expect(checkoutEnabled({...base,POS_GPAY_PHONE_UPI:'1'})).toBe(false);
 expect(checkoutEnabled({...base,POS_GPAY_MERCHANT_ID:'invalid merchant'})).toBe(false);
});

it('keeps delayed UPI in its original shift and rejects incorrect sale and tender evidence',()=>{
 vi.stubEnv('POS_GPAY_MERCHANT_ID','SYNTHETIC_TEST_MERCHANT');
 vi.stubEnv('POS_GPAY_RECONCILIATION_ENABLED','1');
 vi.stubEnv('POS_GPAY_PHONE_UPI','cashier-confirmed-v2');
 try{
  const tender={method:'UPI',amountPaise:1500,reference:'123456789012'};
  const sale={id:'test-bill',shiftId:'original-shift',billNumber:'TEST-1',branchId:'branch_valayapatty',paymentMethod:'UPI',totalPaise:1500,paymentSplits:[tender],createdAt:'2026-12-31T18:29:00.000Z'};
  expect(pendingUpi(sale)).toEqual({merchant:merchant(),bill:sale.id,shift:sale.shiftId,number:sale.billNumber,amount:1500,at:Date.parse(sale.createdAt),reference:tender.reference,status:'PENDING_RECONCILIATION'});
  expect(pendingUpi({...sale,paymentSplits:[{method:'UPI',amountPaise:1500}]}).reference).toBeNull();
  for(const delta of [{totalPaise:1600},{branchId:'wrong-outlet'},{paymentMethod:'CASH'}])expect(()=>pendingUpi({...sale,...delta})).toThrow();
  expect(()=>validateUpi({payments:[tender,tender]})).toThrow();
  expect(()=>validateUpi({payments:[{...tender,reference:'123'}]})).toThrow();
  expect(()=>validateUpi({payments:[{...tender,amountPaise:0}]})).toThrow();
  expect(()=>validateUpi({payments:[{...tender,amountPaise:15.5}]})).toThrow();
  expect(()=>validateUpi({payments:[tender],receiptContact:'synthetic'})).toThrow();
 }finally{vi.unstubAllEnvs()}
});

it('never recommends a reused reference even if the amounts and times match',()=>{
 const exact={...b,reference:h.reference};
 expect(suggest(h,[exact,{...exact,bill:'different'}]).reason).toBe('AMBIGUOUS_REFERENCE');
 expect(suggest(h,[exact,{...exact,bill:'different',amount:2000}]).reason).toBe('AMBIGUOUS_REFERENCE');
 expect(suggest(h,[exact,{...exact,bill:'different',merchant:'other'}]).bill).toBe(exact.bill);
});

import {matchesOriginalTender} from '../../supabase-runtime/mobile-billing.mjs';

it('only returns an original UPI receipt for the same cart, amount and reference',()=>{
 const a={op:'upi',confirmed:true,tx:'bill',shift:'s',reference:h.reference,total:1500,lines:[{id:'tea',qty:1,price:1500}]};
 const s={id:'bill',shiftId:'s',orderType:'TAKEAWAY',discountPaise:0,taxPaise:0,totalPaise:1500,paymentSplits:[{method:'UPI',amountPaise:1500,reference:h.reference}],items:[{productId:'tea',qty:1,unitPricePaise:1500,lineTotalPaise:1500,modifierTotalPaise:0}]};
 expect(matchesOriginalTender(a,s)).toBe(true);
 for(const patch of [{op:'cash'},{confirmed:false},{reference:'999999999999'},{lines:[{id:'other',qty:1,price:1500}]},{total:2000}])expect(matchesOriginalTender({...a,...patch},s)).toBe(false);
 const cash={...s,paymentSplits:[{method:'CASH',amountPaise:1500}]};
 expect(matchesOriginalTender({...a,op:'cash'},cash)).toBe(true);
 expect(matchesOriginalTender(a,cash)).toBe(false);
});

it('never assigns a clock-only alert even with one same-amount bill',()=>{
 expect(suggest({...h,reference:null,displayTime:'13:37',paymentAt:null},[b])).toEqual({reason:'CHECK_MERCHANT_HISTORY'});
});
