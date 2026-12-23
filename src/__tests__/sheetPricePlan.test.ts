import {describe,it,expect} from 'vitest';
import {sheetPricePlan} from '../services/sheetPricePlan';
const book={version:22,recipes:[{id:'hot_ginger',name:'Ginger Tea',category:'Tea',tracking:'FIFO' as const,pricePaise:1700}]};
const row={row:2,cells:['hot_ginger','Ginger Tea','','Tea','18.50','UPDATE_PRICE'],errors:[]};
describe('sheet approved price planning',()=>{
 it('plans a revision-bound update with no mutation of the original book',()=>{
  expect(sheetPricePlan([row],book)).toEqual({version:22,changes:[{id:'hot_ginger',name:'Ginger Tea',tracking:'FIFO',before:1700,after:1850}]});
  expect(book.recipes[0].pricePaise).toBe(1700);
 });
 it('rejects new products, name conflicts and stale or malformed input',()=>{
  for(const cells of [['new','Ginger Tea','','Tea','18','UPDATE_PRICE'],['hot_ginger','Wrong name','','Tea','18','UPDATE_PRICE'],['hot_ginger','Ginger Tea','','Tea','18.005','UPDATE_PRICE']])expect(()=>sheetPricePlan([{...row,cells}],book)).toThrow();
  expect(()=>sheetPricePlan([row,row],book)).toThrow();
  expect(()=>sheetPricePlan([{...row,errors:['invalid']}],book)).toThrow();
  expect(()=>sheetPricePlan([row],{...book,version:0})).toThrow();
 });
 it('does not save review-only or unchanged prices',()=>{
  for(const cells of [['hot_ginger','Ginger Tea','','Tea','18','REVIEW'],['hot_ginger','Ginger Tea','','Tea','17','UPDATE_PRICE']])expect(()=>sheetPricePlan([{...row,cells}],book)).toThrow(/No changed/);
 });
});
