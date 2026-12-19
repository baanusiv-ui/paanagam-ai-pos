import {createExchangeCiPool} from '../supabase-runtime/exchange-ci-pool.mjs';
import express from 'express';
import {deliverOne} from '../supabase-runtime/desktop-delivery.mjs';
import {exchange,mountDesktop} from '../supabase-runtime/desktop-sync.mjs';
import {terminal} from './database.mjs';
import {sample,demoActor} from './sample.mjs';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {checkoutQuoteFingerprint} from '../src/engines/checkoutQuote.ts';
import {org,outlet,root,digest} from './protocol.mjs';
process.env.POS_EXPRESS_CANDIDATE=process.env.PAANAGAM_SUPABASE_CANDIDATE='1';
const pool=createExchangeCiPool(),c=await pool.connect();
const t=terminal(':memory:'),clock=Date.parse('2026-12-20T00:00:00Z'),a=demoActor(clock),device=t.get('device');
try{
 assert.equal((await c.query('select current_database() db')).rows[0].db,'paanagam_exchange_ci');
 await c.query('truncate pos.checkout_candidate_documents');
 await c.query(readFileSync('supabase-runtime/desktop-acceptance.sql','utf8'));
 const fixture=terminal(':memory:');await sample(fixture);
 for(const row of fixture.db.prepare('select * from documents').all())
  await c.query('insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values($1,$2,$3,$4,$5)',[org,outlet,row.path,row.id,row.body]);
 fixture.close();
 await c.query('set role paanagam_pos_runtime');
 const pairing=randomUUID()+randomUUID();
 process.env.POS_DESKTOP_ISOLATED_ACCEPTANCE='1';
 process.env.POS_DESKTOP_ACCEPTANCE_DEVICE=device;
 process.env.POS_DESKTOP_PAIRING_DIGEST=digest(pairing);
 const app=express();
 const runtime={pool:{connect:async()=>({query:c.query.bind(c),release(){}})},authorize:async({authorization})=>
  authorization==='Bearer fixture'?a:authorization==='Bearer staff'?{...a,role:'CASHIER',aal:'aal1'}:{ok:false}};
 mountDesktop(app,runtime,express);
 const server=app.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 try{
  const post=(op,identity='fixture',code=pairing,mode='acceptance')=>fetch('http://127.0.0.1:'+server.address().port+'/api/candidate/desktop',{
   method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+identity,'X-Terminal':code},
   body:JSON.stringify({op,mode,device,cursor:'0'})});
  assert.equal((await post('pull')).status,403);
  assert.equal((await post('enroll','staff')).status,403);
  assert.equal((await post('enroll','fixture','wrong')).status,403);
  assert.equal((await post('enroll','fixture',pairing,'commercial')).status,403);
  assert.equal((await post('enroll')).status,200);
  assert.equal((await (await post('session')).json()).device,device);
  assert.equal((await post('pull','unknown')).status,403);
  assert.equal((await post('pull')).status,200);
 }finally{server.close()}
 const send=req=>exchange(c,a,req,device,clock);
 await assert.rejects(send({op:'pull',device:randomUUID(),cursor:'0'}));
 assert.equal(await t.sync(send),'pulled');
 const shiftId=randomUUID();
 await t.run(a,{op:'open',input:{requestId:shiftId,cash:0,petty:0}},clock);
 const state=await t.run(a,{op:'state'},clock);
 const input={txId:randomUUID(),shiftId,orderType:'DINE_IN',lines:[{productId:'p',qty:1,modifierIds:[]}],payments:[{method:'CASH',amountPaise:1000}],discountPercent:0};
 input.receiptContact={phone:'+919876543210',consent:true};
 input.expectedQuoteFingerprint=checkoutQuoteFingerprint(input,state.products,state.revision);
 await t.run(a,{op:'checkout',input},clock);
 const first={op:'push',event:JSON.parse(t.head().event)};
 const ack=await send(first);
 assert.deepEqual(await send(first),ack);
 await assert.rejects(send({...first,event:{...first.event,hash:'conflicting'}}));
 assert.equal(await t.sync(send),'acknowledged');
 const sale=JSON.parse(t.head().event);
 await assert.rejects(send({op:'push',event:{...sale,hash:'invalid'}}));
 assert.equal(await t.sync(send),'acknowledged');
 assert.equal(await t.sync(send),'pulled');
 assert.equal((await send({op:'pull',device,cursor:t.get('cursor')})).rows.length,0);
 const docs=async p=>(await c.query('select body from pos.checkout_candidate_documents where collection_path=$1',[root+'/'+p])).rows;
 assert.equal((await docs('sales')).length,1);
 assert.equal((await docs('lots'))[0].body.remainingQty,90);
 assert.equal((await docs('sales'))[0].body.totalPaise,1000);
 assert.equal((await docs('receiptOutbox'))[0].body.status,'QUEUED');
 assert.equal((await c.query('select count(*) n from pos.desktop_delivery')).rows[0].n,'1');
 assert.equal(await deliverOne(c,{analytics:async()=>false}),'pending');
 assert.equal(await deliverOne(c,{}),'empty');
 await c.query('reset role');
 await c.query("update pos.checkout_candidate_documents set body=jsonb_set(body,'{pricePaise}','1200') where collection_path='products' and document_id='p'");
 await c.query("insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values ($1,$2,'posProcurement',$2,$3)",[org,outlet,{purchaseOrders:[{id:'p1',status:'APPROVED'}]}]);
 await c.query('set role paanagam_pos_runtime');
 assert.equal(await t.sync(send),'pulled');
 assert.equal((await t.run(a,{op:'state'},clock)).products[0].pricePaise,1200);
 assert.equal(t.db.prepare("select json_extract(body,'$.purchaseOrders[0].status') val from documents where path='posProcurement'").get().val,'APPROVED');
 assert.equal((await docs('sales')).length,1);
 console.log('Disposable enrollment, authenticated pull, catalogue price, purchase, receipt queue and analytics retry verified. No external delivery.');
 console.log('Reconciled one ₹10 cash bill, 10 ml FIFO consumption, duplicate ack, failed replay rollback and cursor.');
}finally{t.close();c.release(true);await pool.end()}
