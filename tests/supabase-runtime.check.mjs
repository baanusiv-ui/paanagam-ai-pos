import test from 'node:test';
import assert from 'node:assert/strict';
import {createVerifiedAuthAdapter,createCandidateRuntime} from '../supabase-runtime/server.mjs';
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
