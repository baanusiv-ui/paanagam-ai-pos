import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {paymentFlow,hostedRequest} from './paytm-flow.mjs';

test('Paytm hosted request uses HTTPS POST data and no token in URL',()=>{
 const orderId=randomUUID(),txnToken='test&form=value';
 const {url,body}=hostedRequest({orderId,txnToken,mid:'TESTMERCHANT'});
 assert.equal(new URL(url).origin,'https://securegw.paytmpayments.in');
 assert.equal(new URL(url).searchParams.has('txnToken'),false);
 assert.equal(new URLSearchParams(body).get('txnToken'),txnToken);
 assert.throws(()=>hostedRequest({orderId,txnToken}));
});

for(const split of [false,true])test('Restart resumes original '+(split?'split':'UPI')+' without another charge',async()=>{
 let draft='',created=0,sales=0,proof={state:'PENDING'};
 const actor={userId:'operator'},input={txId:randomUUID(),payments:[{method:'UPI',amountPaise:600}]};
 if(split)input.payments.push({method:'CASH',amountPaise:400});
 const start={op:'beginPayment',input},resume={op:'resumePayment'};
 const create=()=>paymentFlow({
  get:()=>draft,set:(_,v)=>draft=v,seal:v=>v,unseal:v=>v,
  show:async()=>{throw Error('Connection dropped')},
  async run(a,cmd,reserve){
   assert.equal(a,actor);
   if(cmd.op==='paytmOrder'){reserve();created++;return {txnToken:'fixture-only'}}
   if(cmd.op==='paytmStatus'){assert.deepEqual(cmd.input,input);return proof}
   assert.equal(cmd.op,'checkout');
   assert.equal(cmd.input.payments[0].reference,'123456789012');
   sales++;
   return {sale:{id:input.txId,billNumber:'test'}};
  }
 });
 await assert.rejects(create().handle(actor,start),/dropped/);
 assert.ok(!draft.includes('fixture-only'));
 const reopened=create();
 await assert.rejects(reopened.handle(actor,start));
 await assert.rejects(reopened.handle({userId:'other'},resume));
 for(const state of ['PENDING','DUPLICATE','UNKNOWN','REVIEW','VERIFIED']){
  proof={state,verified:false};
  assert.equal((await reopened.handle(actor,resume)).state,'PENDING');
 }
 assert.equal(sales,0);
 proof={state:'VERIFIED',verified:true,reference:'123456789012'};
 assert.equal((await reopened.handle(actor,resume)).state,'PAID');
 proof={state:'PAID'};
 assert.equal((await reopened.handle(actor,resume)).state,'RECORDED');
 assert.equal(created,1);
 assert.equal(sales,1);
});
