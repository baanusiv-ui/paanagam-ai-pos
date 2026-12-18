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

it('validates display-only layout and scoped offline recovery',async()=>{
 const {billingCategory,outletMenuCache}=await import('./menuDisplay');
 const {vi}=await import('vitest');
 const items=[{id:'one',category:'Drinks'}];
 const start=readMenuDisplay(undefined);
 const input={expectedVersion:0,hiddenProductIds:[],rows:6,columns:8,categories:{one:'Seasonal'}};
 const save=(args:object)=>changeMenuDisplay(start,{...input,...args},items,'owner','now');
 for(const bad of [{rows:1},{rows:7},{columns:2},{columns:9},{rows:2.5},{columns:'3'},{categories:{other:'A'}},{categories:{one:'ALL'}}])
  expect(()=>save(bad)).toThrow();
 const saved=save({});
 expect(billingCategory(items[0],saved)).toBe('Seasonal');
 expect(items[0].category).toBe('Drinks');
 const data=new Map();
 vi.stubGlobal('localStorage',{setItem:data.set.bind(data),getItem:data.get.bind(data),removeItem:data.delete.bind(data)});
 try{
  outletMenuCache('a','u',saved);
  expect(outletMenuCache('a','u')).toMatchObject({rows:6,columns:8,categories:input.categories});
  expect(outletMenuCache('b','u')).toBeUndefined();
  expect(outletMenuCache('a','v')).toBeUndefined();
  data.set([...data.keys()][0],'invalid');
  expect(outletMenuCache('a','u')).toBeUndefined();
 }finally{vi.unstubAllGlobals()}
});
