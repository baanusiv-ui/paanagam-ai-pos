import {check,digest,execute,uuid} from '../desktop/protocol.mjs';
import {randomUUID} from 'node:crypto';
export const lookup=Symbol('Paytm request required');
export async function order(c,key,a,input,op,now,reply){
 const id=input?.txId,p=input?.payments?.find(x=>x.method==='UPI');
 if(!uuid(id)||!p||!Number.isSafeInteger(p.amountPaise)||p.amountPaise<=0){
  check(op==='verify');return {verified:false};
 }
 const ids=[key[0],key[1],id];
 const cart=digest({...input,payments:input.payments.map(x=>x.method==='UPI'?{...x,reference:null}:x)});
 const row=(await c.query('select * from pos.desktop_orders where organization_id=$1 and outlet_id=$2 and order_id=$3 for update',ids)).rows[0];
 if(!row){
  if(op==='verify')return {verified:false,state:'UNKNOWN'};
  check(op==='paytmOrder'&&reply===undefined);
  // Run authoritative pricing, role, GST, FIFO and shift checks. Discard
  // every checkout write before reserving the immutable order identity.
  await c.query('savepoint quote');
  const probe=structuredClone(input);
  probe.payments.find(x=>x.method==='UPI').reference='000000000000';
  const result=await execute(c,a,{command:{op:'checkout',input:probe},eventId:randomUUID(),
   actor:a.userId,role:a.role,at:new Date(now).toISOString()},async()=>true);
  check(result.changes.length&&!result.result.deduplicated);
  await c.query('rollback to quote');
  await c.query('insert into pos.desktop_orders(organization_id,outlet_id,order_id,device,staff,amount,cart) values($1,$2,$3,$4,$5,$6,$7)',
   [...ids,key[2],a.userId,p.amountPaise,cart]);
  return lookup;
 }
 check(row.device===key[2]&&row.staff===a.userId&&row.cart===cart);
 const state=row.state;
 const update=next=>c.query('update pos.desktop_orders set state=$4 where organization_id=$1 and outlet_id=$2 and order_id=$3',[...ids,next]);
 if(op==='paytmOrder'){
  if(!reply||state!=='RESERVED')return {orderId:id,state,duplicate:true};
  check(reply.orderId===id&&reply.txnToken);
  await update('PENDING');return reply;
 }
 if(['PAID','FAILED'].includes(state)){
  check(op==='verify');return {verified:false,state,duplicate:state==='PAID'};
 }
 if(reply===undefined)return lookup;
 if(reply?.state==='PENDING'||reply?.state==='FAILED'){
  if(state!=='VERIFIED')await update(reply.state);
  return {verified:false,state:state==='VERIFIED'?'REVIEW':reply.state};
 }
 if(!reply||reply.orderId!==id||reply.amount!==p.amountPaise||p.reference&&reply.reference!==p.reference)
  return {verified:false,state:'REVIEW'};
 const used=await c.query('select 1 from pos.desktop_ack where organization_id=$1 and outlet_id=$2 and (order_id=$3 or bank_ref=$4 or paytm_tx=$5) limit 1',[...ids,reply.reference,reply.txn]);
 if(used.rowCount)return {verified:false,state:'DUPLICATE'};
 if(state==='VERIFIED'&&(reply.txn!==row.provider_tx||reply.reference!==row.bank_reference))
  return {verified:false,state:'REVIEW'};
 const claimed=await c.query('select 1 from pos.desktop_orders where organization_id=$1 and outlet_id=$2 and order_id<>$3 and (bank_reference=$4 or provider_tx=$5)',[...ids,reply.reference,reply.txn]);
 if(claimed.rowCount)return {verified:false,state:'DUPLICATE'};
 await c.query('update pos.desktop_orders set state=$4,provider_tx=$5,bank_reference=$6 where organization_id=$1 and outlet_id=$2 and order_id=$3',
  [...ids,op==='push'?'PAID':'VERIFIED',reply.txn,reply.reference]);
 return {verified:true,state:'VERIFIED',reference:reply.reference};
}
