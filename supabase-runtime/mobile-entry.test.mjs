import express from 'express';
import {createHash,randomUUID,generateKeyPairSync,sign} from 'node:crypto';
import assert from 'node:assert/strict';
import {mountMobile} from './mobile-entry.mjs';
import {createGoogleOwnerAuthorization} from './google-owner-authorization.mjs';
import {it,vi} from 'vitest';
it('pairs a verified owner and revokes the scoped device session',async()=>{
for(const [k,v] of Object.entries({RENDER:'true',POS_OWNER_AUTH_POLICY:'google_only',PAANAGAM_SUPABASE_CANDIDATE:'1',POS_EXPRESS_CANDIDATE:'1'}))vi.stubEnv(k,v);
const app=express();
const scope={organizationId:'paanagam',outletId:'branch_valayapatty'};
const authorize=createGoogleOwnerAuthorization({mode:'google_only',requiredOwner:()=>null,lookup:async()=>'OWNER',verifyClaims:async()=>({data:{claims:{iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',aud:'authenticated',role:'authenticated',is_anonymous:false,aal:'aal1',sub:randomUUID(),session_id:randomUUID(),exp:Math.floor(Date.now()/1000)+900}}})});
vi.stubEnv('POS_OWNER_BROKER_KEY_HEX','0'.repeat(64));
const registry=new Map();
const query=async(sql,args)=>{
 if(sql.includes('finance_command_v1'))return {rows:[{result:{id:'fixture'}}]};
 const [op,id,uid,,key]=args;
 if(op==='enroll')registry.set(id,{uid,key});
 if(op==='revoke')registry.clear();
 return {rows:[{result:op==='lookup'?registry.get(id):{ok:true}}]};
};
mountMobile(app,express,{scope,authorize,query});
app.post('/api/candidate/cashier',(req,res)=>res.json({ok:req.get('authorization')==='Bearer test.only.fake',result:{master:[{id:'tea',name:'Tea'}],draftKey:'must not return'}}));
const server=app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
try{
 const post=(p,b,h={})=>fetch('http://127.0.0.1:'+server.address().port+'/api/candidate/'+p,{method:'POST',headers:{'Content-Type':'application/json',...h},body:JSON.stringify(b)});
 const verifier='f'.repeat(64),challenge=createHash('sha256').update(verifier).digest('hex');
 const headers={origin:'https://pos.96degree.co.in',authorization:'Bearer test.only.fake','sec-fetch-site':'same-origin'};
 assert.equal((await post('mobile/approve',{challenge},{})).status,403);
 assert.equal((await post('mobile/approve',{challenge},{...headers,origin:'https://example.com'})).status,403);
 assert.equal((await post('mobile/approve',{challenge},{...headers,origin:'https://paanagam-pos-supabase-candidate.onrender.com'})).status,200);
 const {code}=await(await post('mobile/approve',{challenge},headers)).json();
 assert.match(code,/^\d{8}$/);
 const {secret}=await(await post('mobile/redeem',{verifier,code})).json();
 assert.match(secret,/^[a-f0-9]{64}$/);
 assert.equal((await post('mobile/redeem',{verifier,code})).status,403);
 const h={authorization:'Mobile '+secret};
 assert.equal((await post('cashier',{op:'checkout'},h)).status,403);
 const data=await(await post('cashier',{op:'inventoryImport'},h)).json();
 assert.deepEqual(data,{ok:true,result:{master:[{id:'tea',name:'Tea'}]}});
 assert.equal((await post('mobile/logout',{},h)).status,200);
 assert.equal((await post('cashier',{op:'inventoryImport'},h)).status,403);
 console.log('Pairing, replay prevention, scope, data filtering and logout passed');
 const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const publicKey=pair.publicKey.export({format:'der',type:'spki'}).toString('base64');
 const digest=createHash('sha256').update(verifier+':'+publicKey).digest('hex');
 const approval=await(await post('mobile/approve',{challenge:digest,biometric:true},headers)).json();
 const {device}=await(await post('mobile/redeem',{verifier,publicKey,code:approval.code})).json();
 assert.ok(registry.has(device));
 async function signed(){
  const {challenge}=await(await post('mobile/challenge',{device})).json();
  const signature=sign('sha256',Buffer.from('paanagam-entry-v1:'+device+':'+challenge),pair.privateKey).toString('base64');
  return {device,challenge,signature};
 }
 assert.equal((await post('mobile/unlock',{...await signed(),signature:'bad'})).status,403);
 const proof=await signed();
 const unlock=await(await post('mobile/unlock',proof)).json();
 assert.ok(unlock.secret);
 assert.equal((await post('mobile/unlock',proof)).status,403);
 const auth={authorization:'Device '+unlock.secret};
 const expense={op:'finance',input:{op:'create',input:{entryType:'DAILY',category:'RENT',amountPaise:100,occurredOn:'2026-01-01',paymentMethod:'CASH',idempotencyKey:randomUUID(),payee:'Fixture',description:'Test',confirmDuplicate:false}}};
 assert.equal((await post('owner-admin',expense,auth)).status,200);
 assert.equal((await post('cashier',{op:'checkout'},auth)).status,403);
 assert.equal((await post('mobile/revoke',{},headers)).status,200);
 assert.equal((await post('owner-admin',expense,auth)).status,403);
 assert.equal((await post('mobile/unlock',await signed())).status,403);
}finally{server.close();vi.unstubAllEnvs()}
});
