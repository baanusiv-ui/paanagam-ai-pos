import {describe,it,expect} from 'vitest';
import {validateIngredientItems,prepareIngredientRegistration,validIngredientRequest} from '../../supabase-runtime/ingredient-registration.mjs';
import {reconcileInventoryBaseline} from '../services/posInventoryBaseline';
const branch='branch_valayapatty';
const master=[{id:'ing_existing',name:'Existing sugar',unit:'g' as const,storageUnit:'g' as const,active:true,perishable:false,tamilName:'',category:'Raw materials',reorderLevel:0,safetyStock:0}];
const manifest={...reconcileInventoryBaseline(branch,master,[]),branchId:branch,state:'RECONCILED_READ_ONLY' as const,legacyWritesFrozen:true,sourceRevision:'fixture',preparedBy:'a',verifiedBy:'b'};
const item={id:'ing_fixture',name:'Fixture leaf',unit:'g',category:'Raw materials',reorderLevel:10,perishable:true,shelfLifeDays:3};
const now='2026-12-24T00:00:00Z';
describe('restricted ingredient registration',()=>{
 it('requires explicit perishability and rejects costs, quantities and hidden fields',()=>{
  expect(validateIngredientItems([item])).toEqual([item]);
  for(const bad of [{...item,shelfLifeDays:null},{...item,perishable:false},{...item,unit:'bag'},{...item,stock:100},{...item,pricePerStorageUnitPaise:12},{...item,reorderLevel:-1}])expect(()=>validateIngredientItems([bad])).toThrow();
  expect(validIngredientRequest({items:[item]},true)).toBe(false);
 });
 it('adds only uncosted master fields and updates the digest without stock or finance',()=>{
  const plan=prepareIngredientRegistration(validateIngredientItems([item]),master,[],manifest,0,'fixture',now);
  expect(plan.added[0]).toMatchObject({id:item.id,costStatus:'UNCOSTED',perishable:true,shelfLifeDays:3,reorderLevel:10});
  expect(plan.audit.before).toBe(manifest.digest);
  expect(plan.audit.after).not.toBe(manifest.digest);
  expect(plan.audit.invoices).toEqual([]);
  expect(plan.audit.totalPaise).toBe(0);
  expect(plan.suppliers).toEqual([]);
 });
 it('rejects stale baseline and duplicate master identities',()=>{
  expect(()=>prepareIngredientRegistration(validateIngredientItems([item]),master,[],{...manifest,digest:'stale'},0,'fixture',now)).toThrow();
  expect(()=>prepareIngredientRegistration(validateIngredientItems([{...item,id:'ing_existing',name:'Existing sugar'}]),master,[],manifest,0,'fixture',now)).toThrow();
 });
});
