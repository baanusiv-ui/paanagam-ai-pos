import {it,expect} from 'vitest';
import {validPurchaseAmendmentRequest,validPurchaseAmendmentSave,buildPurchaseAmendmentCandidate} from '../services/purchaseAmendmentReview';
import {planPurchaseAmendment} from '../engines/purchaseAmendmentEngine';
import {reconcileInventoryBaseline} from '../services/posInventoryBaseline';
import type {Ingredient,PurchaseBatch} from '../types/domain';

it('allows only bounded receipt, amount and reason for owner review, never posting or evidence fields',()=>{
 const input={receiptId:'direct_abc',expectedTotalPaise:50000,correctedTotalPaise:2500,reason:'Water can correction'};
 expect(validPurchaseAmendmentRequest(input)).toBe(true);
 for(const extra of [{confirm:true},{branchId:'other'},{journal:{}},{correctedTotalPaise:1.1},{correctedTotalPaise:50000},{receiptId:'../other'},{reason:' '},{correctedTotalPaise:0}])
  expect(validPurchaseAmendmentRequest({...input,...extra})).toBe(false);
 expect(validPurchaseAmendmentSave({...input,token:'a'.repeat(64)})).toBe(true);
 expect(validPurchaseAmendmentSave({...input,token:'bad'})).toBe(false);
});

it('builds balanced atomic payloads for untouched, partially consumed and fully consumed FIFO lots',()=>{
 const master:Ingredient[]=[{id:'ing_water',name:'Water',unit:'ml',storageUnit:'ml',category:'Beverage',active:true} as Ingredient];
 const now='2026-12-25T00:00:00Z';
 const rid='direct_'+'1'.repeat(64),lid='lot_'+'2'.repeat(64),secret='a'.repeat(64),sid='3'.repeat(32);
 const baseParams=(remainingQty:number,remainingInvoiceValuePaise:number,payment:'CASH'|'CREDIT'|'UPI')=>{
  const account=payment==='CASH'?'1010':payment==='CREDIT'?'2200':'1030';
  const lot:PurchaseBatch={id:lid,branchId:'branch_valayapatty',supplierId:'sup_1',ingredientId:'ing_water',batchCode:'W1',
   initialQty:20000,remainingQty,unitCostPaise:2.5,originalInvoiceTotalPaise:50000,remainingInvoiceValuePaise,
   receivedAt:now,sourceType:'PURCHASE',status:'ACTIVE'};
  const baseline={state:'RECONCILED_READ_ONLY',legacyWritesFrozen:true,...reconcileInventoryBaseline('branch_valayapatty',master,[lot])};
  const receipt={id:rid,branchId:'branch_valayapatty',supplierId:'sup_1',payment,totalPaise:50000,netPaise:50000,taxPaise:0,
   lines:[{ingredientId:'ing_water',qty:20000,quantity:1,netPaise:50000,rate:500}],batches:[lot],
   journal:{id:'je_'+rid,referenceId:rid,totalDebitPaise:50000,totalCreditPaise:50000,
    lines:[{accountCode:'1200',debitPaise:50000,creditPaise:0},{accountCode:account,debitPaise:0,creditPaise:50000}]}};
  const plan=planPurchaseAmendment({id:'amend_1',batch:lot,actor:{uid:'owner',role:'OWNER',branchId:'branch_valayapatty'},now,
   input:{receiptId:rid,ingredientId:'ing_water',originalQty:20000,remainingQty,originalTotalPaise:50000,correctedTotalPaise:2500,reason:'Water can price fix'}});
  return {plan,candidate:buildPurchaseAmendmentCandidate({actorUid:'owner',branchId:'branch_valayapatty',account,sid,secret,reason:'Water can price fix',
   receipt,lot,baseline,master,lots:[lot],plan,corrected:2500,original:50000,now})};
 };

 // 1. Untouched credit purchase: 2 journal lines (2200 Dr / 1200 Cr)
 const untouched=baseParams(20000,50000,'CREDIT');
 const uPayload=JSON.parse(untouched.candidate.payload);
 expect(uPayload.afterLot.remainingQty).toBe(20000);
 expect(uPayload.afterLot.remainingInvoiceValuePaise).toBe(2500);
 expect(uPayload.afterManifest.valuePaise).toBe(uPayload.beforeManifest.valuePaise-47500);
 expect(uPayload.journal.lines).toHaveLength(2);
 expect(uPayload.journal.totalDebitPaise).toBe(47500);
 expect(uPayload.journal.totalCreditPaise).toBe(47500);

 // 2. Partially consumed cash water purchase (50 ml consumed): 3 journal lines (1010 Dr 47500 / 1200 Cr 47381 / 5000 Cr 119)
 const partial=baseParams(19950,49875,'CASH');
 const pPayload=JSON.parse(partial.candidate.payload);
 expect(pPayload.afterLot.remainingQty).toBe(19950);
 expect(pPayload.afterLot.remainingInvoiceValuePaise).toBe(2494);
 expect(pPayload.afterManifest.valuePaise).toBe(pPayload.beforeManifest.valuePaise-47381);
 expect(pPayload.journal.lines).toHaveLength(3);
 expect(pPayload.journal.lines).toEqual(expect.arrayContaining([
  expect.objectContaining({accountCode:'1010',debitPaise:47500,creditPaise:0}),
  expect.objectContaining({accountCode:'1200',debitPaise:0,creditPaise:47381}),
  expect.objectContaining({accountCode:'5000',debitPaise:0,creditPaise:119}),
 ]));
 expect(pPayload.journal.totalDebitPaise).toBe(47500);
 expect(pPayload.journal.totalCreditPaise).toBe(47500);

 // 3. Fully consumed UPI purchase (0 ml remaining): 2 journal lines (1030 Dr 47500 / 5000 Cr 47500), manifest unchanged
 const full=baseParams(0,0,'UPI');
 const fPayload=JSON.parse(full.candidate.payload);
 expect(fPayload.afterLot.remainingQty).toBe(0);
 expect(fPayload.afterLot.remainingInvoiceValuePaise).toBe(0);
 expect(fPayload.afterManifest.valuePaise).toBe(fPayload.beforeManifest.valuePaise);
 expect(fPayload.journal.lines).toHaveLength(2);
 expect(fPayload.journal.lines).toEqual(expect.arrayContaining([
  expect.objectContaining({accountCode:'1030',debitPaise:47500,creditPaise:0}),
  expect.objectContaining({accountCode:'5000',debitPaise:0,creditPaise:47500}),
 ]));
});
