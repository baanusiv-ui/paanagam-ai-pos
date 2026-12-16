// Real Chrome + real PostgreSQL check of the owner Investments & Expenses screen.
// Disposable loopback database only; synthetic data. Authentication is an injected fixture identity.
// Run: NODE_ENV=test POS_FINANCE_PG_TEST=1 POS_FINANCE_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --import tsx tests/finance-browser.check.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import express from 'express';
import {build} from 'esbuild';
import {chromium} from '../supabase-runtime/node_modules/playwright-core/index.mjs';
import pg from '../supabase-runtime/node_modules/pg/lib/index.js';
import {mountFinance} from '../supabase-runtime/finance.mjs';

const url=process.env.POS_FINANCE_PG_URL??'';
if(process.env.NODE_ENV!=='test'||process.env.POS_FINANCE_PG_TEST!=='1'||!/^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost)[:/]/.test(url))throw Error('Disposable loopback PostgreSQL test only');
const KEY='ef'.repeat(32);process.env.POS_OWNER_BROKER_KEY_HEX=KEY;
const ownerId=randomUUID(),dbName='finance_ui_'+randomUUID().replace(/-/g,'').slice(0,12);
const admin=new pg.Client({connectionString:url});await admin.connect();
await admin.query(`create database ${dbName}`);
const u=new URL(url);u.pathname='/'+dbName;
const db=new pg.Client({connectionString:u.toString()});await db.connect();
let server,browser;
try{
 for(const r of ['anon','authenticated','service_role','paanagam_pos_runtime'])
  await admin.query(`do $$ begin if not exists(select from pg_roles where rolname='${r}') then create role ${r} nologin; end if; end $$`);
 await db.query(`create schema extensions; create extension pgcrypto schema extensions; create schema pos;
  create table pos.owner_broker_key(singleton boolean primary key default true, material bytea not null);
  insert into pos.owner_broker_key(material) values (decode('${KEY}','hex'));
  create table pos.auth_memberships(user_id uuid, organization_id text, outlet_id text, status text, role text);
  insert into pos.auth_memberships values ('${ownerId}','paanagam','branch_valayapatty','active','OWNER');`);
 await db.query(readFileSync('supabase-runtime/finance.sql','utf8'));

 const owner={ok:true,organizationId:'paanagam',outletId:'branch_valayapatty',userId:ownerId,role:'OWNER',aal:'aal2'};
 const runtime={query:(s,a)=>db.query(s,a),scope:{organizationId:'paanagam',outletId:'branch_valayapatty'},
  authorize:async r=>r.authorization==='Bearer fixture-owner'?owner:{ok:false,status:403}};
 const app=express();
 mountFinance(app,runtime,express);
 const result=await build({stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import {OwnerFinance} from './src/plugins/finance/OwnerFinance';createRoot(document.getElementById('app')).render(<OwnerFinance token={async()=>'fixture-owner'} logout={()=>{}}/>);",loader:'tsx',resolveDir:process.cwd()},
  bundle:true,write:false,outfile:'test.js',define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'}});
 app.get('/',(_q,res)=>res.send('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"><div id="app"></div></div><link rel="stylesheet" href="/test.css"><script src="/test.js"></script>'));
 for(const f of result.outputFiles){const ext=f.path.split('.').pop();app.get('/test.'+ext,(_q,res)=>res.type(ext).send(f.text));}
 server=await new Promise(ok=>{const s=app.listen(0,'127.0.0.1',()=>ok(s));});
 const base='http://127.0.0.1:'+server.address().port;

 browser=await chromium.launch({channel:'chrome'});
 const page=await browser.newPage({viewport:{width:375,height:760},acceptDownloads:true});
 page.setDefaultTimeout(15000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base);
 // Zero opening balances.
 await page.getByText('No transactions yet').waitFor();
 const cards=await page.locator('.fin-cards strong').allTextContents();
 assert.deepEqual(cards.slice(0,3),['₹0.00','₹0.00','₹0.00']);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no horizontal scroll on phone');

 const tab=n=>page.locator('.fin-tabs').getByRole('button',{name:n}).click();
 async function add(fields){
  await tab('Add entry');
  if(fields.type)await page.getByLabel('Entry type').selectOption({label:fields.type});
  await page.getByLabel('Amount (₹)').fill(fields.amount);
  if(fields.method)await page.getByLabel(/^Paid/).selectOption(fields.method);
  await page.getByLabel(/Investor name|Supplier \/ payee/).fill(fields.payee);
  if(fields.description)await page.getByLabel('Description').fill(fields.description);
  if(fields.invoice)await page.getByLabel(/Invoice/).fill(fields.invoice);
  if(fields.file)await page.getByLabel(/Bill or receipt/).setInputFiles(fields.file);
  await page.getByRole('button',{name:'Save entry'}).click();
 }
 await add({type:'Owner capital investment',amount:'50000',method:'BANK',payee:'Owner'});
 await page.getByText('Saved. Entry added to the ledger.').waitFor();
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==','base64');
 await add({type:'Daily expense',amount:'250',method:'UPI',payee:'Milk Co',description:'Milk 10 L',invoice:'INV-1',file:{name:'bill.png',mimeType:'image/png',buffer:png}});
 await page.getByText('Saved. Entry added to the ledger.').waitFor();
 await page.getByRole('button',{name:'View bill'}).waitFor();

 // Duplicate invoice is blocked with a clear message.
 await add({type:'Daily expense',amount:'260',method:'UPI',payee:'milk co',description:'Other',invoice:'inv-1'});
 await page.getByText(/invoice number is already recorded/).waitFor();
 // Identical entry needs explicit confirmation.
 await add({type:'Daily expense',amount:'40',method:'CASH',payee:'Tea shop',description:'Tea'});
 await page.getByText('Saved. Entry added to the ledger.').waitFor();
 await add({type:'Daily expense',amount:'40',method:'CASH',payee:'Tea shop',description:'Tea'});
 await page.getByText(/identical entry already exists/).waitFor();
 await page.getByRole('button',{name:'Cancel'}).click();

 // Totals and zero-sum correction by audited reversal.
 await tab('Overview');
 assert.deepEqual((await page.locator('.fin-cards strong').allTextContents()).slice(0,3),['₹50,000.00','₹290.00','₹49,710.00']);
 await tab('History');
 assert.equal(await page.locator('.fin-tx li').count(),3);
 await page.locator('.fin-tx li',{hasText:'Milk Co'}).getByRole('button',{name:'Reverse',exact:true}).click();
 await page.getByLabel(/Reason for reversal/).fill('Duplicate of cash purchase');
 await page.getByRole('button',{name:'Confirm'}).click();
 await page.getByText('Entry reversed.').waitFor();
 assert.equal(await page.locator('.fin-tx li').count(),4);
 await page.getByText(/Reversal of #2/).waitFor();
 await page.locator('summary',{hasText:'Audit history'}).click();
 await page.getByText(/Reversed #2 — Duplicate of cash purchase/).waitFor();
 await tab('Overview');
 assert.deepEqual((await page.locator('.fin-cards strong').allTextContents()).slice(0,3),['₹50,000.00','₹40.00','₹49,960.00']);
 await page.getByText('Tea (1)',{exact:false}).count();

 // CSV export and printable report.
 await tab('Reports');
 const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download CSV'}).click()]);
 const csv=readFileSync(await download.path(),'utf8');
 assert.match(csv,/^﻿Entry no,Date/);
 assert.equal(csv.trim().split('\r\n').length,5);
 assert.match(csv,/Reversal/);
 assert.match(csv,/INV-1/);
 await page.emulateMedia({media:'print'});
 assert.equal(await page.locator('.fin-tabs').isVisible(),false);
 assert.equal(await page.getByRole('heading',{name:/Investments & Expenses report/}).isVisible(),true);
 await page.emulateMedia({media:'screen'});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no horizontal scroll in reports');
 // Persistence: a fresh page load sees the same ledger from the database.
 await page.reload();
 await page.locator('.fin-cards strong').first().waitFor();
 assert.equal((await page.locator('.fin-cards strong').allTextContents())[2],'₹49,960.00');
 // A caller without the owner identity is refused by the API.
 const denied=await page.evaluate(async()=>(await fetch('/api/candidate/finance',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer other'},body:JSON.stringify({op:'list'})})).status);
 assert.equal(denied,403);
 assert.deepEqual(errors,[]);
 console.log('finance browser check passed');
}finally{
 await browser?.close();server?.close();await db.end();
 await admin.query(`drop database if exists ${dbName}`);await admin.end();
}
