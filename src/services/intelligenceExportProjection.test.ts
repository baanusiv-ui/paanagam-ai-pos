import { describe, expect, it } from 'vitest';
import type { Ingredient, PurchaseBatch } from '../types/domain';
import { reconcileInventoryBaseline, type InventoryBaselineManifest } from './posInventoryBaseline';
import { projectSalesCandidate, projectInventoryCandidate } from './intelligenceExportProjection';
const branchId='branch_valayapatty', day='2026-12-20';
const ingredient:Ingredient={id:'coffee',name:'Coffee',tamilName:'Coffee',unit:'g',category:'fixture',reorderLevel:0,safetyStock:0,perishable:true};
const lot=(id:string,qty:number,status:PurchaseBatch['status']='ACTIVE',expiryDate='2026-12-21'):PurchaseBatch=>({id,branchId,ingredientId:'coffee',supplierId:'supplier-fixture',batchCode:id,initialQty:qty,remainingQty:qty,unitCostPaise:2,originalInvoiceTotalPaise:qty*2,remainingInvoiceValuePaise:qty*2,receivedAt:'2026-12-01T00:00:00Z',expiryDate,status,sourceType:'OPENING'});
const lots=[lot('eligible',12),lot('quarantined',8,'QUARANTINED'),lot('expired',5,'ACTIVE','2026-12-19')];
const baseline=():InventoryBaselineManifest=>({branchId,state:'RECONCILED_READ_ONLY',sourceRevision:'fixture-revision',preparedBy:'fixture-preparer',verifiedBy:'fixture-reviewer',legacyWritesFrozen:true,...reconcileInventoryBaseline(branchId,[ingredient],lots)});
describe('read-only POS candidate projections',()=>{
  it('never equates an empty reconciled ledger to authoritative zero production sales',()=>{
    const r=projectSalesCandidate({branchId,day,sales:[],refunds:[],journals:[]});
    expect(r).toMatchObject({outletId:'valayapatty-namakkal',authoritative:false,status:'candidate_reconciled',totals:{bills:0,netRevenuePaise:0}});
  });
  it('rejects invalid IST days and foreign branch requests',()=>{
    for(const patch of [{branchId:'other'},{day:'2026-02-30'}])expect(()=>projectSalesCandidate({branchId,day,sales:[],refunds:[],journals:[],...patch})).toThrow();
  });
  it('only projects reconciled eligible raw stock without costs or supplier details',()=>{
    const r=projectInventoryCandidate({branchId,day,manifest:baseline(),ingredients:[ingredient],lots});
    expect(r).toEqual({outletId:'valayapatty-namakkal',day,authoritative:false,status:'candidate_reconciled',coverage:'raw_ingredient_stock_only',snapshotKind:'current_balances_with_eligibility_day',historicalBalanceVerified:false,movementReconciliationVerified:false,rows:[{ingredientId:'coffee',unit:'g',eligibleQuantity:12}]});
  });
  it('rejects missing independent verification and changed inventory',()=>{
    const input={branchId,day,ingredients:[ingredient],lots};
    expect(()=>projectInventoryCandidate({...input,manifest:undefined})).toThrow();
    expect(()=>projectInventoryCandidate({...input,manifest:{...baseline(),legacyWritesFrozen:false}})).toThrow();
    expect(()=>projectInventoryCandidate({...input,manifest:baseline(),lots:lots.slice(0,2)})).toThrow();
    expect(()=>projectInventoryCandidate({...input,manifest:baseline(),lots:[{...lots[0],branchId:'other'},...lots.slice(1)]})).toThrow();
  });
});

describe('inventory snapshot boundaries',()=>{
  it('rejects missing units rather than guessing a count unit',()=>{
    const invalid={...ingredient,unit:undefined} as unknown as Ingredient;
    expect(()=>projectInventoryCandidate({branchId,day,manifest:baseline(),ingredients:[invalid],lots})).toThrow('Explicit valid inventory unit required');
  });
  it('rejects future receipts relative to IST eligibility day and timestamps without offsets',()=>{
    for(const receivedAt of ['2026-12-20T19:00:00Z','2026-12-01T00:00:00']){
      const changed=[{...lots[0],receivedAt},...lots.slice(1)];
      expect(()=>projectInventoryCandidate({branchId,day,manifest:baseline(),ingredients:[ingredient],lots:changed})).toThrow('Inventory lot receipt falls outside');
    }
  });
  it('rejects quantities exceeding safe micro-unit representation',()=>{
    const changed=[{...lots[0],initialQty:1e10,remainingQty:1e10},...lots.slice(1)];
    expect(()=>projectInventoryCandidate({branchId,day,manifest:baseline(),ingredients:[ingredient],lots:changed})).toThrow('Unsafe inventory quantity precision');
  });
});
