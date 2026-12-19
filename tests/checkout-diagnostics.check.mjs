import test from 'node:test';
import assert from 'node:assert/strict';
import {checkoutFailure} from '../supabase-runtime/cashier.mjs';

for(const [code,messages] of Object.entries({
 CHECKOUT_STOCK:['Insufficient or unverified stock for milk','Insufficient verified resale stock.'],
 CHECKOUT_SHIFT:['Open assigned cashier shift required.','Shift cash count submitted; new checkout is held for review.'],
 CHECKOUT_QUOTE:['Original checkout price snapshot changed; reconcile manually.'],
 CHECKOUT_TENDER:['Invalid tender','Exact positive cash/UPI/card tender totals required; mismatch'],
 CHECKOUT_REVIEW:['sensitive SQL detail',null,{},'']
}))test(code+' returns only the safe diagnostic',()=>{
 for(const message of messages)assert.equal(checkoutFailure({message}),code);
});
