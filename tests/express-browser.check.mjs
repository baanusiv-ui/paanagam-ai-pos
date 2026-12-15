// Runs only after migration replay in the loopback-only disposable CI service.
// Use an injected fixture identity. The browser and all SQL requests are real.
import {createExchangeCiPool} from '../supabase-runtime/exchange-ci-pool.mjs';
import {chromium} from '../supabase-runtime/node_modules/playwright-core/index.mjs';
import express from 'express';
import {build} from 'esbuild';
import {mountCashier} from '../supabase-runtime/cashier.mjs';
import {cashierCommand} from '../src/services/expressCandidate.ts';
import {reconcileInventoryBaseline,finishedInventoryDigest} from '../src/services/posInventoryBaseline';
import {createPosExchangeTick} from '../src/services/pos-exchange-tick';

import assert from 'node:assert/strict';
const pool=createExchangeCiPool();
const branchId='branch_valayapatty',now=new Date().toISOString(),root='posInventory/'+branchId;
const access={ok:true,organizationId:'paanagam',outletId:branchId,userId:'owner',role:'OWNER',aal:'aal2'};
const posPool={connect:async()=>{const c=await pool.connect();await c.query('set role paanagam_pos_runtime');return {query:(q,a)=>c.query(q,a),release:()=>c.release(true)}}};
process.env.PAANAGAM_SUPABASE_CANDIDATE=process.env.POS_EXPRESS_CANDIDATE=process.env.POS_PBOS_EXCHANGE_REHEARSAL='1';
let server,browser;
try{
 const q=(sql,args)=>pool.query(sql,args);
 assert.equal((await q('select current_database() as db')).rows[0].db,'paanagam_exchange_ci');
 await q('truncate pos.checkout_candidate_documents,pos_pbos_exchange.candidate_snapshots');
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
 const ready=await cashierCommand(posPool,access,{op:'openingReadiness'});
 assert.deepEqual(ready,{checks:{ownerMirror:true,outlet:true,gstEvidence:true,inventoryBaselinePresent:true,sellableProducts:1,approvedLinkedRecipes:1},diagnosticOnly:true});
 const app=express();
 mountCashier(app,{authorize:async()=>access,pool:posPool},express);
 const result=await build({stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import {OpeningRegister} from './src/plugins/express-cashier/OpeningRegister';createRoot(document.getElementById('app')).render(<OpeningRegister token={async()=> 'fixture'} logout={()=>{}}/>);",loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outfile:'test.js',loader:{'.jpg':'dataurl'},define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'}});
 app.get('/',(req,res)=>res.send('<div id="app"></div><link rel="stylesheet" href="/test.css"><script src="/test.js"></script>'));
 for(const f of result.outputFiles){const ext=f.path.split('.').pop();app.get('/test.'+ext,(_,res)=>res.type(ext).send(f.text));}
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 browser=await chromium.launch({channel:'chrome'});
 const page=await browser.newPage({viewport:{width:1280,height:760}});
 page.setDefaultTimeout(15000);
 page.on('pageerror',e=>console.log(e.message.slice(0,110)));
 page.on('response',r=>{if(!r.ok())console.log('HTTP',r.status())});
 const click=s=>page.locator(s).click();
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.locator('.xc-openshift input').first().fill('0');
 await click('.xc-openshift button');
 await click('.xc-tile');await click('.xc-dialog button[type=submit]');
 await click('.xc-footer .xc-outline:first-of-type');
 await page.getByText(/Retrieve \(1\)/).click();
 await click('.xc-held .xc-primary');
 await page.locator('.xc-footer .xc-pay-btn:enabled').waitFor();await page.reload();
 await click('.xc-footer .xc-pay-btn');
 await click('.xc-pay-btn');
 await page.locator('.xc-tile').waitFor();
 const sale=(await q("select body from pos.checkout_candidate_documents where collection_path=$1",[root+'/sales'])).rows[0].body;
 assert.equal(sale.taxPaise,0);assert.equal(sale.totalPaise,1000);
 console.log('browser confirmed sale');
 await page.setViewportSize({width:844,height:390});
 await click('.xc-tile');await click('.xc-dialog button[type=submit]');
 await click('.xc-footer .xc-pay-btn');
 await page.context().setOffline(true);
 await click('.xc-pay-btn');
 await page.getByText('Cash payment pending').waitFor();
 await page.context().setOffline(false);
 await page.reload();
 await page.getByText('Reconcile original order').click();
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
 await page.locator('.xc-dialog input[type=number]').fill('1');
 await page.getByLabel('Reason').fill('Synthetic reversal');
 await page.getByLabel('Settlement reference').fill('fixture');
 await page.getByRole('button',{name:/Record refund/}).click();
 await page.locator('.xc-dialog').waitFor({state:'hidden'});
 const refunds=await q("select body from pos.checkout_candidate_documents where collection_path=$1",[root+'/refundRecords']);
 assert.equal(refunds.rows.length,1);
 assert.equal(refunds.rows[0].body.totalPaise,1000);
 console.log('Owner recorded refund on mobile');
}finally{await browser?.close();server?.close();await pool.end()}

