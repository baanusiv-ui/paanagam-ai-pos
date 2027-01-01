import { describe,it,expect } from 'vitest';
import { Ingredient,PurchaseBatch } from '../types/domain';
import { snapshotStock,submitStockAudit,planStockAuditApproval } from '../engines/stockAuditEngine';
import { computeTrialBalance } from '../engines/accountingEngine';
const day='2026-12-10', now=day+'T12:00:00Z';
const ing: Ingredient={id:'bread',name:'Bread',tamilName:'',unit:'nos',category:'food',perishable:false,reorderLevel:1,safetyStock:1,leadTimeDays:1};
const lot: PurchaseBatch={id:'lot',branchId:'b1',ingredientId:'bread',supplierId:'s1',batchCode:'lot',initialQty:88,remainingQty:88,unitCostPaise:600,receivedAt:now};
const batches=[lot,{...lot,id:'other',branchId:'b2'},{...lot,id:'expired',expiryDate:'2026-12-09'}];
const snapshot=snapshotStock([ing],batches,'b1',day);
const submit=(qty:number,reason='Missing')=>submitStockAudit({id:'a1',branchId:'b1',countedBy:'counter',day,createdAt:now,notes:'',snapshot,counts:[{ingredientId:'bread',countedQty:qty,reason}],batches});
describe('Consolidated physical stock approval plan',()=>{
  it('does not mutate stock on submission and produces exact batch loss and balanced journals after independent approval',()=>{
    expect(snapshot[0].systemQty).toBe(88);
    const s=submit(70);
    expect(s.rows[0].lossPaise).toBe(10800);
    expect(batches[0].remainingQty).toBe(88);
    const p=planStockAuditApproval(s,batches,'manager',day,now);
    expect(p.batches[0].remainingQty).toBe(70);
    expect(p.batches[1].remainingQty).toBe(88);
    expect(p.batches[2].remainingQty).toBe(88);
    expect(p.movements[0].qtyDeltaBase).toBe(-18);
    expect(computeTrialBalance(p.journals).balanced).toBe(true);
    expect(p.session.status).toBe('APPROVED');
    expect(()=>planStockAuditApproval(p.session,p.batches,'manager',day,now)).toThrow();
  });
  it('rejects own approval, stale lots, surplus and missing variance reasons',()=>{
    const s=submit(70);
    expect(()=>planStockAuditApproval(s,batches,'counter',day,now)).toThrow();
    expect(()=>planStockAuditApproval(s,[{...lot,remainingQty:87}],'manager',day,now)).toThrow();
    expect(()=>planStockAuditApproval(submit(89),batches,'manager',day,now)).toThrow();
    expect(()=>submit(70,'')).toThrow();
    expect(()=>submit(-1)).toThrow();
  });
  it('rejects uncosted shortage and permits explicit zero quantity',()=>{
    const zeroCost=[{...lot,unitCostPaise:0}];
    const snap=snapshotStock([ing],zeroCost,'b1',day);
    const s=submitStockAudit({id:'x',branchId:'b1',countedBy:'counter',day,createdAt:now,notes:'',snapshot:snap,counts:[{ingredientId:'bread',countedQty:0,reason:'Missing'}],batches:zeroCost});
    expect(s.rows[0].countedQty).toBe(0);
    expect(s.rows[0].lossPaise).toBeNull();
    expect(()=>planStockAuditApproval(s,zeroCost,'manager',day,now)).toThrow();
  });
});

it('rejects inconsistent snapshot quantities and corrupted stored count records',()=>{
 const fake=[{...snapshot[0],systemQty:90}];
 expect(()=>submitStockAudit({id:'bad',branchId:'b1',countedBy:'counter',day,createdAt:now,notes:'',snapshot:fake,counts:[{ingredientId:'bread',countedQty:70,reason:'Missing'}],batches})).toThrow();
 const s=submit(70),row=s.rows[0];
 for(const patch of [{countedQty:71},{variance:-17},{systemQty:90},{reason:''},{countedQty:-1},{countedQty:NaN},{lossPaise:0}]){
  expect(()=>planStockAuditApproval({...s,rows:[{...row,...patch}]},batches,'manager',day,now)).toThrow();
 }
 expect(()=>planStockAuditApproval({...s,rows:[row,row]},batches,'manager',day,now)).toThrow();
 expect(()=>planStockAuditApproval({...s,rows:[]},batches,'manager',day,now)).toThrow();
 const balanced=submit(88);
 expect(()=>planStockAuditApproval({...balanced,rows:[{...balanced.rows[0],lossPaise:100}]},batches,'manager',day,now)).toThrow();
});
