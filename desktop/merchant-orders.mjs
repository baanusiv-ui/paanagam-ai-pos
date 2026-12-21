import {check,digest,scope,uuid} from './protocol.mjs';

// Commands arrive over v0.2.4's existing terminal IPC. Keep the short-lived
// initiation token out of SQLite, logs, sale payloads and sync events.
export function merchantOrders({db,get,serial,head,transaction}){
 let transport;
 const active=new Set();
 const linked=()=>['commercial','acceptance'].includes(get('mode'));
 const bind=send=>{if(linked())transport=send};
 const fingerprint=input=>digest({...input,payments:input.payments.map(p=>p.method==='UPI'?{...p,reference:null}:p)});
 function valid(actor,now){
  scope(actor);
  check(linked()&&transport&&actor.device===get('device')&&actor.mode===get('mode')&&
   actor.userId===get('bound')&&actor.issued<=now&&now<actor.until&&now>=Number(get('last')||0),'Sign in again');
 }
 async function request(actor,command,now,reserve){
  valid(actor,now);
  const {input,op}=command,id=input?.txId,device=get('device');
  check(uuid(id)&&input.payments.filter(p=>p.method==='UPI').length===1&&!active.has(id));
  const cart=fingerprint(input);
  active.add(id);
  try{
   const existing=await serial(()=>transaction(()=>{
    const row=db.prepare('select * from merchant_orders where id=?').get(id);
    if(row)check(row.cart===cart&&row.staff===actor.userId);
    else{
     check(op==='paytmOrder'&&!head());
     reserve?.();
     db.prepare('insert into merchant_orders values(?,?,?,?)').run(id,cart,actor.userId,'RESERVED');
    }
    return row;
   }));
   if(existing&&(op==='paytmOrder'||['FAILED','PAID'].includes(existing.state)))
    return {orderId:id,duplicate:true,state:existing.state,verified:false};
   const result=await transport({op:op==='paytmOrder'?'paytmOrder':'verify',input,device});
   valid(actor,Date.now());
   check(result&&!result.conflict);
   if(op==='paytmOrder')check(result.orderId===id&&result.state==='PENDING'&&typeof result.txnToken==='string'&&result.txnToken);
   else check(['PENDING','FAILED','VERIFIED','DUPLICATE','REVIEW','UNKNOWN','PAID'].includes(result.state));
   await serial(()=>db.prepare("update merchant_orders set state=? where id=? and state<>'PAID'").run(result.state,id));
   if(op==='paytmOrder')return {orderId:id,state:'PENDING',txnToken:result.txnToken,mid:result.mid};
   const verified=result.state==='VERIFIED'&&result.verified===true&&/^\d{12}$/.test(result.reference);
   return {orderId:id,state:result.state,verified,reference:verified?result.reference:undefined};
  }finally{active.delete(id)}
 }
 function commit(actor,input){
  if(!linked())return;
  const row=db.prepare('select * from merchant_orders where id=?').get(input.txId);
  if(!row&&!input.payments.some(p=>p.method==='UPI'))return;
  check(row?.state==='VERIFIED'&&row.staff===actor.userId&&row.cart===fingerprint(input),'UPI requires an online verified transaction');
  db.prepare("update merchant_orders set state='PAID' where id=?").run(input.txId);
 }
 return {request,bind,linked,commit};
}
