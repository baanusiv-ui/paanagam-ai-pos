import PaytmChecksum from 'paytmchecksum';
import {uuid} from '../desktop/protocol.mjs';

const money=n=>String(BigInt(n)/100n)+'.'+String(BigInt(n)%100n).padStart(2,'0');
const valid=n=>Number.isSafeInteger(n)&&n>0;

// Sandbox transports are injected by tests. No sandbox network fallback.
function config(env,request){
 const sandbox=env.POS_PAYTM_ENV==='sandbox';
 if(sandbox&&!request)throw Error('Sandbox network disabled');
 if(!sandbox&&env.POS_PAYTM_ENV!=='production')throw Error('Select Paytm environment');
 const mid=sandbox?env.PAYTM_SANDBOX_MID:env.POS_PAYTM_MID;
 const key=sandbox?env.PAYTM_SANDBOX_MERCHANT_KEY:env.POS_PAYTM_MERCHANT_KEY;
 if(env.POS_PAYTM_STATUS_ENABLED!=='1'||!mid||!key||Buffer.byteLength(key)!==16)throw Error('Paytm disabled');
 return {mid,key,sandbox,request:request??fetch};
}
async function post(cfg,path,body){
 const signature=await PaytmChecksum.generateSignature(JSON.stringify(body),cfg.key);
 const host=cfg.sandbox?'securestage.paytmpayments.com':'securegw.paytmpayments.in';
 const response=await cfg.request('https://'+host+path,{
  method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',
  signal:AbortSignal.timeout(5000),body:JSON.stringify({body,head:{signature}})
 });
 if(!response.ok)throw Error('Paytm unavailable');
 const {body:b,head}=await response.json();
 if(!b||typeof head?.signature!=='string'||!PaytmChecksum.verifySignature(JSON.stringify(b),cfg.key,head.signature))
  throw Error('Unverified Paytm response');
 return b;
}
export async function initiatePaytm(input,env=process.env,request){
 const cfg=config(env,request),{mid,sandbox}=cfg;
 const orderId=input.txId,amount=input.payments.find(p=>p.method==='UPI')?.amountPaise;
 if(env.POS_PAYTM_ORDERS_ENABLED!=='1'||!uuid(orderId)||!valid(amount))throw Error('Invalid Paytm order');
 const body={requestType:'Payment',mid,orderId,websiteName:sandbox?'WEBSTAGING':'DEFAULT',
  txnAmount:{value:money(amount),currency:'INR'},userInfo:{custId:orderId.replaceAll('-','')},
  enablePaymentMode:[{mode:'UPI'}]};
 const b=await post(cfg,'/theia/api/v1/initiateTransaction?'+new URLSearchParams({mid,orderId}),body);
 if(b.resultInfo?.resultStatus!=='S'||!['0000','0002'].includes(b.resultInfo.resultCode)||
    typeof b.txnToken!=='string'||!b.txnToken.trim()||b.orderId!==undefined&&b.orderId!==orderId)
  throw Error('Order needs reconciliation');
 return {orderId,txnToken:b.txnToken,state:'PENDING'};
}
export async function paytmStatus(input,env=process.env,request){
 const orderId=input?.txId,p=input?.payments?.find(x=>x.method==='UPI');
 if(env.POS_PAYTM_STATUS_ENABLED!=='1'||!uuid(orderId)||!valid(p?.amountPaise))return null;
 const cfg=config(env,request);
 const b=await post(cfg,'/v3/order/status',{mid:cfg.mid,orderId});
 if(b.mid!==cfg.mid||b.orderId!==orderId)return null;
 if(['PENDING','NO_RECORD_FOUND'].includes(b.resultInfo?.resultStatus))return {state:'PENDING'};
 if(b.resultInfo?.resultStatus==='TXN_FAILURE')return {state:'FAILED'};
 if(b.resultInfo?.resultStatus!=='TXN_SUCCESS'||b.resultInfo.resultCode!=='01'||b.paymentMode!=='UPI'||
    typeof b.bankTxnId!=='string'||!/^\d{12}$/.test(b.bankTxnId)||p.reference&&b.bankTxnId!==p.reference||
    typeof b.txnId!=='string'||!/^\d{1,64}$/.test(b.txnId)||b.txnAmount!==money(p.amountPaise)||
    (b.currency!==undefined&&b.currency!=='INR')||
    (b.refundAmt!==undefined&&!/^0(?:\.0{1,2})?$/.test(b.refundAmt)))return null;
 return {orderId,txn:b.txnId,reference:b.bankTxnId,amount:p.amountPaise};
}
