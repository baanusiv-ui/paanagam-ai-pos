import test from 'node:test';
import assert from 'node:assert/strict';
import {cashierCommand} from '../src/services/expressCandidate.ts';
import {allowsRegisterSession,googleDashboardStore} from '../src/services/posSqlCheckoutStore.ts';
import {applyInventoryReleaseHold,inventoryReleaseStatus} from '../supabase-runtime/inventory-release.mjs';
const access={ok:true,userId:'owner',organizationId:'paanagam',outletId:'branch_valayapatty',role:'OWNER',aal:'aal1',authenticationMethod:'google_session'};
const statements=[];
const pool={async connect(){return {release(){},async query(sql,args=[]){
 statements.push(sql);
 if(sql.startsWith('select')){
  assert.deepEqual(args.slice(0,2),[access.organizationId,access.outletId]);
  if(args[2]==='branches')return {rows:[{body:{active:true}}]};
 }
 return {rows:[]};
}}}};
test('scoped owner dashboard is a read-only aggregate with no desktop or posting capability',async()=>{
 Object.assign(process.env,{RENDER:'true',POS_OWNER_AUTH_POLICY:'google_only',POS_EXPRESS_CANDIDATE:'1',PAANAGAM_SUPABASE_CANDIDATE:'1'});
 const result=await cashierCommand(pool,access,{op:'workspace'});
 assert.equal(result.overview.held,0);
 assert.equal(result.printer,undefined);
 assert.equal(result.sessionUser.role,'OWNER');
 assert.match(statements[0],/READ ONLY$/);
 assert.equal(statements.at(-1),'COMMIT');
 assert.equal(allowsRegisterSession('OWNER','aal1'),false);
 for(const op of ['state','open','checkout','purchase','stock','physicalStock','inventoryImport','savePrinter','reviewClose','trialApprove','staff','recordRefund'])
  await assert.rejects(cashierCommand(pool,access,{op}));
 for(const patch of [{outletId:'foreign'},{role:'CASHIER'},{authenticationMethod:undefined},{aal:'aal2'}])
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
