import test from 'node:test';
import assert from 'node:assert/strict';
import {createPosStaffInvitationService} from '../src/security/pos-staff-invitations.mjs';
const uid='00000000-0000-4000-8000-000000000001',newUid='00000000-0000-4000-8000-000000000002';
const req={authorization:'Bearer test',organizationId:'paanagam',outletId:'branch_valayapatty',email:' Staff@Example.test ',displayName:'Staff',role:'CASHIER'};
function setup({role='OWNER',aal='aal2',duplicate=false,providerError=false}={}){
 const calls=[];let emails=0;
 const service=createPosStaffInvitationService({authorize:async()=>({ok:true,userId:uid,role,aal,organizationId:req.organizationId,outletId:req.outletId}),query:async(sql,args)=>{calls.push({sql,args});return {rows:duplicate?[]:[{invitation_id:'test'}]}},inviteUserByEmail:async email=>{emails++;assert.equal(email,'staff@example.test');return providerError?{error:true}:{data:{user:{id:newUid,email}}};}});
 return {service,calls,emails:()=>emails};
}
test('reject nonadmin, insufficient MFA and elevated new roles before database or email',async()=>{
 for(const options of [{role:'CASHIER'},{aal:'aal1'}]){
 const t=setup(options);assert.equal((await t.service.invite(req)).status,403);assert.equal(t.calls.length,0);assert.equal(t.emails(),0);}
 const t=setup();assert.equal((await t.service.invite({...req,role:'OWNER'})).status,400);assert.equal(t.emails(),0);
});
test('reserve, invite, pending membership; no active access or PBOS writes',async()=>{
 const t=setup();const r=await t.service.invite(req);assert.equal(r.state,'invited');assert.equal(t.emails(),1);
 assert.match(t.calls[0].sql,/on conflict/);assert.match(t.calls[1].sql,/'pending'/);assert.ok(t.calls.every(c=>!c.sql.includes('pbos.')));
});
test('duplicate reservation does not resend and ambiguous outcome requires review',async()=>{
 const t=setup({duplicate:true});assert.equal((await t.service.invite(req)).status,409);assert.equal(t.emails(),0);
 const f=setup({providerError:true});assert.equal((await f.service.invite(req)).reviewRequired,true);assert.match(f.calls[1].sql,/needs_review/);
});
test('separate activation binds scope and verified email',async()=>{
 const t=setup();const r=await t.service.activate({...req,invitationId:newUid});assert.equal(r.state,'activated');
 assert.match(t.calls[0].sql,/email_confirmed_at is not null/);assert.match(t.calls[0].sql,/m.status='pending'/);assert.deepEqual(t.calls[0].args,[newUid,req.organizationId,req.outletId,uid]);assert.equal(t.emails(),0);
});

test('revoke is audited, scoped, same-role and atomic without affecting Auth or PBOS',async()=>{
 const t=setup();const r=await t.service.revoke({...req,invitationId:newUid});
 assert.equal(r.state,'revoked');assert.equal(t.emails(),0);assert.equal(t.calls.length,1);
 assert.deepEqual(t.calls[0].args,[newUid,req.organizationId,req.outletId,uid]);
 assert.match(t.calls[0].sql,/for update of i/);
 assert.match(t.calls[0].sql,/i.invited_user_id<>\$4/);
 assert.match(t.calls[0].sql,/m.role=t.role/);
 assert.match(t.calls[0].sql,/revoked_by=\$4/);
 assert.match(t.calls[0].sql,/m.status in \('pending','active'\)/);
 assert.ok(!t.calls[0].sql.includes('pbos.')&&!t.calls[0].sql.includes('auth.users'));
 const d=setup({aal:'aal1'});assert.equal((await d.service.revoke({...req,invitationId:newUid})).status,403);assert.equal(d.calls.length,0);
 const c=setup({duplicate:true});assert.equal((await c.service.revoke({...req,invitationId:newUid})).status,409);
});
