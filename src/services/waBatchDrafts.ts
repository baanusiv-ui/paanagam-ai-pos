import {createHmac,createHash} from 'node:crypto';
import {googleSession} from '../../supabase-runtime/google-owner-authorization.mjs';

// Inbound staff text is evidence for a draft, never authority to consume stock.
const quantity = /^([1-9]\d{0,5}(?:\.\d{1,3})?|0\.\d{1,3})\s*(kg|g|l|ml|nos|pcs|pc)$/i;
const keyPattern = /^wa-batch-[a-f0-9]{32}$/;
const timePattern = /^(\d{2})\.(\d{2})\.(\d{2}|20\d{2})\s+([01]\d|2[0-3]):([0-5]\d)$/;
function istTime(text:string):string|null {
 const m=timePattern.exec(text); if(!m)return null;
 const [,d,mo,y,h,mi]=m;const year=y.length===2?'20'+y:y;
 const iso=`${year}-${mo}-${d}T${h}:${mi}:00+05:30`;
 const wall=Date.parse(`${year}-${mo}-${d}T${h}:${mi}:00Z`);
 if(!Number.isFinite(wall)||new Date(wall).toISOString().slice(0,16)!==`${year}-${mo}-${d}T${h}:${mi}`)return null;
 return new Date(iso).toISOString();
}
function amount(text:string){
 const m=quantity.exec(text); if(!m)return null;
 const v=Number(m[1]),u=m[2].toLowerCase();if(!Number.isFinite(v)||v<=0)return null;
 const unit=u==='kg'?'g':u==='l'?'ml':['pc','pcs'].includes(u)?'nos':u;
 const n=Number((v*(u==='kg'||u==='l'?1000:1)).toFixed(3));
 if(n>1000000||unit==='nos'&&!Number.isInteger(n))return null;
 return {value:n,unit};
}
export function parseWaBatchDraft(message:unknown,receivedAt:string,key:string){
 if(typeof message!=='string'||message.length>350||/[\x00-\x1f\x7f]/.test(message)||!keyPattern.test(key))return null;
 const fields=message.normalize('NFC').split('/').map(x=>x.trim());
 if(fields.length!==6||! /^(batch|production|உற்பத்தி)$/iu.test(fields[0])||fields[1].length<2||fields[1].length>80)return null;
 const planned=amount(fields[2]),actual=amount(fields[3]),preparedAt=istTime(fields[4]),expiresAt=istTime(fields[5]),received=Date.parse(receivedAt);
 if(!planned||!actual||planned.unit!==actual.unit||actual.value>planned.value||!preparedAt||!expiresAt||typeof receivedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(receivedAt)||!Number.isFinite(received))return null;
 if(Date.parse(preparedAt)>received+300000||Date.parse(preparedAt)<received-30*86400000||Date.parse(expiresAt)<=Date.parse(preparedAt))return null;
 return {key,recipeLabel:fields[1],plannedQty:planned.value,actualQty:actual.value,unit:planned.unit,preparedAt,expiresAt,receivedAt:new Date(received).toISOString(),sourceEvidenceHash:createHash('sha256').update(message).digest('hex'),status:'PENDING_OWNER_REVIEW' as const,expiredOnReceipt:Date.parse(expiresAt)<=received};
}
// Never choose one of two different messages sharing a source key.
export function reviewWaBatchRows(data:unknown[]){
 const drafts=new Map<string,NonNullable<ReturnType<typeof parseWaBatchDraft>>>(),conflicts=new Set<string>();
 let rejected=0;
 for(const row of data){
  if(!row||typeof row!=='object'){rejected++;continue;}
  const r=row as Record<string,unknown>;
  const key=typeof r.key==='string'?r.key:'';
  const parsed=typeof r.receivedAt==='string'?parseWaBatchDraft(r.message,r.receivedAt,key):null;
  if(!parsed){rejected++;if(keyPattern.test(key)){conflicts.add(key);drafts.delete(key);}continue;}
  if(conflicts.has(key))continue;
  const existing=drafts.get(key);
  if(existing&&JSON.stringify(existing)!==JSON.stringify(parsed)){conflicts.add(key);drafts.delete(key);continue;}
  drafts.set(key,parsed);
 }
 return {drafts:[...drafts.values()],rejectedCount:rejected,conflictCount:conflicts.size};
}
export async function waBatchDrafts(runtime:{query:(sql:string,args:string[])=>Promise<{rows:{result:unknown}[]}>},owner:any,env=process.env){
 if(!googleSession(owner)||!owner.ok||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')throw Error('FORBIDDEN');
 if(env.POS_WA_BATCH_DRAFTS_ENABLED!=='1')return {status:'disabled',drafts:[]};
 const secret=env.POS_OWNER_BROKER_KEY_HEX,pn=env.POS_WA_BATCH_PHONE_NUMBER_ID,waba=env.POS_WA_BATCH_WABA_ID,staff=env.POS_WA_BATCH_STAFF_SHA256;
 if(!secret||!staff||!pn||!waba||!(/^[a-f0-9]{64}$/.test(secret)&&/^[a-f0-9]{64}$/.test(staff)&&/^\d{8,30}$/.test(pn)&&/^\d{8,30}$/.test(waba)))return {status:'not_configured',drafts:[]};
 const deadline=String(Math.floor(Date.now()/1000)+20);
 const sig=createHmac('sha256',Buffer.from(secret,'hex')).update(['wa-batch-v1','pos','paanagam','branch_valayapatty',owner.userId,deadline,pn,waba,staff].join(':')).digest('hex');
 try{const {rows}=await runtime.query('select pos.wa_batch_drafts_v1($1,$2,$3,$4,$5,decode($6,\'hex\')) as result',[owner.userId,deadline,pn,waba,staff,sig]);
 const data=rows[0]?.result;if(!Array.isArray(data)||data.length>50)return {status:'unavailable',drafts:[]};
 const review=reviewWaBatchRows(data);
 return {status:'ready',...review,postingEnabled:false};
 }catch{return {status:'unavailable',drafts:[]};}
}
