import {describe,it,expect} from 'vitest';
import {planNewMasterRows} from '../services/sheetMasterDraft';
const p={row:2,cells:['prod_fixture','Fixture Coffee','','Coffee','20','NEW'],errors:[]};
const i={row:2,cells:['ing_fixture','Fixture Powder','g','Raw materials','0','NEW'],errors:[]};
describe('new master staging',()=>{
 it('keeps products disabled and ingredients uncosted, and lists missing release fields',()=>{
  expect(planNewMasterRows('Products',[p],[])[0].fields).toMatchObject({available:false,pricePaise:2000});
  expect(planNewMasterRows('Ingredients',[i],[])[0].fields).toMatchObject({unit:'g',costStatus:'UNCOSTED',reorderLevel:0});
 });
 it('rejects collisions by ID or normalized name and duplicates within a batch',()=>{
  expect(()=>planNewMasterRows('Products',[p],[{id:'other',name:'fixture-coffee'}])).toThrow();
  expect(()=>planNewMasterRows('Products',[p],[{id:'prod_fixture',name:'other'}])).toThrow();
  expect(()=>planNewMasterRows('Products',[p,p],[])).toThrow();
 });
 it('rejects unsupported units and keeps review rows out of staging',()=>{
  expect(()=>planNewMasterRows('Ingredients',[{...i,cells:['ing_fixture','Fixture Powder','bag','Raw materials','0','NEW']}],[])).toThrow();
  expect(()=>planNewMasterRows('Products',[{...p,cells:['prod_fixture','Fixture Coffee','','Coffee','20','REVIEW']}],[])).toThrow(/No rows/);
 });
});
