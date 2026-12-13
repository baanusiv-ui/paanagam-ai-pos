import {describe,it,expect} from 'vitest';
import {Product} from '../types/domain';
import {validateCanonicalCart,calculatePosTotals,validateSplitPayments,parseTenderRupees} from '../engines/posEngine';
const p:Product={id:'p',sku:'p',barcode:'',name:'Item',tamilName:'',category:'Food',pricePaise:1000,taxRatePercent:5,taxInclusive:false,packagingCostPaise:0,description:'',allergens:[],isVeg:true,available:true,department:'KITCHEN',modifiers:[]};
const line={product:{...p,pricePaise:1,taxRatePercent:0},qty:2,selectedModifiers:[]};
describe('Canonical checkout validation',()=>{
 it('rebuilds cart prices and taxes from the catalog instead of trusting cart data',()=>{
  const canonical=validateCanonicalCart([line],[p]);expect(canonical[0].product.pricePaise).toBe(1000);expect(calculatePosTotals(canonical).totalPaise).toBe(2100);
 });
 it('rejects unavailable, unknown, resale and invalid quantities',()=>{
  expect(()=>validateCanonicalCart([line],[])).toThrow();
  expect(()=>validateCanonicalCart([line],[{...p,available:false}])).toThrow();
  expect(()=>validateCanonicalCart([line],[{...p,productType:'RESALE'}])).toThrow();
  expect(()=>validateCanonicalCart([{...line,qty:-1}],[p])).toThrow();
  expect(()=>validateCanonicalCart([{...line,qty:1.5}],[p])).toThrow();
  expect(()=>validateCanonicalCart([{...line,sizeVariant:'LARGE'}],[p])).toThrow();
 });
});

describe('Settled tender conservation',()=>{
 it('accepts only exact positive payments for a paid bill',()=>{
  expect(validateSplitPayments(1000,[{method:'CASH',amountPaise:400},{method:'UPI',amountPaise:600}])).toMatchObject({valid:true,paidPaise:1000,paymentMethod:'SPLIT'});
  expect(validateSplitPayments(1000,[{method:'CASH',amountPaise:999}]).valid).toBe(false);
  expect(validateSplitPayments(1000,[{method:'CASH',amountPaise:1001}]).valid).toBe(false);
 });
 it('rejects invalid paise and unsafe totals without silently clamping',()=>{
  for(const amountPaise of [-1,0,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]){
   expect(validateSplitPayments(1000,[{method:'CASH',amountPaise:1000},{method:'UPI',amountPaise}]).valid).toBe(false);
  }
  expect(validateSplitPayments(NaN,[{method:'CASH',amountPaise:1000}]).valid).toBe(false);
  expect(validateSplitPayments(Number.MAX_SAFE_INTEGER,[{method:'CASH',amountPaise:Number.MAX_SAFE_INTEGER},{method:'UPI',amountPaise:1}]).valid).toBe(false);
 });
 it('preserves explicit credit while rejecting overpayment even with credit enabled',()=>{
  expect(validateSplitPayments(1000,[],true)).toMatchObject({valid:true,paidPaise:0,paymentMethod:'CREDIT'});
  expect(validateSplitPayments(1000,[{method:'CASH',amountPaise:400}],true).valid).toBe(true);
  expect(validateSplitPayments(1000,[{method:'CASH',amountPaise:1100}],true).valid).toBe(false);
 });
});

describe('Cashier tender entry',()=>{
 it('parses rupees into exact integer paise without rounding',()=>{
  expect(parseTenderRupees('')).toBe(0);
  expect(parseTenderRupees(' 12.05 ')).toBe(1205);
  expect(parseTenderRupees('0.29')).toBe(29);
  expect(parseTenderRupees('50.5')).toBe(5050);
 });
 it('rejects ambiguous, negative, fractional-paise and unsafe amounts',()=>{
  for(const value of ['-1','1e3','12.345','NaN','Infinity','1,000','90071992547410.00']){
   expect(()=>parseTenderRupees(value)).toThrow();
  }
 });
});
