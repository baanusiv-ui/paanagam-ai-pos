import {describe,it,expect} from 'vitest';
import {validateProductItems,validProductRequest,productProof} from '../../supabase-runtime/product-create.mjs';
const product={id:'prod_fixture',name:'Fixture Coffee',tamilName:'',category:'Coffee',pricePaise:2000,department:'BEVERAGE',taxRatePercent:0,taxInclusive:false,allergens:['Milk'],isVeg:true,packagingCostPaise:0};
describe('restricted disabled product creation',()=>{
 it('requires complete explicit metadata and never accepts activation flags',()=>{
  expect(validateProductItems([product])).toEqual([product]);
  for(const bad of [{...product,available:true},{...product,recipeId:'r'},{...product,taxRatePercent:null},{...product,isVeg:null},{...product,allergens:null},{...product,pricePaise:0}])expect(()=>validateProductItems([bad])).toThrow();
 });
 it('rejects duplicate ids and normalized names within a batch',()=>{
  expect(()=>validateProductItems([product,{...product,id:'prod_other',name:'fixture-coffee'}])).toThrow();
  expect(()=>validateProductItems([product,{...product,name:'Other'}])).toThrow();
 });
 it('requires a bounded signed review request, and separates signature domains',()=>{
  expect(validProductRequest({items:[product]},false)).toBe(true);
  expect(validProductRequest({items:[product]},true)).toBe(false);
  expect(validProductRequest({items:[product],token:'1234567890:'+ 'a'.repeat(64),requestId:'b'.repeat(64)},true)).toBe(true);
  const key='a'.repeat(64),args=['uid','sid',1234567890,'payload'] as const;
  expect(productProof(key,'google-product-review-v1',...args)).not.toBe(productProof(key,'google-product-create-v1',...args));
  expect(productProof(key,'google-product-review-v1',...args)).not.toBe(productProof(key,'google-product-review-v1','uid','other',1234567890,'payload'));
 });
});
