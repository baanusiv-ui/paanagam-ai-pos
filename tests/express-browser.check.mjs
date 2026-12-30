import {checkTrial} from './trial-reconciliation.check.mjs';
import "./cashier-display.check.mjs";
import {mountPublicIntegrations} from '../supabase-runtime/public-integrations.mjs';
import {mountOwnerPreview} from '../supabase-runtime/inventory-release.mjs';
import {createHmac,randomUUID} from 'node:crypto';
// Runs only after migration replay in the loopback-only disposable CI service.
// Use an injected fixture identity. The browser and all SQL requests are real.
import {createExchangeCiPool} from '../supabase-runtime/exchange-ci-pool.mjs';
import {chromium} from '../supabase-runtime/node_modules/playwright-core/index.mjs';
import express from 'express';
import {build} from 'esbuild';
import {mountCashier} from '../supabase-runtime/cashier.mjs';
import {operationalOpeningAt as commercialOpeningAt} from '../src/services/zeroOpening.ts';
import {cashierCommand} from '../src/services/expressCandidate.ts';
import {reconcileInventoryBaseline,finishedInventoryDigest} from '../src/services/posInventoryBaseline';
import {createPosExchangeTick} from '../src/services/pos-exchange-tick';

import assert from 'node:assert/strict';
const pool=createExchangeCiPool();
const branchId='branch_valayapatty',now=new Date().toISOString(),root='posInventory/'+branchId;
const access={ok:true,organizationId:'paanagam',outletId:branchId,userId:'owner',role:'OWNER',aal:'aal2'};
const posPool={connect:async()=>{const c=await pool.connect();await c.query('set role paanagam_pos_runtime');return {query:(q,a)=>c.query(q,a),release:()=>c.release(true)}}};
process.env.PAANAGAM_SUPABASE_CANDIDATE=process.env.POS_EXPRESS_CANDIDATE=process.env.POS_PBOS_EXCHANGE_REHEARSAL='1';
process.env.POS_OWNER_BROKER_KEY_HEX=randomUUID().replaceAll('-','').repeat(2);
let server,browser;
try{
 const q=(sql,args)=>pool.query(sql,args);
 assert.equal((await q('select current_database() as db')).rows[0].db,'paanagam_exchange_ci');
 await q('truncate pos.checkout_candidate_documents,pos_pbos_exchange.customer_receipt_coverage_daily,pos_pbos_exchange.candidate_snapshots');
 const empty=await cashierCommand(posPool,access,{op:'openingReadiness'});
 assert.deepEqual(empty,{checks:{ownerMirror:false,outlet:false,gstEvidence:false,inventoryBaselinePresent:false,sellableProducts:0,approvedLinkedRecipes:0},diagnosticOnly:true});
 await assert.rejects(cashierCommand(posPool,access,{op:'state'}));
 assert.equal((await q('select count(*) as n from pos.checkout_candidate_documents')).rows[0].n,'0');
 const seed=(path,id,body)=>q("insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values ('paanagam',$1,$2,$3,$4)",[branchId,path,id,body]);
const ingredient={id:'i',name:'Milk',tamilName:'',unit:'ml',category:'dairy',perishable:false,reorderLevel:1,safetyStock:1};
const product={id:'p',sku:'p',barcode:'',name:'Tea',tamilName:'',category:'Tea',pricePaise:1000,taxRatePercent:5,taxInclusive:false,recipeId:'r',packagingCostPaise:0,description:'',allergens:[],isVeg:true,available:true,department:'BEVERAGE',modifiers:[]};
const recipe={id:'r',productId:'p',version:1,yieldPortions:1,approved:true,packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{ingredientId:'i',qtyPerBatch:10,unit:'ml',prepLossPercent:0,cookLossPercent:0}]};
const lot={id:'lot',branchId,ingredientId:'i',supplierId:'synthetic-supplier',batchCode:'L1',initialQty:100,remainingQty:100,unitCostPaise:2,originalInvoiceTotalPaise:200,remainingInvoiceValuePaise:200,receivedAt:now,sourceType:'OPENING',status:'ACTIVE'};

 await seed('posInventory',branchId,{branchId,state:'RECONCILED_READ_ONLY',sourceRevision:'synthetic',preparedBy:'one',verifiedBy:'two',legacyWritesFrozen:true,...reconcileInventoryBaseline(branchId,[ingredient],[lot]),finishedDigest:finishedInventoryDigest([])});
 await seed('branches',branchId,{active:true});await seed('users','owner',{active:true,role:'OWNER',uid:'owner',branchId});
 await seed(root+'/settings','gst',{mode:'DORMANT',registration:'UNREGISTERED',reviewReference:'test',validThrough:'2099-01-01',revision:'test'});
 for(const [path,row] of [['products',product],['bomRecipes',recipe],['ingredients',ingredient],[root+'/lots',lot]])await seed(path,row.id,row);
 // Verified access fixtures exercise the real scoped PostgreSQL store before any shift exists.
 for(const [role,aal] of [['CASHIER','aal1'],['INVENTORY_MANAGER','aal1'],['BRANCH_MANAGER','aal2'],['OWNER','aal2']]){
  const userId=role==='OWNER'?'owner':role.toLowerCase();
  const member={...access,userId,role,aal};
  if(role!=='OWNER')await seed('users',userId,{uid:userId,active:true,role,branchId});
  const state=await cashierCommand(posPool,member,{op:'state'});
  assert.equal(state.sessionUser.uid,userId);
  assert.equal(state.products.length,role==='INVENTORY_MANAGER'?0:1);
  await assert.rejects(cashierCommand(posPool,{...member,outletId:'foreign'},{op:'state'}),/Verified outlet membership/);
  if(role!=='OWNER')await assert.rejects(cashierCommand(posPool,member,{op:'inventoryImport'}),/Operation not permitted/);
  else await assert.rejects(cashierCommand(posPool,{...member,aal:'aal1'},{op:'inventoryImport'}),/Verified outlet membership/);
  if(role!=='OWNER')await assert.rejects(cashierCommand(posPool,member,{op:'openingReadiness'}),/Operation not permitted/);
  if(aal==='aal2')await assert.rejects(cashierCommand(posPool,{...member,aal:'aal1'},{op:'state'}),/Verified outlet membership/);
 }
 await seed(root+'/settings','printer_pbx1',{model:'PBX1',width:80,mode:'usb',auto:true,version:1,vendor:1234,product:5678});
 await assert.rejects(cashierCommand(posPool,{...access,userId:'cashier',role:'CASHIER',aal:'aal1'},{op:'savePrinter',input:{}}),/Operation not permitted/);
 const ready=await cashierCommand(posPool,access,{op:'openingReadiness'});
 assert.deepEqual(ready,{checks:{ownerMirror:true,outlet:true,gstEvidence:true,inventoryBaselinePresent:true,sellableProducts:1,approvedLinkedRecipes:1},diagnosticOnly:true});
 const app=express();
 const secret=randomUUID(),verify=randomUUID(),relayKey=randomUUID().replaceAll('-','').repeat(2);
 const config={POS_META_APP_SECRET:secret,POS_META_VERIFY_TOKEN:verify,POS_WHATSAPP_RELAY_KEY_HEX:relayKey,POS_META_WABA_ID:'1153607770460877',POS_META_PHONE_ID:'1538899789298059',POS_PUBLIC_MENU_ENABLED:'1'};
 mountPublicIntegrations(app,posPool,express,config);
 let gateTime=Date.parse(commercialOpeningAt)-1;
 let session=access;
 mountCashier(app,{authorize:async()=>session,pool:posPool},express,()=>gateTime);
 // Public integrations must be registered before the broad hosted-preview POST deny.
 mountOwnerPreview(app,express);
 const result=await build({stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import {OpeningRegister} from './src/plugins/express-cashier/OpeningRegister';import {OwnerHome} from './src/plugins/finance/OwnerHome';createRoot(document.getElementById('app')).render(location.search==='?owner'?<OwnerHome expressEnabled token={async()=> 'fixture'} logout={()=>{}}/>:<OpeningRegister token={async()=> 'fixture'} logout={()=>{}}/>);",loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outfile:'test.js',loader:{'.jpg':'dataurl'},define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'}});
 app.get('/',(req,res)=>res.send('<div id="app"></div><link rel="stylesheet" href="/test.css"><script src="/test.js"></script>'));
 for(const f of result.outputFiles){const ext=f.path.split('.').pop();app.get('/test.'+ext,(_,res)=>res.type(ext).send(f.text));}
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 const cashierUrl='http://127.0.0.1:'+server.address().port+'/api/candidate/cashier';
 const stateRequest=()=>fetch(cashierUrl,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op:'state'})});
 session={...access,role:'CASHIER',aal:'aal1',userId:'cashier'};
 const loaded=await stateRequest();
 assert.equal(loaded.status,200);
 const beforeOpening=(await loaded.json()).result;
 assert.equal(beforeOpening.sessionUser.role,'CASHIER');
 assert.equal(beforeOpening.commercialOpeningAt,commercialOpeningAt);
 assert.equal(beforeOpening.openingDelayMs,1);
 session={...session,userId:'missing'};
 const missing=await stateRequest();
 assert.equal(missing.status,409);
 assert.deepEqual(await missing.json(),{ok:false,code:'REGISTER_MEMBERSHIP',canCheckOpening:false});
 session={...access,outletId:'foreign'};
 const foreign=await stateRequest();
 assert.equal(foreign.status,403);
 assert.deepEqual(await foreign.json(),{ok:false,code:'REGISTER_ACCESS',canCheckOpening:false});
 session=access;
 for(const op of ['open','hold','checkout']){
  const blocked=await fetch(cashierUrl,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op,input:{cash:0,petty:0}})});
  assert.equal(blocked.status,409);
  assert.deepEqual(await blocked.json(),{ok:false,code:'OPENING_SCHEDULED',commercialOpeningAt});
 }
 assert.equal((await q("select count(*) as n from pos.checkout_candidate_documents where collection_path='shifts'")).rows[0].n,'0');
 gateTime=Date.parse(commercialOpeningAt);
 // Disposable PostgreSQL only. Race two AAL1 attempts at the exact launch boundary.
 const cashier={...access,role:'CASHIER',aal:'aal1',userId:'cashier'};
 const openShift=(requestId,cash=0,petty=0)=>fetch(cashierUrl,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op:'open',input:{cash,petty,requestId}})});
 session={...cashier,organizationId:'foreign'};
 assert.equal((await openShift(randomUUID())).status,403);
 session={...cashier,userId:'missing'};
 assert.equal((await (await openShift(randomUUID())).json()).code,'REGISTER_MEMBERSHIP');
 session={...cashier,outletId:'foreign'};
 assert.equal((await openShift(randomUUID())).status,403);
 session={...cashier,role:'INVENTORY_MANAGER',userId:'inventory_manager'};
 assert.equal((await openShift(randomUUID())).status,403);
 session=cashier;
 const invalid=await openShift(randomUUID(),-1);
 assert.equal((await invalid.json()).code,'INVALID_OPENING');
 const requestId=randomUUID();
 const attempts=await Promise.all([openShift(requestId),openShift(requestId)]);
 for(const response of attempts){
  assert.equal(response.status,200);
  assert.equal((await response.json()).result.id,requestId);
 }
 assert.equal((await openShift(randomUUID())).status,409);
 assert.equal((await openShift(requestId,100)).status,409);
 const rows=(await q("select body from pos.checkout_candidate_documents where collection_path='shifts'")).rows;
 assert.equal(rows.length,1);
 assert.equal(rows[0].body.openingCashPaise,0);
 assert.equal(rows[0].body.openingPettyCashPaise,0);
 assert.equal(rows[0].body.cashierUid,cashier.userId);
 await cashierCommand(posPool,cashier,{op:'close',shiftId:requestId,input:{
  billCount:0,refundCount:0,countedPettyCashPaise:0,denominations:{500:0,200:0,100:0,50:0,20:0,10:0,coinsPaise:0}
 }});
 assert.equal((await (await openShift(requestId)).json()).code,'SHIFT_STALE');
 assert.equal((await q("select count(*) as n from pos.checkout_candidate_documents where collection_path='shifts' and body->>'status'='OPEN'")).rows[0].n,'0');
 browser=await chromium.launch({channel:'chrome'});
 // Exercise the real cashier UI against the disposable outlet. No payment submission.
 const staff=await browser.newPage({viewport:{width:1280,height:760}});
 staff.setDefaultTimeout(15000);
 gateTime=Date.parse(commercialOpeningAt)-60000;
 let failRead=0;
 const starts=[];
 await staff.route('**/api/candidate/cashier',route=>{
  const {op,input}=route.request().postDataJSON();
  if(op==='state'&&failRead){
   failRead--;
   return route.fulfill({status:503,json:{ok:false}});
  }
  if(op==='open'){
   starts.push(input.requestId);
   if(starts.length===1)return route.fulfill({status:503,json:{ok:false}});
  }
  return route.continue();
 });
 await staff.goto('http://127.0.0.1:'+server.address().port);
 const form=staff.locator('.xc-openshift');
 const start=form.locator('button[type=submit]');
 const cash=form.locator('input').first();
 await cash.fill('0');
 assert.equal(await start.isDisabled(),true);
 assert.match(await form.innerText(),/Commercial shifts start/);
 gateTime=Date.parse(commercialOpeningAt);
 failRead=2;
 await form.getByText('Check again').click();
 await form.getByText(/Register status unknown/).waitFor();
 assert.equal(await start.isDisabled(),true);
 // Fail the wake check too. Only the next timer should recover.
 await staff.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
 await form.locator('button[type=submit]:enabled').waitFor();
 await cash.fill('-1');
 assert.equal(await start.isDisabled(),true);
 await cash.fill('0');
 await start.click();
 await staff.getByText(/No active shift found/).waitFor();
 await start.click();
 await staff.locator('.xc-tile').waitFor();
 assert.deepEqual(starts,[starts[0],starts[0]]);
 assert.equal((await (await stateRequest()).json()).result.activeShift.id,starts[0]);
 assert.equal(await staff.getByRole('button',{name:'Close shift',exact:true}).isEnabled(),true);
 await staff.locator('.xc-tile').click();
 await staff.locator('.xc-dialog button[type=submit]').click();
 await staff.locator('.xc-footer .xc-pay-btn').click();
 await staff.locator('.xc-pay-btn').waitFor();
 await staff.setViewportSize({width:390,height:844});
 await staff.getByText('Turn your device to landscape for billing.').waitFor();
 assert.equal(await staff.locator('.xc-pay-btn').isVisible(),false);
 await staff.setViewportSize({width:844,height:390});
 await staff.locator('.xc-pay-btn').waitFor();
 await staff.close();
 session=access;
 // The operator still owns the register. A different sign-in cannot take it over.
 assert.equal((await (await stateRequest()).json()).code,'REGISTER_SHIFT');
 const workspace={op:'workspace'};
 const snapshot=(await cashierCommand(posPool,access,workspace)).overview;
 assert.equal(snapshot.active.own,false);
 const manager={...access,role:'BRANCH_MANAGER',userId:'branch_manager'};
 assert.equal((await cashierCommand(posPool,manager,workspace)).overview.active.id,starts[0]);
 for(const denied of [cashier,{...manager,aal:'aal1'},{...access,outletId:'foreign'},{...access,organizationId:'foreign'}]){
  await assert.rejects(cashierCommand(posPool,denied,workspace));
  await assert.rejects(cashierCommand(posPool,denied,{op:'reviewClose'}));
 }
 const review={op:'reviewClose',input:{id:starts[0],version:snapshot.version,remarks:'Fixture device unavailable',confirmed:true,
  billCount:0,refundCount:0,countedPettyCashPaise:0,denominations:{500:0,200:0,100:0,50:0,20:0,10:0,coinsPaise:0}}};
 for(const changes of [{id:requestId},{version:'stale'},{confirmed:false},{remarks:''},{billCount:1},{denominations:{}}])
  await assert.rejects(cashierCommand(posPool,access,{...review,input:{...review.input,...changes}}));
 const consolePage=await browser.newPage({viewport:{width:915,height:412}});
 consolePage.setDefaultTimeout(12000);
 await consolePage.route('**/api/candidate/cashier',route=>{
  const {op,input}=route.request().postDataJSON();
  if(op==='staff'&&input?.op==='list')return route.fulfill({json:{ok:true,result:[]}});
  return route.continue();
 });
 await consolePage.route('**/api/candidate/finance',route=>route.fulfill({json:{ok:true,result:{rows:[]}}}));
 await consolePage.goto('http://127.0.0.1:'+server.address().port+'/?owner');
 const nav=consolePage.getByRole('navigation',{name:'Outlet modules'});
 await nav.waitFor();
 assert.equal(await nav.getByRole('button').count(),11);
 await nav.getByRole('button',{name:'Record purchases',exact:true}).click();
 await consolePage.getByRole('button',{name:'2. Record purchases',pressed:true}).waitFor();
 assert.equal(await consolePage.getByRole('button',{name:'1. Ingredient master'}).count(),0);
 for(const [name,dialog] of [['Catalogue','Owner catalogue'],['Purchases','Purchase orders']]){
  await nav.getByRole('button',{name,exact:true}).click();
  const modal=consolePage.getByRole('dialog',{name:dialog,exact:true});
  await modal.waitFor();
  if(name==='Catalogue')await modal.getByRole('button',{name:'Recipes',exact:true}).click();
  else {
   await modal.getByRole('heading',{name:'Receive an approved purchase order'}).waitFor();
   assert.equal(await modal.getByLabel('Upload Excel workbook').count(),0);
  }
  await modal.getByRole('button',{name:'Close',exact:true}).first().click();
  await modal.waitFor({state:'hidden'});
 }
 for(const name of ['Staff','Cashier','Inventory','Reports','Settings','Finance','Dashboard','Shifts']){
  await nav.getByRole('button',{name,exact:true}).click();
  await consolePage.getByRole('heading',{name,exact:true}).first().waitFor();
  if(name==='Inventory'){
   await consolePage.getByLabel('Upload Excel workbook').waitFor();
   assert.equal(await consolePage.getByPlaceholder('Physical quantity').count(),0);
   const tasks=consolePage.getByRole('navigation',{name:'Inventory tasks'});
   await tasks.getByRole('button',{name:'Stock on hand'}).click();
   await consolePage.getByRole('searchbox',{name:'Search ingredients'}).fill('milk');
   await consolePage.getByRole('table',{name:'Stock on hand'}).getByText('Milk',{exact:true}).waitFor();
   await tasks.getByRole('button',{name:'Physical count'}).click();
   await consolePage.getByPlaceholder('Physical quantity').first().fill('99');
   await consolePage.getByText('Variance -1 ml').waitFor();
  }
 }
 assert.equal(await consolePage.getByText('Resume register').count(),0);
 await consolePage.locator('summary').click();
 const countForm=consolePage.locator('details form');
 for(const k of ['500','200','100','50','20','10','coins','petty'])await countForm.locator('[name="'+k+'"]').fill('0');
 await countForm.locator('[name="reason"]').fill(review.input.remarks);
 await countForm.locator('[name="confirmed"]').check();
 await countForm.getByRole('button').click();
 await consolePage.getByText('No open shift',{exact:true}).waitFor();
 await consolePage.getByText(/Manager review · Blind count recorded/).waitFor();
 await consolePage.close();
 await assert.rejects(cashierCommand(posPool,access,review));
 const preserved=(await q("select body from pos.checkout_candidate_documents where collection_path='shifts' and document_id=$1",[starts[0]])).rows[0].body;
 assert.equal(preserved.cashierUid,cashier.userId);
 assert.equal(preserved.reviewedByUid,access.userId);
 assert.equal(preserved.status,'CLOSED');
 const page=await browser.newPage({viewport:{width:1280,height:760}});
 page.setDefaultTimeout(15000);
 page.on('pageerror',e=>console.log(e.message.slice(0,110)));
 page.on('response',r=>{if(!r.ok())console.log('HTTP',r.status())});
 const click=s=>page.locator(s).click();
 // Synthetic WebUSB transport records output, never touches a real printer.
 await page.addInitScript(()=>{
  window.paper=[];
  const device={vendorId:1234,productId:5678,productName:'PBX1 fixture',
   configurations:[{configurationValue:1,interfaces:[{interfaceNumber:1,alternates:[{interfaceClass:7,alternateSetting:0,endpoints:[{direction:'out',type:'bulk',endpointNumber:2}]}]}]}],
   open:async()=>{},selectConfiguration:async()=>{},claimInterface:async()=>{},releaseInterface:async()=>{},
   transferOut:async(_,bytes)=>{window.paper.push(new TextDecoder().decode(bytes));return {status:'ok',bytesWritten:bytes.length};}};
  Object.defineProperty(navigator,'usb',{value:{getDevices:async()=>[device],requestDevice:async()=>device}});
 });
 // Simulate a blocked register. Owner diagnostics and inventory still use real scoped PostgreSQL reads.
 const api='**/api/candidate/cashier';
 const previewRequests=[];
 await page.route(api,route=>{
  const body=route.request().postDataJSON();
  previewRequests.push(body);
  if(body.op==='state')return route.fulfill({status:409,json:{ok:false,code:'REGISTER_SHIFT',canCheckOpening:true}});
  return route.continue();
 });
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.getByRole('button',{name:'Record purchases / Excel Import',exact:true}).click();
 await page.getByLabel('Upload Excel workbook').waitFor();
 assert.equal(await page.getByText(/Confirm and (add ingredients|record purchases)/).count(),0);
 assert.equal(await page.locator('.xc-pay-btn').count(),0);
 // The blocked owner can save a browser draft, never an approval or a shift change.
 await page.getByRole('button',{name:'2. Record purchases',exact:true,pressed:true}).waitFor();
 await page.getByRole('button',{name:'+ Purchase line',exact:true}).click();
 const purchase=page.getByRole('group',{name:'Purchase · 2',exact:true});
 await purchase.getByLabel('supplier',{exact:true}).fill('Synthetic vendor');
 await purchase.getByLabel('payment method').selectOption('CREDIT');
 await purchase.getByLabel('expiry date').fill('2027-01-12');
 await page.getByText('Draft saved on this browser',{exact:true}).waitFor();
 await page.reload();
 await page.getByRole('button',{name:'Record purchases / Excel Import',exact:true}).click();
 await page.getByText(/Draft restored on this browser/).waitFor();
 assert.equal(await purchase.getByLabel('payment method').inputValue(),'CREDIT');
 assert.equal(await purchase.getByLabel('expiry date').inputValue(),'2027-01-12');
 assert.equal(await purchase.getByLabel('supplier',{exact:true}).inputValue(),'Synthetic vendor');
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'Clear this step',exact:true}).click();
 await page.getByText('Draft cleared',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Close purchases'}).click();
 await page.getByText(/existing shift requires manager review/i).waitFor();
 assert.ok(previewRequests.some(r=>r.op==='inventoryImport'));
 assert.ok(previewRequests.every(r=>['state','openingReadiness','inventoryImport'].includes(r.op)&&!r.input));
 await page.unroute(api);
 gateTime=Date.parse(commercialOpeningAt)-60000;
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.getByRole('button',{name:'Tools',exact:true}).click();
 await page.getByRole('dialog',{name:'Register tools'}).getByRole('button',{name:'Printer Settings',exact:true}).click();
 await page.getByRole('button',{name:'Test Print'}).click();
 await page.waitForFunction(()=>window.paper.join('').includes('TEST PRINT - NO SALE'));
 assert.equal((await q("select count(*) as n from pos.checkout_candidate_documents where collection_path like '%/sales'")).rows[0].n,'0');
 gateTime=Date.parse(commercialOpeningAt);
 await page.reload();
 await page.getByRole('button',{name:'Tools',exact:true}).click();
 await page.getByRole('dialog',{name:'Register tools'}).getByRole('button',{name:'Manage',exact:true}).click();
 const settings=page.getByRole('dialog',{name:'Owner catalogue'});
 await settings.getByRole('button',{name:'Opening',exact:true}).click();
 await settings.getByText('Opening already recorded. No reset is permitted.').waitFor();
 await settings.getByRole('button',{name:'Close',exact:true}).click();
 await page.getByRole('button',{name:'Tools',exact:true}).click();
 await page.getByRole('dialog',{name:'Register tools'}).getByRole('button',{name:'Menu Display',exact:true}).click();
 assert.equal(await page.locator('.xc-menu-preview span').count(),24);
 await page.getByLabel('Category',{exact:true}).selectOption({index:1});
 await page.getByLabel('Search menu').fill('no-match-fixture');
 assert.equal(await page.locator('.xc-display-row').count(),0);
 await page.getByLabel('Search menu').fill('');
 await page.getByRole('dialog',{name:'Menu Display'}).getByRole('checkbox').uncheck();
 await page.getByRole('button',{name:'Save display'}).click();
 await page.getByRole('dialog',{name:'Menu Display'}).waitFor({state:'hidden'});
 await page.reload();
 await page.getByRole('button',{name:'Tools',exact:true}).click();
 await page.getByRole('dialog',{name:'Register tools'}).getByRole('button',{name:'Menu Display',exact:true}).click();
 assert.equal(await page.getByRole('dialog',{name:'Menu Display'}).getByRole('checkbox').isChecked(),false);
 await page.getByRole('dialog',{name:'Menu Display'}).getByRole('checkbox').check();
 await page.getByRole('button',{name:'Save display'}).click();
 await page.getByRole('dialog',{name:'Menu Display'}).waitFor({state:'hidden'});
 await page.locator('.xc-openshift input').first().fill('0');
 await click('.xc-openshift button');
 await click('.xc-tile');await click('.xc-dialog button[type=submit]');
 await click('.xc-footer .xc-outline:first-of-type');
 await page.getByText(/Retrieve \(1\)/).click();
 await click('.xc-held .xc-primary');
 await page.locator('.xc-footer .xc-pay-btn:enabled').waitFor();await page.reload();
 await click('.xc-footer .xc-pay-btn');
 for(const label of ['Back to menu','Edit order']){
  await page.getByRole('button',{name:label,exact:true}).click();
  await click('.xc-footer .xc-pay-btn');
 }
 await page.getByRole('button',{name:'UPI',exact:true}).click();
 await click('.xc-pay-btn');
 await page.locator('.xc-tile').waitFor();
 const sale=(await q("select body from pos.checkout_candidate_documents where collection_path=$1",[root+'/sales'])).rows[0].body;
 assert.equal(sale.paymentSplits[0].method,'UPI');
 assert.equal(sale.taxPaise,0);assert.equal(sale.totalPaise,1000);
 await page.waitForFunction(()=>window.paper.join('').includes('TOTAL INR'));
 console.log('browser confirmed sale');
 await page.setViewportSize({width:844,height:390});
 await click('.xc-tile');await click('.xc-dialog button[type=submit]');
 await click('.xc-footer .xc-pay-btn');
 await page.context().setOffline(true);
 await click('.xc-pay-btn');
 await page.getByText('Cash payment pending').waitFor();
 await page.context().setOffline(false);
 await page.reload();
 let submissions=0,original;
 const rejectCash=route=>{
  const {op,input}=route.request().postDataJSON();
  if(op!=='checkout')return route.fallback();
  submissions++;
  original=input;
  return route.fulfill({status:409,json:{ok:false,code:'CHECKOUT_STOCK'}});
 };
 await page.route('**/api/candidate/cashier',rejectCash);
 await page.getByText('Reconcile original order').click();
 await page.getByText(/Insufficient verified ingredient stock/).waitFor();
 await page.context().setOffline(true);
 await page.context().setOffline(false);
 await page.reload();
 await page.getByText('Cash payment pending').waitFor();
 assert.equal(submissions,1);
 assert.equal((await q("select count(*) as n from pos.checkout_candidate_documents where collection_path=$1",[root+'/sales'])).rows[0].n,'1');
 await page.unroute('**/api/candidate/cashier',rejectCash);
 const replay=page.waitForRequest(r=>r.url().endsWith('/api/candidate/cashier')&&r.postDataJSON().op==='checkout');
 await page.getByText('Reconcile original order').click();
 assert.deepEqual((await replay).postDataJSON().input,original);
 await page.getByText('Bill confirmed').waitFor();
 assert.equal((await q("select count(*) as n from pos.checkout_candidate_documents where collection_path=$1",[root+'/sales'])).rows[0].n,'2');
 console.log('mobile offline cash reconciled');
 const tick=createPosExchangeTick({pool:posPool});
 const sync=await tick();
 assert.equal(sync.state,'complete');
 assert.equal((await tick()).state,'already_run');
 const reader=await pool.connect();
 try{
  await reader.query('set role paanagam_pbos_runtime');
  const rows=(await reader.query('select bills,net_collections_paise,net_tax_paise,authoritative from pos_pbos_exchange.candidate_snapshots')).rows;
  assert.equal(rows.length,1);
  assert.equal(rows[0].bills,2);
  assert.equal(Number(rows[0].net_collections_paise),2000);
  assert.equal(Number(rows[0].net_tax_paise),0);
  assert.equal(rows[0].authoritative,false);
 }finally{reader.release(true);}
 console.log('PBOS read-only totals reconciled');
 await page.getByText('Next order').click();
 await page.getByRole('button',{name:'Bills',exact:true}).click();
 await page.locator('.xc-dialog button').filter({hasText:'PAID'}).first().click();
 const countBefore=await q("select count(*) as n from pos.checkout_candidate_documents where collection_path like '%/sales'");
 await page.getByRole('button',{name:'Reprint',exact:true}).click();
 await page.waitForFunction(()=>window.paper.join('').includes('*** REPRINT ***'));
 assert.deepEqual((await q("select count(*) as n from pos.checkout_candidate_documents where collection_path like '%/sales'")).rows,countBefore.rows);
 await page.locator('.xc-dialog input[type=number]').fill('1');
 await page.getByLabel('Reason').fill('Synthetic reversal');
 await page.getByLabel('Settlement reference').fill('fixture');
 await page.getByRole('button',{name:/Record refund/}).click();
 await page.locator('.xc-dialog').waitFor({state:'hidden'});
 const refunds=await q("select body from pos.checkout_candidate_documents where collection_path=$1",[root+'/refundRecords']);
 assert.equal(refunds.rows.length,1);
 assert.equal(refunds.rows[0].body.totalPaise,1000);
 console.log('Owner recorded refund on mobile');
 await seed('posProcurement',branchId,{suppliers:[{id:lot.supplierId,active:true}],purchaseOrders:[
 {id:'order',poNumber:'PO-A',supplierId:lot.supplierId,branchId,status:'ORDERED',approvedByUid:'reviewer',createdByUid:'buyer',items:[{ingredientId:'i',unit:'ml',qty:20,unitCostPaise:2}]}]});
 await page.getByRole('button',{name:'Tools',exact:true}).click();
 await page.getByRole('dialog',{name:'Register tools'}).getByRole('button',{name:'Stock',exact:true}).click();
 await page.getByRole('dialog',{name:'Stock',exact:true}).getByRole('button',{name:'Purchase orders',exact:true}).click();
 await page.getByLabel('Purchase order',{exact:true}).selectOption('order');
 await page.getByLabel('Invoice number').fill('synthetic');
 await page.getByLabel('Invoice date').fill(now.slice(0,10));
 await page.getByLabel(/Quantity received/).fill('20');
 await page.getByLabel('Batch code').fill('lot-a');
 await page.getByLabel(/Invoice total/).fill('0.40');
 await page.getByRole('button',{name:'Record receipt'}).click();
 await page.locator('.xc-dialog').waitFor({state:'hidden'});
 const report=await cashierCommand(posPool,access,{op:'stock'});
 assert.equal(report.stock[0].quantity,100);
 assert.equal(report.orders.length,0);
 console.log('Approved order receipt recorded on mobile');
 const base=new URL(page.url()).origin;
 const menu=base+'/api/v1/public-menu';
 assert.equal((await fetch(menu,{headers:{Origin:'https://unrelated.invalid'}})).status,403);
 assert.deepEqual((await (await fetch(menu)).json()).menu,[]);
 await seed('products','visible',{...product,id:'visible',isPublic:true,imageUrl:'https://drive.google.com/private-fixture',stockQty:9,margin:14,cost:7,supplierId:'private-fixture'});
 const response=await fetch(menu,{headers:{Origin:'https://96degree.co.in'}});
 assert.equal(response.headers.get('access-control-allow-origin'),'https://96degree.co.in');
 const data=await response.json();
 assert.equal(data.menu.length,1);
 assert.equal(data.menu[0].id,'visible');
 assert.doesNotMatch(JSON.stringify(data),/supplierId|private-fixture|pricePaise|recipeId|stockQty|margin|cost/);
 const hook=base+'/api/webhooks/whatsapp';
 assert.equal(await (await fetch(hook+'?hub.mode=subscribe&hub.verify_token='+verify+'&hub.challenge=123')).text(),'123');
 await seed(root+'/receiptResults','receiptTest',{id:'receiptTest',state:'ACCEPTED',providerId:'wamid.synthetic'});
 const payload=sender=>JSON.stringify({object:'whatsapp_business_account',entry:[{id:config.POS_META_WABA_ID,changes:[{field:'messages',value:{metadata:{phone_number_id:sender},statuses:[{id:'wamid.synthetic',status:'delivered',timestamp:'1797300000',recipient_id:'private-fixture'}]}}]}]});
 const send=(body,key=secret)=>fetch(hook,{method:'POST',headers:{'content-type':'application/json','x-hub-signature-256':'sha256='+createHmac('sha256',key).update(body).digest('hex')},body});
 const event=payload(config.POS_META_PHONE_ID);
 assert.equal((await send(event,'incorrect')).status,401);
 assert.equal((await send(payload('wrong'))).status,200);
 const delivery=()=>q('select body from pos.checkout_candidate_documents where collection_path=$1',[root+'/receiptDelivery']);
 assert.equal((await delivery()).rowCount,0);
 for(let i=0;i<2;i++)assert.equal((await send(event)).status,200);
 // A status owned by PBOS or a duplicate/ambiguous provider reference must not
 // be attached to a POS receipt. These are isolated synthetic rows only.
 const unknown=event.replace('wamid.synthetic','wamid.pbos-only');
 assert.equal((await send(unknown)).status,200);
 await seed(root+'/receiptResults','receiptDuplicateA',{id:'receiptDuplicateA',state:'ACCEPTED',providerId:'wamid.ambiguous'});
 await seed(root+'/receiptResults','receiptDuplicateB',{id:'receiptDuplicateB',state:'ACCEPTED',providerId:'wamid.ambiguous'});
 assert.equal((await send(event.replace('wamid.synthetic','wamid.ambiguous'))).status,200);
 const events=await delivery();
 assert.equal(events.rowCount,1);
 assert.equal(events.rows[0].body.saleId,'receiptTest');
 assert.doesNotMatch(JSON.stringify(events.rows),/private-fixture/);
 const at=String(Math.floor(Date.now()/1000));
 const relayBody=JSON.stringify({id:'wamid.synthetic',status:'read',timestamp:at,phoneId:config.POS_META_PHONE_ID,wabaId:config.POS_META_WABA_ID});
 const relaySig=createHmac('sha256',Buffer.from(relayKey,'hex')).update('pos-status-v1.'+at+'.').update(relayBody).digest('hex');
 const relay=(signature)=>fetch(base+'/api/pos/whatsapp/status',{method:'POST',headers:{'content-type':'application/json','x-pos-timestamp':at,'x-pos-signature':signature},body:relayBody});
 assert.equal((await relay('invalid')).status,401);
 for(let i=0;i<2;i++)assert.equal((await relay(relaySig)).status,204);
 assert.equal((await delivery()).rowCount,2);
 assert.equal((await fetch(base+'/api/pos/whatsapp/status-extra',{method:'POST'})).status,409);
 console.log('Website menu and signed delivery tracking confirmed');
 await checkTrial({seed,q,root,branchId,access,manager,command:(a,c)=>cashierCommand(posPool,a,c)});
 const guard=await posPool.connect();
 try{
  const locked=await guard.query("update pos.checkout_candidate_documents set body='{}' where collection_path=$1 and document_id like 'trial_20261218_%' returning document_id",[root+'/settings']);
  assert.equal(locked.rows.length,0);
  await assert.rejects(guard.query("insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values('paanagam',$1,$2,'trial_20261218_extra','{}')",[branchId,root+'/settings']),{code:'42501'});
 }finally{guard.release(true);}
 session=access;
 const auditPage=await browser.newPage({viewport:{width:1024,height:720}});
 auditPage.setDefaultTimeout(12000);
 await auditPage.route('**/api/candidate/finance',route=>route.fulfill({json:{ok:true,result:{rows:[]}}}));
 await auditPage.goto(base+'/?owner');
 await auditPage.getByRole('navigation',{name:'Outlet modules'}).getByRole('button',{name:'Reports'}).click();
 await auditPage.getByText('Load trial evidence').click();
 await auditPage.getByText(/Approved by owner at/).waitFor();
 await auditPage.getByText(/Commercial totals · ₹80 trial excluded/).waitFor();
 assert.equal(await auditPage.getByRole('button',{name:/Approve trial exclusion/}).count(),0);
 await auditPage.close();
}finally{await browser?.close();server?.close();await pool.end()}
