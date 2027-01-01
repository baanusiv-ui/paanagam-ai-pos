import {createHash} from 'node:crypto';
const path='posInventory/branch_valayapatty/';
const ref=x=>typeof x==='string'&&/^\d{12}$/.test(x);
const money=x=>Number.isSafeInteger(x)&&x>0&&x<=100000000;
const stamp=x=>Number.isSafeInteger(x)&&x>0&&x<=Date.now()+60000;
const hash=x=>createHash('sha256').update(x).digest('hex');
export function merchant(env=process.env){
 const id=env.POS_GPAY_MERCHANT_ID;
 return typeof id==='string'&&/^[A-Za-z0-9_-]{8,64}$/.test(id)?hash('paanagam:branch_valayapatty:'+id):'';
}
export const enabled=(env=process.env)=>!!merchant(env)&&env.POS_GPAY_RECONCILIATION_ENABLED==='1';
export const checkoutEnabled=(env=process.env)=>enabled(env)&&env.POS_GPAY_PHONE_UPI==='cashier-confirmed-v2';
export function validateUpi(input){
 const p=input?.payments?.[0];
 if(!checkoutEnabled()||input?.receiptContact!=null||!Array.isArray(input.payments)||input.payments.length!==1||
 p?.method!=='UPI'||!money(p.amountPaise)||(p.reference!==undefined&&!ref(p.reference)))throw Error('Invalid UPI tender');
}
export function pendingUpi(sale){
 const p=sale.paymentSplits[0];
 validateUpi({payments:sale.paymentSplits});
 if(sale.totalPaise!==p.amountPaise||sale.paymentMethod!=='UPI'||sale.branchId!=='branch_valayapatty')throw Error('UPI total changed');
 return {merchant:merchant(),bill:sale.id,shift:sale.shiftId,number:sale.billNumber,amount:sale.totalPaise,
  at:Date.parse(sale.createdAt),reference:p.reference??null,status:'PENDING_RECONCILIATION'};
}
const scope="organization_id='paanagam' and outlet_id='branch_valayapatty'";
const table='pos.checkout_candidate_documents';
async function transaction(runtime,fn){
 const c=await runtime.pool.connect();let bad=false;
 try{
  await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
  const result=await fn(c);
  await c.query('COMMIT');return result;
 }catch(e){try{await c.query('ROLLBACK')}catch{bad=true}throw e}
 finally{c.release(bad)}
}
async function one(c,kind,id){
 return (await c.query('select body from '+table+' where '+scope+' and collection_path=$1 and document_id=$2 for update',[path+kind,id])).rows[0]?.body;
}
async function add(c,kind,id,body){
 await c.query("insert into "+table+"(organization_id,outlet_id,collection_path,document_id,body) values ('paanagam','branch_valayapatty',$1,$2,$3::jsonb)",[path+kind,id,JSON.stringify(body)]);
}
const keyFor=r=>merchant()+'_'+r;
export async function ingest(runtime,device,event){
 const partial=event?.reference===undefined && event?.paymentAt===undefined && typeof event?.displayTime==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(event.displayTime);
 if(!enabled()||!/^phone_[0-9a-f-]{36}$/.test(device)||event?.op!=='gpayHint'||event.scope!==merchant()||
 event.source!=='com.google.android.apps.nbu.paisa.merchant'||!(partial||(ref(event.reference)&&event.displayTime===undefined))||!money(event.amount)||
 !stamp(event.receivedAt)||(event.paymentAt!=null&&(!stamp(event.paymentAt)||event.paymentAt>event.receivedAt))||
 Object.keys(event).some(k=>!['op','scope','source','reference','amount','displayTime','paymentAt','receivedAt'].includes(k)))throw Error('Invalid payment hint');
 const {reference=null,amount,receivedAt,paymentAt=null}=event;
 const id=partial?keyFor('notice_'+hash(JSON.stringify([device,receivedAt,amount,event.displayTime]))):keyFor(reference);
 return transaction(runtime,async c=>{
  const old=await one(c,'upiHints',id);
  if(partial){
   if(!old)await add(c,'upiHints',id,{merchant:merchant(),device,reference:null,amount,receivedAt,paymentAt:null,displayTime:event.displayTime,noticeId:id,recordedAt:Date.now()});
   return {accepted:true,review:true};
  }
  if(!old)await add(c,'upiHints',id,{merchant:merchant(),device,reference,amount,receivedAt,paymentAt,recordedAt:Date.now()});
  else if(old.amount!==amount||old.paymentAt!==paymentAt){
   await c.query("update "+table+" set body=body||$3::jsonb,updated_at=now() where "+scope+" and collection_path=$1 and document_id=$2",
   [path+'upiHints',id,JSON.stringify({conflict:true,conflicting:{amount,paymentAt,receivedAt,device}})]);
   return {accepted:true,review:true};
  }
  return {accepted:true};
 });
}
const near=(b,t)=>Number.isFinite(t)&&Math.abs(b.at-t)<=120000;
export function suggest(h,bills){
 if(!ref(h.reference))return {reason:'CHECK_MERCHANT_HISTORY'};
 if(h.conflict)return {reason:'REFERENCE_CONFLICT'};
 const scoped=bills.filter(b=>b.merchant===h.merchant);
 const exactMatches=scoped.filter(b=>b.reference===h.reference);
 if(exactMatches.length>1)return {reason:'AMBIGUOUS_REFERENCE'};
 const exact=exactMatches[0];
 if(exact){
  if(exact.amount!==h.amount||exact.review||exact.link||h.paymentAt!=null&&!near(exact,h.paymentAt))return {reason:'REFERENCE_MISMATCH'};
  return {bill:exact.bill,reason:'EXACT_REFERENCE'};
 }
 if(h.paymentAt==null)return {reason:'PAYMENT_TIME_UNKNOWN'};
 const possible=scoped.filter(b=>!b.reference&&!b.link&&!b.review&&b.amount===h.amount&&near(b,h.paymentAt));
 return possible.length===1?{bill:possible[0].bill,reason:'AMOUNT_AND_PAYMENT_TIME'}:{reason:possible.length?'AMBIGUOUS':'NO_MATCH'};
}
function validSale(b,s){
 return s?.id===b.bill&&s.branchId==='branch_valayapatty'&&s.shiftId===b.shift&&s.paymentStatus==='PAID'&&!s.sharedRefundSummary&&
  s.paymentMethod==='UPI'&&s.totalPaise===b.amount&&s.paymentSplits?.length===1&&s.paymentSplits[0].method==='UPI'&&
  s.paymentSplits[0].amountPaise===b.amount&&Date.parse(s.createdAt)===b.at;
}
export async function review(runtime,owner,input){
 if(!merchant())return {enabled:false,checkout:false,bills:[],hints:[]};
 return transaction(runtime,async c=>{
  if(input!=null){
   if(!enabled()||input.confirmed!==true||!ref(input.reference)||!money(input.amount)||!stamp(input.paymentAt)||
    input.paymentAt>Date.now()||typeof input.bill!=='string'||!/^[-a-f0-9]{36}$/.test(input.bill))throw Error('Invalid verification');
   const {bill,reference,amount,paymentAt}=input,id=keyFor(reference);
   const b=await one(c,'upiPending',bill),s=await one(c,'sales',bill),h=await one(c,'upiHints',id);
   const use=await one(c,'upiRefs',id),prior=await one(c,'upiLinks',bill);
   const collisions=await c.query('select document_id from '+table+' where '+scope+' and collection_path=$1 and document_id<>$2 and body->>\'merchant\'=$3 and body->>\'reference\'=$4 limit 1',[path+'upiPending',bill,merchant(),reference]);
   if(collisions.rows.length)throw Error('Duplicate payment reference requires review');
   if(!b||b.merchant!==merchant()||!validSale(b,s)||amount!==b.amount||!near(b,paymentAt)||
    (b.reference&&b.reference!==reference)||(use&&use.bill!==bill)||h?.conflict||
    (h&&(h.amount!==amount||h.paymentAt!=null&&h.paymentAt!==paymentAt)))throw Error('Evidence mismatch');
   if(prior){
    if(prior.reference!==reference||prior.paymentAt!==paymentAt)throw Error('Already linked');
    return {verified:true};
   }
   if(!use)await add(c,'upiRefs',id,{bill});
   await add(c,'upiLinks',bill,{bill,reference,amount,paymentAt,merchant:b.merchant,shift:b.shift,reviewer:owner.userId,
     source:'OWNER_CHECKED_MERCHANT_HISTORY',verifiedAt:Date.now()});
   return {verified:true};
  }
  const list=async kind=>(await c.query('select body from '+table+" where "+scope+" and collection_path=$1 and body->>'merchant'=$2",[path+kind,merchant()])).rows.map(x=>x.body);
  const bills=await list('upiPending'),links=await list('upiLinks'),hints=await list('upiHints');
  const sales=new Map((await c.query('select document_id,body from '+table+' where '+scope+' and collection_path=$1 and document_id=any($2::text[])',[path+'sales',bills.map(b=>b.bill)])).rows.map(r=>[r.document_id,r.body]));
  for(const b of bills){
   b.review=!validSale(b,sales.get(b.bill));b.link=links.find(l=>l.bill===b.bill);
   if(b.link&&hints.some(h=>h.reference===b.link.reference&&(h.conflict||h.amount!==b.amount||h.paymentAt!=null&&h.paymentAt!==b.link.paymentAt)))b.review=true;
  }
  const pending=hints.filter(h=>!links.some(l=>l.reference===h.reference)||h.conflict).map(h=>({noticeId:h.noticeId,displayTime:h.displayTime,reference:h.reference,amount:h.amount,receivedAt:h.receivedAt,paymentAt:h.paymentAt,...suggest(h,bills)}));
  for(const b of bills){
   const hits=pending.filter(h=>h.bill===b.bill);
   b.status=b.review?'REVIEW_REQUIRED':b.link?'RECONCILED':hits.length>1?'AMBIGUOUS':hits.length?'SUGGESTED_MATCH':
    pending.some(h=>h.reason==='AMBIGUOUS_REFERENCE'&&h.reference===b.reference||h.reason==='AMBIGUOUS'&&h.amount===b.amount&&near(b,h.paymentAt))?'AMBIGUOUS':Date.now()-b.at>86400000?'MISSING_ALERT':'PENDING_RECONCILIATION';
   if(hits.length===1)b.suggested=hits[0].reference;
  }
  return {enabled:enabled(),checkout:checkoutEnabled(),bills:bills.sort((a,b)=>b.at-a.at),hints:pending};
 });
}
