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
