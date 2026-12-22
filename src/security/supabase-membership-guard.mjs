// Candidate-only authorization adapter. No Firebase/live routing change.
// verifyClaims must be a trusted server adapter to supabase.auth.getClaims(token).
// query must be a parameterized database connection with only approved app privileges.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const scopeOk=value=>typeof value==='string'&&value.length>0&&value.length<=128&&value.trim()===value;
const issuer='https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1';
const allowedRoles=new Set(["SUPER_ADMIN","OWNER","ADMIN","FRANCHISE_OWNER","BRANCH_MANAGER","ACCOUNTANT","INVENTORY_MANAGER","PURCHASE_MANAGER","MARKETING_MANAGER","CASHIER","KITCHEN_STAFF","HOUSEKEEPING_STAFF","MAINTENANCE_STAFF","AUDITOR","CUSTOMER"]);
// MFA (aal2) is mandatory for owner/manager-level roles. CASHIER and INVENTORY_MANAGER are intentionally excluded.
const privilegedRoles=new Set(["SUPER_ADMIN","OWNER","ADMIN","FRANCHISE_OWNER","BRANCH_MANAGER","ACCOUNTANT","PURCHASE_MANAGER","MARKETING_MANAGER","AUDITOR"]);
const denied=()=>Object.freeze({ok:false,status:403});
const unavailable=()=>Object.freeze({ok:false,status:503});
export function createSupabaseMembershipGuard({verifyClaims,query,ownerLookup,enrollmentLookup,now=()=>Math.floor(Date.now()/1000)}){
 if(typeof verifyClaims!=='function'||typeof query!=='function')throw new TypeError('Trusted verifier and query are required');
 return async function authorize({authorization,organizationId,outletId}={}){
  if(typeof authorization!=='string'||authorization.length>16384||!scopeOk(organizationId)||!scopeOk(outletId)||outletId==='ALL'||organizationId==='ALL')return denied();
  const match=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(authorization);
  if(!match)return denied();
  let c;
  try{
   const {data,error}=await verifyClaims(match[1]);
   if(error||!data?.claims)return denied();
   c=data.claims;
  }catch{return unavailable();}
  if(c.iss!==issuer||c.role!=='authenticated'||c.is_anonymous===true||
     !(c.aud==='authenticated'||(Array.isArray(c.aud)&&c.aud.includes('authenticated')))||
     !Number.isSafeInteger(c.exp)||c.exp<=now()||
     (c.nbf!==undefined&&(!Number.isSafeInteger(c.nbf)||c.nbf>now()))||
     typeof c.sub!=='string'||!UUID.test(c.sub)||
     typeof c.session_id!=='string'||!UUID.test(c.session_id)||
     !['aal1','aal2'].includes(c.aal))return denied();
  try{
   if(ownerLookup){
    if(organizationId!=='paanagam'||outletId!=='branch_valayapatty')return denied();
    if(c.aal==='aal1'){
     if(enrollmentLookup&&await enrollmentLookup(c.sub,c.session_id,c.exp)===true)
      return Object.freeze({ok:false,status:403,ownerEnrollment:true});
     return denied();
    }
    const role=await ownerLookup(c.sub,c.session_id,c.exp);
    if(role!=='OWNER')return denied();
    return Object.freeze({ok:true,userId:c.sub,organizationId,outletId,role,aal:c.aal});
   }
   const result=await query('select pos.resolve_active_membership($1::uuid,$2::uuid,$3::text,$4::text,$5::text) as role',[c.sub,c.session_id,organizationId,outletId,c.aal]);
   const role=result?.rows?.length===1?result.rows[0]?.role:null;
   if(!allowedRoles.has(role)||(privilegedRoles.has(role)&&c.aal!=='aal2'))return denied();
   return Object.freeze({ok:true,userId:c.sub,organizationId,outletId,role,aal:c.aal});
  }catch{return unavailable();}
 };
}
