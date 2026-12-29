import {createPosExchangeTick} from './pos-exchange-tick';
import {parseLoyaltySummary} from '../../tests/fixtures/exchange-pg/loyalty-summary.mjs';
import {loyaltyAtClose,type LoyaltyClose} from '../engines/loyaltyEngine';
import type {Sale} from '../types/domain';
import {dispatchNextReceipt} from './expressReceipts';
import {POS_TAMIL_RECEIPT_TEMPLATE as name,POS_TAMIL_RECEIPT_TEMPLATE_ID as id,POS_TAMIL_RECEIPT_HEADER as header,POS_TAMIL_RECEIPT_BODY as body} from './posTamilReceiptTemplate';
import {cashierCommand} from './expressCandidate';
import {checkoutQuoteFingerprint} from '../engines/checkoutQuote';
import {afterEach,describe,it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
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
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs()});
function setup(){
 vi.stubEnv('PAANAGAM_SUPABASE_CANDIDATE','1');vi.stubEnv('POS_PBOS_EXCHANGE_REHEARSAL','1');
 const p=planSharedCheckout({input,actor,shift,products:[product],recipes:[recipe],ingredients:[ingredient],batches:[lot],finishedStockPresent:false,billNumber:'PNG-1',day,now});
 const manifest={branchId,state:'RECONCILED_READ_ONLY',sourceRevision:'synthetic',preparedBy:'one',verifiedBy:'two',legacyWritesFrozen:true,...reconcileInventoryBaseline(branchId,[ingredient],p.batches),finishedDigest:finishedInventoryDigest([])};
 const data:Record<string,{id:string;[key:string]:unknown}[]>={ingredients:[ingredient as any],[root+'/purchaseReceipts']:[],[root+'/sales']:[{...p.sale,customerPhone:'synthetic-private-phone'} as any],[root+'/refundRecords']:[],[root+'/journals']:p.journals as any,[root+'/lots']:p.batches as any,[root+'/finishedGoods']:[],[root+'/movements']:p.movements as any,productionBatches:[]};
 let stored:unknown[]|null=null;
 const query=vi.fn(async(sql:string,args:unknown[]=[]):Promise<{rows:Record<string,unknown>[]} >=>{
  if(/^(BEGIN|COMMIT|ROLLBACK|select pg_advisory)/.test(sql))return {rows:[]};
  if(sql.startsWith('select body')){
   if(args[2]==='posInventory'&&args[3]===branchId)return {rows:[{body:manifest}]};
   if(args[2]===root+'/settings')return {rows:(data[root+'/settings']??[]).filter(r=>r.id===args[3]).map(body=>({body}))};
   throw Error('Unknown document');
  }
  if(sql.startsWith('select document_id')){const rows=data[String(args[2])];if(!rows)throw Error('Unknown source');return {rows:rows.map(r=>({document_id:r.id,body:r}))};}
  if(sql.startsWith('select revision')&&sql.includes('order by revision'))return {rows:stored?[{revision:stored[3]}]:[]};
  if(sql.startsWith('select revision'))return {rows:JSON.stringify(stored)===JSON.stringify(args)?[{revision:args[3]}]:[]};
  if(sql.startsWith('insert into pos_pbos_exchange')){stored=args;return {rows:[{revision:args[3]}]};}
  throw Error('Unexpected query');
 });
 const release=vi.fn();return {pool:{connect:async()=>({query,release})},query,data,manifest,release,getStored:()=>stored};
}
describe('SQL checkout to exchange rehearsal',()=>{
 it('reconciles source and publishes immutable aggregate once',async()=>{
  const t=setup();expect(await runPosSqlExchangeRehearsal(t.pool,day)).toMatchObject({revision:1,state:'published'});
  const stored=t.getStored()!;expect(stored.slice(0,5)).toEqual(['paanagam',branchId,day,1,1]);expect(stored[8]).toBe(1890);expect(JSON.parse(String(stored[16]))).toEqual([{hour:5,bills:1,refundEvents:0,grossCollectedPaise:1890,refundPaise:0,netCollectionsPaise:1890}]);
  expect(JSON.stringify(stored)).not.toMatch(/synthetic-private-phone|synthetic-staff|synthetic-supplier|synthetic-sale/);
  expect(await runPosSqlExchangeRehearsal(t.pool,day)).toMatchObject({revision:1,state:'already_published'});
  expect(t.query.mock.calls.filter(([sql])=>sql.startsWith('insert into pos_pbos_exchange'))).toHaveLength(1);
 });
 it('publishes optional economics only after explicit activation and replays exactly',async()=>{
  const t=setup();
  t.data.bomRecipes=[{...recipe,targetType:'FINISHED_PRODUCT',ingredients:recipe.ingredients.map(x=>({...x,lineType:'INGREDIENT'}))} as any];
  vi.stubEnv('POS_PBOS_ECONOMICS_REHEARSAL','0');
  expect(await runPosSqlExchangeRehearsal(t.pool,day)).toMatchObject({revision:1,state:'published'});
  expect(t.getStored()).toHaveLength(17);
  vi.stubEnv('POS_PBOS_ECONOMICS_REHEARSAL','1');
  expect(await runPosSqlExchangeRehearsal(t.pool,day)).toMatchObject({revision:2,state:'published'});
  const payload=JSON.parse(String(t.getStored()![17]));
  expect(payload.items[0]).toMatchObject({productId:'p',grossUnitsSold:2,postedLineTotalPaise:1890});
  expect(payload.bomReadiness).toEqual([{productId:'p',approvedRecipeCount:1,unverifiedIngredientCount:1,recipeYieldPortions:1}]);
  expect(JSON.stringify(payload)).not.toMatch(/synthetic-private-phone|synthetic-staff|synthetic-supplier|synthetic-sale/);
  expect(await runPosSqlExchangeRehearsal(t.pool,day)).toMatchObject({revision:2,state:'already_published'});
 });
 it('holds analytics without mutating an unapproved pre-opening sale',async()=>{
  const t=setup();
  const sale=t.data[root+'/sales'][0];
  sale.createdAt='2026-12-18T00:09:15.924Z';
  const original=structuredClone(sale);
  await expect(runPosSqlExchangeRehearsal(t.pool,day)).rejects.toThrow('Trial approval pending');
  expect(sale).toEqual(original);
  expect(t.getStored()).toBeNull();
  expect(t.query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
 });
 it('refuses inconsistent ledger and rolls back without publishing',async()=>{
  const t=setup();t.data[root+'/journals']=[];await expect(runPosSqlExchangeRehearsal(t.pool,day)).rejects.toThrow();
  expect(t.getStored()).toBeNull();expect(t.query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
 });
});

it.runIf(process.env.POS_EXCHANGE_PG_TEST==='1')('publishes actual SQL data through PostgreSQL policies and immutable exchange',async()=>{
 const {createExchangeCiPool}=await import('../../supabase-runtime/exchange-ci-pool.mjs');
 const t=setup(),pool=createExchangeCiPool();
 const migrationNames=["20261215004425_create_private_pos_and_pbos_schemas.sql","20261215014939_pos_checkout_candidate_document_store.sql","20261215015349_fix_pos_candidate_document_id_constraint.sql","20261215020039_owner_approved_fresh_start_opening_scopes.sql","20261215021919_isolated_disabled_pos_pbos_runtime_roles.sql","20261215023247_restricted_pos_pbos_candidate_exchange.sql","20261215031050_candidate_hourly_sales_reconciliation.sql"];
 try{
  const db=await pool.query('select current_database() as name');
  expect(db.rows[0].name).toBe('paanagam_exchange_ci');
  await pool.query('create role anon nologin; create role authenticated nologin; create role service_role nologin;');
  for(const name of migrationNames)await pool.query(readFileSync(new URL('../../tests/fixtures/exchange-pg/'+name,import.meta.url),'utf8'));
  await pool.query(readFileSync(new URL('../../tests/fixtures/exchange-pg/20261215084000_candidate_cashier.sql',import.meta.url),'utf8'));
  await pool.query(readFileSync(new URL('../../tests/fixtures/exchange-pg/20261215121000_candidate_purchase_receipts.sql',import.meta.url),'utf8'));
  await pool.query(readFileSync(new URL('../../tests/fixtures/exchange-pg/20261215122000_receipt_dispatch.sql',import.meta.url),'utf8'));
  await pool.query(readFileSync(new URL('../../tests/fixtures/exchange-pg/menu-display-policy.sql',import.meta.url),'utf8'));
  await pool.query(readFileSync(new URL('../../supabase-runtime/migrations/20261222_stock_reviews_v1.sql',import.meta.url),'utf8'));
  await pool.query(readFileSync(new URL('../../supabase-runtime/migrations/20261220_trial_review_v1.sql',import.meta.url),'utf8'));
  await pool.query(readFileSync(new URL('../../tests/fixtures/exchange-pg/receipt-delivery.sql',import.meta.url),'utf8'));
  await pool.query(readFileSync(new URL('../../tests/fixtures/exchange-pg/opening-catalog.sql',import.meta.url),'utf8'));
  const seed=(path:string,id:string,body:object)=>pool.query('insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values ($1,$2,$3,$4,$5::jsonb)',['paanagam',branchId,path,id,JSON.stringify(body)]);
  await seed('posInventory',branchId,t.manifest);
  for(const [path,rows] of Object.entries(t.data))for(const row of rows)await seed(path,row.id,row);
  const posPool={connect:async()=>{
   const c=await pool.connect();
   try{await c.query('set role paanagam_pos_runtime');return {query:(sql:string,args?:unknown[])=>c.query(sql,args),release:(_destroy?:boolean)=>c.release(true)};}
   catch(e){c.release(true);throw e;}
  }};
  expect(await runPosSqlExchangeRehearsal(posPool,day)).toMatchObject({revision:1,state:'published',authoritative:false});
  expect(await runPosSqlExchangeRehearsal(posPool,day)).toMatchObject({revision:1,state:'already_published'});
  const pbos=await pool.connect();
  try{
   await pbos.query('set role paanagam_pbos_runtime');
   const r=await pbos.query('select * from pos_pbos_exchange.candidate_snapshots');
   expect(r.rows).toHaveLength(1);
   expect(r.rows[0]).toMatchObject({revision:1,bills:1,net_revenue_paise:'1800',gross_collected_paise:'1890',authoritative:false,product_demand:[{productId:'p',grossUnitsSold:2}],raw_inventory:[{ingredientId:'i',unit:'ml',eligibleQuantity:80}],hourly_sales:[{hour:5,bills:1,refundEvents:0,grossCollectedPaise:1890,refundPaise:0,netCollectionsPaise:1890}]});
   expect(JSON.stringify(r.rows)).not.toMatch(/synthetic-private-phone|synthetic-staff|synthetic-supplier|synthetic-sale/);
   await expect(pbos.query('select * from pos.checkout_candidate_documents')).rejects.toMatchObject({code:'42501'});
   await expect(pbos.query('delete from pos_pbos_exchange.candidate_snapshots')).rejects.toMatchObject({code:'42501'});
  }finally{pbos.release(true);}
  // Rehearse the additive proposal against the real PostgreSQL fixture only.
  await pool.query(readFileSync(new URL('../../tests/fixtures/exchange-pg/module-02b-economics-proposal.sql',import.meta.url),'utf8'));
  await seed('bomRecipes',recipe.id,{...recipe,targetType:'FINISHED_PRODUCT',ingredients:recipe.ingredients.map(x=>({...x,lineType:'INGREDIENT'}))});
  vi.stubEnv('POS_PBOS_ECONOMICS_REHEARSAL','1');
  expect(await runPosSqlExchangeRehearsal(posPool,day)).toMatchObject({revision:2,state:'published'});
  expect(await runPosSqlExchangeRehearsal(posPool,day)).toMatchObject({revision:2,state:'already_published'});
  const economicsReader=await pool.connect();
  try{
   await economicsReader.query('set role paanagam_pbos_runtime');
   const result=await economicsReader.query('select revision,economics from pos_pbos_exchange.candidate_snapshots order by revision');
   expect(result.rows[0]).toEqual({revision:1,economics:null});
   expect(result.rows[1].economics.items[0]).toMatchObject({productId:'p',grossUnitsSold:2,postedLineTotalPaise:1890});
   expect(result.rows[1].economics.bomReadiness).toEqual([{productId:'p',approvedRecipeCount:1,unverifiedIngredientCount:1,recipeYieldPortions:1}]);
   await expect(economicsReader.query('update pos_pbos_exchange.candidate_snapshots set economics=null')).rejects.toMatchObject({code:'42501'});
  }finally{economicsReader.release(true);}
  vi.stubEnv('POS_PBOS_ECONOMICS_REHEARSAL','0');
  await pool.query('delete from pos.checkout_candidate_documents where collection_path=$1',[root+'/journals']);
  await expect(runPosSqlExchangeRehearsal(posPool,day)).rejects.toThrow();
  const saved=await pool.query('select count(*)::integer as count from pos_pbos_exchange.candidate_snapshots');
  expect(saved.rows[0].count).toBe(2);
  // Reuse the reconciled synthetic checkout and the exact PBOS proposal.
  for(const j of t.data[root+'/journals'])await seed(root+'/journals',j.id,j);
  await pool.query(readFileSync(new URL('../../tests/fixtures/exchange-pg/loyalty-summary.sql',import.meta.url),'utf8'));
  await pool.query(readFileSync(new URL('../../supabase/operations-proposals/pos-loyalty-close.sql',import.meta.url),'utf8'));
  const customerId='private_customer';
  const original={...t.data[root+'/sales'][0],customerId} as unknown as Sale;
  const changeSale=(sale:Sale)=>pool.query('update pos.checkout_candidate_documents set body=$1 where collection_path=$2 and document_id=$3',[sale,root+'/sales',sale.id]);
  await changeSale(original);
  const clock=()=>new Date('2026-12-10T18:30:00Z');
  const tick=()=>createPosExchangeTick({pool:posPool,clock})();
  const count=async()=>Number((await pool.query('select count(*) from pos_pbos_exchange.loyalty_daily')).rows[0].count);
  expect(await tick()).toMatchObject({state:'complete'});
  vi.stubEnv('POS_PBOS_LOYALTY_REHEARSAL','1');
  expect(await tick()).toMatchObject({state:'complete',result:{loyalty:{verifiedDays:0}}});
  expect(await count()).toBe(0);
  const close:LoyaltyClose={memberIds:[customerId],links:[{saleId:original.id,customerId}],
   redemptions:[{id:'reward',customerId,saleId:original.id,type:'REDEEM',date:now,points:-5,balanceAfter:0,status:'POSTED'}]};
  const verifyClose=(revision:number,evidence:LoyaltyClose)=>pool.query("insert into pos.loyalty_close_evidence values('paanagam',$1,$2,$3,$4,gen_random_uuid(),gen_random_uuid(),now())",[branchId,day,revision,evidence]);
  await verifyClose(1,close);
  vi.stubEnv('POS_PBOS_LOYALTY_REHEARSAL','0');
  expect(await tick()).toMatchObject({state:'complete'});
  expect(await count()).toBe(0);
  vi.stubEnv('POS_PBOS_LOYALTY_REHEARSAL','1');
  for(const response of await Promise.all([tick(),tick()]))expect(response.state).toBe('complete');
  expect(await count()).toBe(1);
  await verifyClose(2,close);
  expect(await tick()).toMatchObject({state:'complete',result:{loyalty:{published:0}}});
  await verifyClose(3,{...close,memberIds:[customerId,'new_member']});
  expect(await tick()).toMatchObject({state:'complete',result:{loyalty:{published:1}}});
  const reader=await pool.connect(),writer=await posPool.connect();
  const insert="insert into pos_pbos_exchange.loyalty_daily values('paanagam',$1,$2,1,1,0,1,0)";
  try{
   await reader.query('set role paanagam_pbos_runtime');
   await expect(reader.query(insert,[branchId,'2026-12-09'])).rejects.toMatchObject({code:'42501'});
   await expect(reader.query('select * from pos.loyalty_close_evidence')).rejects.toMatchObject({code:'42501'});
   await expect(writer.query('delete from pos_pbos_exchange.loyalty_daily')).rejects.toMatchObject({code:'42501'});
   await expect(writer.query('update pos_pbos_exchange.loyalty_daily set members=0')).rejects.toMatchObject({code:'42501'});
   await expect(writer.query(insert,['foreign',day])).rejects.toMatchObject({code:'42501'});
   await expect(writer.query(insert,[branchId,'2999-01-01'])).rejects.toMatchObject({code:'42501'});
   await pool.query(insert,['foreign',day]);
   const rows=(await reader.query('select * from pos_pbos_exchange.loyalty_daily order by revision')).rows;
   expect(rows.map((r:any)=>[r.revision,r.members])).toEqual([[1,1],[2,2]]);
   expect(JSON.stringify(rows)).not.toMatch(/private_customer|new_member|synthetic|reward/);
   const consume=async()=>parseLoyaltySummary((await reader.query(
     "select to_char(business_day,'YYYY-MM-DD') as \"businessDay\",members,redemptions,customers,returning_customers as \"returningCustomers\" from pos_pbos_exchange.loyalty_daily where organization_id=$1 and outlet_id=$2 and business_day<(now() at time zone 'Asia/Kolkata')::date order by business_day desc,revision desc limit 1",
     ['paanagam',branchId])).rows[0],clock().getTime());
   expect(await consume()).toEqual({businessDay:day,members:2,customers:1,returningCustomers:0,redemptions:1});
   const {planSharedPartialRefund}=await import('../engines/sharedPartialRefund');
   const refund=planSharedPartialRefund('late',original,t.data[root+'/journals'] as any,{...actor,role:'BRANCH_MANAGER'},
    {lines:[{index:0,qty:2}],settlements:[{method:'CASH',amountPaise:1000,reference:'cash'},{method:'UPI',amountPaise:890,reference:'upi'}],reason:'Correction',disposition:'DISCARDED_NO_RESTOCK'},clock().toISOString());
   await changeSale(refund.sale);
   for(const j of refund.journals)await seed(root+'/journals',j.id,j);
   await seed(root+'/refundRecords',refund.record.id,refund.record);
   expect(await tick()).toMatchObject({state:'complete',result:{loyalty:{published:1}}});
   expect(await consume()).toEqual({businessDay:day,members:2,customers:0,returningCustomers:0,redemptions:0});
   expect((await reader.query('select revision from pos_pbos_exchange.loyalty_daily order by revision')).rows).toEqual([{revision:1},{revision:2},{revision:3}]);
  }finally{reader.release(true);writer.release();}
  vi.stubEnv('POS_PBOS_LOYALTY_REHEARSAL','0');
  // Receipt dispatch is eligible only after the commercial cutoff.
  vi.setSystemTime(new Date('2026-12-22T03:00:00Z'));
  // Start a separate synthetic register in the disposable CI database.
  await pool.query('truncate pos.checkout_candidate_documents');
  vi.stubEnv('POS_EXPRESS_CANDIDATE','1');
  const owner={ok:true as const,role:'OWNER',userId:'owner',aal:'aal2',organizationId:'paanagam',outletId:branchId};
  const run=(op:string,input?:unknown,more={})=>cashierCommand(posPool,owner,{op,input,...more}) as Promise<any>;
  await seed('users','owner',{uid:'owner',role:'OWNER',active:true,branchId});
  await seed('branches',branchId,{active:true});
  await seed('posInventory',branchId,{...t.manifest,...reconcileInventoryBaseline(branchId,[ingredient],[lot])});
  await seed(root+'/lots',lot.id,lot);
  await seed('ingredients',ingredient.id,ingredient);
  await seed('products',product.id,product);
  await seed('bomRecipes',recipe.id,recipe);
  await seed(root+'/settings','gst',{mode:'DORMANT',registration:'UNREGISTERED',reviewReference:'fixture',revision:'fixture',validThrough:'2099-01-01'});
  await expect(cashierCommand(posPool,{...owner,aal:'aal1'},{op:'state'})).rejects.toThrow();
  await seed('posProcurement',branchId,{suppliers:[{id:lot.supplierId,active:true}],purchaseOrders:[
   {id:'approved',poNumber:'PO-A',branchId,supplierId:lot.supplierId,status:'ORDERED',createdByUid:'buyer',approvedByUid:'reviewer',
    items:[{ingredientId:'i',qty:20,unit:'ml',unitCostPaise:2,receivedQty:0}]}
  ]});
  await seed('users','receiver',{uid:'receiver',role:'INVENTORY_MANAGER',active:true,branchId});
  const receiving={key:'receiving',poId:'approved',receipt:{invoiceNumber:'CI-1',invoiceDate:day,invoiceTotalPaise:40,taxTreatment:'NON_RECOVERABLE',
   lines:[{ingredientId:'i',qty:20,netPaise:40,cgstPaise:0,sgstPaise:0,igstPaise:0,batchCode:'fixture'}]}};
  await expect(run('receive',{...receiving,receipt:{...receiving.receipt,invoiceTotalPaise:41}})).rejects.toThrow();
  expect((await run('stock')).stock[0].quantity).toBe(100);
  expect((await run('receive',receiving)).deduplicated).toBe(false);
  expect((await run('receive',receiving)).deduplicated).toBe(true);
  await expect(run('receive',{...receiving,key:'another'})).rejects.toThrow();
  expect((await run('stock')).stock[0].quantity).toBe(120);
  expect((await run('stock')).orders).toHaveLength(0);
  expect((await run('stock')).receipts).toMatchObject([{invoice:'CI-1',total:40,lines:1}]);
  const limited=await cashierCommand(posPool,{...owner,role:'INVENTORY_MANAGER',userId:'receiver'},{op:'stock'}) as any;
  expect(limited.receipts).toBeUndefined();
  expect((await run('state')).menuDisplay).toEqual({version:0,hiddenProductIds:[]});
  await expect(cashierCommand(posPool,{...owner,role:'CASHIER'},{op:'saveMenuDisplay',input:{expectedVersion:0,hiddenProductIds:[product.id]}})).rejects.toThrow();
  await expect(run('saveMenuDisplay',{expectedVersion:0,hiddenProductIds:['missing']})).rejects.toThrow();
  expect(await run('saveMenuDisplay',{expectedVersion:0,hiddenProductIds:[product.id]})).toMatchObject({version:1,hiddenProductIds:[product.id]});
  await expect(run('saveMenuDisplay',{expectedVersion:0,hiddenProductIds:[]})).rejects.toThrow();
  expect((await run('state')).products).toHaveLength(1);
  expect(await run('saveMenuDisplay',{expectedVersion:1,hiddenProductIds:[],orderedProductIds:[product.id],rows:2,columns:3,categories:{[product.id]:"Special"}})).toMatchObject({version:2,hiddenProductIds:[]});
  expect(await run('menuDisplay')).toMatchObject({version:2,orderedProductIds:[product.id]});
  expect((await run('billingMenu')).display).toMatchObject({version:2,rows:2,columns:3,categories:{[product.id]:'Special'}});
  expect((await run('state')).menuDisplay.rows).toBe(2);
  for(const bad of [{outletId:'other'},{organizationId:'other'},{aal:'aal1'},{role:'BRANCH_MANAGER'}])
   await expect(cashierCommand(posPool,{...owner,...bad},{op:'billingMenu'})).rejects.toThrow();
  const audits=await pool.query("select body->>'action' as action from pos.checkout_candidate_documents where organization_id='paanagam' and outlet_id=$1 and collection_path=$2 and document_id like 'display_menu_audit_%'",[branchId,'posInventory/'+branchId+'/settings']);
  expect(audits.rows).toEqual(Array(2).fill({action:'BILLING_MENU_UPDATED'}));
  const shiftId=(await run('open',{cash:0,petty:0})).id;
  const hold=await run('hold',{orderType:'DINE_IN',lines:input.lines},{shiftId});
  await run('retrieve',hold,{shiftId});
  await expect(run('retrieve',hold,{shiftId})).rejects.toThrow();
  const order:CheckoutInput={...input,txId:'tx_express',shiftId,discountPercent:0,payments:[{method:'CASH',amountPaise:2000}],receiptContact:{consent:true,phone:'+919000000000'}};
  order.expectedQuoteFingerprint=checkoutQuoteFingerprint(order,[product],'fixture');
  await expect(run('checkout',{...order,expectedQuoteFingerprint:'stale'})).rejects.toThrow();
  expect(await run('reconcile',order)).toMatchObject({status:'UNACKNOWLEDGED'});
  const attempts=await Promise.allSettled([run('checkout',order),run('checkout',order)]);
  const committed=attempts.filter(r=>r.status==='fulfilled').map(r=>r.value);
  expect(committed.filter(r=>!r.deduplicated)).toHaveLength(1);
  for(const result of attempts)if(result.status==='rejected')expect(['40001','23505']).toContain(result.reason.code);
  const paid=committed[0];
  expect(await run('reconcile',order)).toMatchObject({status:'ACKNOWLEDGED'});
  await expect(run('checkout',{...order,orderType:'TAKEAWAY'})).rejects.toThrow();
  expect(paid.sale).toMatchObject({taxPaise:0,totalPaise:2000});
  expect((await run('checkout',order)).deduplicated).toBe(true);
  const docs=async(path:string)=>(await pool.query('select body from pos.checkout_candidate_documents where collection_path=$1',[root+'/'+path])).rows;
  expect(await docs('receiptOutbox')).toHaveLength(1);
  const env={POS_META_RECEIPTS_ENABLED:'1',POS_META_ACCESS_TOKEN:'fixture',POS_META_GRAPH_VERSION:'v99.0',POS_META_PHONE_ID:'1538899789298059',POS_META_WABA_ID:'1153607770460877'};
  let sends=0;
  const mock:typeof fetch=async(url,opts)=>{
   if(opts?.method==='POST'){sends++;return Response.json({messages:[{id:'wamid.fixture'}]});}
   return Response.json({data:String(url).includes('phone_numbers')?[{id:env.POS_META_PHONE_ID,display_phone_number:'919488713616'}]:
    [{id,name,language:'ta',category:'UTILITY',status:'APPROVED',components:[{type:'HEADER',format:'TEXT',text:header},{type:'BODY',text:body}]}]});
  };
  expect(await dispatchNextReceipt(posPool,{},mock)).toBe('DISABLED');
  expect(await dispatchNextReceipt(posPool,env,async()=>Response.json({data:[]}))).toBe('UNAPPROVED');
  expect(await Promise.all([dispatchNextReceipt(posPool,env,mock),dispatchNextReceipt(posPool,env,mock)])).toContain('ACCEPTED');
  expect(await dispatchNextReceipt(posPool,env,mock)).toBe('EMPTY');
  expect(sends).toBe(1);
  const uncertain='tx_uncertain';
  const savedReceipt=(await docs('sales'))[0].body;
  expect((await docs('lots')).find((r:any)=>r.body.id===lot.id).body.remainingQty).toBe(80);
  expect((await run('stock')).stock[0].quantity).toBe(100);
  expect(await docs('sales')).toHaveLength(1);
  expect((await docs('journals')).length).toBeGreaterThan(0);
  const refund={lines:[{index:0,qty:1}],settlements:[{method:'CASH',amountPaise:1000,reference:'fixture'}],reason:'fixture',disposition:'DISCARDED_NO_RESTOCK'};
  await run('refund',refund,{saleId:order.txId,key:'r1'});
  await run('fullRefund',refund,{saleId:order.txId,key:'r2'});
  expect((await run('fullRefund',refund,{saleId:order.txId,key:'r2'})).deduplicated).toBe(true);
  expect((await docs('sales'))[0].body.paymentStatus).toBe('REFUNDED');
  await run('close',{billCount:1,refundCount:2,countedPettyCashPaise:0,denominations:{500:0,200:0,100:0,50:0,20:0,10:0,coinsPaise:0}},{shiftId});
  expect((await run('state')).activeShift).toBeUndefined();
  await expect(run('checkout',{...order,txId:'after_close'})).rejects.toThrow();

  await seed(root+'/sales',uncertain,{...savedReceipt,id:uncertain,txId:uncertain});
  await seed(root+'/checkoutCommands',uncertain,{saleId:uncertain,actorUid:savedReceipt.cashierUid});
  await seed(root+'/receiptOutbox',uncertain,{id:uncertain,saleId:uncertain,status:'QUEUED',channel:'POS_META'});
  expect(await dispatchNextReceipt(posPool,env,async(url,options)=>{
   if(options?.method==='POST')throw Error('connection lost');
   return mock(url,options);
  })).toBe('REVIEW');
  expect(await dispatchNextReceipt(posPool,env,mock)).toBe('EMPTY');
  expect(sends).toBe(1);
  await seed('users','counter',{uid:'counter',role:'BRANCH_MANAGER',active:true,branchId});
  const counter={...owner,role:'BRANCH_MANAGER',userId:'counter'};
  const countAs=(input?:unknown)=>cashierCommand(posPool,counter,{op:'physicalStock',input}) as Promise<any>;
  for(const scope of [{...counter,aal:'aal1'},{...counter,outletId:'foreign'},{...counter,organizationId:'foreign'}])
   await expect(cashierCommand(posPool,scope,{op:'physicalStock'})).rejects.toThrow();
  const before=await countAs();
  expect(before.items[0].systemQty).toBe(120-recipe.ingredients[0].qtyPerBatch*2);
  const submit={action:'submit',revision:before.revision,key:'testcount',counts:[{ingredientId:'i',countedQty:99,reason:'Fixture shortage'}]};
  const approve={action:'approve',key:submit.key,note:'Verified fixture'};
  await expect(countAs({...submit,counts:[{...submit.counts[0],reason:''}]})).rejects.toThrow();
  await countAs(submit);
  await expect(countAs(approve)).rejects.toThrow();
  expect((await run('physicalStock')).items[0].systemQty).toBe(100);
  await run('physicalStock',approve);
  await expect(run('physicalStock',approve)).rejects.toThrow();
  await expect(countAs({...submit,key:'oldcount'})).rejects.toThrow();
  const afterCount=await countAs();
  expect(afterCount.items[0].systemQty).toBe(99);
  expect(afterCount.history[0]).toMatchObject({by:'counter',reviewer:'owner',status:'APPROVED'});
  expect(await docs('stockReviews')).toHaveLength(2);
  const restricted=await posPool.connect();
  try{
   const attempt=await restricted.query('update pos.checkout_candidate_documents set body=body where collection_path=$1',[root+'/stockReviews']);
   expect(attempt.rowCount).toBe(0);
  }finally{restricted.release(true)}
  await countAs({...submit,key:'surplus1',revision:afterCount.revision,counts:[{...submit.counts[0],countedQty:101}]});
  await expect(run('physicalStock',{...approve,key:'surplus1'})).rejects.toThrow();
  await run('physicalStock',{...approve,key:'surplus1',action:'reject'});
  expect((await countAs()).items[0].systemQty).toBe(99);
 }finally{await pool.end();}
},30000);

it('explicit settled full refund and daily exchange share one reconciled ledger contract',async()=>{
 // This test uses pure source reconstruction and a transaction-shaped adapter.
 // The preceding disposable PostgreSQL test separately verifies actual RLS and driver.
 const t=setup();
 const {planSharedPartialRefund}=await import('../engines/sharedPartialRefund');
 const original=t.data[root+'/sales'][0] as unknown as import('../types/domain').Sale;
 const originalJournals=t.data[root+'/journals'] as unknown as import('../types/domain').JournalEntry[];
 const refund=planSharedPartialRefund('synthetic-refund',original,originalJournals,{...actor,role:'BRANCH_MANAGER'},{lines:[{index:0,qty:2}],settlements:[{method:'CASH',amountPaise:1000,reference:'synthetic-cash'},{method:'UPI',amountPaise:890,reference:'synthetic-upi'}],reason:'Synthetic',disposition:'DISCARDED_NO_RESTOCK'},'2026-12-10T01:00:00Z');
 expect(await runPosSqlExchangeRehearsal(t.pool,day)).toMatchObject({revision:1,state:'published'});
 t.data[root+'/sales']=[refund.sale as any];t.data[root+'/refundRecords']=[refund.record as any];t.data[root+'/journals']=[...originalJournals,...refund.journals] as any;
 expect(await runPosSqlExchangeRehearsal(t.pool,day)).toMatchObject({revision:2,state:'published'});
 const args=t.getStored()!;expect(args[5]).toBe(1);expect(args[9]).toBe(1890);expect(args[10]).toBe(0);expect(args[11]).toBe(0);expect(args[12]).toBe(0);
 expect(JSON.parse(String(args[13]))).toEqual([{productId:'p',grossUnitsSold:2}]);expect(JSON.parse(String(args[16]))).toMatchObject([{hour:5,bills:1,netCollectionsPaise:1890},{hour:6,refundEvents:1,netCollectionsPaise:-1890}]);
 expect(JSON.stringify(args)).not.toMatch(/synthetic-cash|synthetic-upi|synthetic-refund/);
});

it('charges mixed carts exactly, costs only FIFO and refunds billing-only without stock',async()=>{
 const lemon:Product={...product,id:'hot_lemon',name:'Lemon',recipeId:'',inventoryTracking:'BILLING_ONLY'};
 const gstPolicy={mode:'DORMANT' as const,registration:'UNREGISTERED' as const,reviewReference:'fixture',revision:'fixture',validThrough:'2099-01-01'};
 const order={...input,discountPercent:0,lines:[{productId:product.id,qty:1,modifierIds:[]},{productId:lemon.id,qty:1,modifierIds:[]}],payments:[{method:'CASH' as const,amountPaise:2000}]};
 const products=[product,lemon];
 const args={openingPolicy:true,input:{...order,expectedQuoteFingerprint:checkoutQuoteFingerprint(order,products,gstPolicy.revision)},actor,shift,products,recipes:[recipe],ingredients:[ingredient],batches:[lot],finishedStockPresent:false,billNumber:'PNG-1',day,now,gstPolicy};
 const plan=planSharedCheckout(args);
 expect(plan.sale.totalPaise).toBe(2000);
 expect(plan.sale.cogsPaise).toBe(20);
 expect(plan.movements).toHaveLength(1);
 expect(plan.batches[0].remainingQty).toBe(90);
 expect(()=>planSharedCheckout({...args,batches:[]})).toThrow();
 expect(()=>planSharedCheckout({...args,openingPolicy:false})).toThrow();
 expect(()=>planSharedCheckout({...args,input:{...args.input,payments:[]}})).toThrow();
 const {planSharedPartialRefund}=await import('../engines/sharedPartialRefund');
 const refund=planSharedPartialRefund('refund',plan.sale,plan.journals,{uid:'owner',name:'Owner',role:'OWNER',branchId},{lines:[{index:1,qty:1}],settlements:[{method:'CASH',amountPaise:1000,reference:'fixture'}],reason:'fixture',disposition:'DISCARDED_NO_RESTOCK'},now);
 expect(refund.record.cogsPaise).toBe(0);
 expect(refund.journals.some(j=>j.id.startsWith('je_partial_wst'))).toBe(false);
 const only={...order,lines:order.lines.slice(1),payments:[{method:'CASH' as const,amountPaise:1000}]};
 expect(planSharedCheckout({...args,recipes:[],ingredients:[],batches:[],input:{...only,expectedQuoteFingerprint:checkoutQuoteFingerprint(only,products,gstPolicy.revision)}}).movements).toEqual([]);
});

describe('verified IST loyalty closes',()=>{
 const today='2026-12-11';
 const sale=(id:string,customerId?:string,patch:object={})=>({id,branchId,createdAt:now,customerId,paymentStatus:'PAID',totalPaise:100,...patch} as Sale);
 const evidence=(sales:Sale[]):LoyaltyClose=>({memberIds:['one'],redemptions:[],links:sales.map(s=>({saleId:s.id,customerId:s.customerId??null}))});
 it('separates prior IST days from same-day visits and ignores phone-only bills',()=>{
  const sales=[sale('a','one',{createdAt:'2026-12-09T18:29:59Z'}),sale('b','one',{createdAt:'2026-12-09T18:30:00Z'}),
   sale('c','two'),sale('d','two'),sale('e',undefined,{customerPhone:'private'})];
  expect(loyaltyAtClose(day,today,evidence(sales),sales)).toEqual({members:1,customers:2,returningCustomers:1,redemptions:0});
  sales[0].paymentStatus='REFUNDED';
  expect(loyaltyAtClose(day,today,evidence(sales),sales).returningCustomers).toBe(0);
 });
 it('excludes trial, pending, cancelled, unpaid and refunded bills but retains partial refunds',()=>{
  const sales=[{trial:true},{offlinePendingSync:true},{kdsStatus:'CANCELLED'},{paymentStatus:'CREDIT'},{paymentStatus:'REFUNDED'},
   {sharedRefundSummary:{netPaise:50,taxPaise:0}}].map((patch,i)=>sale('s'+i,'c'+i,patch));
  expect(loyaltyAtClose(day,today,evidence(sales),sales).customers).toBe(1);
 });
 it('counts each successful activity once and excludes failed and reversed events',()=>{
  const close=evidence([]);
  close.redemptions=(['POSTED','REVERSED','FAILED'] as const).map(status=>({id:status,customerId:'one',date:now,type:'REDEEM',points:-1,balanceAfter:0,status}));
  expect(loyaltyAtClose(day,today,close,[]).redemptions).toBe(1);
  close.redemptions[0].saleId='missing';
  expect(()=>loyaltyAtClose(day,today,close,[])).toThrow();
  delete close.redemptions[0].saleId;
  close.redemptions.push(close.redemptions[0]);
  expect(()=>loyaltyAtClose(day,today,close,[])).toThrow();
 });
 it('rejects missing or inconsistent evidence instead of substituting zero',()=>{
  const sales=[sale('a','one')];
  for(const row of [null,{},evidence([]),{...evidence(sales),memberIds:['one','one']},evidence([sale('a','other')])])
   expect(()=>loyaltyAtClose(day,today,row as LoyaltyClose,sales)).toThrow();
 });
 it('rejects open, future and invalid dates',()=>{
  for(const key of [today,'2026-12-12','2026-02-30'])expect(()=>loyaltyAtClose(key,today,evidence([]),[])).toThrow();
 });
});
