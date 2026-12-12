import {describe,it,expect} from 'vitest';
import {Ingredient,Supplier,PurchaseOrder} from '../types/domain';
import {planPurchaseReceipt,ReceiptInput} from '../engines/purchaseReceiptEngine';
import {computeTrialBalance} from '../engines/accountingEngine';
const ing:Ingredient={id:'i',name:'Ingredient',tamilName:'',unit:'kg',category:'food',perishable:true,reorderLevel:1,safetyStock:1};
const s:Supplier={id:'s',name:'Test vendor',phone:'',gstin:'TEST_ONLY',creditDays:7,qualityRating:0,onTimePercent:0,outstandingPaise:0};
const po:PurchaseOrder={id:'po',poNumber:'PO-1',branchId:'b',supplierId:'s',status:'ORDERED',createdByUid:'buyer',approvedByUid:'manager',createdAt:'2026-12-10',totalPaise:280000,items:[{ingredientId:'i',qty:10,unit:'kg',unitCostPaise:28000,receivedQty:0}]};
const input:ReceiptInput={invoiceNumber:'INV-1',invoiceDate:'2026-12-10',invoiceTotalPaise:168000,taxTreatment:'NON_RECOVERABLE',lines:[{ingredientId:'i',qty:6,netPaise:168000,cgstPaise:0,sgstPaise:0,igstPaise:0,expiryDate:'2026-12-11',batchCode:'L1'}]};
const args={id:'r1',po,input,suppliers:[s],ingredients:[ing],prior:[],actor:{uid:'receiver',role:'INVENTORY_MANAGER' as const,branchId:'b'},day:'2026-12-10',now:'2026-12-10T12:00:00Z'};
describe('PO receipt planner',()=>{
 it('plans partial and final receipt without changing source PO and reconciles FIFO and ledger',()=>{
  const p=planPurchaseReceipt(args);expect(p.updatedOrder.status).toBe('PARTIALLY_RECEIVED');expect(po.items[0].receivedQty).toBe(0);expect(p.batches[0].remainingQty).toBe(6);expect(p.totalPaise).toBe(168000);expect(computeTrialBalance([p.journal]).balanced).toBe(true);
  const second=planPurchaseReceipt({...args,id:'r2',po:p.updatedOrder,prior:[p],input:{...input,invoiceNumber:'INV-2',invoiceTotalPaise:112000,lines:[{...input.lines[0],qty:4,netPaise:112000}]}});
  expect(second.updatedOrder.status).toBe('RECEIVED');expect(second.updatedOrder.items[0].receivedQty).toBe(10);expect(second.journal.totalCreditPaise).toBe(112000);
  expect(()=>planPurchaseReceipt({...args,prior:[p]})).toThrow();
  expect(()=>planPurchaseReceipt({...args,id:'r3',prior:[p],input:{...input,invoiceNumber:'INV-3'}})).toThrow();
 });
 it('blocks over-receipt, price change, invoice mismatch, expired stock and unauthorized branches',()=>{
  expect(()=>planPurchaseReceipt({...args,input:{...input,lines:[{...input.lines[0],qty:11}]}})).toThrow();
  expect(()=>planPurchaseReceipt({...args,input:{...input,lines:[{...input.lines[0],netPaise:167999}]}})).toThrow();
  expect(()=>planPurchaseReceipt({...args,input:{...input,invoiceTotalPaise:1}})).toThrow();
  expect(()=>planPurchaseReceipt({...args,input:{...input,lines:[{...input.lines[0],expiryDate:'2026-12-09'}]}})).toThrow();
  expect(()=>planPurchaseReceipt({...args,actor:{...args.actor,branchId:'other'}})).toThrow();
  expect(()=>planPurchaseReceipt({...args,actor:{...args.actor,role:'CASHIER' as const}})).toThrow();
 });
 it('reconciles explicit nonrecoverable tax and blocks unconfigured recoverable GST and inconsistent splits',()=>{
  const taxed={...input,invoiceTotalPaise:178000,lines:[{...input.lines[0],cgstPaise:5000,sgstPaise:5000}]};
  const p=planPurchaseReceipt({...args,input:taxed});
  expect(p.taxPaise).toBe(10000);expect(p.batches[0].remainingInvoiceValuePaise).toBe(178000);expect(p.journal.totalDebitPaise).toBe(178000);
  expect(()=>planPurchaseReceipt({...args,input:{...taxed,taxTreatment:'RECOVERABLE'}})).toThrow();
  expect(()=>planPurchaseReceipt({...args,input:{...taxed,lines:[{...taxed.lines[0],igstPaise:1}]}})).toThrow();
 });
});
