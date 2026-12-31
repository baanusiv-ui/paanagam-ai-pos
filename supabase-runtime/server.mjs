import {authorizeAdmin} from './admin-grant.mjs';
import {OAuth2Client} from 'google-auth-library';
import {createGoogleOwnerStore} from './google-owner-store.mjs';
import {createGoogleOwnerAuthorization} from './google-owner-authorization.mjs';
import {createGoogleOwnerHttp,ownerOrigins} from './google-owner-http.mjs';
import {createGoogleChallenge,publicGoogleChallenge,createGoogleProofExchange,clientId} from './google-proof-exchange.mjs';
import {staffAuthorization} from './staff.mjs';
import {createHmac} from 'node:crypto';
// Isolated runtime composition; no production server import, no automatic grants.
import {createClient} from '@supabase/supabase-js';
import pg from 'pg';
import {createSupabaseMembershipGuard} from '../src/security/supabase-membership-guard.mjs';
const URL='https://dmazzhiyljwxwthkzsuv.supabase.co';
const expectedRole='paanagam_pos_runtime';
export function createVerifiedAuthAdapter(client){
 return async token=>{
  const claims=await client.auth.getClaims(token);
  if(claims.error||!claims.data?.claims)return {error:true};
  const user=await client.auth.getUser(token);
  if(user.error||!user.data?.user||user.data.user.id!==claims.data.claims.sub||
     !user.data.user.email_confirmed_at||user.data.user.is_anonymous===true)return {error:true};
  return {data:{claims:claims.data.claims}};
 };
}
// Owner proof remains independent from outlet staff verification.
export function createOwnerOnlyAuthorization(authorize){
 if(typeof authorize!=='function')throw new TypeError('Membership guard required');
 return async request=>{
  const result=await authorize(request);
  if(!result.ok)return result;
  if(result.role!=='OWNER'||result.aal!=='aal2'||result.organizationId!=='paanagam'||result.outletId!=='branch_valayapatty')return Object.freeze({ok:false,status:403});
  return result;
 };
}
export function googleOwnerPolicy(env){
 const mode=env.POS_OWNER_AUTH_POLICY??'required';
 if(mode==='required')return false;
 if(mode!=='google_only'||env.RENDER!=='true'||env.POS_EXPRESS_CANDIDATE!=='1'||
    !ownerOrigins.includes(env.POS_GOOGLE_OWNER_ORIGIN))
  throw Error('Invalid restricted Google owner settings');
 return true;
}
export async function createCandidateRuntime(env=process.env){
 if(env.PAANAGAM_SUPABASE_CANDIDATE!=='1')throw Error('Explicit candidate mode required');
 const publishable=env.SUPABASE_PUBLISHABLE_KEY;
 if(typeof publishable!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishable))throw Error('Missing publishable key');
 const uri=env.POS_SUPABASE_DATABASE_URL;
 if(!uri||!env.SUPABASE_DATABASE_CA)throw Error('Dedicated database URL and verified TLS CA required');
 const key=env.POS_OWNER_BROKER_KEY_HEX;
 if(!/^[a-f0-9]{64}$/.test(key??''))throw Error('Missing dedicated broker key');
 const target=new globalThis.URL(uri);
 const direct=target.hostname==='db.dmazzhiyljwxwthkzsuv.supabase.co';
 const pooled=/^aws-[0-9]+-ap-south-1\.pooler\.supabase\.com$/.test(target.hostname)
   &&target.hostname===env.POS_SESSION_POOLER_HOST;
 if(!['postgres:','postgresql:'].includes(target.protocol)||(!direct&&!pooled)||
    target.username!==(direct?expectedRole:expectedRole+'.dmazzhiyljwxwthkzsuv')||
    !target.password||target.pathname!=='/postgres'||(target.port&&target.port!=='5432')||
    target.search||target.hash)throw Error('Invalid database target');
 const pool=new pg.Pool({host:target.hostname,user:target.username,password:decodeURIComponent(target.password),
  port:5432,database:'postgres',ssl:{ca:env.SUPABASE_DATABASE_CA,rejectUnauthorized:true,servername:target.hostname},
  max:3,connectionTimeoutMillis:5000,statement_timeout:10000});
 try{
  const check=await pool.query("select current_user as role,rolsuper,rolbypassrls,has_schema_privilege(current_user,'pos','USAGE') as own_scope,has_schema_privilege(current_user,'pbos','USAGE') as other_scope,has_function_privilege(current_user,'pos.resolve_active_membership(uuid,uuid,text,text,text)','EXECUTE') as raw_access,has_function_privilege(current_user,'pos.verify_opening_owner(uuid,uuid,bigint,bytea)','EXECUTE') as resolver,rolcreaterole,rolcreatedb,rolreplication from pg_roles where rolname=current_user");
  const s=check.rows[0];
  if(!s||s.role!==expectedRole||s.rolsuper||s.rolbypassrls||!s.own_scope||s.other_scope||s.raw_access||s.rolcreaterole||s.rolcreatedb||s.rolreplication||!s.resolver)throw Error('Dedicated app-scoped database role not ready');
  const opening=await pool.query("select organization_id,outlet_id,opening_mode from pos.opening_scope where organization_id=$1 and outlet_id=$2",['paanagam','branch_valayapatty']);
  if(opening.rows.length!==1||opening.rows[0].opening_mode!=='FRESH_START')throw Error('Approved opening scope missing');
  const authClient=createClient(URL,publishable,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const verifyClaims=createVerifiedAuthAdapter(authClient);
  const query=(sql,params)=>pool.query(sql,params);
  const installed=await query("select to_regprocedure('pos.owner_mfa_v1(uuid,uuid,bigint,text,bytea)') is not null as ready");
  const checkOwnerMfa=async(uid,sid,exp,aal)=>{
   if(!installed.rows[0]?.ready)return false;
   const deadline=Math.min(exp,Math.floor(Date.now()/1000)+20);
   const message=['owner-mfa-v1','pos','paanagam','branch_valayapatty',aal,uid.toLowerCase(),sid.toLowerCase(),deadline].join(':');
   const proof=createHmac('sha256',Buffer.from(key,'hex')).update(message).digest();
   const result=await query('select pos.owner_mfa_v1($1,$2,$3,$4,$5) as allowed',[uid,sid,deadline,aal,proof]);
   return result.rows[0]?.allowed===true;
  };
  const enrollmentLookup=(uid,sid,exp)=>checkOwnerMfa(uid,sid,exp,'aal1');
  const ownerLookup=async(uid,sid,exp)=>{
   const deadline=Math.min(exp,Math.floor(Date.now()/1000)+20);
   const message=['v1','pos','paanagam','branch_valayapatty','aal2',uid.toLowerCase(),sid.toLowerCase(),deadline].join(':');
   const proof=createHmac('sha256',Buffer.from(key,'hex')).update(message).digest();
   const result=await query('select pos.verify_opening_owner($1,$2,$3,$4) as role',[uid,sid,deadline,proof]);
   if(result.rows[0]?.role==='OWNER')return 'OWNER';
   return await checkOwnerMfa(uid,sid,exp,'aal2')?'OWNER':null;
  };
  const owner=createOwnerOnlyAuthorization(createSupabaseMembershipGuard({verifyClaims,query,ownerLookup,enrollmentLookup}));
  // A staff lookup can accept an invitation. Restricted hosted trials use the read-only owner proof.
  const scope={organizationId:'paanagam',outletId:'branch_valayapatty'};
  if(googleOwnerPolicy(env)){
   if(!(await query('select pos_google.ready() as ready')).rows[0]?.ready)throw Error('Owner identity approval incomplete');
   const adminReady=installed.rows[0]?.ready===true&&(await query("select to_regprocedure('pos_google.owner_admin_v1(uuid,uuid,bigint,bytea)') is not null as ready")).rows[0]?.ready===true;
   const store=createGoogleOwnerStore({query,verifyClaims,key});
   const mode='google_only';
   const exchange=createGoogleProofExchange({app:'pos',googleClient:new OAuth2Client(clientId),store,
    report:stage=>console.warn('Google owner exchange failed',stage),
    createAuthClient:()=>createClient(URL,publishable,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})});
   const googleHttp=createGoogleOwnerHttp({mode,origin:env.POS_GOOGLE_OWNER_ORIGIN,
    previewAuthEnabled:env.POS_AISTUDIO_PREVIEW_AUTH_ENABLED==='1',store,exchange,
    createChallenge:createGoogleChallenge,publicChallenge:publicGoogleChallenge});
   const authorize=createGoogleOwnerAuthorization({mode,requiredOwner:owner,verifyClaims,lookup:store.lookup});
   return {pool,query,verifyClaims,authorize,publishable,scope,googleHttp,clientId,adminReady,
    cashierDraft:store.cashierDraft,
    async phoneActor(device){
     const deadline=Math.floor(Date.now()/1000)+20;
     const proof=createHmac('sha256',Buffer.from(key,'hex')).update('phone-cashier-v1:'+deadline+':'+device).digest();
     return (await query('select pos_google.phone_cashier_v1($1,$2,$3) as uid',[device,deadline,proof])).rows[0]?.uid;
    },
    async requestPhone(input){
     const payload=JSON.stringify(input),deadline=Math.floor(Date.now()/1000)+20;
     const proof=createHmac('sha256',Buffer.from(key,'hex')).update('cashier-phone-v1:'+deadline+':'+payload).digest();
     return (await query('select pos_google.request_cashier_phone($1,$2,$3) as ok',[payload,deadline,proof])).rows[0]?.ok===true;
    },
    authorizeAdmin:request=>authorizeAdmin({owner,verifyClaims,query,key},request),
    adminStaff:staffAuthorization({owner,verifyClaims,query,key})};
  }
  const authorize=env.RENDER==='true'?owner:staffAuthorization({owner,verifyClaims,query,key});
  return {pool,query,verifyClaims,authorize,publishable,scope};
 }catch(e){await pool.end();throw e;}
}
