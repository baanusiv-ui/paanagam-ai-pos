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
export async function createCandidateRuntime(env=process.env){
 if(env.PAANAGAM_SUPABASE_CANDIDATE!=='1')throw Error('Explicit candidate mode required');
 const publishable=env.SUPABASE_PUBLISHABLE_KEY;
 if(typeof publishable!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishable))throw Error('Missing publishable key');
 const uri=env.POS_SUPABASE_DATABASE_URL;
 if(!uri||!env.SUPABASE_DATABASE_CA)throw Error('Dedicated database URL and verified TLS CA required');
 const target=new globalThis.URL(uri);
 if(!['postgres:','postgresql:'].includes(target.protocol)||target.hostname!=='db.dmazzhiyljwxwthkzsuv.supabase.co'||!target.username||target.search)throw Error('Invalid direct database target');
 const pool=new pg.Pool({connectionString:uri,ssl:{ca:env.SUPABASE_DATABASE_CA,rejectUnauthorized:true},max:3,connectionTimeoutMillis:5000,statement_timeout:10000});
 try{
  const check=await pool.query("select current_user as role,rolsuper,rolbypassrls,has_schema_privilege(current_user,'pos','USAGE') as own_scope,has_schema_privilege(current_user,'pbos','USAGE') as other_scope,has_function_privilege(current_user,'pos.resolve_active_membership(uuid,uuid,text,text,text)','EXECUTE') as resolver from pg_roles where rolname=current_user");
  const s=check.rows[0];
  if(!s||s.role!==expectedRole||s.rolsuper||s.rolbypassrls||!s.own_scope||s.other_scope||!s.resolver)throw Error('Dedicated app-scoped database role not ready');
  const scope=await pool.query("select organization_id,outlet_id,opening_mode from pos.opening_scope where organization_id=$1 and outlet_id=$2",['paanagam','branch_valayapatty']);
  if(scope.rows.length!==1||scope.rows[0].opening_mode!=='FRESH_START')throw Error('Approved opening scope missing');
  const authClient=createClient(URL,publishable,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const verifyClaims=createVerifiedAuthAdapter(authClient);
  const query=(sql,params)=>pool.query(sql,params);
  const authorize=createSupabaseMembershipGuard({verifyClaims,query});
  const secret=env.POS_SUPABASE_AUTH_SECRET_KEY;
  if(typeof secret!=='string'||!/^sb_secret_[A-Za-z0-9_-]+$/.test(secret))throw Error('Server-only Auth invitation secret required');
  const admin=createClient(URL,secret,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const inviteUserByEmail=email=>admin.auth.admin.inviteUserByEmail(email,{redirectTo:env.POS_SUPABASE_INVITE_REDIRECT});
  const redirect=new globalThis.URL(env.POS_SUPABASE_INVITE_REDIRECT??'');
  if(redirect.protocol!=='https:'||redirect.username||redirect.password||redirect.search||redirect.hash||redirect.pathname!=='/supabase-candidate.html')throw Error('Approved candidate invitation redirect required');
  return {pool,query,verifyClaims,authorize,inviteUserByEmail,publishable,scope:{organizationId:'paanagam',outletId:'branch_valayapatty'}};
 }catch(e){await pool.end();throw e;}
}
