import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createPosUserManagementRouter} from '../src/security/pos-user-management-router.mjs';
const uid='00000000-0000-4000-8000-000000000001',sid='00000000-0000-4000-8000-000000000002',user='00000000-0000-4000-8000-000000000003';
test('HTTP candidate: verified MFA, fixed scope, safe errors and invitation lifecycle',async()=>{
 const calls=[];let emails=0;let role='OWNER';let aal='aal2';
 const app=express();
 app.use('/api/pos/user-management',createPosUserManagementRouter({
 organizationId:'paanagam',outletId:'branch_valayapatty',
 verifyClaims:async token=>token==='a.b.c'?{data:{claims:{iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',aud:'authenticated',role:'authenticated',sub:uid,session_id:sid,aal,exp:Math.floor(Date.now()/1000)+60}}}:{error:true},
 query:async(sql,args)=>{calls.push({sql,args});if(sql.includes('resolve_active_membership'))return {rows:[{role}]};if(sql.startsWith('select invitation_id'))return {rows:[]};return {rows:[{invitation_id:user}]}},
 inviteUserByEmail:async email=>{emails++;return {data:{user:{id:user,email}}}}
 }));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 const base='http://127.0.0.1:'+server.address().port+'/api/pos/user-management';
 const req=(path,body,token=true)=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{...(token?{authorization:'Bearer a.b.c'}:{}),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
 try{
  assert.equal((await req('/session',undefined,false)).status,403);
  const session=await req('/session');assert.equal(session.status,200);assert.equal(session.headers.get('cache-control'),'no-store');assert.equal((await session.json()).scope.outletId,'branch_valayapatty');
  role='CASHIER';assert.equal((await req('/invitations')).status,403);role='OWNER';aal='aal1';assert.equal((await req('/invitations')).status,403);aal='aal2';
  const staff={displayName:'Synthetic Staff',email:'staff@example.test',role:'CASHIER'};
  assert.equal((await req('/invitations',{...staff,outletId:'other'})).status,400);
  assert.equal((await req('/invitations',{...staff,role:'OWNER'})).status,400);
  assert.equal(emails,0);
  const invited=await req('/invitations',staff);assert.equal(invited.status,201);const result=await invited.json();assert.equal(result.state,'invited');assert.equal(emails,1);
  assert.equal((await req('/invitations')).status,200);
  assert.equal((await req('/invitations/'+result.invitationId+'/activate',{})).status,200);
  role='CASHIER';assert.equal((await req('/invitations/'+result.invitationId+'/revoke',{})).status,403);role='OWNER';
  assert.equal((await req('/invitations/'+result.invitationId+'/revoke',{outletId:'other'})).status,400);
  const revoked=await req('/invitations/'+result.invitationId+'/revoke',{});assert.equal(revoked.status,200);assert.equal((await revoked.json()).state,'revoked');
  assert.ok(calls.filter(c=>c.sql.includes('resolve_active_membership')).every(c=>c.args[2]==='paanagam'&&c.args[3]==='branch_valayapatty'));
  assert.ok(calls.every(c=>!c.sql.includes('pbos.')));
 }finally{await new Promise(resolve=>server.close(resolve));}
});
