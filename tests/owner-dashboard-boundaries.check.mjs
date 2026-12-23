import test from 'node:test';
import assert from 'node:assert/strict';
import {cashierCommand} from '../src/services/expressCandidate.ts';
import {allowsRegisterSession,googleDashboardStore} from '../src/services/posSqlCheckoutStore.ts';
import {applyInventoryReleaseHold,inventoryReleaseStatus} from '../supabase-runtime/inventory-release.mjs';
import {createGoogleOwnerAuthorization} from '../supabase-runtime/google-owner-authorization.mjs';
const scope={organizationId:'paanagam',outletId:'branch_valayapatty'};
const claims={iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',role:'authenticated',aud:'authenticated',is_anonymous:false,
 aal:'aal1',exp:Math.floor(Date.now()/1000)+3600,sub:'11111111-1111-4111-8111-111111111111',session_id:'22222222-2222-4222-8222-222222222222'};
const authorize=createGoogleOwnerAuthorization({mode:'google_only',requiredOwner:async()=>null,
 verifyClaims:async()=>({data:{claims}}),lookup:async()=> 'OWNER'});
const access=await authorize({...scope,authorization:'Bearer a.b.c'});
let mirror;
const statements=[];
const pool={async connect(){return {release(){},async query(sql,args=[]){
 statements.push(sql);
 if(sql.startsWith('select')){
  assert.deepEqual(args.slice(0,2),[access.organizationId,access.outletId]);
  if(args[2]==='users'&&mirror)return {rows:[{body:mirror}]};
  if(args[2]==='branches')return {rows:[{body:{active:true}}]};
 }
 return {rows:[]};
}}}};
test('scoped owner dashboard is a read-only aggregate with no desktop or posting capability',async()=>{
 Object.assign(process.env,{RENDER:'true',POS_OWNER_AUTH_POLICY:'google_only',POS_EXPRESS_CANDIDATE:'1',PAANAGAM_SUPABASE_CANDIDATE:'1'});
 const retired={role:'CASHIER',active:false,uid:access.userId,branchId:scope.outletId};
 for(const patch of [{active:true},{role:'OWNER'},{role:'BRANCH_MANAGER'},{active:null},{uid:'other'},{branchId:'other'}]){
  mirror={...retired,...patch};
  await assert.rejects(cashierCommand(pool,access,{op:'workspace'}),/Inactive outlet membership/);
 }
 mirror=retired;
 assert.deepEqual(await cashierCommand(pool,access,{op:'ownerReview'}),{review:null,fifo:[]});
 assert.deepEqual(await cashierCommand(pool,access,{op:'ownerReview',input:{section:'staff'}}),[{name:'Unnamed',role:'CASHIER',active:false}]);
 await assert.rejects(cashierCommand(pool,access,{op:'ownerReview',input:{section:'staff',active:true}}));
 await assert.rejects(cashierCommand(pool,{...access},{op:'ownerReview'}));
 assert.ok(!statements.some(s=>/^(insert|update|delete)/i.test(s)));
 assert.equal((await cashierCommand(pool,access,{op:'workspace'})).sessionUser.role,'OWNER');
 await assert.rejects(cashierCommand(pool,access,{op:'open'}),/Operation not permitted/);
 mirror=undefined;
 const result=await cashierCommand(pool,access,{op:'workspace'});
 assert.equal(result.overview.held,0);
 assert.equal(result.printer,undefined);
 assert.equal(result.sessionUser.role,'OWNER');
 assert.match(statements[0],/READ ONLY$/);
 assert.equal(statements.at(-1),'COMMIT');
 assert.equal(allowsRegisterSession('OWNER','aal1'),false);
 for(const op of ['state','open','checkout','purchase','receive','physicalStock','savePrinter','reviewClose','trialApprove','staff','recordRefund'])
  await assert.rejects(cashierCommand(pool,access,{op}));
 await assert.rejects(cashierCommand(pool,access,{op:"inventoryImport",input:{draft:{ingredients:[["new"]],purchases:[]}}}));
 for(const patch of [{},{outletId:'foreign'},{role:'CASHIER'},{authenticationMethod:undefined},{aal:'aal2'}])
  assert.throws(()=>googleDashboardStore(pool,{...access,...patch}));
 const db=googleDashboardStore(pool,access);
 await assert.rejects(db.runTransaction(async tx=>tx.set(db.collection('users').doc('owner'),{active:false})));
 assert.equal(statements.at(-1),'ROLLBACK');
 assert.ok(statements.every(sql=>/^(BEGIN|select|COMMIT|ROLLBACK)/.test(sql)));
 process.env.POS_OWNER_AUTH_POLICY='required';
 await assert.rejects(cashierCommand(pool,access,{op:'workspace'}));
});
test('hosted release still overrides commercial and provider switches',()=>{
 const env={POS_PAYTM_ORDERS_ENABLED:'1',POS_META_RECEIPTS_ENABLED:'1',POS_PBOS_EXCHANGE_REHEARSAL:'1',POS_WEB_COMMERCIAL_APPROVED:'1',POS_DESKTOP_COMMERCIAL_APPROVED:'1',POS_DESKTOP_SINGLE_WRITER:'1'};
 applyInventoryReleaseHold(env);
 assert.equal(env.POS_PAYTM_ORDERS_ENABLED,'0');
 for(const key of ['webBilling','desktopBilling','receiptWorker','exchangeWorker'])assert.equal(inventoryReleaseStatus(env)[key],false);
});

import {cashPreflight} from '../src/services/cashPreflight.ts';
import {cashReleaseRequested} from '../supabase-runtime/inventory-release.mjs';
import {reconcileInventoryBaseline} from '../src/services/posInventoryBaseline.ts';
import {checkoutQuoteFingerprint} from '../src/engines/checkoutQuote.ts';
import {randomUUID} from 'node:crypto';
test('Google cash release uses real commands, no printer, no digital payments, one FIFO deduction',async()=>{
 const before={...process.env};
 try{
 Object.assign(process.env,{RENDER:'true',POS_OWNER_AUTH_POLICY:'google_only',POS_EXPRESS_CANDIDATE:'1',
  PAANAGAM_SUPABASE_CANDIDATE:'1',POS_WEB_COMMERCIAL_APPROVED:'1',POS_CASH_RELEASE:'paanagam:branch_valayapatty:cash-v1'});
 assert.ok(cashReleaseRequested(process.env));
 assert.ok(!cashReleaseRequested({...process.env,POS_DESKTOP_SINGLE_WRITER:'1'}));
 const branchId=scope.outletId,root='posInventory/'+branchId+'/',now=new Date().toISOString();
 const ingredient={id:'i',name:'Milk',tamilName:'',unit:'ml',category:'dairy',perishable:false,reorderLevel:1,safetyStock:1};
const product={id:'p',sku:'p',barcode:'',name:'Tea',tamilName:'',category:'Tea',pricePaise:1000,taxRatePercent:5,taxInclusive:false,recipeId:'r',packagingCostPaise:0,description:'',allergens:[],isVeg:true,available:true,department:'BEVERAGE',modifiers:[]};
const recipe={id:'r',productId:'p',version:1,yieldPortions:1,approved:true,packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{ingredientId:'i',qtyPerBatch:10,unit:'ml',prepLossPercent:0,cookLossPercent:0}]};
const lot={id:'lot',branchId,ingredientId:'i',supplierId:'synthetic-supplier',batchCode:'L1',initialQty:100,remainingQty:100,unitCostPaise:2,originalInvoiceTotalPaise:200,remainingInvoiceValuePaise:200,receivedAt:now,sourceType:'PURCHASE',status:'ACTIVE'};


 const docs=new Map();
 const put=(path,id,body)=>docs.set(path+':'+id,{collection_path:path,document_id:id,body});
 put('branches',branchId,{active:true});
 put('users',access.userId,{uid:access.userId,active:false,role:'CASHIER',branchId});
 put('posInventory',branchId,{branchId,state:'RECONCILED_READ_ONLY',sourceRevision:'synthetic',preparedBy:'one',verifiedBy:'two',legacyWritesFrozen:true,...reconcileInventoryBaseline(branchId,[ingredient],[lot])});
 put(root+'settings','gst',{mode:'DORMANT',registration:'UNREGISTERED',reviewReference:'test',validThrough:'2099-01-01',revision:'test'});
 for(const [path,row] of [['products',product],['bomRecipes',recipe],['ingredients',ingredient],[root+'lots',lot]])put(path,row.id,row);
 const pool={async connect(){return {release(){},async query(sql,args=[]){
  if(/^(BEGIN|COMMIT|ROLLBACK)/.test(sql))return {rows:[]};
  assert.deepEqual(args.slice(0,2),['paanagam',branchId]);
  const [,,path,id,body]=args;
  if(sql.startsWith('insert')){
   if(!sql.includes('on conflict'))assert.ok(!docs.has(path+':'+id));
   put(path,id,JSON.parse(body));return {rows:[]};
  }
  assert.match(sql,/^select /);
  return {rows:[...docs.values()].filter(r=>Array.isArray(path)?path.includes(r.collection_path):
   path===r.collection_path&&(typeof id==='number'||id===r.document_id))};
 }}}};
 assert.equal(await cashPreflight(pool),false);
 put(root+'purchaseReceipts','receipt',{branchId,receivedAt:now,batches:[lot]});
 assert.equal(await cashPreflight(pool),true);
 const run=(op,input,shiftId)=>cashierCommand(pool,access,{op,input,shiftId},undefined,true);
 await assert.rejects(cashierCommand(pool,access,{op:'open'}));
 await assert.rejects(run('savePrinter',{}));
 const {id:shiftId}=await run('open',{cash:0,petty:0,requestId:randomUUID()});
 const state=await run('state');
 assert.equal(state.printer,undefined);
 const lines=[{productId:'p',qty:1,modifierIds:[],sizeVariant:'REGULAR'}];
 const held=await run('hold',{orderType:'DINE_IN',lines},shiftId);
 await run('retrieve',held,shiftId);
 await assert.rejects(run('retrieve',held,shiftId));
 const input={txId:randomUUID(),orderType:'DINE_IN',shiftId,lines,discountPercent:0,payments:[{method:'CASH',amountPaise:1000}]};
 input.expectedQuoteFingerprint=checkoutQuoteFingerprint(input,state.products,state.revision);
 await assert.rejects(run('checkout',{...input,payments:[{method:'UPI',amountPaise:1000}]}),/Invalid tender/);
 await assert.rejects(run('checkout',{...input,receiptContact:{}}),/Invalid tender/);
 const first=await run('checkout',input);
 assert.match(first.sale.billNumber,/^PNG-/);
 assert.equal(first.receiptQueued,false);
 assert.equal((await run('checkout',input)).deduplicated,true);
 assert.equal(docs.get(root+'lots:lot').body.remainingQty,90);
 assert.equal(docs.get(root+'checkoutCommands:'+input.txId).body.financeMode,'COMMERCIAL_V1');
 await run('close',{billCount:1,refundCount:0,countedPettyCashPaise:0,denominations:{500:0,200:0,100:0,50:0,20:0,10:1,coinsPaise:0}},shiftId);
 assert.equal(docs.get('shifts:'+shiftId).body.status,'CLOSED');
 }finally{for(const k of Object.keys(process.env))if(!(k in before))delete process.env[k];Object.assign(process.env,before)}
});
