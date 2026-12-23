import {describe,it,expect} from 'vitest';
import {sheetPurchaseDraft} from '../services/sheetPurchaseDraft';
import {planImport} from '../services/inventoryImport';
const row={row:2,cells:['INV-1','1','2026-12-17','sup_fixture','ing_coffee_powder','5','kg','800','',''],errors:[]};
const master=[{id:'ing_coffee_powder',name:'Coffee Powder',active:true,storageUnit:'g',unit:'g'}];
const vendors=[{id:'sup_fixture',name:'Fixture supplier',active:true,phone:''}];
describe('sheet purchase bridge',()=>{
 it('maps approved reference IDs without writing and computes actual invoice and FIFO quantity using POS engine',()=>{
  const draft=sheetPurchaseDraft([row],master,vendors,'CASH');
  expect(draft.purchases[0]).toEqual(['INV-1','2026-12-17','Fixture supplier','','ing_coffee_powder','Coffee Powder','5','kg','800','','CASH','']);
  const result=planImport(draft,master,vendors,[],'branch_valayapatty','fixture','2026-12-24T00:00:00Z');
  expect(result.receipts[0].totalPaise).toBe(400000);
  expect(result.added).toHaveLength(0);
  expect(result.suppliers).toHaveLength(0);
 });
 it('requires explicit payment and existing unambiguous references',()=>{
  expect(()=>sheetPurchaseDraft([row],master,vendors,'')).toThrow();
  expect(()=>sheetPurchaseDraft([row],master,[],'CASH')).toThrow();
  expect(()=>sheetPurchaseDraft([row],[...master,...master],vendors,'CASH')).toThrow();
 });
 it('rejects invalid rows and unsupported external batch data',()=>{
  expect(()=>sheetPurchaseDraft([{...row,errors:['Invalid date']}],master,vendors,'CASH')).toThrow();
  const cells=[...row.cells];cells[8]='BATCH-1';
  expect(()=>sheetPurchaseDraft([{...row,cells}],master,vendors,'CASH')).toThrow(/batch/i);
 });
});
