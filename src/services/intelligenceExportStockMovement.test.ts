import {describe,it,expect} from 'vitest';
import type {Ingredient,PurchaseBatch,StockMovement} from '../types/domain';
import {reconcileInventoryBaseline,type InventoryBaselineManifest} from './posInventoryBaseline';
import {compareRawStockMovements} from './intelligenceExportStockMovement';
const branchId='branch_valayapatty',day='2026-12-20',receivedAt='2026-12-01T00:00:00Z';
const ingredient:Ingredient={id:'coffee',name:'Coffee',tamilName:'Coffee',unit:'g',category:'fixture',reorderLevel:0,safetyStock:0,perishable:false};
const lot=(id:string,sourceType:PurchaseBatch['sourceType'],remainingQty=6):PurchaseBatch=>({id,branchId,ingredientId:'coffee',supplierId:'fixture',batchCode:id,initialQty:10,remainingQty,unitCostPaise:2,originalInvoiceTotalPaise:20,remainingInvoiceValuePaise:remainingQty*2,receivedAt,sourceType,status:'ACTIVE'});
const move=(id:string,batchId:string,movementType:StockMovement['movementType'],qtyDeltaBase:number):StockMovement=>({id,idempotencyKey:id,branchId,ingredientId:'coffee',batchId,movementType,qtyDeltaBase,unitCostPaise:2,totalCostPaise:Math.abs(qtyDeltaBase)*2,referenceId:'fixture',actorUid:'fixture',createdAt:receivedAt});
function compare(lots:PurchaseBatch[],movements:StockMovement[]){
  const manifest:InventoryBaselineManifest={branchId,state:'RECONCILED_READ_ONLY',sourceRevision:'fixture',preparedBy:'one',verifiedBy:'two',legacyWritesFrozen:true,...reconcileInventoryBaseline(branchId,[ingredient],lots)};
  return compareRawStockMovements({branchId,day,manifest,ingredients:[ingredient],lots,movements});
}
describe('raw movement comparison',()=>{
  it('separates opening stock from recorded receipts and production output',()=>{
    const lots=[lot('opening','OPENING'),lot('purchase','PURCHASE'),lot('produced','PRODUCTION')];
    const result=compare(lots,[move('o','opening','POS_CONSUME',-4),move('p','purchase','GRN_IN',10),move('pc','purchase','PRODUCTION_CONSUME',-4),move('r','produced','PRODUCTION_OUTPUT',10),move('rc','produced','POS_CONSUME',-4)]);
    expect(result).toMatchObject({matchedLotCount:3,hasDiscrepancies:false,movementReconciliationVerified:false,fifoSequenceVerified:false,authoritative:false});
  });
  it('detects missing receipt, mismatched balance and unclassified movement',()=>{
    const result=compare([lot('opening','OPENING'),lot('purchase','PURCHASE')],[move('o','opening','POS_CONSUME',-2),move('other','unknown','POS_CONSUME',-1)]);
    expect(result).toMatchObject({mismatchedLotCount:1,uncomparableLotCount:1,outsideRawLotCount:1,hasDiscrepancies:true});
  });
  it('rejects duplicates, cross-outlet, invalid direction and future movement',()=>{
    const m=move('o','opening','POS_CONSUME',-4);
    for(const movements of [[m,m],[{...m,branchId:'foreign'}],[{...m,qtyDeltaBase:4}],[{...m,createdAt:'2026-12-21T00:00:00Z'}],[m,{...m,id:'other'}]]){
      expect(()=>compare([lot('opening','OPENING')],movements)).toThrow();
    }
  });
  it('does not certify an empty stock history or double-count opening receipts',()=>{
    expect(compare([],[])).toMatchObject({authoritative:false,sourceCompletenessVerified:false});
    expect(compare([lot('opening','OPENING')],[move('o','opening','GRN_IN',10)])).toMatchObject({uncomparableLotCount:1});
  });
});

describe('raw movement chronology',()=>{
  it('detects negative intermediate stock even when the closing balance matches',()=>{
    const movements=[move('consume','opening','POS_CONSUME',-12),{...move('reverse','opening','POS_REVERSAL',8),createdAt:'2026-12-02T00:00:00Z'}];
    expect(compare([lot('opening','OPENING')],movements)).toMatchObject({matchedLotCount:1,impossibleChronologyLotCount:1,hasDiscrepancies:true,fifoSequenceVerified:false});
  });
  it('detects intermediate stock above the original lot quantity',()=>{
    const movements=[move('reverse','opening','POS_REVERSAL',2),{...move('consume','opening','POS_CONSUME',-6),createdAt:'2026-12-02T00:00:00Z'}];
    expect(compare([lot('opening','OPENING')],movements)).toMatchObject({matchedLotCount:1,impossibleChronologyLotCount:1,hasDiscrepancies:true});
  });
  it('marks simultaneous event order ambiguous instead of sorting by arbitrary IDs',()=>{
    const movements=[move('a','purchase','GRN_IN',10),move('b','purchase','POS_CONSUME',-4)];
    for(const rows of [movements,[...movements].reverse()]){
      expect(compare([lot('purchase','PURCHASE')],rows)).toMatchObject({matchedLotCount:1,impossibleChronologyLotCount:0,ambiguousChronologyLotCount:1,chronologyRequiresEvidence:true,fifoSequenceVerified:false});
    }
  });
  it('accepts bounded intermediate quantities as a candidate only',()=>{
    const movements=[move('consume','opening','POS_CONSUME',-6),{...move('reverse','opening','POS_REVERSAL',2),createdAt:'2026-12-02T00:00:00Z'}];
    expect(compare([lot('opening','OPENING')],movements)).toMatchObject({matchedLotCount:1,impossibleChronologyLotCount:0,ambiguousChronologyLotCount:0,authoritative:false});
  });
});
