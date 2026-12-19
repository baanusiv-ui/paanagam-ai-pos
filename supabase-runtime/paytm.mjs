import PaytmChecksum from 'paytmchecksum';
import {uuid} from '../desktop/protocol.mjs';

// Only merchant orders created with the POS transaction UUID. Never trust a
// customer screenshot, client-supplied payment status or static QR reference.
export async function paytmStatus(input,env=process.env,request=fetch){
 const mid=env.POS_PAYTM_MID,key=env.POS_PAYTM_MERCHANT_KEY;
 const orderId=input?.txId,p=input?.payments?.find(x=>x.method==='UPI');
 if(env.POS_PAYTM_STATUS_ENABLED!=='1'||!mid||!key||Buffer.byteLength(key)!==16||
    !uuid(orderId)||typeof p?.reference!=='string'||!/^\d{12}$/.test(p.reference)||
    !Number.isSafeInteger(p.amountPaise)||p.amountPaise<=0)return null;
 const body={mid,orderId};
 const signature=await PaytmChecksum.generateSignature(JSON.stringify(body),key);
 const response=await request('https://securegw.paytmpayments.in/v3/order/status',{
  method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',
  signal:AbortSignal.timeout(5000),body:JSON.stringify({body,head:{signature}})
 });
 if(!response.ok)throw Error('Paytm status unavailable');
 const {body:b,head}=await response.json();
 if(!b||typeof head?.signature!=='string'||!PaytmChecksum.verifySignature(JSON.stringify(b),key,head.signature))
  throw Error('Unverified Paytm status');
 if(['PENDING','NO_RECORD_FOUND'].includes(b.resultInfo?.resultStatus))throw Error('Unsettled Paytm status');
 const paise=BigInt(p.amountPaise);
 if(b.resultInfo?.resultStatus!=='TXN_SUCCESS'||b.resultInfo.resultCode!=='01'||
    b.mid!==mid||b.orderId!==orderId||b.paymentMode!=='UPI'||b.bankTxnId!==p.reference||
    typeof b.txnId!=='string'||!/^\d{1,64}$/.test(b.txnId)||
    b.txnAmount!==String(paise/100n)+'.'+String(paise%100n).padStart(2,'0')||
    (b.currency!==undefined&&b.currency!=='INR')||
    (b.refundAmt!==undefined&&!/^0(?:\.0{1,2})?$/.test(b.refundAmt)))return null;
 return {orderId,txn:b.txnId,reference:p.reference,amount:p.amountPaise};
}
