import {describe,it,expect} from 'vitest';
import {sheetRecipeCosting} from '../services/sheetRecipeCosting';
const rows=[{row:2,cells:['prod_fixture','1','ing_coffee','0.01','kg','2','REVIEW'],errors:[]}];
const products=[{id:'prod_fixture',name:'Fixture coffee',pricePaise:2000}];
const master={id:'ing_coffee',name:'Fixture coffee powder',unit:'g',issues:[],purchase:{rate:80,date:'2026-12-23T00:00:00Z'}};
describe('draft recipe spreadsheet costing',()=>{
 it('converts kg to g, divides by yield, and calculates 3x verified ingredient cost',()=>{
  expect(sheetRecipeCosting(rows,products,[master])[0]).toMatchObject({ingredientCostPaise:400,suggestedPricePaise:1200,currentPricePaise:2000,issues:[]});
 });
 it('withholds cost when actual posted rates are missing or conversion is unsupported',()=>{
  expect(sheetRecipeCosting(rows,products,[{...master,purchase:null}])[0].suggestedPricePaise).toBeNull();
  expect(sheetRecipeCosting(rows,products,[{...master,unit:'ml'}])[0].suggestedPricePaise).toBeNull();
 });
 it('rejects duplicate ingredients and inconsistent yield, and never costs an unknown product',()=>{
  expect(sheetRecipeCosting([...rows,{...rows[0],row:3}],products,[master])[0].ingredientCostPaise).toBeNull();
  const cells=[...rows[0].cells];cells[5]='3';
  expect(sheetRecipeCosting([...rows,{row:3,cells,errors:[]}],products,[master])[0].suggestedPricePaise).toBeNull();
  expect(sheetRecipeCosting(rows,[],[master])[0].suggestedPricePaise).toBeNull();
 });
});
