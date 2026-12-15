import {describe,it,expect} from 'vitest';
import {readMenuDisplay,changeMenuDisplay,displayedProducts} from './menuDisplay';
describe('owner menu display configuration',()=>{
 const catalogue=[{id:'coffee',price:20},{id:'tea',price:15}];
 const start=readMenuDisplay(undefined);
 it('defaults to all products and preserves catalogue objects',()=>{
  expect(displayedProducts(catalogue,start)).toEqual(catalogue);
  const next=changeMenuDisplay(start,{expectedVersion:0,hiddenProductIds:['tea']},catalogue,'owner','fixture');
  expect(displayedProducts(catalogue,next)).toEqual([catalogue[0]]);
  expect(catalogue).toHaveLength(2);
  expect(displayedProducts(catalogue,changeMenuDisplay(next,{expectedVersion:1,hiddenProductIds:[]},catalogue,'owner','fixture'))).toEqual(catalogue);
 });
 it('rejects stale, duplicate and unknown requests',()=>{
  for(const input of [{expectedVersion:1,hiddenProductIds:[]},{expectedVersion:0,hiddenProductIds:['tea','tea']},{expectedVersion:0,hiddenProductIds:['missing']}])
   expect(()=>changeMenuDisplay(start,input,catalogue,'owner','fixture')).toThrow();
 });
});
