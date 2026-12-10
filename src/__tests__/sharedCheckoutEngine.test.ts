import {describe,it,expect} from 'vitest';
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
