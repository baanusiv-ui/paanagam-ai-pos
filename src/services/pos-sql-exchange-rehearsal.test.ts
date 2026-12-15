import {afterEach,describe,it,expect,vi} from 'vitest';
import {runPosSqlExchangeRehearsal} from './pos-sql-exchange-rehearsal';
import {planSharedCheckout,type CheckoutInput} from '../engines/sharedCheckoutEngine';
import type {Ingredient,Product,Recipe,PurchaseBatch,Shift} from '../types/domain';
import {reconcileInventoryBaseline,finishedInventoryDigest} from './posInventoryBaseline';
const branchId='branch_valayapatty',day='2026-12-10',now='2026-12-10T00:00:00Z',root='posInventory/'+branchId;
const ingredient:Ingredient={id:'i',name:'Milk',tamilName:'',unit:'ml',category:'dairy',perishable:false,reorderLevel:1,safetyStock:1};
const product:Product={id:'p',sku:'p',barcode:'',name:'Tea',tamilName:'',category:'Tea',pricePaise:1000,taxRatePercent:5,taxInclusive:false,recipeId:'r',packagingCostPaise:0,description:'',allergens:[],isVeg:true,available:true,department:'BEVERAGE',modifiers:[]};
const recipe:Recipe={id:'r',productId:'p',version:1,yieldPortions:1,approved:true,packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{ingredientId:'i',qtyPerBatch:10,unit:'ml',prepLossPercent:0,cookLossPercent:0}]};
const lot:PurchaseBatch={id:'lot',branchId,ingredientId:'i',supplierId:'synthetic-supplier',batchCode:'L1',initialQty:100,remainingQty:100,unitCostPaise:2,originalInvoiceTotalPaise:200,remainingInvoiceValuePaise:200,receivedAt:now,sourceType:'OPENING',status:'ACTIVE'};
const actor={uid:'synthetic-staff',role:'CASHIER' as const,branchId,name:'Cashier'};
const shift:Shift={id:'sh',branchId,cashierUid:actor.uid,cashierName:'Cashier',deviceId:'dev',status:'OPEN',openingCashPaise:0,openingPettyCashPaise:0,openedAt:now};
const input:CheckoutInput={txId:'synthetic-sale',shiftId:'sh',orderType:'DINE_IN',lines:[{productId:'p',qty:2,modifierIds:[]}],discountPercent:10,payments:[{method:'CASH',amountPaise:1000},{method:'UPI',amountPaise:890}]};
afterEach(()=>vi.unstubAllEnvs());
function setup(){
 vi.stubEnv('PAANAGAM_SUPABASE_CANDIDATE','1');vi.stubEnv('POS_PBOS_EXCHANGE_REHEARSAL','1');
 const p=planSharedCheckout({input,actor,shift,products:[product],recipes:[recipe],ingredients:[ingredient],batches:[lot],finishedStockPresent:false,billNumber:'PNG-1',day,now});
 const manifest={branchId,state:'RECONCILED_READ_ONLY',sourceRevision:'synthetic',preparedBy:'one',verifiedBy:'two',legacyWritesFrozen:true,...reconcileInventoryBaseline(branchId,[ingredient],p.batches),finishedDigest:finishedInventoryDigest([])};
 const data:Record<string,{id:string;[key:string]:unknown}[]>={ingredients:[ingredient as any],[root+'/sales']:[{...p.sale,customerPhone:'synthetic-private-phone'} as any],[root+'/refundRecords']:[],[root+'/journals']:p.journals as any,[root+'/lots']:p.batches as any,[root+'/finishedGoods']:[],[root+'/movements']:p.movements as any,productionBatches:[]};
 let stored:unknown[]|null=null;
 const query=vi.fn(async(sql:string,args:unknown[]=[]):Promise<{rows:Record<string,unknown>[]} >=>{
  if(/^(BEGIN|COMMIT|ROLLBACK|select pg_advisory)/.test(sql))return {rows:[]};
  if(sql.startsWith('select body'))return {rows:[{body:manifest}]};
  if(sql.startsWith('select document_id')){const rows=data[String(args[2])];if(!rows)throw Error('Unknown source');return {rows:rows.map(r=>({document_id:r.id,body:r}))};}
  if(sql.startsWith('select revision')&&sql.includes('order by revision'))return {rows:stored?[{revision:stored[3]}]:[]};
  if(sql.startsWith('select revision'))return {rows:JSON.stringify(stored)===JSON.stringify(args)?[{revision:args[3]}]:[]};
  if(sql.startsWith('insert into pos_pbos_exchange')){stored=args;return {rows:[{revision:args[3]}]};}
  throw Error('Unexpected query');
 });
 const release=vi.fn();return {pool:{connect:async()=>({query,release})},query,data,release,getStored:()=>stored};
}
describe('SQL checkout to exchange rehearsal',()=>{
 it('reconciles source and publishes immutable aggregate once',async()=>{
  const t=setup();expect(await runPosSqlExchangeRehearsal(t.pool,day)).toMatchObject({revision:1,state:'published'});
  const stored=t.getStored()!;expect(stored.slice(0,5)).toEqual(['paanagam',branchId,day,1,1]);expect(stored[8]).toBe(1890);
  expect(JSON.stringify(stored)).not.toMatch(/synthetic-private-phone|synthetic-staff|synthetic-supplier|synthetic-sale/);
  expect(await runPosSqlExchangeRehearsal(t.pool,day)).toMatchObject({revision:1,state:'already_published'});
  expect(t.query.mock.calls.filter(([sql])=>sql.startsWith('insert into pos_pbos_exchange'))).toHaveLength(1);
 });
 it('refuses inconsistent ledger and rolls back without publishing',async()=>{
  const t=setup();t.data[root+'/journals']=[];await expect(runPosSqlExchangeRehearsal(t.pool,day)).rejects.toThrow();
  expect(t.getStored()).toBeNull();expect(t.query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
 });
});
