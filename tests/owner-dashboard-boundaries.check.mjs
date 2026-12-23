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
