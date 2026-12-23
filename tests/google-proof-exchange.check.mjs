import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createGoogleChallenge,publicGoogleChallenge,createGoogleProofExchange} from '../supabase-runtime/google-proof-exchange.mjs';
const app='pos',now=1800000000,browserSecret='a'.repeat(64),idToken='header.payload.signature';
const userId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',subject='123456789012345678901';
const clientId='493884122884-qct9k9017v9oo6nc728bl7bivinpepoh.apps.googleusercontent.com';
const sha=x=>createHash('sha256').update(x).digest('hex');
test('nonce issuance exposes hash only and binds browser + app',()=>{
 const c=createGoogleChallenge(app,browserSecret,now);
 assert.equal(c.nonce,sha(c.rawNonce));assert.equal(c.browserHash,sha(browserSecret));assert.equal(c.expiresAt,now+300);
 assert.deepEqual(publicGoogleChallenge(c),{id:c.id,nonce:c.nonce,expiresAt:c.expiresAt});
 assert.notEqual(createGoogleChallenge(app,browserSecret,now).nonce,c.nonce);
 assert.throws(()=>createGoogleChallenge(app,'invalid',now));
});
function fixture({googlePatch={},sessionPatch={},membershipPatch={},finish=true}={}){
 const c=createGoogleChallenge(app,browserSecret,now-2);let reserved=false,exchanges=0,aborts=0,signouts=0,finishes=0;
 const google={iss:'https://accounts.google.com',aud:clientId,email:'owner@example.invalid',email_verified:true,sub:subject,nonce:c.nonce,iat:now-1,exp:now+600,...googlePatch};
 const session={iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',role:'authenticated',is_anonymous:false,sub:userId,session_id:sessionId,aal:'aal1',exp:now+600,createdAt:now-1,revoked:false,...sessionPatch};
 const membership={status:'active',role:'OWNER',userId,organizationId:'paanagam',outletId:'branch_valayapatty',...membershipPatch};
 const reasons=[];
 const exchange=createGoogleProofExchange({app,now:()=>now,report:stage=>reasons.push(stage),
 googleClient:{verifyIdToken:async args=>{assert.deepEqual(args,{idToken,audience:clientId});return {getPayload:()=>google};}},
 createAuthClient:async()=>({auth:{signInWithIdToken:async args=>{exchanges++;assert.deepEqual(args,{provider:'google',token:idToken,nonce:c.rawNonce});return {data:{session:{access_token:'access',refresh_token:'refresh'}}};},signOut:async()=>{signouts++;}}}),
 store:{approvedUid:async(s,h)=>s===subject&&h===sha('owner@example.invalid')?userId:null,claim:async args=>{if(reserved||args.app!==app||args.id!==c.id||args.browserHash!==c.browserHash)return null;reserved=true;return {reservation:'server-reservation',challenge:c};},
 loadVerifiedSession:async args=>{assert.deepEqual(args,{app,accessToken:'access'});return {session,membership,identity:{provider:'google',userId,subject}};},
 finish:async args=>{finishes++;assert.equal(args.binding.sessionId,sessionId);assert.equal(args.binding.app,app);assert.equal(args.reservation,'server-reservation');return finish;},abort:async()=>{aborts++;}}});
 return {exchange,reasons,request:{id:c.id,browserSecret,credential:idToken},counts:()=>({exchanges,aborts,signouts,finishes})};
}
test('server exchanges same Google token with raw nonce, binds session once',async()=>{
 const f=fixture();assert.deepEqual(await f.exchange(f.request),{ok:true,accessToken:'access',refreshToken:'refresh'});
 assert.deepEqual(await f.exchange(f.request),{ok:false});assert.deepEqual(f.counts(),{exchanges:1,aborts:0,signouts:0,finishes:1});
});
test('wrong browser, Google claims or nonce never reach token exchange',async()=>{
 const f=fixture();assert.deepEqual(await f.exchange({...f.request,browserSecret:'b'.repeat(64)}),{ok:false});assert.equal(f.counts().exchanges,0);
 for(const googlePatch of [{email:'other@example.invalid'},{sub:'999'},{nonce:'b'.repeat(64)},{aud:'other'},{azp:'other'},{email_verified:false},{iss:'other'},{exp:now},{sub:'invalid'}]){
  const x=fixture({googlePatch});assert.deepEqual(await x.exchange(x.request),{ok:false});assert.equal(x.counts().exchanges,0);assert.equal(x.counts().aborts,1);
 }
});
test('revoked session, foreign membership and failed atomic finish return no credentials',async()=>{
 for(const options of [{sessionPatch:{revoked:true}},{membershipPatch:{role:'CASHIER'}},{membershipPatch:{outletId:'elsewhere'}},{finish:false}]){
  const f=fixture(options);assert.deepEqual(await f.exchange(f.request),{ok:false});assert.equal(f.counts().aborts,1);assert.equal(f.counts().signouts,1);
 }
});

test('exchange reports fixed stages without provider data or identifiers',async()=>{
 for(const [options,code] of [[{googlePatch:{nonce:'sensitive'}},'GOOGLE_CLAIMS'],[{finish:false},'BINDING_COMMIT']]){
  const f=fixture(options);
  assert.deepEqual(await f.exchange(f.request),{ok:false});
  assert.deepEqual(f.reasons,[code]);
 }
});
