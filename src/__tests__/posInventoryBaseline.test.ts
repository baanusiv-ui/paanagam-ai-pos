import {describe,it,expect} from 'vitest';
import {reconcileInventoryBaseline,assertInventoryBaseline} from '../services/posInventoryBaseline';
import type {Ingredient,PurchaseBatch} from '../types/domain';
const i:Ingredient={id:'i',name:'Bread',tamilName:'',unit:'nos',category:'food',perishable:false,reorderLevel:1,safetyStock:1};
const lot:PurchaseBatch={id:'lot',branchId:'b',ingredientId:'i',supplierId:'s',batchCode:'L1',initialQty:88,remainingQty:88,unitCostPaise:600,originalInvoiceTotalPaise:52800,remainingInvoiceValuePaise:52800,receivedAt:'2026-12-10T00:00:00Z',sourceType:'PURCHASE',status:'ACTIVE'};
describe('Read-only stock cutover baseline',()=>{
 it('requires explicit reconciliation and independent verification',()=>{
 const result=reconcileInventoryBaseline('b',[i],[lot]);
 const m={...result,branchId:'b',state:'RECONCILED_READ_ONLY' as const,sourceRevision:'export-1',preparedBy:'u1',verifiedBy:'u2',legacyWritesFrozen:true};
 expect(assertInventoryBaseline(m,'b',[i],[lot]).valuePaise).toBe(52800);
 expect(()=>assertInventoryBaseline(undefined,'b',[i],[lot])).toThrow();
 expect(()=>assertInventoryBaseline({...m,verifiedBy:'u1'},'b',[i],[lot])).toThrow();
 expect(()=>assertInventoryBaseline({...m,legacyWritesFrozen:false},'b',[i],[lot])).toThrow();
 expect(()=>assertInventoryBaseline(m,'b',[i],[{...lot,remainingQty:87}])).toThrow();
 });
 it('rejects unvalued, invalid or cross-outlet lots and detects changed unit',()=>{
 expect(()=>reconcileInventoryBaseline('b',[i],[{...lot,remainingInvoiceValuePaise:undefined}])).toThrow();
 expect(()=>reconcileInventoryBaseline('b',[i],[{...lot,branchId:'other'}])).toThrow();
 expect(()=>reconcileInventoryBaseline('b',[i],[lot,lot])).toThrow();
 expect(()=>reconcileInventoryBaseline('b',[i],[{...lot,remainingQty:89}])).toThrow();
 expect(reconcileInventoryBaseline('b',[i],[lot]).digest).not.toBe(reconcileInventoryBaseline('b',[{...i,unit:'kg'}],[lot]).digest);
 });
});
