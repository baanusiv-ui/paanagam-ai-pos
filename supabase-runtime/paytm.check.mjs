import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes,randomUUID} from 'node:crypto';
import PaytmChecksum from 'paytmchecksum';
import {paytmStatus,initiatePaytm} from './paytm.mjs';

test('Paytm signed merchant order requires exact UPI settlement and no refund',async()=>{
 const key=randomBytes(8).toString('hex'),mid='fixture',orderId=randomUUID();
 const env={POS_PAYTM_ENV:'sandbox',PAYTM_SANDBOX_MID:mid,PAYTM_SANDBOX_MERCHANT_KEY:key,POS_PAYTM_ORDERS_ENABLED:'1',POS_PAYTM_STATUS_ENABLED:'1'};
 const input={txId:orderId,payments:[{method:'UPI',amountPaise:1201,reference:'123456789012'}]};
 const payment={mid,orderId,txnId:'123456789',txnAmount:'12.01',bankTxnId:'123456789012',
  paymentMode:'UPI',refundAmt:'0.00',resultInfo:{resultStatus:'TXN_SUCCESS',resultCode:'01'}};
 const call=(patch={},tamper=false)=>paytmStatus(input,env,async(url,options)=>{
  assert.equal(options.redirect,'error');
  assert.equal(new URL(url).pathname,'/v3/order/status');
  const req=JSON.parse(options.body);
  assert.deepEqual(req.body,{mid,orderId});
  assert.ok(PaytmChecksum.verifySignature(JSON.stringify(req.body),key,req.head.signature));
  const body={...payment,...patch};
  const signature=await PaytmChecksum.generateSignature(JSON.stringify(body),key);
  if(tamper)body.txnAmount='12.02';
  return Response.json({body,head:{signature}});
 });
 assert.deepEqual(await call(),{orderId,txn:payment.txnId,amount:1201,reference:payment.bankTxnId});
 for(const patch of [{txnAmount:'12.00'},{orderId:randomUUID()},{mid:'other'},{bankTxnId:'123456789013'},
 {paymentMode:'PPI'},{refundAmt:'0.01'},{currency:'USD'}])
  assert.equal(await call(patch),null);
 await assert.rejects(call({},true),/Unverified/);
 for(const [resultStatus,state] of [['PENDING','PENDING'],['NO_RECORD_FOUND','PENDING'],['TXN_FAILURE','FAILED']])
  assert.deepEqual(await call({resultInfo:{resultStatus}}),{state});
 await assert.rejects(initiatePaytm(input,env),/network disabled/);
 for(const resultCode of ['0000','0002','9999']){
  const create=initiatePaytm(input,env,async(url,options)=>{
   const u=new URL(url);
   assert.equal(u.hostname,'securestage.paytmpayments.com');
   assert.equal(u.searchParams.get('orderId'),orderId);
   const req=JSON.parse(options.body);
   assert.ok(PaytmChecksum.verifySignature(JSON.stringify(req.body),key,req.head.signature));
   assert.deepEqual(req.body.txnAmount,{value:'12.01',currency:'INR'});
   assert.equal(req.body.websiteName,'WEBSTAGING');
   assert.deepEqual(req.body.enablePaymentMode,[{mode:'UPI'}]);
   const body={resultInfo:{resultStatus:'S',resultCode},txnToken:'fixture-token'};
   return Response.json({body,head:{signature:await PaytmChecksum.generateSignature(JSON.stringify(body),key)}});
  });
  if(resultCode==='9999')await assert.rejects(create,/reconciliation/);
  else assert.deepEqual(await create,{orderId,state:'PENDING',txnToken:'fixture-token'});
 }
 assert.equal(await paytmStatus(input,{},()=>assert.fail()),null);
});
