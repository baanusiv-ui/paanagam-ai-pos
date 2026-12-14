import { describe, expect, it } from 'vitest';
import { validateProductCatalogue } from './productCatalogue';

const product = (id='test_filter', sku='TEST-1') => ({
  id, sku, barcode:'', name:'Synthetic coffee', tamilName:'', category:'Coffee',
  pricePaise:2000, taxRatePercent:0, taxInclusive:true, packagingCostPaise:0,
  description:'', allergens:[], isVeg:true, available:true, department:'BEVERAGE', modifiers:[]
});
describe('authoritative product catalogue validation', () => {
  it('keeps an empty catalogue empty and never substitutes seed products', () => {
    expect(validateProductCatalogue([])).toEqual([]);
  });
  it('reads valid exact document identities and strips arbitrary top-level fields', () => {
    const p = product();
    expect(validateProductCatalogue([{id:p.id,data:{...p,privateNote:'not a catalogue field'}}])).toEqual([p]);
  });
  it('rejects duplicate SKU or document identity', () => {
    const p = product(), q = product('other', 'test-1');
    expect(() => validateProductCatalogue([{id:p.id,data:p},{id:q.id,data:q}])).toThrow();
    expect(() => validateProductCatalogue([{id:p.id,data:p},{id:p.id,data:p}])).toThrow();
  });
  it('rejects mismatched identities, missing availability and fractional or negative prices', () => {
    const p=product();
    expect(() => validateProductCatalogue([{id:'other',data:p}])).toThrow();
    for (const data of [{...p,available:undefined},{...p,pricePaise:1.5},{...p,pricePaise:-1}]) {
      expect(() => validateProductCatalogue([{id:p.id,data}])).toThrow();
    }
  });
});
