import {describe,it,expect} from 'vitest';
import {planSharedPartialRefund} from '../engines/sharedPartialRefund';
import type {PartialRefundInput} from '../engines/sharedPartialRefund';
import {submitSharedAdjustment,reviewSharedAdjustment} from '../engines/sharedAdjustmentApproval';
import {planSharedPacking} from '../engines/sharedPackingEngine';
import {finishedInventoryDigest,assertFinishedInventoryDigest} from '../services/posInventoryBaseline';
import {planSharedCheckout,planSharedPreparedRefund} from '../engines/sharedCheckoutEngine';
import type {CheckoutInput} from '../engines/sharedCheckoutEngine';
import type {Ingredient,Product,Recipe,PurchaseBatch,Shift} from '../types/domain';
const now='2026-12-10T00:00:00Z',day='2026-12-10';
const i:Ingredient={id:'i',name:'Milk',tamilName:'',unit:'ml',category:'dairy',perishable:false,reorderLevel:1,safetyStock:1};
const product:Product={id:'p',sku:'p',barcode:'',name:'Tea',tamilName:'',category:'Tea',pricePaise:1000,taxRatePercent:5,taxInclusive:false,recipeId:'r',packagingCostPaise:0,description:'',allergens:[],isVeg:true,available:true,department:'BEVERAGE',modifiers:[]};
const recipe:Recipe={id:'r',productId:'p',version:1,yieldPortions:1,approved:true,packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{ingredientId:'i',qtyPerBatch:10,unit:'ml',prepLossPercent:0,cookLossPercent:0}]};
const lot:PurchaseBatch={id:'lot',branchId:'b',ingredientId:'i',supplierId:'s',batchCode:'L1',initialQty:100,remainingQty:100,unitCostPaise:2,originalInvoiceTotalPaise:200,remainingInvoiceValuePaise:200,receivedAt:now,sourceType:'PURCHASE',status:'ACTIVE'};
const actor={uid:'u',role:'CASHIER' as const,branchId:'b',name:'Cashier'};
const shift:Shift={id:'sh',branchId:'b',cashierUid:'u',cashierName:'Cashier',deviceId:'dev',status:'OPEN',openingCashPaise:0,openingPettyCashPaise:0,openedAt:now};
const input:CheckoutInput={txId:'t',shiftId:'sh',orderType:'DINE_IN',lines:[{productId:'p',qty:2,modifierIds:[]}],discountPercent:10,payments:[{method:'CASH',amountPaise:1000},{method:'UPI',amountPaise:890}]};
const args={input,actor,shift,products:[product],recipes:[recipe],ingredients:[i],batches:[lot],finishedStockPresent:false,billNumber:'PNG-1',day,now};
describe('Shared checkout conservation',()=>{
 it('reconciles discounted line tax, exact split, FIFO cost and journals without mutating source',()=>{
 const p=planSharedCheckout(args);expect(p.sale.totalPaise).toBe(1890);expect(p.sale.taxPaise).toBe(90);expect(p.sale.cogsPaise).toBe(40);expect(p.batches[0].remainingQty).toBe(80);expect(p.batches[0].remainingInvoiceValuePaise).toBe(160);expect(lot.remainingQty).toBe(100);expect(p.journals.every(j=>j.totalDebitPaise===j.totalCreditPaise)).toBe(true);
 });
 it('binds optional purchase-only receipt consent without changing totals, inventory or journals',()=>{
 const plain=planSharedCheckout(args),bound=planSharedCheckout({...args,input:{...input,receiptContact:{phone:'+919999999999',consent:true}}});
 expect(plain.sale.customerPhone).toBeUndefined();expect(plain.sale.receiptConsent).toBeUndefined();
 expect(bound.sale.customerPhone).toBe('+919999999999');expect(bound.sale.receiptConsent).toEqual({purpose:'POS_RECEIPT',capturedAt:now,capturedByUid:actor.uid});
 expect(bound.sale.totalPaise).toBe(plain.sale.totalPaise);expect(bound.batches).toEqual(plain.batches);expect(bound.movements).toEqual(plain.movements);expect(bound.journals).toEqual(plain.journals);
 for(const receiptContact of [{phone:'9999999999',consent:true},{phone:'+919999999999',consent:false},{phone:'+919999999999',consent:true,marketing:true},null])expect(()=>planSharedCheckout({...args,input:{...input,receiptContact} as CheckoutInput})).toThrow();
 });
 it('rejects short stock, invalid payments, unapproved recipes and unsupported finished stock',()=>{
 expect(()=>planSharedCheckout({...args,batches:[{...lot,remainingQty:1,remainingInvoiceValuePaise:2}]})).toThrow();
 expect(()=>planSharedCheckout({...args,input:{...input,payments:[{method:'CASH',amountPaise:2000}]}})).toThrow();
 expect(()=>planSharedCheckout({...args,recipes:[{...recipe,approved:false}]})).toThrow();
 expect(()=>planSharedCheckout({...args,finishedStockPresent:true})).toThrow();
 expect(()=>planSharedCheckout({...args,shift:{...shift,cashierUid:'other'}})).toThrow();
 });
 it('reverses exact original cash and UPI journals for full prepared refund without restoring stock',()=>{
 const p=planSharedCheckout(args),manager={uid:'m',role:'BRANCH_MANAGER' as const,branchId:'b',name:'Manager'};
 const refund=planSharedPreparedRefund(p.sale,p.journals,manager,'Customer return',now);
 expect(refund.sale.paymentStatus).toBe('REFUNDED');expect(refund.journals[0].lines.find(l=>l.accountCode==='1010')?.creditPaise).toBe(1000);expect(refund.journals[0].lines.find(l=>l.accountCode==='1040')?.creditPaise).toBe(890);expect(refund.journals[1].totalDebitPaise).toBe(40);
 expect(()=>planSharedPreparedRefund(p.sale,p.journals,actor,'Return',now)).toThrow();
 expect(()=>planSharedPreparedRefund(refund.sale,p.journals,manager,'Repeat',now)).toThrow();
 });
});

describe('Resale and valued finished goods',()=>{
 it('consumes only matching purchased-finished supplier lots without a recipe',()=>{
  const resale:Product={...product,productType:'RESALE',recipeId:undefined,resaleIngredientId:'i',resaleSupplierId:'s',resaleStorageQtyPerSale:1};
  const supplier={id:'s',name:'Vendor',phone:'',gstin:'',creditDays:0,qualityRating:0,onTimePercent:0,outstandingPaise:0};
  const a={...args,products:[resale],ingredients:[{...i,defaultClassification:'PURCHASED_FINISHED' as const,supplierId:'s'}],suppliers:[supplier],recipes:[]};
  const result=planSharedCheckout(a);expect(result.batches[0].remainingQty).toBe(98);expect(result.sale.cogsPaise).toBe(4);
  expect(()=>planSharedCheckout({...a,batches:[{...lot,supplierId:'other'}]})).toThrow();
  expect(()=>planSharedCheckout({...a,suppliers:[]})).toThrow();
 });
 it('uses finished lots instead of consuming ingredients and credits production inventory',()=>{
  const fg={id:'fg',branchId:'b',productId:'p',recipeId:'r',batchNumber:'FG1',initialQty:5,qtyAvailable:5,unitCostPaise:100,expiryDate:'2026-12-11',producedAt:now,productionBatchId:'prod',originalValuePaise:500,remainingValuePaise:500};
  const prod={id:'prod',batchNumber:'FG1',branchId:'b',targetType:'FINISHED_PRODUCT' as const,productId:'p',semiFinishedRecipeId:'r',semiFinishedIngredientId:'',plannedQtyBase:5,actualYieldQtyBase:5,wastageQtyBase:0,unit:'nos' as const,rawMaterialCostPaise:500,overheadCostPaise:0,actualTotalCostPaise:500,unitCostPaise:100,wastageCostPaise:0,expiryDate:fg.expiryDate,status:'COMPLETED' as const,createdByUid:'staff',createdByName:'Staff',createdAt:now};
  const journal={id:'je_prod_prod',branchId:'b',date:now,referenceId:'FG1',narration:'Production',postedBy:'staff',createdAt:now,totalDebitPaise:500,totalCreditPaise:500,lines:[{accountCode:'1210',accountName:'Production',debitPaise:500,creditPaise:0},{accountCode:'1200',accountName:'Raw stock',debitPaise:0,creditPaise:500}]};
  const a={...args,finishedStockPresent:true,finishedLots:[fg],production:[prod],productionJournals:[journal]};
  const result=planSharedCheckout(a);expect(result.sale.cogsPaise).toBe(200);expect(result.batches[0].remainingQty).toBe(100);expect(result.finishedLots[0].qtyAvailable).toBe(3);expect(result.finishedLots[0].remainingValuePaise).toBe(300);
  expect(result.journals.find(j=>j.id==='je_cogs_t')?.lines.find(l=>l.accountCode==='1210')?.creditPaise).toBe(200);
  expect(()=>planSharedCheckout({...a,productionJournals:[]})).toThrow();
  expect(()=>planSharedCheckout({...a,finishedLots:[{...fg,qtyAvailable:1,remainingValuePaise:100}]})).toThrow();
 });
});

describe('Packing capitalization and checkout conservation',()=>{
 const fg={id:'fg',branchId:'b',productId:'p',recipeId:'r',batchNumber:'FG1',initialQty:5,qtyAvailable:5,unitCostPaise:100,expiryDate:'2026-12-11',producedAt:now,productionBatchId:'prod',originalValuePaise:500,remainingValuePaise:500};
 const prod={id:'prod',batchNumber:'FG1',branchId:'b',targetType:'FINISHED_PRODUCT' as const,productId:'p',semiFinishedRecipeId:'r',semiFinishedIngredientId:'',recipeVersion:1,plannedQtyBase:5,actualYieldQtyBase:5,wastageQtyBase:0,unit:'nos' as const,rawMaterialCostPaise:500,overheadCostPaise:0,actualTotalCostPaise:500,unitCostPaise:100,wastageCostPaise:0,expiryDate:fg.expiryDate,status:'COMPLETED' as const,createdByUid:'staff',createdByName:'Staff',createdAt:now};
 const journal={id:'je_prod_prod',branchId:'b',date:now,referenceId:'FG1',narration:'Production',postedBy:'staff',createdAt:now,totalDebitPaise:500,totalCreditPaise:500,lines:[{accountCode:'1210',accountName:'Production',debitPaise:500,creditPaise:0},{accountCode:'1200',accountName:'Raw stock',debitPaise:0,creditPaise:500}]};
 const box:Ingredient={...i,id:'box',name:'Box',unit:'nos',defaultClassification:'PACKAGING'};
 const boxLot:PurchaseBatch={...lot,id:'boxLot',ingredientId:'box',unitCostPaise:3,initialQty:10,remainingQty:10,originalInvoiceTotalPaise:30,remainingInvoiceValuePaise:30};
 const packedProduct={...product,sharedPackingPolicy:{recipeVersion:1,materials:[{ingredientId:'box',qtyPerPack:1}]}};
 const packing={id:'pk',input:{batchId:'fg',packs:5,unitsPerPack:1,materials:[{ingredientId:'box',qtyPerPack:1}],notes:''},actor:{...actor,role:'KITCHEN_STAFF' as const},ingredients:[i,box],batches:[lot,boxLot],finished:[fg],production:[prod],journals:[journal],products:[packedProduct],recipes:[recipe],day,now};
 it('capitalizes extra packaging exactly once and includes it in subsequent finished-stock COGS',()=>{
 const p=planSharedPacking(packing);expect(p.finishedLots[0].qtyAvailable).toBe(5);expect(p.finishedLots[0].remainingValuePaise).toBe(515);expect(p.batches[1].remainingQty).toBe(5);expect(p.journal.totalDebitPaise).toBe(15);expect(boxLot.remainingQty).toBe(10);
 const s=planSharedCheckout({...args,products:[packedProduct],ingredients:[i,box],batches:p.batches,finishedStockPresent:true,finishedLots:p.finishedLots,production:[prod],productionJournals:[journal,p.journal]});
 expect(s.sale.cogsPaise).toBe(206);expect(s.finishedLots[0].remainingValuePaise).toBe(309);expect(s.batches[1].remainingQty).toBe(5);
 expect(()=>planSharedCheckout({...args,finishedStockPresent:true,finishedLots:p.finishedLots,production:[prod],productionJournals:[journal]})).toThrow();
 expect(()=>planSharedPacking({...packing,finished:p.finishedLots,journals:[journal,p.journal]})).toThrow();
 });
 it('blocks shortages, partial/multipack conversion, mismatched policy and missing source version',()=>{
 expect(()=>planSharedPacking({...packing,input:{...packing.input,packs:2}})).toThrow();
 expect(()=>planSharedPacking({...packing,input:{...packing.input,unitsPerPack:2}})).toThrow();
 expect(()=>planSharedPacking({...packing,batches:[lot,{...boxLot,remainingQty:1,remainingInvoiceValuePaise:3}]})).toThrow();
 expect(()=>planSharedPacking({...packing,production:[{...prod,recipeVersion:undefined}]})).toThrow();
 expect(()=>planSharedPacking({...packing,input:{...packing.input,materials:[{ingredientId:'box',qtyPerPack:2}]}})).toThrow();
 expect(()=>assertFinishedInventoryDigest(undefined,[fg])).toThrow();
 const manifest={branchId:'b',state:'RECONCILED_READ_ONLY' as const,sourceRevision:'test',digest:'test',lotCount:1,valuePaise:200,preparedBy:'a',verifiedBy:'b',legacyWritesFrozen:true,finishedDigest:finishedInventoryDigest([fg])};
 expect(()=>assertFinishedInventoryDigest(manifest,[fg])).not.toThrow();
 expect(()=>assertFinishedInventoryDigest(manifest,[{...fg,qtyAvailable:4}])).toThrow();
 });
});

describe('Verified stocked semi-finished checkout',()=>{
 const semi:Ingredient={...i,id:'semi',name:'Prepared concentrate',defaultClassification:'SEMI_FINISHED',semiFinishedRecipeId:'sr'};
 const sub:Recipe={...recipe,id:'sr',productId:'semi',targetType:'SEMI_FINISHED',semiFinishedIngredientId:'semi',version:2,ingredients:[{ingredientId:'i',qtyPerBatch:30,unit:'ml',prepLossPercent:0,cookLossPercent:0}]};
 const saleRecipe:Recipe={...recipe,ingredients:[{ingredientId:'semi',qtyPerBatch:10,unit:'ml',prepLossPercent:0,cookLossPercent:0,lineType:'SEMI_FINISHED',semiFinishedRecipeId:'sr'},{ingredientId:'i',qtyPerBatch:5,unit:'ml',prepLossPercent:0,cookLossPercent:0}]};
 const semiLot:PurchaseBatch={...lot,id:'sl',ingredientId:'semi',supplierId:'INTERNAL_KITCHEN',batchCode:'SF1',initialQty:100,remainingQty:100,unitCostPaise:5,originalInvoiceTotalPaise:500,remainingInvoiceValuePaise:500,sourceType:'PRODUCTION',productionBatchId:'sf',expiryDate:'2026-12-11'};
 const source:import('../types/domain').ProductionBatch={id:'sf',batchNumber:'SF1',branchId:'b',targetType:'SEMI_FINISHED',semiFinishedRecipeId:'sr',semiFinishedIngredientId:'semi',recipeVersion:2,plannedQtyBase:100,actualYieldQtyBase:100,wastageQtyBase:0,unit:'ml',rawMaterialCostPaise:500,overheadCostPaise:0,actualTotalCostPaise:500,unitCostPaise:5,wastageCostPaise:0,expiryDate:'2026-12-11',status:'COMPLETED',createdByUid:'staff',createdByName:'Staff',createdAt:now};
 const journal:import('../types/domain').JournalEntry={id:'je_prod_sf',branchId:'b',date:now,referenceId:'SF1',narration:'Production',postedBy:'staff',createdAt:now,totalDebitPaise:500,totalCreditPaise:500,lines:[{accountCode:'1210',accountName:'Production',debitPaise:500,creditPaise:0},{accountCode:'1200',accountName:'Raw inventory',debitPaise:0,creditPaise:500}]};
 const a={...args,ingredients:[i,semi],recipes:[saleRecipe,sub],batches:[lot,semiLot],production:[source],productionJournals:[journal]};
 it('deducts verified intermediate stock without exploding its raw recipe and credits 1210 separately',()=>{
  const p=planSharedCheckout(a);
  expect(p.batches[0].remainingQty).toBe(90);
  expect(p.batches[1].remainingQty).toBe(80);
  expect(p.sale.cogsPaise).toBe(120);
  const lines=p.journals.find(j=>j.id==='je_cogs_t')?.lines;
  expect(lines?.find(l=>l.accountCode==='1200')?.creditPaise).toBe(20);
  expect(lines?.find(l=>l.accountCode==='1210')?.creditPaise).toBe(100);
 });
 it('blocks shortages without raw fallback, missing journal, wrong version and purchased substitutes',()=>{
  expect(()=>planSharedCheckout({...a,batches:[lot,{...semiLot,remainingQty:1,remainingInvoiceValuePaise:5}]})).toThrow();
  expect(()=>planSharedCheckout({...a,batches:[lot]})).toThrow();
  expect(()=>planSharedCheckout({...a,productionJournals:[]})).toThrow();
  expect(()=>planSharedCheckout({...a,production:[{...source,recipeVersion:1}]})).toThrow();
  expect(()=>planSharedCheckout({...a,batches:[lot,{...semiLot,sourceType:'PURCHASE'}]})).toThrow();
 });
});

describe('Independent fixed discount and complimentary review',()=>{
 const manager={uid:'m',role:'BRANCH_MANAGER' as const,branchId:'b',name:'Manager'};
 const cart={...input,discountPercent:0};
 const request=submitSharedAdjustment('adj',actor,cart,[product],shift,{kind:'FIXED',amountPaise:200,reason:'Approved offer'},now);
 const approved=reviewSharedAdjustment(request,manager,'APPROVE','',now);
 const fixedInput={...cart,adjustmentApprovalId:'adj'};
 it('applies exact authorized fixed discount and records approval on the sale',()=>{
  const p=planSharedCheckout({...args,input:fixedInput,adjustmentReview:approved});
  expect(p.sale.discountPaise).toBe(200);expect(p.sale.totalPaise).toBe(1890);expect(p.sale.adjustmentApprovedByUid).toBe('m');expect(p.sale.adjustmentApprovalId).toBe('adj');
 });
 it('rejects self approval, stale price, changed cart, mixed discounts, expiry and consumed approvals',()=>{
  expect(()=>reviewSharedAdjustment(request,{...manager,uid:actor.uid},'APPROVE','',now)).toThrow();
  expect(()=>planSharedCheckout({...args,input:fixedInput,adjustmentReview:request})).toThrow();
  expect(()=>planSharedCheckout({...args,input:fixedInput,adjustmentReview:{...approved,status:'CONSUMED'}})).toThrow();
  expect(()=>planSharedCheckout({...args,input:fixedInput,adjustmentReview:approved,now:'2026-12-10T00:16:00Z'})).toThrow();
  expect(()=>planSharedCheckout({...args,input:{...fixedInput,discountPercent:10},adjustmentReview:approved})).toThrow();
  expect(()=>planSharedCheckout({...args,input:fixedInput,products:[{...product,pricePaise:1100}],adjustmentReview:approved})).toThrow();
 });
 it('records complimentary manager decision without allowing zero consideration posting',()=>{
  const free=submitSharedAdjustment('free',actor,cart,[product],shift,{kind:'COMPLIMENTARY',reason:'Sampling'},now);
  const reviewed=reviewSharedAdjustment(free,manager,'APPROVE','',now);
  expect(reviewed.status).toBe('TAX_REVIEW_REQUIRED');expect(reviewed.quote.totalPaise).toBeNull();
  expect(()=>planSharedCheckout({...args,input:{...cart,adjustmentApprovalId:'free',payments:[]},adjustmentReview:reviewed})).toThrow();
 });
});

describe('Cumulative partial refund settlement',()=>{
 const manager={uid:'m',role:'BRANCH_MANAGER' as const,branchId:'b',name:'Manager'};
 const original=planSharedCheckout(args);
 const first:PartialRefundInput={lines:[{index:0,qty:1}],settlements:[{method:'CASH',amountPaise:500,reference:'drawer-1'},{method:'UPI',amountPaise:445,reference:'upi-1'}],reason:'Discarded return',disposition:'DISCARDED_NO_RESTOCK'};
 it('conserves original item values, payment methods and COGS across repeated refunds',()=>{
  const a=planSharedPartialRefund('rf1',original.sale,original.journals,manager,first,now);
  expect(a.record.totalPaise).toBe(945);expect(a.record.taxPaise).toBe(45);expect(a.record.cogsPaise).toBe(20);expect(a.sale.paymentStatus).toBe('PAID');expect(a.sale.sharedRefundSummary?.quantities).toEqual([1]);
  const b=planSharedPartialRefund('rf2',a.sale,original.journals,manager,{...first,settlements:[{method:'CASH',amountPaise:500,reference:'drawer-2'},{method:'UPI',amountPaise:445,reference:'upi-2'}]},now);
  expect(b.sale.paymentStatus).toBe('REFUNDED');expect(b.sale.sharedRefundSummary?.netPaise).toBe(1800);expect(b.sale.sharedRefundSummary?.taxPaise).toBe(90);expect(b.sale.sharedRefundSummary?.cogsPaise).toBe(40);expect(b.sale.sharedRefundSummary?.tenders).toEqual({CASH:1000,UPI:890});
  expect([...a.journals,...b.journals].every(j=>j.totalDebitPaise===j.totalCreditPaise)).toBe(true);
  expect(()=>planSharedPartialRefund('rf3',b.sale,original.journals,manager,first,now)).toThrow();
  expect(()=>planSharedPreparedRefund(a.sale,original.journals,manager,'Duplicate full refund',now)).toThrow();
 });
 it('rejects over-quantity, unsupported tender, missing reference, incorrect settlement and unauthorized manager',()=>{
  expect(()=>planSharedPartialRefund('r',original.sale,original.journals,manager,{...first,lines:[{index:0,qty:3}]},now)).toThrow();
  expect(()=>planSharedPartialRefund('r',original.sale,original.journals,manager,{...first,settlements:[{method:'CARD',amountPaise:945,reference:'x'}]},now)).toThrow();
  expect(()=>planSharedPartialRefund('r',original.sale,original.journals,manager,{...first,settlements:[{method:'CASH',amountPaise:945,reference:''}]},now)).toThrow();
  expect(()=>planSharedPartialRefund('r',original.sale,original.journals,manager,{...first,settlements:[{method:'CASH',amountPaise:944,reference:'x'}]},now)).toThrow();
  expect(()=>planSharedPartialRefund('r',original.sale,original.journals,actor,first,now)).toThrow();
  const a=planSharedPartialRefund('r',original.sale,original.journals,manager,{...first,settlements:[{method:'CASH',amountPaise:945,reference:'x'}]},now);
  expect(()=>planSharedPartialRefund('r2',a.sale,original.journals,manager,first,now)).toThrow();
 });
});
