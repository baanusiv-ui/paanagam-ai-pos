import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.POS_BROWSER_TOOL_PATH);
const tempRoot=await realpath(tmpdir());
const profile=await mkdtemp(join(tempRoot,'pos-checkout-browser-'));
let context;
async function openContext(){
 const next=await chromium.launchPersistentContext(profile,{
  headless:true,...(process.env.POS_BROWSER_CHANNEL?{channel:process.env.POS_BROWSER_CHANNEL}:{}),
 });
 await next.route('**/*',route=>{const u=new URL(route.request().url());return u.hostname==='127.0.0.1'?route.continue():route.abort();});
 return next;
}
try{
 context=await openContext();
 const page=await context.newPage(),url='http://127.0.0.1:4178/tests/browser/index.html';
 await page.goto(url);
 const scope={uid:'synthetic-cashier',branchId:'synthetic-branch',shiftId:'synthetic-shift'};
 const command={version:1,scope,createdAt:'2026-12-10T00:00:00Z',input:{txId:'synthetic-tx',shiftId:scope.shiftId,orderType:'DINE_IN',lines:[{productId:'tea',qty:1,modifierIds:[]}],discountPercent:0,payments:[{method:'CASH',amountPaise:1000}],expectedQuoteFingerprint:'synthetic-quote'}};
 const other=await context.newPage();await other.goto(url);
 // Two real browser tabs race to create the device key and immutable command.
 const save=p=>p.evaluate(async c=>{const {IndexedDbCheckoutStore}=await import('/src/services/indexedDbCheckoutStore.ts');await new IndexedDbCheckoutStore().put(c);return true;},command);
 await Promise.all([save(page),save(other)]);
 await page.reload();
 const recovered=await page.evaluate(async c=>{
  const {IndexedDbCheckoutStore}=await import('/src/services/indexedDbCheckoutStore.ts');
  const {recoverOfflineCheckout}=await import('/src/services/sharedOfflineCheckout.ts');
  const store=new IndexedDbCheckoutStore(),result=await store.get(c.input.txId,c.scope);
  const previousScope={...c.scope,shiftId:'previous-shift'},foreignScope={...c.scope,uid:'another-cashier'},otherOutletScope={...c.scope,branchId:'another-outlet'};
  for(const [scope,txId] of [[previousScope,'previous-tx'],[foreignScope,'foreign-tx'],[otherOutletScope,'other-outlet-tx']]){
   await store.put({...c,scope,input:{...c.input,txId,shiftId:scope.shiftId}});
  }
  const actorRows=await store.listForActor({uid:c.scope.uid,branchId:c.scope.branchId});
  let wrongScope=false,conflict=false,networkLoss=false;
  try{await store.get(c.input.txId,{...c.scope,uid:'wrong'});}catch{wrongScope=true;}
  try{await store.put({...c,input:{...c.input,discountPercent:10}});}catch{conflict=true;}
  try{await recoverOfflineCheckout(store,{reconcile:async()=>{throw Error('offline');},replay:async()=>{throw Error('unexpected replay');}},c.input.txId,c.scope);}catch{networkLoss=true;}
  const pending=await store.list(c.scope);
  const ack={status:'ACKNOWLEDGED',saleId:c.input.txId,billNumber:'SYNTHETIC-BILL'};
  const review=await recoverOfflineCheckout(store,{reconcile:async()=>({status:'UNACKNOWLEDGED'}),replay:async()=>{throw Error('automatic replay forbidden');}},c.input.txId,c.scope);
  await recoverOfflineCheckout(store,{reconcile:async()=>ack,replay:async()=>{throw Error('duplicate replay');}},c.input.txId,c.scope);
  return {result,wrongScope,conflict,networkLoss,pending,review,actorRows,final:await store.list(c.scope)};
 },command);
 assert.deepEqual(recovered.result,command);assert.equal(recovered.wrongScope,true);assert.equal(recovered.conflict,true);assert.equal(recovered.networkLoss,true);
 assert.deepEqual(recovered.actorRows.map(({txId,shiftId})=>[txId,shiftId]).sort(),[['previous-tx','previous-shift'],['synthetic-tx','synthetic-shift']]);
 assert.equal(recovered.pending.length,1);assert.equal(recovered.pending[0].locallyAcknowledged,false);assert.equal(recovered.review.status,'REVIEW_REQUIRED');assert.equal(recovered.final[0].locallyAcknowledged,true);
 await other.reload();
 assert.equal(await other.evaluate(async c=>{const {IndexedDbCheckoutStore}=await import('/src/services/indexedDbCheckoutStore.ts');return (await new IndexedDbCheckoutStore().list(c.scope))[0].locallyAcknowledged;},command),true);
 await context.close();
 context=await openContext();
 const restartedPage=await context.newPage();
 await restartedPage.goto(url);
 const afterRestart=await restartedPage.evaluate(async c=>{
  const {IndexedDbCheckoutStore}=await import('/src/services/indexedDbCheckoutStore.ts');
  return new IndexedDbCheckoutStore().listForActor({uid:c.scope.uid,branchId:c.scope.branchId});
 },command);
 assert.equal(afterRestart.find(row=>row.txId==='previous-tx')?.locallyAcknowledged,false);
 assert.equal(afterRestart.find(row=>row.txId===command.input.txId)?.locallyAcknowledged,true);
 // Deliberately remove the synthetic test key: existing ciphertext must not be treated as valid.
 const missing=await restartedPage.evaluate(async c=>{
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('paanagam-shared-checkout-v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  await new Promise((resolve,reject)=>{const t=db.transaction('keys','readwrite');t.oncomplete=resolve;t.onabort=()=>reject(t.error);t.objectStore('keys').delete('device-key');});db.close();
  const {IndexedDbCheckoutStore}=await import('/src/services/indexedDbCheckoutStore.ts');try{await new IndexedDbCheckoutStore().list(c.scope);return false;}catch{return true;}
 },command);
 assert.equal(missing,true);
 console.log('PASS: Chromium IndexedDB cross-tab key race, immutable command, browser restart, prior-shift recovery, actor/outlet scope, acknowledgement and missing-key protection.');
}finally{
 await context?.close();
 assert.equal(dirname(await realpath(profile)),tempRoot);
 await rm(profile,{recursive:true});
}
