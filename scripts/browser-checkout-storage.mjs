import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.POS_BROWSER_TOOL_PATH);
const browser=await chromium.launch({headless:true});
try{
 const context=await browser.newContext();
 await context.route('**/*',route=>{const u=new URL(route.request().url());return u.hostname==='127.0.0.1'?route.continue():route.abort();});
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
  let wrongScope=false,conflict=false,networkLoss=false;
  try{await store.get(c.input.txId,{...c.scope,uid:'wrong'});}catch{wrongScope=true;}
  try{await store.put({...c,input:{...c.input,discountPercent:10}});}catch{conflict=true;}
  try{await recoverOfflineCheckout(store,{reconcile:async()=>{throw Error('offline');},replay:async()=>{throw Error('unexpected replay');}},c.input.txId,c.scope);}catch{networkLoss=true;}
  const pending=await store.list(c.scope);
  const ack={status:'ACKNOWLEDGED',saleId:c.input.txId,billNumber:'SYNTHETIC-BILL'};
  const review=await recoverOfflineCheckout(store,{reconcile:async()=>({status:'UNACKNOWLEDGED'}),replay:async()=>{throw Error('automatic replay forbidden');}},c.input.txId,c.scope);
  await recoverOfflineCheckout(store,{reconcile:async()=>ack,replay:async()=>{throw Error('duplicate replay');}},c.input.txId,c.scope);
  return {result,wrongScope,conflict,networkLoss,pending,review,final:await store.list(c.scope)};
 },command);
 assert.deepEqual(recovered.result,command);assert.equal(recovered.wrongScope,true);assert.equal(recovered.conflict,true);assert.equal(recovered.networkLoss,true);
 assert.equal(recovered.pending.length,1);assert.equal(recovered.pending[0].locallyAcknowledged,false);assert.equal(recovered.review.status,'REVIEW_REQUIRED');assert.equal(recovered.final[0].locallyAcknowledged,true);
 await other.reload();
 assert.equal(await other.evaluate(async c=>{const {IndexedDbCheckoutStore}=await import('/src/services/indexedDbCheckoutStore.ts');return (await new IndexedDbCheckoutStore().list(c.scope))[0].locallyAcknowledged;},command),true);
 // Deliberately remove the synthetic test key: existing ciphertext must not be treated as valid.
 const missing=await page.evaluate(async c=>{
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('paanagam-shared-checkout-v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  await new Promise((resolve,reject)=>{const t=db.transaction('keys','readwrite');t.oncomplete=resolve;t.onabort=()=>reject(t.error);t.objectStore('keys').delete('device-key');});db.close();
  const {IndexedDbCheckoutStore}=await import('/src/services/indexedDbCheckoutStore.ts');try{await new IndexedDbCheckoutStore().list(c.scope);return false;}catch{return true;}
 },command);
 assert.equal(missing,true);
 console.log('PASS: Chromium IndexedDB cross-tab key race, immutable command, reload, actor scope, interrupted recovery, acknowledgement and missing-key protection.');
 await context.close();
}finally{await browser.close();}
