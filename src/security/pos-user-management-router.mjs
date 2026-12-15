// Candidate route boundary. Mount only on the Supabase candidate server after
// providing the official Auth verifier, private SQL role and invitation provider.
// Never mount this with the legacy Firebase/demo session or admin credentials in the browser.
import express from 'express';
import {createSupabaseMembershipGuard} from './supabase-membership-guard.mjs';
import {createPosStaffInvitationService} from './pos-staff-invitations.mjs';

export function createPosUserManagementRouter({verifyClaims,query,inviteUserByEmail,organizationId,outletId}){
 if(typeof organizationId!=='string'||!organizationId.trim()||organizationId.length>128||
 typeof outletId!=='string'||!outletId.trim()||outletId.length>128||outletId==='ALL')throw Error('Explicit POS scope required');
 const authorize=createSupabaseMembershipGuard({verifyClaims,query});
 const service=createPosStaffInvitationService({authorize,query,inviteUserByEmail});
 const router=express.Router();
 router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
 router.use(express.json({limit:'8kb',strict:true}));
 const base=req=>({authorization:req.get('authorization'),organizationId,outletId});
 const reply=(res,result)=>res.status(result.status).json(result);
 const admin=async req=>{
  const a=await authorize(base(req));
  return a.ok&&['OWNER','SUPER_ADMIN','ADMIN'].includes(a.role)&&a.aal==='aal2'?a:null;
 };
 router.get('/session',async(req,res)=>{
  try{
   const a=await admin(req);if(!a)return reply(res,{ok:false,status:403});
   return reply(res,{ok:true,status:200,scope:{organizationId,outletId,role:a.role,aal:a.aal}});
  }catch{return reply(res,{ok:false,status:503});}
 });
 router.get('/invitations',async(req,res)=>{
  try{
   if(!await admin(req))return reply(res,{ok:false,status:403});
   const r=await query('select invitation_id,display_name,email,role,state,created_at,revoked_at from pos.staff_invitations where organization_id=$1 and outlet_id=$2 order by created_at desc, invitation_id limit 100',[organizationId,outletId]);
   return reply(res,{ok:true,status:200,invitations:r.rows});
  }catch{return reply(res,{ok:false,status:503});}
 });
 router.post('/invitations',async(req,res)=>{
  const b=req.body;
  if(!req.is('application/json')||!b||typeof b!=='object'||Array.isArray(b)||
   Object.keys(b).some(k=>!['displayName','email','role'].includes(k)))return reply(res,{ok:false,status:400});
  return reply(res,await service.invite({...base(req),displayName:b.displayName,email:b.email,role:b.role}));
 });
 router.post('/invitations/:id/activate',async(req,res)=>{
  const b=req.body;
  if(!req.is('application/json')||!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==0)return reply(res,{ok:false,status:400});
  return reply(res,await service.activate({...base(req),invitationId:req.params.id}));
 });
 router.post('/invitations/:id/revoke',async(req,res)=>{
  const b=req.body;
  if(!req.is('application/json')||!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==0)return reply(res,{ok:false,status:400});
  return reply(res,await service.revoke({...base(req),invitationId:req.params.id}));
 });
 router.use((err,_req,res,_next)=>reply(res,{ok:false,status:err?.status===413?413:400}));
 return router;
}
