import {dispatchNextReceipt} from '../src/services/expressReceipts.ts';
import {createExchangeCiPool} from '../supabase-runtime/exchange-ci-pool.mjs';
import express from 'express';
import {deliverOne} from '../supabase-runtime/desktop-delivery.mjs';
import {exchange,mountDesktop} from '../supabase-runtime/desktop-sync.mjs';
import {terminal} from './database.mjs';
import {sample,demoActor} from './sample.mjs';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {checkoutQuoteFingerprint} from '../src/engines/checkoutQuote.ts';
import {org,outlet,root,digest} from './protocol.mjs';
process.env.POS_EXPRESS_CANDIDATE=process.env.PAANAGAM_SUPABASE_CANDIDATE='1';
const pool=createExchangeCiPool(),c=await pool.connect();
const t=terminal(':memory:'),clock=Date.parse('2026-12-22T00:00:00Z'),a=demoActor(clock),device=t.get('device');
try{
 assert.equal((await c.query('select current_database() db')).rows[0].db,'paanagam_exchange_ci');
 await c.query('truncate pos.checkout_candidate_documents');

 const fixture=terminal(':memory:');await sample(fixture);
 for(const row of fixture.db.prepare('select * from documents').all())
  await c.query('insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values($1,$2,$3,$4,$5)',[org,outlet,row.path,row.id,row.body]);
 fixture.close();
 await c.query(readFileSync('supabase-runtime/migrations/20261219_desktop_ledger_v1.sql','utf8'));
 await c.query('set role paanagam_pos_runtime');
 const pairing=randomUUID()+randomUUID();
 process.env.POS_DESKTOP_ISOLATED_ACCEPTANCE='1';
 process.env.POS_DESKTOP_ACCEPTANCE_DEVICE=device;
 process.env.POS_DESKTOP_PAIRING_DIGEST=digest(pairing);
 const app=express();
 const runtime={pool:{connect:async()=>({query:c.query.bind(c),release(){}})},authorize:async({authorization})=>
  authorization==='Bearer fixture'?a:authorization==='Bearer staff'?{...a,role:'CASHIER',aal:'aal1'}:{ok:false}};
 // Mount captures Date.now for HTTP sessions. Use the same rehearsal instant
 // as direct exchanges so the longest lease never depends on the CI wall clock.
 const httpClock=mock.method(Date,'now',()=>clock);
 try{mountDesktop(app,runtime,express);}finally{httpClock.mock.restore();}
 const server=app.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 try{
  const post=(op,identity='fixture',code=pairing,mode='acceptance')=>fetch('http://127.0.0.1:'+server.address().port+'/api/candidate/desktop',{
   method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+identity,'X-Terminal':code},
   body:JSON.stringify({op,mode,device,cursor:'0'})});
  assert.equal((await post('pull')).status,409);
  assert.equal((await post('enroll','staff')).status,403);
  assert.equal((await post('enroll','fixture','wrong')).status,403);
  assert.equal((await post('enroll','fixture',pairing,'commercial')).status,403);
  assert.equal((await post('enroll')).status,200);
  const session=await (await post('session')).json();
  assert.equal(session.device,device);
  assert.equal(session.issued,clock);
  assert.equal(session.until,clock+15*60000);
  const verifyLegacy=async extra=>fetch('http://127.0.0.1:'+server.address().port+'/api/candidate/desktop',{
   method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer fixture','X-Terminal':pairing},
   body:JSON.stringify({op:'verify',input:{payments:[]},mode:'acceptance',...extra})});
  assert.deepEqual(await (await verifyLegacy({})).json(),{verified:false});
  assert.equal((await verifyLegacy({device:randomUUID()})).status,403);
  assert.equal((await post('pull','unknown')).status,403);
  assert.equal((await post('pull')).status,200);
 }finally{server.close()}
 await assert.rejects(exchange(c,a,{op:'enroll',device},device,clock,'commercial',false));
 await assert.rejects(exchange(c,a,{op:'pull',device,cursor:'0'},device,clock+9*3600000));
 let settlement;
 const send=req=>exchange(c,a,req,device,clock,'acceptance',true,
  req.op==='verify'||req.event?.command?.input?.payments?.some(p=>p.method==='UPI')?settlement:undefined);
 await send({op:'session',device});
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
 await assert.rejects(exchange(c,a,first,device,clock+9*3600000),/Renew terminal grant/);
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
 // Keep the queued trial record intact and never call a provider.
 await c.query('begin');
 try{
  await c.query("update pos.checkout_candidate_documents set body=jsonb_set(body,'{createdAt}',to_jsonb('2026-12-17T00:00:00Z'::text)) where collection_path=$1",[root+'/sales']);
  let calls=0;
  const result=await dispatchNextReceipt({connect:async()=>({query:c.query.bind(c),release(){}})},
   {POS_WEB_COMMERCIAL_APPROVED:'1',POS_META_APP_SECRET:'fixture-secret',POS_META_VERIFY_TOKEN:'fixture-verify',POS_META_RECEIPTS_ENABLED:'1',POS_META_ACCESS_TOKEN:'fixture',POS_META_GRAPH_VERSION:'v22.0',POS_META_PHONE_ID:'1538899789298059',POS_META_WABA_ID:'1153607770460877'},
   async()=>{calls++;throw Error('Unexpected delivery')});
  assert.equal(result,'EMPTY');assert.equal(calls,0);
 }finally{await c.query('rollback')}
 assert.equal((await c.query('select count(*) n from pos.desktop_delivery')).rows[0].n,'1');
 let projectedDay;
 assert.equal(await deliverOne(c,{analytics:async day=>{projectedDay=day;return false}}),'pending');
 assert.equal(projectedDay,'2026-12-22');
 assert.equal(await deliverOne(c,{}),'empty');
 await c.query('reset role');
 await c.query("update pos.checkout_candidate_documents set body=jsonb_set(body,'{pricePaise}','1200') where collection_path='products' and document_id='p'");
 await c.query("insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values ($1,$2,'posProcurement',$2,$3)",[org,outlet,{purchaseOrders:[{id:'p1',status:'APPROVED'}]}]);
 await c.query('set role paanagam_pos_runtime');
 assert.equal(await t.sync(send),'pulled');
 assert.equal((await t.run(a,{op:'state'},clock)).products[0].pricePaise,1200);
 assert.equal(t.db.prepare("select json_extract(body,'$.purchaseOrders[0].status') val from documents where path='posProcurement'").get().val,'APPROVED');
 assert.equal((await docs('sales')).length,1);
 const upi={...input,txId:randomUUID(),payments:[{method:'UPI',amountPaise:1000,reference:'123456789012'}]};
 delete upi.receiptContact;
 const state2=await t.run(a,{op:'state'},clock);
 upi.payments[0].amountPaise=1200;
 upi.expectedQuoteFingerprint=checkoutQuoteFingerprint(upi,state2.products,state2.revision);
 const verify=async input=>(await send({op:'verify',input,device})).verified;
 assert.equal(await verify(upi),false);
 const reserve={op:'paytmOrder',device,input:upi};
 const pay=(req,result)=>exchange(c,a,req,device,clock,'acceptance',true,result);
 await assert.rejects(send({...reserve,input:{...upi,payments:[{method:'UPI',amountPaise:1}]}}));
 assert.equal(typeof await send(reserve),'symbol');
 assert.equal((await send(reserve)).duplicate,true);
 await assert.rejects(send({...reserve,input:{...upi,discountPercent:1}}));
 await pay(reserve,{orderId:upi.txId,state:'PENDING',txnToken:'fixture'});
 const probe={op:'verify',device,input:upi};
 assert.equal((await pay(probe,{state:'PENDING'})).verified,false);
 const failed={...upi,txId:randomUUID()};
 await send({...reserve,input:failed});
 assert.equal((await pay({...probe,input:failed},{state:'FAILED'})).verified,false);
 assert.equal((await send({...reserve,input:failed})).state,'FAILED');
 assert.equal((await docs('sales')).length,1);
 assert.equal((await docs('lots'))[0].body.remainingQty,90);
 settlement={txn:'1234567',orderId:upi.txId,amount:1200,reference:'123456789012'};
 assert.equal(await verify({...upi,txId:randomUUID()}),false);
 const paid=await t.run(a,{op:'checkout',input:upi},clock,verify);
 assert.equal(paid.sale.taxPaise,0);
 const pushUpi={op:'push',event:JSON.parse(t.head().event)};
 await assert.rejects(pay(pushUpi,{...settlement,txn:'987654'}));
 const ackUpi=await send(pushUpi);
 assert.deepEqual(await send(pushUpi),ackUpi);
 await assert.rejects(send({...pushUpi,event:{...pushUpi.event,eventId:randomUUID()}}));
 assert.equal(await t.sync(send),'acknowledged');
 assert.equal(await verify(upi),false);
 assert.equal((await send(reserve)).state,'PAID');
 const duplicate={...upi,txId:randomUUID()};
 await send({...reserve,input:duplicate});
 assert.equal((await pay({...probe,input:duplicate},{...settlement,orderId:duplicate.txId})).state,'DUPLICATE');
 console.log('Paytm rehearsal: stale amount, changed cart, pending, failed, changed provider transaction, replay and duplicate bank proof checked.');
 assert.equal((await c.query('select order_id from pos.desktop_ack where paytm_tx is not null')).rows[0].order_id,upi.txId);
 assert.equal((await docs('sales')).length,2);
 assert.equal((await docs('lots'))[0].body.remainingQty,80);
 await t.run(a,{op:'close',shiftId,input:{billCount:2,refundCount:0,countedPettyCashPaise:0,denominations:{500:0,200:0,100:0,50:0,20:0,10:1,coinsPaise:0}}},clock);
 assert.equal(await t.sync(send),'acknowledged');
 const status=await send({op:'status',device});
 assert.equal(status.last.count,4);
 assert.equal(Date.parse(status.offlineUntil),clock+15*60000);
 const replacement=randomUUID();
 const request={op:'replace',device:replacement,previous:device,evidence:'fixture-close',queueReconciled:true,previousRetired:true};
 const transfer=at=>exchange(c,a,request,replacement,at);
 await assert.rejects(transfer(clock));
 await assert.rejects(exchange(c,{...a,role:'CASHIER',aal:'aal1'},{op:'revoke',device,evidence:'test-denied'},device,clock));
 await send({op:'revoke',device,evidence:'fixture-return'});
 await assert.rejects(send({op:'pull',device,cursor:'0'}));
 await assert.rejects(transfer(clock));
 await assert.rejects(transfer(Date.parse(status.offlineUntil)+59999));
 assert.equal((await transfer(clock+9*3600000)).enrolled,true);
 await assert.rejects(send({op:'session',device}));
 await assert.rejects(exchange(c,a,{op:'session',device:replacement},replacement,clock+9*3600000,'acceptance',false));
 console.log('Synthetic UPI matched exact reference, amount and transaction. Zero GST, blind close, four acknowledgements, revocation and delayed PC handover passed.');
 console.log('Disposable enrollment, authenticated pull, catalogue price, purchase, receipt queue and analytics retry verified. No external delivery.');
 console.log('Reconciled one ₹10 cash bill, 10 ml FIFO consumption, duplicate ack, failed replay rollback and cursor.');
}finally{t.close();c.release(true);await pool.end()}
