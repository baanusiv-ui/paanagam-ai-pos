import {describe,it,expect} from 'vitest';
import {sheetBomDraft} from '../services/sheetBomDraft';
import {validateBomDrafts,validateBomReferences,validBomRequest} from '../../supabase-runtime/bom-draft-save.mjs';
const row={row:2,cells:['prod_fixture','2','ing_milk','0.1','l','1','NEW'],errors:[]};
const products=[{id:'prod_fixture'}],ingredients=[{id:'ing_milk',active:true,storageUnit:'ml'}],recipes=[{productId:'prod_fixture',version:1,approved:true}];
describe('versioned BOM drafts',()=>{
 it('groups complete new versions and checks compatible raw ingredients without modifying approved recipes',()=>{
  const drafts=sheetBomDraft([row]);
  expect(drafts).toEqual([{productId:'prod_fixture',version:2,yieldPortions:1,lines:[{ingredientId:'ing_milk',quantity:0.1,unit:'l'}]}]);
  expect(validateBomDrafts(drafts)).toEqual(drafts);
  expect(()=>validateBomReferences(drafts,products,ingredients,recipes)).not.toThrow();
  expect(recipes[0]).toEqual({productId:'prod_fixture',version:1,approved:true});
 });
 it('rejects partial, inconsistent and duplicate versions',()=>{
  expect(()=>sheetBomDraft([row,row])).toThrow();
  for(const cells of [['prod_fixture','2','ing_milk','1','l','1','REVIEW'],['prod_fixture','2','ing_milk','1','l','1.5','NEW']])expect(()=>sheetBomDraft([{...row,cells}])).toThrow();
  const drafts=sheetBomDraft([row]);
  expect(()=>validateBomReferences(drafts,products,ingredients,[{...recipes[0],version:2}])).toThrow();
  expect(()=>validateBomReferences(drafts,products,[{...ingredients[0],storageUnit:'g'}],recipes)).toThrow();
  expect(()=>validateBomReferences(drafts,products,[{...ingredients[0],active:false}],recipes)).toThrow();
 });
 it('rejects recipe approval flags and requires the signed commit request shape',()=>{
  const drafts=sheetBomDraft([row]);
  expect(()=>validateBomDrafts([{...drafts[0],approved:true}])).toThrow();
  expect(validBomRequest({drafts},true)).toBe(false);
  expect(validBomRequest({drafts,requestId:'a'.repeat(64),token:'1234567890:'+ 'b'.repeat(64)},true)).toBe(true);
 });
});
