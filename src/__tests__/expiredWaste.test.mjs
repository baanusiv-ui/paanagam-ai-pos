import {describe,it,expect} from 'vitest';
import {planExpiredWaste,validWasteRequest} from '../../supabase-runtime/expired-waste.mjs';
import {reconcileInventoryBaseline} from '../services/posInventoryBaseline.ts';
import {isPreviewReadOnlyAllowed} from '../../supabase-runtime/cors.mjs';
const branch='branch_valayapatty';
const milk={id:'milk',name:'Milk',unit:'ml',storageUnit:'ml',active:true,perishable:true,defaultClassification:'RAW_MATERIAL'};
const old={id:'old',ingredientId:'milk',branchId:branch,remainingQty:950,initialQty:1000,unitCostPaise:6.5,remainingInvoiceValuePaise:6175,originalInvoiceTotalPaise:6500,supplierId:'supplier',batchCode:'old',receivedAt:'2026-12-25T05:00:00+05:30',expiryDate:'2026-12-26',status:'ACTIVE',sourceType:'PURCHASE'};
const fresh={...old,id:'fresh',batchCode:'fresh',remainingQty:1000,remainingInvoiceValuePaise:6500,expiryDate:'2026-12-31'};
const lots=[old,fresh],now='2026-12-28T07:00:00+05:30';
const manifest={branchId:branch,state:'RECONCILED_READ_ONLY',legacyWritesFrozen:true,preparedBy:'a',verifiedBy:'b',sourceRevision:'fixture',...reconcileInventoryBaseline(branch,[milk],lots)};
describe('read-only expired lot disposal plan',()=>{
 it('removes only the exact expired balance and carries the original FIFO loss',()=>{
  const before=JSON.stringify([lots,manifest]);
  const result=planExpiredWaste([milk],lots,manifest,'old',now);
  expect(result.item).toMatchObject({quantity:950,lossPaise:6175});
  expect(result.afterLot).toMatchObject({id:'old',status:'EXPIRED',remainingQty:0,remainingInvoiceValuePaise:0,originalInvoiceTotalPaise:6500});
  expect(result.afterManifest.valuePaise).toBe(6500);
  expect(JSON.stringify([lots,manifest])).toBe(before);
  expect(()=>planExpiredWaste([milk],lots,manifest,'fresh',now)).toThrow('Expired lot unavailable');
  expect(()=>planExpiredWaste([milk],lots,{...manifest,valuePaise:0},'old',now)).toThrow('baseline');
 });
 it('does not authorize mutation in preview or accept client quantities',()=>{
  expect(validWasteRequest('reviewExpiredWaste',{lotId:'old'})).toBe(true);
  expect(validWasteRequest('reviewExpiredWaste',{lotId:'old',quantity:950})).toBe(false);
  expect(validWasteRequest('saveExpiredWaste',{lotId:'old',token:'x'})).toBe(false);
  for(const op of ['expiredWasteLots','reviewExpiredWaste','saveExpiredWaste'])expect(isPreviewReadOnlyAllowed('POST','/owner-admin',{op})).toBe(false);
 });
});
