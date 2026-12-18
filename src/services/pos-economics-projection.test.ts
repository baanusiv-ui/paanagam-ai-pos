import {describe,it,expect} from 'vitest';
import type {Sale} from '../types/domain';
import {projectGrossItemEconomics,projectBomReadiness} from './pos-economics-projection';
const day='2026-12-18';
const line=(costed:boolean,fifoCostPaise:number)=>({productId:'tea',qty:2,lineTotalPaise:4000,costed,fifoCostPaise});
const sale=(id:string,costed:boolean,cost:number):Sale=>({id,branchId:'branch_valayapatty',createdAt:'2026-12-18T00:00:00Z',paymentStatus:'PAID',totalPaise:4000,customerPhone:'private-contact',items:[line(costed,cost)]} as unknown as Sale);
describe('POS item economics projection (candidate only)',()=>{
 it('aggregates posted line totals and complete recorded cost without contacts',()=>{
  const r=projectGrossItemEconomics([sale('a',true,900),sale('b',true,1000)],day);
  expect(r).toEqual([{productId:'tea',grossUnitsSold:4,postedLineTotalPaise:8000,costedUnits:4,recordedFifoCostPaise:1900}]);
  expect(JSON.stringify(r)).not.toContain('private-contact');
 });
 it('preserves unknown FIFO cost for mixed or uncosted sales, including zero placeholders',()=>{
  expect(projectGrossItemEconomics([sale('a',true,900),sale('b',false,0)],day)).toEqual([{productId:'tea',grossUnitsSold:4,postedLineTotalPaise:8000,costedUnits:2,recordedFifoCostPaise:null}]);
  expect(projectGrossItemEconomics([sale('a',false,0)],day)[0].recordedFifoCostPaise).toBeNull();
 });
 it('rejects duplicate bills, mismatched line totals and invalid dates',()=>{
  expect(()=>projectGrossItemEconomics([sale('a',true,1),sale('a',true,1)],day)).toThrow();
  expect(()=>projectGrossItemEconomics([{...sale('a',true,1),totalPaise:3999}],day)).toThrow();
  expect(()=>projectGrossItemEconomics([],'2026-02-30')).toThrow();
  expect(projectGrossItemEconomics([sale('a',true,1)],'2026-12-19')).toEqual([]);
 });
 it('supports implicit ingredient lines from SOP sync but not semi-finished or packaging lines',()=>{
  const master={id:'milk',active:true,costStatus:'VERIFIED_GRN'};
  const recipe={id:'r',productId:'tea',targetType:'FINISHED_PRODUCT',approved:true,yieldPortions:1,ingredients:[{ingredientId:'milk',roleInRecipe:'PRIMARY'}]};
  expect(projectBomReadiness([recipe],[master])[0].unverifiedIngredientCount).toBe(0);
  for(const line of [{ingredientId:'milk',lineType:'SEMI_FINISHED'},{ingredientId:'milk',lineType:'PACKAGING'},{ingredientId:'milk',semiFinishedRecipeId:'base'}]){
   expect(projectBomReadiness([{...recipe,ingredients:[line]}],[master])[0].unverifiedIngredientCount).toBe(1);
  }
 });
 it('exposes only approved BOM readiness and never infers monetary costs from the ingredient master',()=>{
  const recipe={id:'r',productId:'tea',targetType:'FINISHED_PRODUCT',approved:true,yieldPortions:1,ingredients:[{ingredientId:'milk',lineType:'INGREDIENT'},{ingredientId:'water',lineType:'INGREDIENT'}]};
  const r=projectBomReadiness([recipe,{...recipe,id:'draft',approved:false}],[{id:'milk',active:true,costStatus:'VERIFIED_GRN'},{id:'water',active:true,costStatus:'UNCOSTED'}]);
  expect(r).toEqual([{productId:'tea',approvedRecipeCount:1,unverifiedIngredientCount:1,recipeYieldPortions:1}]);
  expect(JSON.stringify(r)).not.toContain('milk');
  expect(projectBomReadiness([recipe,{...recipe,id:'r2',yieldPortions:2}],[])[0]).toMatchObject({approvedRecipeCount:2,unverifiedIngredientCount:4,recipeYieldPortions:null});
 });
});
