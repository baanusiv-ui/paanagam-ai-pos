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
 it('round trips order without changing the catalogue and rejects duplicate or unknown ranks',()=>{
  const input={expectedVersion:0,hiddenProductIds:[],orderedProductIds:['tea','coffee']};
  const saved=readMenuDisplay(changeMenuDisplay(start,input,catalogue,'owner','fixture'));
  expect(displayedProducts(catalogue,saved)).toEqual([catalogue[1],catalogue[0]]);
  expect(displayedProducts(catalogue,{...saved,hiddenProductIds:['tea']})).toEqual([catalogue[0]]);
  for(const orderedProductIds of [['tea','tea'],['missing']])
   expect(()=>changeMenuDisplay(start,{...input,orderedProductIds},catalogue,'owner','fixture')).toThrow();
 });
});
