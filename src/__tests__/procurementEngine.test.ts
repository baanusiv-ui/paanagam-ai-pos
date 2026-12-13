import {describe,it,expect} from 'vitest';
import {Ingredient,Supplier} from '../types/domain';
import {createPurchaseDraft,transitionPurchase,validateSupplier,assertSupplierDeactivatable} from '../engines/procurementEngine';
const supplier:Supplier={id:'s',name:'Vendor',phone:'',gstin:'',creditDays:15,qualityRating:0,onTimePercent:0,outstandingPaise:0};
const ing:Ingredient={id:'i',name:'Milk',tamilName:'',unit:'ml',category:'milk',perishable:true,reorderLevel:1,safetyStock:1,leadTimeDays:1};
const now='2026-12-10T12:00:00Z';
const params={id:'po',poNumber:'PO-1',branchId:'b',actorUid:'buyer',supplierId:'s',items:[{ingredientId:'i',qty:1000,unitCostPaise:6}],suppliers:[supplier],ingredients:[ing],now};
describe('Procurement validation',()=>{
 it('creates storage-unit PO and rejects unknown or inactive suppliers and duplicate lines',()=>{
  const po=createPurchaseDraft(params);expect(po.totalPaise).toBe(6000);expect(po.items[0].unit).toBe('ml');
  expect(()=>createPurchaseDraft({...params,suppliers:[{...supplier,active:false}]})).toThrow();
  expect(()=>createPurchaseDraft({...params,items:[...params.items,...params.items]})).toThrow();
  expect(()=>createPurchaseDraft({...params,items:[{...params.items[0],qty:0}]})).toThrow();
 });
 it('rejects orders which cannot be received at the supported storage-unit precision',()=>{
  const line=params.items[0];
  expect(()=>createPurchaseDraft({...params,items:[{...line,qty:1.0000001}]})).toThrow(/six decimal/);
  expect(()=>createPurchaseDraft({...params,items:[{...line,qty:0.0000001,unitCostPaise:10000000}]})).toThrow(/six decimal/);
  expect(()=>createPurchaseDraft({...params,items:[{...line,qty:0.000001,unitCostPaise:1e12}]})).toThrow(/unit cost/);
  expect(createPurchaseDraft({...params,items:[{...line,qty:1.123456,unitCostPaise:100}]}).items[0].qty).toBe(1.123456);
 });
 it('requires independent authorized approval and protects branch and state',()=>{
  const po=createPurchaseDraft(params),buyer={uid:'buyer',role:'PURCHASE_MANAGER' as const,branchId:'b'},manager={uid:'mgr',role:'BRANCH_MANAGER' as const,branchId:'b'};
  const submitted=transitionPurchase(po,'SUBMITTED',buyer,now);
  expect(()=>transitionPurchase(submitted,'APPROVED',{...manager,uid:'buyer'},now)).toThrow();
  expect(()=>transitionPurchase(submitted,'APPROVED',{...manager,branchId:'other'},now)).toThrow();
  const approved=transitionPurchase(submitted,'APPROVED',manager,now);
  expect(transitionPurchase(approved,'ORDERED',buyer,now).status).toBe('ORDERED');
  expect(()=>transitionPurchase(approved,'CANCELLED',manager,now)).toThrow();
  expect(()=>assertSupplierDeactivatable('s',[approved])).toThrow();
  const cancelled=transitionPurchase(approved,'CANCELLED',manager,now,'No longer required');
  expect(()=>assertSupplierDeactivatable('s',[cancelled])).not.toThrow();
 });
 it('validates supplier format and duplicates without claiming GST verification',()=>{
  expect(()=>validateSupplier({...supplier,gstin:'invalid'},[])).toThrow();
  expect(()=>validateSupplier(supplier,[supplier])).toThrow();
  expect(validateSupplier({...supplier,name:' Vendor '},[supplier],'s').name).toBe('Vendor');
 });
});
