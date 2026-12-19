import {createExchangeCiPool} from '../supabase-runtime/exchange-ci-pool.mjs';
import {exchange} from '../supabase-runtime/desktop-sync.mjs';
import {terminal} from './database.mjs';
import {sample,demoActor} from './sample.mjs';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {checkoutQuoteFingerprint} from '../src/engines/checkoutQuote.ts';
import {org,outlet,root} from './protocol.mjs';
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
 const send=req=>exchange(c,a,req,device,clock);
 await assert.rejects(send({op:'pull',device:randomUUID(),cursor:'0'}));
 assert.equal(await t.sync(send),'pulled');
 const shiftId=randomUUID();
 await t.run(a,{op:'open',input:{requestId:shiftId,cash:0,petty:0}},clock);
 const state=await t.run(a,{op:'state'},clock);
 const input={txId:randomUUID(),shiftId,orderType:'DINE_IN',lines:[{productId:'p',qty:1,modifierIds:[]}],payments:[{method:'CASH',amountPaise:1000}],discountPercent:0};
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
 console.log('Reconciled one ₹10 cash bill, 10 ml FIFO consumption, duplicate ack, failed replay rollback and cursor.');
}finally{t.close();c.release(true);await pool.end()}

