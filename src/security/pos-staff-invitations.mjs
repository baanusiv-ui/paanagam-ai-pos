// Server-only POS onboarding. Inject the verified Supabase membership guard,
// private parameterized SQL connection and server-side auth.admin.inviteUserByEmail.
// No client role headers, public signup, generated PIN, automatic retries or PBOS grants.
import {randomUUID} from 'node:crypto';
export const STAFF_ROLES=Object.freeze(['BRANCH_MANAGER','CASHIER','KITCHEN_STAFF','ACCOUNTANT','INVENTORY_MANAGER','PURCHASE_MANAGER','MARKETING_MANAGER','HOUSEKEEPING_STAFF','MAINTENANCE_STAFF','AUDITOR']);
const roles=new Set(STAFF_ROLES);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const invalid=()=>({ok:false,status:400});
const denied=()=>({ok:false,status:403});
const conflict=()=>({ok:false,status:409});
const unavailable=()=>({ok:false,status:503});
const normalizeEmail=v=>typeof v==='string'?v.trim().toLowerCase():'';
const validEmail=v=>v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
export function createPosStaffInvitationService({authorize,query,inviteUserByEmail}){
 if(![authorize,query,inviteUserByEmail].every(x=>typeof x==='function'))throw Error('Trusted server dependencies required');
 async function actor(request){
  const a=await authorize({authorization:request.authorization,organizationId:request.organizationId,outletId:request.outletId});
  return a?.ok===true&&['OWNER','SUPER_ADMIN','ADMIN'].includes(a.role)&&a.aal==='aal2'&&uuid.test(a.userId)&&a.organizationId===request.organizationId&&a.outletId===request.outletId?a:null;
 }
 return Object.freeze({
 async invite(request){
  try{
   const a=await actor(request);if(!a)return denied();
   const email=normalizeEmail(request.email),name=typeof request.displayName==='string'?request.displayName.trim():'';
   if(!validEmail(email)||!name||name.length>100||!roles.has(request.role))return invalid();
   const id=randomUUID(),scope=[a.organizationId,a.outletId];
   // Reserve before external email dispatch. Unique email per outlet blocks blind retries.
   const reserved=await query("insert into pos.staff_invitations(invitation_id,organization_id,outlet_id,email,display_name,role,requested_by) values ($1,$2,$3,$4,$5,$6,$7) on conflict (organization_id,outlet_id,email) do nothing returning invitation_id",[id,...scope,email,name,request.role,a.userId]);
   if(reserved.rows?.length!==1)return conflict();
   let user;
   try{
    const result=await inviteUserByEmail(email);
    if(result?.error||!uuid.test(result?.data?.user?.id??'')||normalizeEmail(result?.data?.user?.email)!==email)throw Error('Invite outcome requires review');
    user=result.data.user;
   }catch{
    await query("update pos.staff_invitations set state='needs_review',updated_at=now() where invitation_id=$1 and state='reserved'",[id]);
    return {ok:false,status:409,invitationId:id,reviewRequired:true};
   }
   // Atomically store the new user identity and pending membership. Never overwrite an existing membership.
   const saved=await query("with m as (insert into pos.auth_memberships(user_id,organization_id,outlet_id,role,status) select $2,i.organization_id,i.outlet_id,i.role,'pending' from pos.staff_invitations i join auth.users u on u.id=$2 and lower(u.email)=i.email where i.invitation_id=$1 and i.state='reserved' on conflict do nothing returning user_id) update pos.staff_invitations set state='invited',invited_user_id=$2,updated_at=now() where invitation_id=$1 and state='reserved' and exists(select 1 from m) returning invitation_id",[id,user.id]);
   if(saved.rows?.length!==1){await query("update pos.staff_invitations set state='needs_review',updated_at=now() where invitation_id=$1 and state='reserved'",[id]);return {ok:false,status:409,invitationId:id,reviewRequired:true};}
   return {ok:true,status:201,invitationId:id,state:'invited'};
  }catch{return unavailable();}
 },
 async activate(request){
  try{
   const a=await actor(request);if(!a)return denied();
   if(typeof request.invitationId!=='string'||!uuid.test(request.invitationId))return invalid();
   // Activate only a verified, nonanonymous, nonbanned account with matching pending role.
   // Existing private membership resolver separately enforces privileged-user MFA.
   const r=await query("with target as (select i.invitation_id,i.invited_user_id,i.role,i.organization_id,i.outlet_id from pos.staff_invitations i join auth.users u on u.id=i.invited_user_id and lower(u.email)=i.email where i.invitation_id=$1 and i.organization_id=$2 and i.outlet_id=$3 and i.state='invited' and u.email_confirmed_at is not null and u.deleted_at is null and u.is_anonymous=false and (u.banned_until is null or u.banned_until<=now()) for update of i), m as (update pos.auth_memberships m set status='active',approval_ref='pos-invite:'||$1::text,approved_at=now() from target t where m.user_id=t.invited_user_id and m.organization_id=t.organization_id and m.outlet_id=t.outlet_id and m.role=t.role and m.status='pending' returning m.user_id) update pos.staff_invitations set state='activated',approved_by=$4,approved_at=now(),updated_at=now() where invitation_id=$1 and exists(select 1 from m) returning invitation_id",[request.invitationId,a.organizationId,a.outletId,a.userId]);
   return r.rows?.length===1?{ok:true,status:200,state:'activated'}:conflict();
  }catch{return unavailable();}
 },
 async revoke(request){
  try{
   const a=await actor(request);if(!a)return denied();
   if(typeof request.invitationId!=='string'||!uuid.test(request.invitationId))return invalid();
   // Lock the same invitation row as activation. Revocation is atomic, scoped and terminal.
   // Never revoke an owner, a changed-role membership, the acting user or PBOS access.
   const r=await query("with target as (select i.invitation_id,i.invited_user_id,i.role,i.organization_id,i.outlet_id from pos.staff_invitations i where i.invitation_id=$1 and i.organization_id=$2 and i.outlet_id=$3 and i.state in ('invited','activated') and i.invited_user_id<>$4 and i.role not in ('OWNER','SUPER_ADMIN','ADMIN','FRANCHISE_OWNER') for update of i), m as (update pos.auth_memberships m set status='revoked' from target t where m.user_id=t.invited_user_id and m.organization_id=t.organization_id and m.outlet_id=t.outlet_id and m.role=t.role and m.status in ('pending','active') returning m.user_id) update pos.staff_invitations set state='revoked',revoked_by=$4,revoked_at=now(),updated_at=now() where invitation_id=$1 and exists(select 1 from m) returning invitation_id",[request.invitationId,a.organizationId,a.outletId,a.userId]);
   return r.rows?.length===1?{ok:true,status:200,state:'revoked'}:conflict();
  }catch{return unavailable();}
 }
 });
}
