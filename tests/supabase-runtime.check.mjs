import test from 'node:test';
import assert from 'node:assert/strict';
import {createVerifiedAuthAdapter,createCandidateRuntime,createOwnerOnlyAuthorization} from '../supabase-runtime/server.mjs';
import {createCandidateBrowserClient} from '../supabase-runtime/browser.mjs';
test('official SDK composition requires verified claims and online user lookup',async()=>{
 const claims={sub:'a',aal:'aal2'};
 const make=(user,claimsError=false)=>createVerifiedAuthAdapter({auth:{getClaims:async()=>claimsError?{error:true}:{data:{claims}},getUser:async()=>({data:{user}})}});
 assert.deepEqual(await make({id:'a',email_confirmed_at:'2026-12-15',is_anonymous:false})('token'),{data:{claims}});
 for(const user of [null,{id:'other',email_confirmed_at:'yes'},{id:'a'},{id:'a',email_confirmed_at:'yes',is_anonymous:true}])assert.equal((await make(user)('token')).error,true);
 assert.equal((await make({id:'a',email_confirmed_at:'yes'},true)('token')).error,true);
});
test('candidate runtime fails closed without opt-in and credentials',async()=>{
 await assert.rejects(createCandidateRuntime({}),/candidate mode/);
 await assert.rejects(createCandidateRuntime({PAANAGAM_SUPABASE_CANDIDATE:'1'}),/publishable/);
 assert.throws(()=>createCandidateBrowserClient('sb_secret_not_a_browser_key'),/publishable/);
});

test('opening runtime admits only scoped MFA owner and preserves fail-closed errors',async()=>{
 const valid={ok:true,role:'OWNER',aal:'aal2',organizationId:'paanagam',outletId:'branch_valayapatty'};
 const decide=r=>createOwnerOnlyAuthorization(async()=>r)({});
 assert.deepEqual(await decide(valid),valid);
 for(const v of [{role:'ADMIN'},{role:'CASHIER'},{role:'MANAGER'},{role:'VIEWER'},{aal:'aal1'},{outletId:'other'},{organizationId:'other'}])assert.deepEqual(await decide({...valid,...v}),{ok:false,status:403});
 assert.deepEqual(await decide({ok:false,status:503}),{ok:false,status:503});
 assert.deepEqual(await decide({ok:false,status:403}),{ok:false,status:403});
});

import {googleRedirect,beginGoogleSignIn,completeGoogleCallback} from '../supabase-runtime/google-login.mjs';
test('Google preview uses fixed same-origin callback and PKCE exchange',async()=>{
 const calls=[];
 const client={auth:{signInWithOAuth:async options=>{calls.push(options);return {error:null};},exchangeCodeForSession:async code=>{calls.push(code);return {data:{session:{}}};}}};
 const origin='https://pos.example.com';
 await beginGoogleSignIn(client,origin);
 assert.deepEqual(calls[0],{provider:'google',options:{redirectTo:origin+'/supabase-candidate.html',queryParams:{prompt:'select_account'}}});
 const loc={search:'?code=fixture&access_token=untrusted',hash:'#ignored',pathname:'/supabase-candidate.html'};
 const history={replaceState:(_state,_title,target)=>calls.push(target)};
 await completeGoogleCallback(client,loc,history,'?fixture=route',true);
 assert.deepEqual(calls.slice(1),['/supabase-candidate.html?fixture=route','fixture']);
 assert.throws(()=>googleRedirect('https://pos.example.com/path'));
 assert.throws(()=>googleRedirect('http://pos.example.com'));
});
test('disabled preview, duplicate codes and failed callback never exchange code',async()=>{
 let exchanges=0;const client={auth:{exchangeCodeForSession:async()=>{exchanges++;return {data:{session:{}}};}}};
 const history={replaceState:()=>{}};
 for(const [search,enabled] of [['?code=fixture',false],['?code=a&code=b',true],['?error=access_denied&code=a',true],['?code=',true]]){
  await assert.rejects(completeGoogleCallback(client,{search,hash:'',pathname:'/supabase-candidate.html'},history,'',enabled));
 }
 await completeGoogleCallback(client,{search:'?fixture=route',hash:'#access_token=untrusted',pathname:'/supabase-candidate.html'},history,'?fixture=route',true);
 assert.equal(exchanges,0);
});

import './pos-approved-recipe-projection.check.mjs';

import {mountOwnerPreview,applyInventoryReleaseHold} from '../supabase-runtime/inventory-release.mjs';
import {createRequire} from 'node:module';
test('restricted Render trial forwards only reads and unconfirmed previews to authenticated handlers',async t=>{
 const express=createRequire(new URL('../supabase-runtime/package.json',import.meta.url))('express');
 const app=express();
 const env={POS_DESKTOP_MANAGEMENT_ENABLED:'1',POS_PAYTM_ORDERS_ENABLED:'1',
  POS_PAYTM_STATUS_ENABLED:'1',POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED:'1'};
 applyInventoryReleaseHold(env);
 assert.ok(Object.values(env).every(v=>v==='0'));
 mountOwnerPreview(app,express);
 const forwarded=[];
 app.use(express.json(),(req,res)=>{forwarded.push(req.body?.op);res.sendStatus(403)});
 const server=app.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>server.close());
 const call=async(body,path='cashier',method='POST')=>(await fetch(
  'http://127.0.0.1:'+server.address().port+'/api/candidate/'+path,
  {method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).status;
 for(const op of ['checkout','hold','open','close','retrieve','recordRefund','fullRefund','refund','reviewClose',
   'staff','purchase','receive','produce','pack','trialReview','trialApprove','approveZero','savePrinter',
   'editCatalogue','saveMenuDisplay','unknown'])assert.equal(await call({op}),409,op);
 for(const action of ['submit','approve','reject'])assert.equal(await call({op:'physicalStock',input:{action}}),409);
 assert.equal(await call({op:'inventoryImport',input:{draft:{},confirm:'token'}}),409);
 assert.equal(await call({op:'inventoryImport',input:{confirm:null}}),409);
 for(const op of ['create','reverse'])assert.equal(await call({op},'finance'),409);
 assert.equal(await call({op:'paytmOrder'},'desktop'),409);
 assert.equal(await call({op:'state'},'cashier','PUT'),409);
 assert.deepEqual(forwarded,[]);
 for(const op of ['state','workspace','catalogue','trialPreview','physicalStock','stock','movements'])
   assert.equal(await call({op}),403);
 assert.equal(await call({op:'inventoryImport',input:{draft:{}}}),403);
 assert.equal(await call({op:'list'},'finance'),403);
 assert.deepEqual(forwarded,['state','workspace','catalogue','trialPreview','physicalStock','stock','movements','inventoryImport','list']);
});
