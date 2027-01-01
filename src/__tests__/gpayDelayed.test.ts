import {it,expect} from 'vitest';
import {suggest,validateUpi,checkoutEnabled} from '../../supabase-runtime/gpay-delayed.mjs';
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
