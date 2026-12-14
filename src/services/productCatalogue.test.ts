import { describe, expect, it } from 'vitest';
import { fiveRecoveryPrices, validateFiveProductRecoveryPreview, validateProductCatalogue } from './productCatalogue';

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

describe('nested catalogue contracts', () => {
  it('rejects invalid prices, duplicate variants, orphan BOM modifiers and nested private fields', () => {
    const p=product();
    const m={id:'extra',name:'Extra',tamilName:'',pricePaise:100};
    for (const data of [
      {...p,modifiers:[{...m,pricePaise:-1}]},
      {...p,modifiers:[m,m]},
      {...p,modifiers:[{...m,privateNote:'not public'}]},
      {...p,sizeOptions:[{variant:'LARGE',label:'Large',pricePaise:2000},{variant:'LARGE',label:'Large',pricePaise:3000}]},
      {...p,modifierBomRules:[{modifierId:'missing',ingredientId:'milk',qty:5,unit:'ml'}]},
      {...p,sharedPackingPolicy:{recipeVersion:0,materials:[]}},
      {...p,productType:'RESALE',resaleStorageQtyPerSale:-1}
    ]) expect(() => validateProductCatalogue([{id:p.id,data}])).toThrow();
    expect(validateProductCatalogue([{id:p.id,data:{...p,modifiers:[m],modifierBomRules:[{modifierId:'extra',ingredientId:'milk',qty:5,unit:'ml'}]}}])).toHaveLength(1);
  });
});

const batch = () => Object.entries(fiveRecoveryPrices).map(([name,pricePaise],i)=>({
  ...product('review_'+i,'REVIEW-'+i), name, pricePaise, available:false,
  productType:'RECIPE', recipeId:'review_recipe_'+i
}));
describe('five product recovery preview', () => {
  it('accepts exactly the five inactive review rows without generating missing operational fields', () => {
    expect(validateFiveProductRecoveryPreview(batch(),[])).toHaveLength(5);
  });
  it('rejects changed price, extra product, active product, duplicate recipe and missing tax', () => {
    const b=batch();
    for (const input of [
      b.slice(1), [...b,product()], b.map((p,i)=>i===0?{...p,pricePaise:1}:p),
      b.map((p,i)=>i===0?{...p,available:true}:p),
      b.map((p,i)=>i===0?{...p,taxRatePercent:5,taxInclusive:false}:p),
      b.map(p=>({...p,recipeId:'same'})), b.map((p,i)=>i===0?{...p,taxRatePercent:undefined}:p)
    ]) expect(()=>validateFiveProductRecoveryPreview(input,[])).toThrow();
    expect(validateFiveProductRecoveryPreview(b.map(p=>({...p,taxRatePercent:5,taxInclusive:true})),[])).toHaveLength(5);
  });
  it('rejects existing catalogue conflicts without altering either input', () => {
    const b=batch(), copy=JSON.stringify(b);
    const existing=validateProductCatalogue([{id:b[0].id,data:b[0]}]);
    expect(()=>validateFiveProductRecoveryPreview(b,existing)).toThrow();
    expect(JSON.stringify(b)).toBe(copy);
  });
});
