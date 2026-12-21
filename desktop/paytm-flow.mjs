// A provider window is never evidence of settlement. Re-query the signed
// merchant order before checkout, including after a crash or network timeout.
export function paymentFlow({get,set,run,seal,unseal,show}){
 const key='pending-paytm';
 let busy=false;
 function pending(){return Boolean(get(key))}
 async function handle(actor,command){
  if(busy)throw Error('Payment in progress');
  busy=true;
  try{
   if(command.op==='beginPayment'){
    const input=command.input;
    if(pending()||!input?.txId||!input.payments?.some(p=>p.method==='UPI'&&!p.reference))throw Error('Check payment');
    const draft=seal(JSON.stringify({staff:actor.userId,input}));
    const created=await run(actor,{op:'paytmOrder',input},()=>set(key,draft));
    if(!created.duplicate)await show(created);
    return {state:'PENDING'};
   }
   if(command.op!=='resumePayment'||!pending())throw Error('No pending order');
   const {staff,input}=JSON.parse(unseal(get(key)));
   if(staff!==actor.userId)throw Error('Original operator required');
   const proof=await run(actor,{op:'paytmStatus',input});
   if(proof.state==='PAID')return {state:'RECORDED',txId:input.txId};
   if(proof.state==='FAILED'){
    set(key,'');
    return {state:'FAILED',txId:input.txId};
   }
   if(proof.state!=='VERIFIED'||proof.verified!==true||!/^\d{12}$/.test(proof.reference))return {state:'PENDING'};
   input.payments.find(p=>p.method==='UPI').reference=proof.reference;
   const bill=await run(actor,{op:'checkout',input});
   if(bill?.sale?.id!==input.txId||!bill.sale.billNumber)throw Error('Check bill');
   return {state:'PAID',bill,txId:input.txId};
  }finally{busy=false}
 }
 return {pending,handle};
}

export function hostedRequest({mid,orderId,txnToken}){
 if(!/^[a-zA-Z0-9]{8,32}$/.test(mid||'')||!/^[-a-f0-9]{36}$/i.test(orderId)||!txnToken)throw Error('Invalid checkout');
 const endpoint=new URL('https://securegw.paytmpayments.in/theia/api/v1/showPaymentPage');
 endpoint.search=new URLSearchParams({mid,orderId}).toString();
 return {url:endpoint.href,body:new URLSearchParams({mid,orderId,txnToken}).toString()};
}
