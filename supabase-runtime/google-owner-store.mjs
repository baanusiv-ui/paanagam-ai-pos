// Private POS broker, available only under the explicit Google policy.
import {createHmac,randomBytes} from 'node:crypto';
const APP='pos';
const prefix='https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const hex=/^[a-f0-9]{64}$/;
const time=()=>Math.floor(Date.now()/1000);
export function createGoogleOwnerStore({query,verifyClaims,key,now=time}={}){
 if(typeof query!=='function'||typeof verifyClaims!=='function'||!hex.test(key??''))throw Error('Trusted broker adapters required');
 const proof=parts=>createHmac('sha256',Buffer.from(key,'hex')).update(parts.join(':')).digest();
 const match=app=>{if(app!==APP)throw Error('Wrong app');};
 const row=async(sql,args)=>(await query(sql,args)).rows[0];
 return {
 async approvedUid(subject,digest){
  return (await row('select pos_google.approved_uid($1,$2) as uid',[subject,digest]))?.uid;
 },
 async budget(operation){
  return (await row('select pos_google.take_budget($1) as ok',[operation]))?.ok===true;
 },
 async issue(c){
  match(c.app);
  // Opportunistic expiry cleanup; never delete live challenges.
  await query('delete from pos_google.google_owner_challenges_v1 where expires_at <= $1',[now()]);
  await query('insert into pos_google.google_owner_challenges_v1(id,browser_hash,raw_nonce,nonce,issued_at,expires_at) values($1,$2,$3,$4,$5,$6)',
   [c.id,c.browserHash,c.rawNonce,c.nonce,c.issuedAt,c.expiresAt]);
 },
 async claim({app,id,browserHash,now:stamp}){
  match(app);const reservation=randomBytes(32).toString('hex');
  const c=await row('update pos_google.google_owner_challenges_v1 set reservation=$3 where id=$1 and browser_hash=$2 and reservation is null and not consumed and issued_at<=$4 and expires_at>$4 returning *',[id,browserHash,reservation,stamp]);
  return c?{reservation,challenge:{app:APP,id:c.id,browserHash:c.browser_hash,rawNonce:c.raw_nonce,nonce:c.nonce,issuedAt:Number(c.issued_at),expiresAt:Number(c.expires_at),consumed:c.consumed}}:null;
 },
 async loadVerifiedSession({app,accessToken}){
  match(app);const verified=await verifyClaims(accessToken);const c=verified?.data?.claims;
  const stamp=now();
  if(verified?.error||!c||c.iss!==prefix||c.role!=='authenticated'||c.is_anonymous!==false||c.aud!=='authenticated'||!uuid.test(c.sub??'')||!uuid.test(c.session_id??'')||!Number.isSafeInteger(c.exp)||c.exp<=stamp||(c.nbf!==undefined&&(!Number.isSafeInteger(c.nbf)||c.nbf>stamp))||c.aal!=='aal1')return null;
  const uid=c.sub.toLowerCase(),sid=c.session_id.toLowerCase(),deadline=Math.min(c.exp,stamp+20);
  const ev=(await row('select pos_google.google_owner_evidence_v1($1,$2,$3,$4) as evidence',[uid,sid,deadline,proof(['google-evidence-v1',APP,uid,sid,deadline])]))?.evidence;
  if(!ev||ev.userId!==uid||ev.sessionId!==sid||ev.aal!==c.aal||ev.role!=='OWNER'||ev.status!=='active'||ev.organizationId!=='paanagam'||ev.outletId!=='branch_valayapatty')return null;
  return {session:{...c,sub:uid,session_id:sid,createdAt:Number(ev.createdAt),revoked:false},identity:{provider:'google',userId:uid,subject:ev.googleSubject},membership:{userId:uid,role:ev.role,status:ev.status,organizationId:ev.organizationId,outletId:ev.outletId}};
 },
 async finish({app,id,reservation,binding:b}){
  match(app);if(b?.app!==APP)return false;
  const stamp=now(),deadline=stamp+20,uid=b.userId,sid=b.sessionId,subject=b.googleSubject,until=b.expiresAt;
  const result=await row('select pos_google.google_owner_finish_v1($1,$2,$3,$4,$5,$6,$7,$8) as ok',[id,reservation,uid,sid,subject,until,deadline,proof(['google-finish-v1',APP,id,reservation,uid,sid,subject,until,deadline])]);
  return result?.ok===true;
 },
 async abort({app,id,reservation}){
  match(app);await query('update pos_google.google_owner_challenges_v1 set consumed=true where id=$1 and reservation=$2 and not consumed',[id,reservation]);
 },
 async cashierDraft(uid,sid,input){
  if(!uuid.test(uid)||!uuid.test(sid))throw Error('Owner required');
  let payload;
  if(input?.op==='list')payload='{"op":"list"}';
  else if(input?.op==='add'&&input.role==='CASHIER'&&typeof input.email==='string'&&typeof input.name==='string'){
   payload=JSON.stringify({op:'add',role:'CASHIER',name:input.name.trim(),email:input.email.trim().toLowerCase()});
  }else throw Error('Invalid cashier operation');
  const deadline=now()+20;
  const result=await row('select pos_google.cashier_drafts_v1($1,$2,$3,$4,$5,$6) as value',
   [uid,sid,deadline,proof(['google-lookup-v1',APP,uid,sid,deadline]),payload,proof(['cashier-draft-v1',APP,uid,sid,deadline,payload])]);
  if(result?.value==null)throw Error('Staff unavailable');
  return result.value;
 },
 async lookup(uid,sid,exp){
  if(!uuid.test(uid??'')||!uuid.test(sid??'')||!Number.isSafeInteger(exp)||exp<=now())return null;
  uid=uid.toLowerCase();sid=sid.toLowerCase();const deadline=Math.min(exp,now()+20);
  return (await row('select pos_google.verify_google_owner_v1($1,$2,$3,$4) as role',[uid,sid,deadline,proof(['google-lookup-v1',APP,uid,sid,deadline])]))?.role==='OWNER'?'OWNER':null;
 }
 };
}
