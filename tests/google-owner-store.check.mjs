import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createGoogleOwnerStore} from '../supabase-runtime/google-owner-store.mjs';
import {createGoogleChallenge} from '../supabase-runtime/google-proof-exchange.mjs';
const app='pos',other=app==='pos'?'pbos':'pos',now=1800000000,key='a'.repeat(64);
const uid='11111111-1111-4111-8111-111111111111',sid='22222222-2222-4222-8222-222222222222',subject='123456789012345678901';
const claims={iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',role:'authenticated',aud:'authenticated',is_anonymous:false,sub:uid,session_id:sid,aal:'aal1',exp:now+600};
const evidence={userId:uid,sessionId:sid,createdAt:now-1,aal:'aal1',googleSubject:subject,role:'OWNER',status:'active',organizationId:'paanagam',outletId:'branch_valayapatty'};
const hmac=(...parts)=>createHmac('sha256',Buffer.from(key,'hex')).update(parts.join(':')).digest();
function fixture({claimPatch={},evidencePatch={},result=true}={}){
 const calls=[];let challenge=null;
 const store=createGoogleOwnerStore({key,now:()=>now,verifyClaims:async()=>({data:{claims:{...claims,...claimPatch}}}),query:async(sql,args)=>{
  calls.push({sql,args});
  assert.ok(sql.includes('pos_google.'));assert.ok(!sql.includes(other+'.'));
  if(sql.startsWith('insert into')){const [id,browser_hash,raw_nonce,nonce,issued_at,expires_at]=args;challenge={id,browser_hash,raw_nonce,nonce,issued_at:String(issued_at),expires_at:String(expires_at),consumed:false,reservation:null};}
  if(sql.includes('returning *')){if(!challenge||challenge.reservation||challenge.browser_hash!==args[1]||challenge.id!==args[0])return {rows:[]};challenge.reservation=args[2];return {rows:[challenge]};}
  if(sql.includes('google_owner_evidence_v1'))return {rows:[{evidence:{...evidence,...evidencePatch}}]};
  if(sql.includes('google_owner_finish_v1'))return {rows:[{ok:result}]};
  if(sql.includes('verify_google_owner_v1'))return {rows:[{role:result?'OWNER':null}]};
  return {rows:[]};
 }});
 return {store,calls};
}
test('database adapter issues and reserves only own app challenge with conditional single update',async()=>{
 const {store,calls}=fixture();const c=createGoogleChallenge(app,key,now);
 await store.issue(c);
 assert.equal(calls.length,2);
 const args={app,id:c.id,browserHash:c.browserHash,now};
 assert.equal(await store.claim({...args,browserHash:'b'.repeat(64)}),null);
 const claim=await store.claim(args);assert.match(claim.reservation,/^[a-f0-9]{64}$/);assert.deepEqual(claim.challenge,c);
 assert.equal(await store.claim(args),null);
 assert.ok(calls.at(-1).sql.includes('reservation is null and not consumed'));
 await assert.rejects(store.claim({...args,app:other}),/Wrong app/);
});
test('evidence lookup requires verified claims and signs exact app/session/deadline',async()=>{
 const {store,calls}=fixture();
 const ev=await store.loadVerifiedSession({app,accessToken:'trusted-token'});
 assert.equal(ev.session.aal,'aal1');assert.equal(ev.session.revoked,false);assert.equal(ev.identity.subject,subject);assert.equal(ev.membership.role,'OWNER');
 assert.deepEqual(calls[0].args,[uid,sid,now+20,hmac('google-evidence-v1',app,uid,sid,now+20)]);
 for(const claimPatch of [{exp:now},{is_anonymous:true},{aud:'other'},{sub:'invalid'},{aal:'bogus'},{nbf:now+1}]){
  const f=fixture({claimPatch});assert.equal(await f.store.loadVerifiedSession({app,accessToken:'token'}),null);assert.equal(f.calls.length,0);
 }
 for(const evidencePatch of [{role:'CASHIER'},{status:'inactive'},{outletId:'other'},{userId:sid},{aal:'aal2'}]){
  const f=fixture({evidencePatch});assert.equal(await f.store.loadVerifiedSession({app,accessToken:'token'}),null);
 }
});
test('atomic finish and lookup sign exact subject, app and current session; deny false or cross-app',async()=>{
 const {store,calls}=fixture(),id='b'.repeat(64),reservation='c'.repeat(64),until=now+600;
 const binding={app,userId:uid,sessionId:sid,googleSubject:subject,expiresAt:until};
 assert.equal(await store.finish({app,id,reservation,binding}),true);
 assert.deepEqual(calls[0].args,[id,reservation,uid,sid,subject,until,now+20,hmac('google-finish-v1',app,id,reservation,uid,sid,subject,until,now+20)]);
 assert.equal(await store.finish({app,id,reservation,binding:{...binding,app:other}}),false);
 assert.equal(await store.lookup(uid,sid,until),'OWNER');
 assert.deepEqual(calls.at(-1).args,[uid,sid,now+20,hmac('google-lookup-v1',app,uid,sid,now+20)]);
 assert.equal(await store.lookup(uid,sid,now),null);
 const denied=fixture({result:false});
 assert.equal(await denied.store.finish({app,id,reservation,binding}),false);
 assert.equal(await denied.store.lookup(uid,sid,until),null);
 await store.abort({app,id,reservation});
 assert.deepEqual(calls.at(-1).args,[id,reservation]);
});
