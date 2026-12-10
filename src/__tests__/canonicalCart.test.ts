import {describe,it,expect} from 'vitest';
import {Product} from '../types/domain';
import {validateCanonicalCart,calculatePosTotals} from '../engines/posEngine';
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
