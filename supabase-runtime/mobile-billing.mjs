import {checkoutEnabled,ingest,enabled,merchant} from './gpay-delayed.mjs';
import {cashierCommand} from '../src/services/expressCandidate.ts';
import {checkoutQuoteFingerprint} from '../src/engines/checkoutQuote.ts';
import {cashReleaseRequested} from './inventory-release.mjs';
const id=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const amount=x=>Number.isSafeInteger(x)&&x>=0&&x<=100000000;
export function phoneOrder(a,state){
 if(!id(a.tx)||!state.activeShift?.id||a.shift!==state.activeShift.id||!state.revision||!Array.isArray(a.lines)||!a.lines.length||a.lines.length>24)throw Error('Order changed');
 let total=0;
 const seen=new Set();
 const lines=a.lines.map(l=>{
  const item=state.products.find(p=>p.id===l.id&&p.available);
  if(!item||seen.has(l.id)||!Number.isInteger(l.qty)||l.qty<1||l.qty>99||item.pricePaise!==l.price||!amount(l.price)||!l.price)throw Error('Order changed');
  seen.add(l.id);total+=l.qty*l.price;
  return {productId:l.id,qty:l.qty,modifierIds:[]};
 });
 if(!amount(total)||total!==a.total)throw Error('Order changed');
 const upi=a.op==='upi';
 if(upi&&(a.scope!==merchant()||!checkoutEnabled()||a.confirmed!==true||(a.reference!=null&&!/^\d{12}$/.test(a.reference))))throw Error('UPI unavailable');
 const input={txId:a.tx,shiftId:a.shift,orderType:'TAKEAWAY',lines,discountPercent:0,payments:[{method:upi?'UPI':'CASH',amountPaise:total,...(upi&&a.reference?{reference:a.reference}:{})}]};
 return {...input,expectedQuoteFingerprint:checkoutQuoteFingerprint(input,state.products,state.revision)};
}
// Compare against the immutable receipt, not today's catalogue or an amount-only match.
export function matchesOriginalTender(a,sale){
 const method=a.op==='upi'?'UPI':'CASH';
 if(method==='UPI'&&(a.confirmed!==true||(a.reference!=null&&!/^\d{12}$/.test(a.reference))))return false;
 if(!sale||sale.id!==a.tx||sale.shiftId!==a.shift||sale.orderType!=='TAKEAWAY'||
    !amount(a.total)||a.total===0||sale.totalPaise!==a.total||sale.discountPaise!==0||sale.taxPaise!==0||
    !Array.isArray(sale.paymentSplits)||sale.paymentSplits.length!==1||
    sale.paymentSplits[0]?.method!==method||sale.paymentSplits[0]?.amountPaise!==a.total||
    (sale.paymentSplits[0]?.reference??null)!==(method==='UPI'?(a.reference??null):null)||
    !Array.isArray(a.lines)||!a.lines.length||a.lines.length>24||
    !Array.isArray(sale.items)||sale.items.length!==a.lines.length)return false;
 const seen=new Set();
 let total=0;
 for(const l of a.lines){
  if(!l||typeof l.id!=='string'||seen.has(l.id)||!Number.isInteger(l.qty)||l.qty<1||l.qty>99||!amount(l.price)||!l.price)return false;
  seen.add(l.id);
  const item=sale.items.find(x=>x?.productId===l.id);
  if(!item||item.qty!==l.qty||item.unitPricePaise!==l.price||item.modifierTotalPaise!==0||
     (item.sizeVariant!==undefined&&item.sizeVariant!=='REGULAR')||
     (item.modifierIds?.length??0)!==0||item.lineTotalPaise!==l.qty*l.price)return false;
  total+=l.qty*l.price;
 }
 return total===a.total;
}
export async function mobileBilling(runtime,key,raw){
 if(!runtime.cashRelease||!cashReleaseRequested(process.env))return {error:'Cash release is on hold.'};
 const uid=await runtime.phoneActor(key);
 if(typeof uid!=='string'||!/^phone_[a-f0-9-]{36}$/.test(uid))return {error:'Phone is not approved for billing.'};
 const actor={ok:true,role:'CASHIER',userId:uid,name:'Mobile cashier',organizationId:'paanagam',outletId:'branch_valayapatty',authenticationMethod:'approved_phone',aal:'phone'};
 const run=cmd=>cashierCommand(runtime.pool,actor,cmd,undefined,true);
 const a=JSON.parse(raw);
 if(a.op==='gpayHint')return ingest(runtime,uid,a);
 if(!['menu','open','close','cash','upi','check'].includes(a.op))return {error:'Action unavailable.'};
 if(['cash','upi','check'].includes(a.op)){
  if(!id(a.tx))return {error:'Invalid bill ID.'};
  const row=(await runtime.query("select body as sale from pos.checkout_candidate_documents where organization_id='paanagam' and outlet_id='branch_valayapatty' and collection_path='posInventory/branch_valayapatty/sales' and document_id=$1 and body->>'cashierUid'=$2 and body->>'shiftId'=$3",[a.tx,uid,a.shift])).rows[0];
  if(row){
   const sale=row.sale;
   if(!sale||typeof sale.billNumber!=='string'||!sale.billNumber||!amount(sale.totalPaise)||sale.totalPaise===0||
      (a.op!=='check'&&!matchesOriginalTender(a,sale)))return {error:'Bill ID conflict. Check the original bill before any new sale.'};
   return {bill:sale.billNumber,total:sale.totalPaise,...(sale.paymentMethod==='UPI'?{upi:true}:{})};
  }
  if(a.op==='check')return {missing:true};
 }
 try{
  if(a.op==='open'){
   if(!id(a.tx)||!amount(a.cash)||!amount(a.petty))return {error:'Check the drawer amounts.'};
   await run({op:'open',input:{requestId:a.tx,cash:a.cash,petty:a.petty}});
  }
  const state=await run({op:'state'});
  if(a.op==='close'){
   const keys=['500','200','100','50','20','10','coinsPaise'];
   if(!state.activeShift||state.activeShift.id!==a.shift||!amount(a.petty)||!keys.every(k=>amount(a.count?.[k])))return {error:'Check the shift and cash count.'};
   await run({op:'close',shiftId:a.shift,input:{denominations:Object.fromEntries(keys.map(k=>[k,a.count[k]])),countedPettyCashPaise:a.petty,billCount:state.sales.length,refundCount:state.sales.reduce((n,s)=>n+(s.sharedRefundSummary?.count??0),0)}});
   return {closed:true};
  }
  if(a.op==='cash'||a.op==='upi'){
   const input=phoneOrder(a,state);
   const {sale}=await run({op:'checkout',input});
   return {bill:sale.billNumber,total:sale.totalPaise,...(a.op==='upi'?{upi:true}:{})};
  }
  return {...(checkoutEnabled()?{upiReady:true}:{}),...(enabled()?{hintReady:true,gpayScope:merchant()}:{}),shift:state.activeShift?.id||'',items:state.products.filter(p=>p.available&&amount(p.pricePaise)&&p.pricePaise).map(p=>({id:p.id,name:p.name,price:p.pricePaise}))};
 }catch(e){
  if(e.message==='Foreign shift')return {error:'Another cashier has an open shift. Ask them to close it after counting cash.'};
  if(a.op==='cash'||a.op==='upi')return {error:'Bill unconfirmed. Check the original before any new sale.'};
  return {error:'Register unavailable. Check shift, stock and POS approval.'};
 }
}