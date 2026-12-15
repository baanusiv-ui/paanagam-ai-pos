import {describe,it,expect,vi,afterEach} from 'vitest';
import type {Ingredient,Product,Recipe,PurchaseBatch,Shift} from '../types/domain';
import type {CheckoutInput} from '../engines/sharedCheckoutEngine';
import {createPosSqlCheckoutStore} from '../services/posSqlCheckoutStore';
import {PosSqlCheckoutRehearsal} from '../services/posSqlCheckoutRehearsal';
import {reconcileInventoryBaseline,finishedInventoryDigest} from '../services/posInventoryBaseline';
const now='2026-12-10T00:00:00Z',day='2026-12-10';
const i:Ingredient={id:'i',name:'Milk',tamilName:'',unit:'ml',category:'dairy',perishable:false,reorderLevel:1,safetyStock:1};
const product:Product={id:'p',sku:'p',barcode:'',name:'Tea',tamilName:'',category:'Tea',pricePaise:1000,taxRatePercent:5,taxInclusive:false,recipeId:'r',packagingCostPaise:0,description:'',allergens:[],isVeg:true,available:true,department:'BEVERAGE',modifiers:[]};
const recipe:Recipe={id:'r',productId:'p',version:1,yieldPortions:1,approved:true,packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{ingredientId:'i',qtyPerBatch:10,unit:'ml',prepLossPercent:0,cookLossPercent:0}]};
const lot:PurchaseBatch={id:'lot',branchId:'b',ingredientId:'i',supplierId:'s',batchCode:'L1',initialQty:100,remainingQty:100,unitCostPaise:2,originalInvoiceTotalPaise:200,remainingInvoiceValuePaise:200,receivedAt:now,sourceType:'PURCHASE',status:'ACTIVE'};
const actor={uid:'u',role:'CASHIER' as const,branchId:'b',name:'Cashier'};
const shift:Shift={id:'sh',branchId:'b',cashierUid:'u',cashierName:'Cashier',deviceId:'dev',status:'OPEN',openingCashPaise:0,openingPettyCashPaise:0,openedAt:now};
const input:CheckoutInput={txId:'t',shiftId:'sh',orderType:'DINE_IN',lines:[{productId:'p',qty:2,modifierIds:[]}],discountPercent:10,payments:[{method:'CASH',amountPaise:1000},{method:'UPI',amountPaise:890}]};

afterEach(()=>vi.unstubAllEnvs());
function setup(failWrite=false,initial?:Map<string,any>,role='CASHIER'){
 vi.stubEnv('POS_SQL_CHECKOUT_REHEARSAL','1');
 const scope={ok:true as const,organizationId:'org',outletId:'b',userId:'u',role};
 const root='posInventory/b/';
 const manifest={branchId:'b',state:'RECONCILED_READ_ONLY',sourceRevision:'synthetic-fixture',preparedBy:'a',verifiedBy:'b',legacyWritesFrozen:true,...reconcileInventoryBaseline('b',[i],[lot]),finishedDigest:finishedInventoryDigest([])};
 const committed=initial??new Map<string,any>([['users/u',{uid:'u',active:true,role:'CASHIER',branchId:'b'}],['branches/b',{active:true}],['posInventory/b',manifest],['ingredients/i',i],['products/p',product],['bomRecipes/r',recipe],[root+'lots/lot',lot],['shifts/sh',shift]]);
 let draft:Map<string,any>;
 const calls:string[]=[];
 const client={async query(sql:string,args:unknown[]=[]){
  calls.push(sql);
  if(sql.startsWith('BEGIN')){draft=new Map(committed);return {rows:[]};}
  if(sql==='COMMIT'){committed.clear();for(const [k,v] of draft)committed.set(k,v);return {rows:[]};}
  if(sql==='ROLLBACK')return {rows:[]};
  expect(args.slice(0,2)).toEqual(['org','b']);
  const path=String(args[2]),key=path+'/'+args[3];
  if(sql.startsWith('select body'))return {rows:draft.has(key)?[{body:draft.get(key)}]:[]};
  if(sql.startsWith('select document_id'))return {rows:[...draft].filter(([k])=>k.slice(0,k.lastIndexOf('/'))===path).map(([k,body])=>({document_id:k.slice(k.lastIndexOf('/')+1),body})).slice(0,Number(args[3]))};
  if(sql.startsWith('insert')){
   if(failWrite&&path.endsWith('/journals'))throw Error('synthetic write failure');
   if(draft.has(key)&&!sql.includes('on conflict'))throw Error('duplicate');
   draft.set(key,JSON.parse(String(args[4])));return {rows:[]};
  }
  throw Error('Unexpected SQL');
 },release(){}};
 if(initial)committed.set('users/u',{uid:'u',active:true,role,branchId:'b'});
 const repo=new PosSqlCheckoutRehearsal(createPosSqlCheckoutStore({connect:async()=>client},scope));
 return {repo,committed,calls,root};
}
describe('SQL checkout port, isolated synthetic rehearsal',()=>{
 it('posts original engine sale, FIFO stock, journals and exact acknowledgement atomically',async()=>{
  const t=setup();await t.repo.checkout(actor,input);
  const sale=t.committed.get(t.root+'sales/t');
  expect(sale.totalPaise).toBe(1890);expect(sale.cogsPaise).toBe(40);
  expect(t.committed.get(t.root+'lots/lot').remainingQty).toBe(80);
  const journalRows=[...t.committed].filter(([k])=>k.startsWith(t.root+'journals/'));
  expect(journalRows.length).toBeGreaterThan(0);
  expect(journalRows.every(([,j])=>j.totalDebitPaise===j.totalCreditPaise)).toBe(true);
  expect((await t.repo.reconcileCheckout(actor,input)).status).toBe('ACKNOWLEDGED');
  expect((await t.repo.checkout(actor,input)).deduplicated).toBe(true);
  expect(t.committed.get(t.root+'lots/lot').remainingQty).toBe(80);
 });
 it('does not commit partial changes on failed journal write',async()=>{
  const t=setup(true);await expect(t.repo.checkout(actor,input)).rejects.toThrow('synthetic write failure');
  expect(t.committed.has(t.root+'sales/t')).toBe(false);
  expect(t.committed.get(t.root+'lots/lot').remainingQty).toBe(100);
  expect(t.calls.at(-1)).toBe('ROLLBACK');
 });
 it('rejects a different actor and a changed replay',async()=>{
  const t=setup();await expect(t.repo.checkout({...actor,branchId:'other'},input)).rejects.toThrow('scope');
  await t.repo.checkout(actor,input);
  await expect(t.repo.checkout(actor,{...input,discountPercent:0})).rejects.toThrow('conflict');
 });
 it('is unavailable outside the explicitly enabled isolated test',()=>{
  vi.stubEnv('POS_SQL_CHECKOUT_REHEARSAL','0');
  expect(()=>createPosSqlCheckoutStore({connect:async()=>{throw Error()}},{ok:true,organizationId:'org',outletId:'b',userId:'u',role:'CASHIER'})).toThrow('isolated');
 });
});

describe('SQL refund port',()=>{
 it('reverses a committed sale once, preserves prepared stock and rejects changed replay',async()=>{
  const first=setup();await first.repo.checkout(actor,input);
  const t=setup(false,first.committed,'BRANCH_MANAGER');
  const manager={...actor,role:'BRANCH_MANAGER' as const};
  await t.repo.refundPrepared(manager,'t','refund1','Synthetic refund');
  expect(t.committed.get(t.root+'sales/t').paymentStatus).toBe('REFUNDED');
  expect(t.committed.get(t.root+'lots/lot').remainingQty).toBe(80);
  expect(t.committed.get(t.root+'journals/je_refund_t').totalDebitPaise).toBe(1890);
  expect((await t.repo.refundPrepared(manager,'t','refund1','Synthetic refund')).deduplicated).toBe(true);
  await expect(t.repo.refundPrepared(manager,'t','refund1','Changed reason')).rejects.toThrow('conflict');
 });
 it('rolls back a refund if journal write fails',async()=>{
  const first=setup();await first.repo.checkout(actor,input);
  const t=setup(true,first.committed,'BRANCH_MANAGER');
  const manager={...actor,role:'BRANCH_MANAGER' as const};
  await expect(t.repo.refundPrepared(manager,'t','refund2','Synthetic refund')).rejects.toThrow('synthetic write failure');
  expect(t.committed.get(t.root+'sales/t').paymentStatus).toBe('PAID');
  expect(t.committed.has(t.root+'refundCommands/refund2')).toBe(false);
 });
});

describe('SQL canonical full refund for PBOS exchange',()=>{
 const manager={...actor,role:'BRANCH_MANAGER' as const};
 const full={lines:[{index:0,qty:2}],settlements:[{method:'CASH' as const,amountPaise:1000,reference:'synthetic-cash'},{method:'UPI' as const,amountPaise:890,reference:'synthetic-upi'}],reason:'Synthetic full refund',disposition:'DISCARDED_NO_RESTOCK' as const};
 it('records full refund and explicit tender evidence atomically; no restocking',async()=>{
  const first=setup();await first.repo.checkout(actor,input);
  const t=setup(false,first.committed,'BRANCH_MANAGER');
  const r=await t.repo.refundFullSettled(manager,'t','settled-full',full);
  expect(r.refundId).toBe('settled-full');
  const sale=t.committed.get(t.root+'sales/t'),record=t.committed.get(t.root+'refundRecords/settled-full');
  expect(sale.paymentStatus).toBe('REFUNDED');expect(sale.sharedRefundSummary.count).toBe(1);
  expect(record.totalPaise).toBe(1890);expect(record.netPaise).toBe(1800);expect(record.taxPaise).toBe(90);
  expect(record.settlements).toEqual(full.settlements);expect(record.settlementStatus).toBe('EMULATOR_RECORDED_NOT_PROVIDER_VERIFIED');
  expect(t.committed.get(t.root+'lots/lot').remainingQty).toBe(80);
  expect(t.committed.get(t.root+'journals/je_partial_refund_settled-full').totalDebitPaise).toBe(1890);
  expect((await t.repo.refundFullSettled(manager,'t','settled-full',full)).deduplicated).toBe(true);
  await expect(t.repo.refundPartial(manager,'t','settled-full',full)).rejects.toThrow('conflict');
 });
 it('rejects incomplete or unreferenced settlement without changing sale',async()=>{
  const first=setup();await first.repo.checkout(actor,input);const t=setup(false,first.committed,'BRANCH_MANAGER');
  await expect(t.repo.refundFullSettled(manager,'t','incomplete',{...full,lines:[{index:0,qty:1}],settlements:[{method:'CASH',amountPaise:945,reference:'synthetic'}]})).rejects.toThrow('every remaining');
  await expect(t.repo.refundFullSettled(manager,'t','missing-reference',{...full,settlements:[{...full.settlements[0],reference:''},full.settlements[1]]})).rejects.toThrow();
  expect(t.committed.get(t.root+'sales/t').paymentStatus).toBe('PAID');expect(t.committed.has(t.root+'refundRecords/incomplete')).toBe(false);
 });
 it('rolls back full refund when a journal write fails',async()=>{
  const first=setup();await first.repo.checkout(actor,input);const t=setup(true,first.committed,'BRANCH_MANAGER');
  await expect(t.repo.refundFullSettled(manager,'t','failed-full',full)).rejects.toThrow('synthetic write failure');
  expect(t.committed.get(t.root+'sales/t').paymentStatus).toBe('PAID');expect(t.committed.has(t.root+'refundRecords/failed-full')).toBe(false);
 });
});
