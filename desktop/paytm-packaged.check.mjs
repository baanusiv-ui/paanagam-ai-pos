// Packaged IPC -> real desktop service -> disposable PostgreSQL. All Paytm traffic
// terminates at signed fixture functions. No provider credentials or live origins.
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import express from 'express';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {_electron} from '../supabase-runtime/node_modules/playwright-core/index.mjs';
import {createRequire} from 'node:module';
import {terminal} from './database.mjs';
import {demoActor,sample} from './sample.mjs';
import {org,outlet,root,digest} from './protocol.mjs';
import {mountDesktop} from '../supabase-runtime/desktop-sync.mjs';
import {checkoutQuoteFingerprint} from '../src/engines/checkoutQuote.ts';
const requireRuntime=createRequire(new URL('../supabase-runtime/package.json',import.meta.url));
const checksum=requireRuntime('paytmchecksum'),{Client}=requireRuntime('pg');
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.NODE_ENV,'test');
process.env.POS_EXPRESS_CANDIDATE=process.env.PAANAGAM_SUPABASE_CANDIDATE='1';
const db=new Client({host:'127.0.0.1',port:54329,user:'postgres',database:'pos_packaged_fixture',ssl:false});
const epoch=Date.parse('2026-12-22T00:01:00Z'),start=Date.now();
const clock=()=>epoch+Date.now()-start;
const env={POS_PAYTM_ENV:'sandbox',PAYTM_SANDBOX_MID:'fixture',PAYTM_SANDBOX_MERCHANT_KEY:randomBytes(8).toString('hex'),
 POS_PAYTM_STATUS_ENABLED:'1',POS_PAYTM_ORDERS_ENABLED:'1'};
const results=new Map(),orders=new Map();
let creations=0,tamper=false;
async function provider(url,options){
 const {body,head}=JSON.parse(options.body),{mid,orderId}=body;
 assert.equal(new URL(url).hostname,'securestage.paytmpayments.com');
 assert.equal(mid,env.PAYTM_SANDBOX_MID);
 assert.ok(checksum.verifySignature(JSON.stringify(body),env.PAYTM_SANDBOX_MERCHANT_KEY,head.signature));
 let reply;
 if(url.includes('initiateTransaction')){
  assert.ok(!orders.has(orderId));creations++;
  orders.set(orderId,body.txnAmount.value);
  reply={resultInfo:{resultStatus:'S',resultCode:'0000'},txnToken:'fixture-'+orderId};
 }else{
  assert.ok(orders.has(orderId));
  const {status='PENDING',ref='123456789012'}=results.get(orderId)??{};
  reply={mid,orderId,txnAmount:orders.get(orderId),paymentMode:'UPI',txnId:'7654'+ref,bankTxnId:ref,
   resultInfo:{resultStatus:status,resultCode:status==='TXN_SUCCESS'?'01':'400'}};
 }
 const signature=await checksum.generateSignature(JSON.stringify(reply),env.PAYTM_SANDBOX_MERCHANT_KEY);
 if(tamper)reply.txnAmount='99.00';
 return Response.json({head:{signature},body:reply});
}
const profile=mkdtempSync(join(tmpdir(),'pos-paytm-')),auth={token:randomUUID(),pairing:randomUUID(),pin:'81234567'};
let device,app,w,server;
async function listen(){
 Object.assign(process.env,{POS_DESKTOP_ISOLATED_ACCEPTANCE:'1',POS_EXCHANGE_PG_TEST:'1',
  POS_DESKTOP_ACCEPTANCE_DEVICE:device,POS_DESKTOP_PAIRING_DIGEST:digest(auth.pairing)});
 const api=express();
 const runtime={authorize:async({authorization})=>authorization==='Bearer '+auth.token?demoActor(clock()):{ok:false},
  pool:{connect:async()=>({query:db.query.bind(db),release(){}})},paytmFixture:{env,request:provider,clock}};
 mountDesktop(api,runtime,express);
 await new Promise(resolve=>{server=api.listen(0,'127.0.0.1',resolve)});
}
const action=(op,input)=>w.evaluate(([op,input])=>window.paanagamTerminal[op](input),[op,input]);
const command=async x=>{const r=await action('command',x);assert.ok(r.ok,r.message);return r.result};
async function launch(first){
 app=await _electron.launch({executablePath:resolve('desktop/release/win-unpacked/Paanagam POS.exe'),
  args:['--linked-terminal','--user-data-dir='+profile,'--disable-background-networking'],timeout:45000});
 w=await app.firstWindow();
 const status=await action('status');
 assert.equal(status.label,'ISOLATED');
 if(first){device=status.device;await listen()}
 else assert.equal(status.device,device);
 await app.evaluate((_,{port,offset})=>{
  const original=Date.now;Date.now=()=>original()+offset;
  const local=globalThis.fetch;
  globalThis.fetch=(url,options)=>{
   if(url!=='https://acceptance.invalid/api/candidate/desktop')throw Error('External address blocked');
   return local('http://127.0.0.1:'+port+'/api/candidate/desktop',options);
  };
 },{port:server.address().port,offset:epoch-start});
 if(first)assert.equal(await action('login',{...auth,enroll:true}),'enrolled');
 assert.equal(await action('login',auth),true);
}
async function drain(){
 for(let i=0;i<80;i++){if(!(await action('status')).pending)return;await delay(250)}
 throw Error('Missing cloud ACK');
}
try{
 await db.connect();
 assert.equal((await db.query('select current_database() as db')).rows[0].db,'pos_packaged_fixture');
 await db.query(`create role paanagam_pos_runtime;
 create schema pos;
 create table pos.checkout_candidate_documents(organization_id text,outlet_id text,collection_path text,document_id text,
 body jsonb,updated_at timestamptz default now(),primary key(organization_id,outlet_id,collection_path,document_id));
 grant usage on schema pos to paanagam_pos_runtime;
 grant select,insert,update on pos.checkout_candidate_documents to paanagam_pos_runtime;`);
 const seed=terminal(':memory:');await sample(seed);
 for(const row of seed.db.prepare('select * from documents').all())
  await db.query('insert into pos.checkout_candidate_documents values($1,$2,$3,$4,$5,now())',[org,outlet,row.path,row.id,row.body]);
 seed.close();
 await db.query(readFileSync(new URL('../supabase-runtime/migrations/20261219_desktop_ledger_v1.sql',import.meta.url),'utf8'));
 await db.query('set role paanagam_pos_runtime');

 await launch(true);
 await assert.rejects(action('backup'));
 const shiftId=randomUUID();
 await command({op:'open',input:{requestId:shiftId,cash:0,petty:0}});await drain();
 async function draft(split=false,hosted=false){
  const state=await command({op:'state'});
  const input={txId:randomUUID(),shiftId,orderType:'DINE_IN',discountPercent:0,lines:[{productId:'p',qty:1,modifierIds:[]}],
   payments:split?[{method:'CASH',amountPaise:400},{method:'UPI',amountPaise:600}]:[{method:'UPI',amountPaise:1000}]};
  input.expectedQuoteFingerprint=checkoutQuoteFingerprint(input,state.products,state.revision);
  if(hosted){
   assert.equal((await command({op:'beginPayment',input})).state,'PENDING');
   assert.equal(await command({op:'pendingPayment'}),true);
   assert.equal((await action('command',{op:'beginPayment',input})).ok,false);
   return input;
  }
  const order=await command({op:'paytmOrder',input});
  assert.equal(order.txnToken,'fixture-'+input.txId);
  assert.equal((await command({op:'paytmOrder',input})).duplicate,true);
  return input;
 }
 const status=input=>command({op:'paytmStatus',input});
 const failed=await draft();
 results.set(failed.txId,{status:'TXN_FAILURE'});
 assert.equal((await status(failed)).state,'FAILED');
 const upi=await draft(false,true);
 assert.equal((await status(upi)).state,'PENDING');
 const attempted=structuredClone(upi);attempted.payments[0].reference='123456789012';
 assert.equal((await action('command',{op:'checkout',input:attempted})).ok,false);
 assert.equal((await action('status')).pending,0);
 await app.close();app=null;
 assert.ok(!readFileSync(join(profile,'isolated.sqlite')).includes(Buffer.from('fixture-'+upi.txId)));
 await launch(false);
 assert.equal((await command({op:'paytmOrder',input:upi})).duplicate,true);
 assert.equal(creations,2);
 results.set(upi.txId,{status:'TXN_SUCCESS'});
 tamper=true;assert.equal((await action('command',{op:'paytmStatus',input:upi})).ok,false);tamper=false;
 for(const split of [false,true]){
  const input=split?await draft(true):upi;
  if(split)results.set(input.txId,{status:'TXN_SUCCESS',ref:'123456789013'});
  const proof=await status(input);assert.equal(proof.verified,true);
  input.payments.at(-1).reference=proof.reference;
  const bill={op:'checkout',input};
  const paid=split?await command(bill):(await command({op:'resumePayment'})).bill;
  if(!split){
   assert.equal((await command({op:'resumePayment'})).state,'RECORDED');
   await command({op:'ackPayment',input:input.txId});
   assert.equal(await command({op:'pendingPayment'}),false);
  }
  assert.equal(paid.sale.taxPaise,0);assert.equal(paid.sale.totalPaise,1000);
  assert.equal((await action('command',bill)).ok,false);
  await drain();
 }
 const duplicate=await draft();results.set(duplicate.txId,{status:'TXN_SUCCESS'});
 assert.equal((await status(duplicate)).state,'DUPLICATE');
 assert.equal(creations,4);
 const ack=await db.query('select count(*) n,sum(upi_paise) total from pos.desktop_ack where order_id is not null');
 assert.deepEqual(ack.rows[0],{n:'2',total:'1600'});
 const docs=async path=>(await db.query('select body from pos.checkout_candidate_documents where collection_path=$1',[root+'/'+path])).rows;
 assert.equal((await docs('sales')).length,2);
 assert.equal((await docs('lots'))[0].body.remainingQty,80);
 console.log('Packaged v0.2.4 IPC: signed creation, failed, pending restart, tamper rejection, duplicate prevention, two ACKs, INR 16 UPI + INR 4 cash and 20 ml FIFO verified.');
}finally{await app?.close();server?.close();await db.end()}
