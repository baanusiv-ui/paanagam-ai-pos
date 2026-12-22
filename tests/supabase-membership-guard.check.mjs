import test from 'node:test';
import assert from 'node:assert/strict';
import {createSupabaseMembershipGuard} from '../src/security/supabase-membership-guard.mjs';
const uid='00000000-0000-4000-8000-000000000001';
const sid='00000000-0000-4000-8000-000000000002';
const request={authorization:'Bearer a.b.c',organizationId:'org',outletId:'outlet'};
const claims={iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',role:'authenticated',aud:'authenticated',exp:2000,sub:uid,session_id:sid,aal:'aal2'};
const build=(overrides={},query=async()=>({rows:[{role:'OWNER'}]}))=>createSupabaseMembershipGuard({verifyClaims:async()=>({data:{claims:{...claims,...overrides}}}),query,now:()=>1000});
test('reject invalid token claims and wrong project before any SQL',async()=>{
 for(const overrides of [{iss:'https://other.invalid/auth/v1'},{exp:999},{aud:'other'},{role:'anon'},{is_anonymous:true},{session_id:'bad'},{aal:'invalid'},{nbf:1001}]){
  let calls=0;
  const result=await build(overrides,async()=>{calls++;return {rows:[{role:'OWNER'}]}})(request);
  assert.equal(result.ok,false);assert.equal(calls,0);
 }
});
test('verified claims and exact scope are bound to private app SQL',async()=>{
 const result=await build({user_metadata:{role:'OWNER'}},async(sql,args)=>{
  assert.match(sql,/^select pos\.resolve_active_membership\(/);
  assert.deepEqual(args,[uid,sid,'org','outlet','aal2']);
  return {rows:[{role:'CASHIER'}]};
 })(request);
 assert.equal(result.role,'CASHIER');
});
test('no approved membership means denial, even with forged metadata',async()=>{
 assert.equal((await build({user_metadata:{role:'OWNER'}},async()=>({rows:[{role:null}]}))(request)).ok,false);
});
test('database failure is fail closed',async()=>{
 assert.deepEqual(await build({},async()=>{throw Error('sensitive internal error')})(request),{ok:false,status:503});
});
test('invalid authorization is rejected before token verification',async()=>{
 let calls=0;
 const guard=createSupabaseMembershipGuard({verifyClaims:async()=>{calls++;throw Error()},query:async()=>({rows:[]})});
 assert.equal((await guard({...request,authorization:'Basic a'})).ok,false);
 assert.equal(calls,0);
});

test('reject unexpected database roles and privileged aal1 even when resolver returns a role',async()=>{
 for(const role of ['UNKNOWN','MANAGER'])assert.equal((await build({},async()=>({rows:[{role}]}))(request)).ok,false);
 assert.equal((await build({aal:'aal1'})(request)).ok,false);
 assert.equal((await build({aal:'aal1'},async()=>({rows:[{role:'CASHIER'}]}))(request)).ok,true);
});
test('reject wildcard scope and noninteger token times before verification',async()=>{
 let calls=0;
 const guard=createSupabaseMembershipGuard({verifyClaims:async()=>{calls++;return {data:{claims}}},query:async()=>({rows:[{role:'OWNER'}]})});
 assert.equal((await guard({...request,outletId:'ALL'})).ok,false);
 assert.equal((await guard({...request,organizationId:'ALL'})).ok,false);
 assert.equal(calls,0);
 assert.equal((await build({exp:2000.5})(request)).ok,false);
 assert.equal((await build({nbf:999.5})(request)).ok,false);
});

test('opening broker receives only verified identity at the fixed AAL2 scope',async()=>{
 const calls=[];
 const run=(patch={},scope={})=>createSupabaseMembershipGuard({
  verifyClaims:async()=>({data:{claims:{...claims,...patch}}}),now:()=>1000,
  query:async()=>{throw Error('raw resolver prohibited');},
  ownerLookup:async(...args)=>{calls.push(args);return 'OWNER';}
 })({...request,organizationId:'paanagam',outletId:'branch_valayapatty',...scope});
 assert.equal((await run()).ok,true);
 for(const patch of [{aal:'aal1'},{exp:1},{session_id:'invalid'}])assert.equal((await run(patch)).ok,false);
 assert.equal((await run({},{outletId:'foreign'})).ok,false);
 assert.deepEqual(calls,[[claims.sub,claims.session_id,claims.exp]]);
});

test('MFA is mandatory for owner and manager roles only; cashier and inventory staff pass at aal1',async()=>{
 for(const role of ['CASHIER','INVENTORY_MANAGER'])assert.equal((await build({aal:'aal1'},async()=>({rows:[{role}]}))(request)).ok,true,role+' aal1');
 for(const role of ['OWNER','BRANCH_MANAGER'])assert.equal((await build({aal:'aal1'},async()=>({rows:[{role}]}))(request)).ok,false,role+' aal1');
 for(const role of ['OWNER','BRANCH_MANAGER','CASHIER','INVENTORY_MANAGER'])assert.equal((await build({aal:'aal2'},async()=>({rows:[{role}]}))(request)).ok,true,role+' aal2');
});
test('owner setup is a denied session with a scoped enrollment hint, never dashboard access',async()=>{
 let calls=0;
 const run=(patch={},scope={},allowed=true)=>createSupabaseMembershipGuard({
  verifyClaims:async()=>({data:{claims:{...claims,aal:'aal1',...patch}}}),now:()=>1000,
  query:async()=>assert.fail(),ownerLookup:async()=>null,
  enrollmentLookup:async(...args)=>{calls++;assert.deepEqual(args,[uid,sid,claims.exp]);return allowed;}
 })({...request,organizationId:'paanagam',outletId:'branch_valayapatty',...scope});
 const deny={ok:false,status:403};
 assert.deepEqual(await run(),{...deny,ownerEnrollment:true});
 assert.deepEqual(await run({},{},false),deny);
 for(const patch of [{exp:999},{aal:'aal2'},{is_anonymous:true}])assert.deepEqual(await run(patch),deny);
 for(const scope of [{outletId:'foreign'},{organizationId:'other'}])assert.deepEqual(await run({},scope),deny);
 assert.equal(calls,2);
});
