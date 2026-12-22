import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGoogleSessionBinding,permitsDormantOwnerMfa} from '../supabase-runtime/google-session-policy.mjs';
const now=1800000000, app='pbos', userId='11111111-1111-4111-8111-111111111111', sessionId='22222222-2222-4222-8222-222222222222';
const nonce='a'.repeat(64),subject='123456789012345678901';
const session={iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',role:'authenticated',is_anonymous:false,sub:userId,session_id:sessionId,aal:'aal1',exp:now+600,createdAt:now-10,revoked:false};
const google={iss:'https://accounts.google.com',aud:'493884122884-qct9k9017v9oo6nc728bl7bivinpepoh.apps.googleusercontent.com',email_verified:true,sub:subject,nonce,iat:now-10,exp:now+600};
const identity={provider:'google',userId,subject};
const challenge={app,nonce,issuedAt:now-20,expiresAt:now+60,consumed:false};
const input={app,session,google,identity,challenge,now};
test('verified Google identity can produce a scoped binding without altering AAL',()=>{
 const b=buildGoogleSessionBinding(input);
 assert.deepEqual(b,{app,userId,sessionId,googleSubject:subject,verifiedAt:now,expiresAt:now+600});
 assert.equal(session.aal,'aal1');
});
test('binding rejects wrong issuer/audience/nonce/subject, unverified email, expiry, and cross-app or replay',()=>{
 for(const patch of [{iss:'https://other.example'},{aud:'wrong'},{azp:'wrong'},{nonce:'b'.repeat(64)},{sub:'999'},{email_verified:false},{exp:now},{iat:now-21}]) assert.equal(buildGoogleSessionBinding({...input,google:{...google,...patch}}),null);
 for(const patch of [{app:'pos'},{consumed:true},{expiresAt:now},{issuedAt:now-400}]) assert.equal(buildGoogleSessionBinding({...input,challenge:{...challenge,...patch}}),null);
 for(const patch of [{revoked:true},{exp:now},{createdAt:now-21},{is_anonymous:true}]) assert.equal(buildGoogleSessionBinding({...input,session:{...session,...patch}}),null);
 assert.equal(buildGoogleSessionBinding({...input,identity:{...identity,provider:'email'}}),null);
 assert.equal(buildGoogleSessionBinding({...input,google:null}),null);
});
test('dormant mode is explicit, app-specific, scoped to existing owner and rejects old or missing proofs',()=>{
 const binding=buildGoogleSessionBinding(input);
 const membership={status:'active',role:'OWNER',userId,organizationId:'paanagam',outletId:'branch_valayapatty'};
 const args={app,mode:'google_optional',session,membership,binding,now};
 assert.equal(permitsDormantOwnerMfa(args),true);
 for(const patch of [{mode:'required'},{mode:undefined},{app:'pos'},{binding:null},{now:now+600}])assert.equal(permitsDormantOwnerMfa({...args,...patch}),false);
 for(const patch of [{status:'disabled'},{role:'CASHIER'},{role:'BRANCH_MANAGER'},{outletId:'elsewhere'},{organizationId:'elsewhere'},{userId:sessionId}])assert.equal(permitsDormantOwnerMfa({...args,membership:{...membership,...patch}}),false);
 for(const patch of [{session_id:userId},{revoked:true},{exp:now},{is_anonymous:true}])assert.equal(permitsDormantOwnerMfa({...args,session:{...session,...patch}}),false);
});
