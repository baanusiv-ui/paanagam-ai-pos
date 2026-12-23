import test from 'node:test';
import assert from 'node:assert/strict';
import {createGoogleOwnerHttp} from '../supabase-runtime/google-owner-http.mjs';
import {createGoogleOwnerAuthorization} from '../supabase-runtime/google-owner-authorization.mjs';
import {createGoogleOwnerBrowser} from '../supabase-runtime/google-owner-browser.mjs';
const origin='https://paanagam-pos-supabase-candidate.onrender.com',now=1800000000,id='a'.repeat(64),nonce='b'.repeat(64),credential='test.payload.sig';
const headers={origin,'sec-fetch-site':'same-origin','content-type':'application/json'};
function fixture(mode='google_only',maxPerMinute=30){let stored,exchanges=0;const handle=createGoogleOwnerHttp({mode,origin,now:()=>now,maxPerMinute,
 createChallenge:(app,secret,t)=>({app,secret,id,nonce,issuedAt:t,expiresAt:t+300,rawNonce:'PRIVATE'}),publicChallenge:c=>({id:c.id,nonce:c.nonce,expiresAt:c.expiresAt,rawNonce:c.rawNonce}),
 store:{budget:async()=>true,issue:async c=>{stored=c;}},exchange:async args=>{exchanges++;if(args.browserSecret!==stored?.secret||args.id!==id)return {ok:false};return {ok:true,accessToken:'access.payload.sig',refreshToken:'fixture-refresh'};}});
 const call=(operation,body={},overrides={})=>handle({operation,method:'POST',headers,body,...overrides});
 return {call,exchanges:()=>exchanges,stored:()=>stored};}
test('HTTP defaults to required mode and rejects cross-origin or caller evidence',async()=>{
 assert.equal((await fixture('required').call('challenge')).status,404);
 const f=fixture();for(const patch of [{origin:'https://evil.example'},{'sec-fetch-site':'cross-site'},{'content-type':'text/plain'}])assert.equal((await f.call('challenge',{},{headers:{...headers,...patch}})).status,403);
 assert.equal((await f.call('challenge',{secret:'forged'})).status,400);
 assert.equal((await f.call('challenge',{},{method:'GET'})).status,403);
 assert.equal(f.stored(),undefined);
});
test('challenge is cookie-bound, secret is omitted from JSON and exchange clears cookie',async()=>{
 const f=fixture();const c=await f.call('challenge');assert.equal(c.status,200);assert.deepEqual(c.body,{ok:true,id,nonce,issuedAt:now,expiresAt:now+300});
 assert.match(c.headers['Set-Cookie'],/; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=300$/);assert.equal(c.headers['Cache-Control'],'no-store');
 const cookie=c.headers['Set-Cookie'].split(';')[0];
 assert.equal((await f.call('exchange',{id,credential})).status,403);
 assert.equal((await f.call('exchange',{id,credential,browserSecret:'fake'},{headers:{...headers,cookie}})).status,400);
 assert.equal((await f.call('exchange',{id,credential},{headers:{...headers,cookie:cookie+'; '+cookie}})).status,403);
 assert.equal(f.exchanges(),0);
 const r=await f.call('exchange',{id,credential},{headers:{...headers,cookie}});assert.deepEqual(r.body,{ok:true,accessToken:'access.payload.sig',refreshToken:'fixture-refresh'});assert.match(r.headers['Set-Cookie'],/Max-Age=0$/);
});
test('bounded request budget fails closed',async()=>{const f=fixture('google_only',1);assert.equal((await f.call('challenge')).status,200);assert.equal((await f.call('challenge')).status,429);});
const uid='11111111-1111-4111-8111-111111111111',sid='22222222-2222-4222-8222-222222222222';
const req={organizationId:'paanagam',outletId:'branch_valayapatty',authorization:'Bearer '+credential};
const claims={iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',aud:'authenticated',role:'authenticated',is_anonymous:false,aal:'aal1',sub:uid,session_id:sid,exp:now+600};
function auth({mode='google_only',patch={},strict={ok:false,status:403},role='OWNER'}={}){let calls=0;const authorize=createGoogleOwnerAuthorization({mode,requiredOwner:async()=>strict,verifyClaims:async()=>({data:{claims:{...claims,...patch}}}),lookup:async(...args)=>{calls++;assert.deepEqual(args,[uid,sid,now+600]);return role;},now:()=>now});return {authorize,calls:()=>calls};}
test('Google-only admission retains actual AAL1 and rejects stale or unrelated claims',async()=>{
 const a=auth();assert.deepEqual(await a.authorize(req),{ok:true,userId:uid,role:'OWNER',organizationId:req.organizationId,outletId:req.outletId,aal:'aal1',authenticationMethod:'google_session'});
 for(const patch of [{exp:now},{nbf:now+1},{aud:'other'},{iss:'other'},{is_anonymous:true},{aal:'aal2'},{role:'anon'},{sub:'invalid'}]){const f=auth({patch});assert.equal((await f.authorize(req)).ok,false);assert.equal(f.calls(),0);}
 assert.equal((await a.authorize({...req,outletId:'other'})).ok,false);assert.equal((await auth({role:'CASHIER'}).authorize(req)).ok,false);
});
test('required mode, strict MFA and service errors retain original fail-closed behavior',async()=>{
 const off=auth({mode:'required'});assert.equal((await off.authorize(req)).ok,false);assert.equal(off.calls(),0);
 const strict={ok:true,role:'OWNER',aal:'aal2',organizationId:req.organizationId,outletId:req.outletId};const s=auth({strict,mode:"required"});assert.deepEqual(await s.authorize(req),strict);assert.equal(s.calls(),0);
 assert.equal((await auth({strict,role:null}).authorize(req)).ok,false);const outage=auth({mode:"required",strict:{ok:false,status:503}});assert.equal((await outage.authorize(req)).status,503);assert.equal(outage.calls(),0);
});
test('browser sends only one challenge-bound credential and installs session through SDK',async()=>{
 const calls=[];let installed=0;const b=createGoogleOwnerBrowser({now:()=>now,client:{auth:{setSession:async v=>{installed++;assert.deepEqual(v,{access_token:'access.payload.sig',refresh_token:'fixture-refresh'});return {data:{session:{}}};}}},fetcher:async(url,opts)=>{calls.push({url,opts});return {ok:true,json:async()=>url.endsWith('challenge')?{ok:true,id,nonce,issuedAt:now,expiresAt:now+300}:{ok:true,accessToken:'access.payload.sig',refreshToken:'fixture-refresh'}};}});
 await assert.rejects(b.acceptCredential(credential));assert.deepEqual(await b.prepare(),{nonce});assert.deepEqual(await b.acceptCredential(credential),{ok:true});await assert.rejects(b.acceptCredential(credential));assert.equal(installed,1);assert.equal(calls[1].opts.credentials,'same-origin');assert.deepEqual(JSON.parse(calls[1].opts.body),{id,credential});assert.ok(!calls[1].url.includes('?'));
});

test('exact origins, mandatory Fetch Metadata and host-bound cookie proof',async()=>{
 const custom='https://pos.96degree.co.in';
 for(const value of [custom,origin]){
  const f=fixture(),requestHeaders={...headers,origin:value};
  const c=await f.call('challenge',{},{headers:requestHeaders});
  assert.equal(c.status,200);
  const cookie=c.headers['Set-Cookie'].split(';')[0];
  assert.equal((await f.call('exchange',{id,credential},{headers:{...requestHeaders,cookie,origin:value===custom?origin:custom}})).status,403);
  assert.equal((await f.call('exchange',{id,credential},{headers:{...requestHeaders,cookie}})).status,200);
 }
 for(const value of [undefined,'null',custom+':8443',custom+'.invalid',custom+'/',custom.replace('https','http'),origin+','+custom]){
  const r=await fixture().call('challenge',{},{headers:{...headers,origin:value,'x-forwarded-host':'pos.96degree.co.in'}});
  assert.equal(r.body.code,'ORIGIN_DENIED');
 }
 for(const site of [undefined,'same-site','none','cross-site']){
  assert.equal((await fixture().call('challenge',{},{headers:{...headers,'sec-fetch-site':site}})).body.code,'SITE_DENIED');
 }
});
test('browser lifetime tolerates clock offset, rejects an extended TTL and expires after 300 seconds',async()=>{
 let clock=now-1,ttl=300;
 const b=createGoogleOwnerBrowser({now:()=>clock,client:{auth:{setSession:async()=>{}}},fetcher:async()=>({ok:true,json:async()=>({ok:true,id,nonce,issuedAt:now,expiresAt:now+ttl})})});
 assert.deepEqual(await b.prepare(),{nonce});
 clock+=300;
 await assert.rejects(b.acceptCredential(credential),{code:'CHALLENGE_EXPIRED'});
 ttl=301;
 await assert.rejects(b.prepare(),{code:'CHALLENGE_INVALID'});
});
