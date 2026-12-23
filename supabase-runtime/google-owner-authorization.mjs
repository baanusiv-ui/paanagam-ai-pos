// Owner-only adapter. Actual AAL is preserved; do not pass this result into
// a legacy AAL2-only write route as if it were elevated. Staff and high-risk routes
// retain their existing AAL2 requirements until individually reviewed.
// Retain session evidence only on the server. A cloned request body cannot mint a grant.
const grants=new WeakMap();
export function googleSession(access){
 const grant=grants.get(access);
 if(!grant||grant.exp<=Math.floor(Date.now()/1000)||process.env.RENDER!=='true'||
    process.env.POS_OWNER_AUTH_POLICY!=='google_only'||process.env.PAANAGAM_SUPABASE_CANDIDATE!=='1'||
    process.env.POS_EXPRESS_CANDIDATE!=='1')return undefined;
 return grant.sid;
}
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const issuer='https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1';
const deny=()=>Object.freeze({ok:false,status:403});
const unavailable=()=>Object.freeze({ok:false,status:503});
export function createGoogleOwnerAuthorization({mode='required',requiredOwner,verifyClaims,lookup,now=()=>Math.floor(Date.now()/1000)}={}){
 if(!['required','google_only'].includes(mode)||![requiredOwner,verifyClaims,lookup,now].every(f=>typeof f==='function'))throw Error('Trusted owner authorization dependencies required');
 return async function authorize(request={}){
  // Exact scope even if a future required-owner adapter is inadvertently broadened.
  if(request.organizationId!=='paanagam'||request.outletId!=='branch_valayapatty')return deny();
  try{
   if(mode==='required'){
    const strict=await requiredOwner(request);
    if(!strict?.ok)return strict?.status===403?deny():unavailable();
    return strict.role==='OWNER'&&strict.aal==='aal2'&&strict.organizationId===request.organizationId&&strict.outletId===request.outletId?strict:deny();
   }
   const authorization=request.authorization;
   if(typeof authorization!=='string'||authorization.length>16384)return deny();
   const match=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(authorization);
   if(!match)return deny();
   const verified=await verifyClaims(match[1]); // online Supabase user verification required
   const c=verified?.data?.claims,t=now();
   if(verified?.error||!c||c.iss!==issuer||c.aud!=='authenticated'||c.role!=='authenticated'||c.is_anonymous!==false||c.aal!=='aal1'||!uuid.test(c.sub??'')||!uuid.test(c.session_id??'')||!Number.isSafeInteger(c.exp)||c.exp<=t||(c.nbf!==undefined&&(!Number.isSafeInteger(c.nbf)||c.nbf>t)))return deny();
   const uid=c.sub.toLowerCase(),sid=c.session_id.toLowerCase();
   // Broker checks current session, exact owner membership, verified Google subject and expiry.
   if(await lookup(uid,sid,c.exp)!=='OWNER')return deny();
   const access=Object.freeze({ok:true,userId:uid,organizationId:'paanagam',outletId:'branch_valayapatty',role:'OWNER',aal:c.aal,authenticationMethod:'google_session'});
   grants.set(access,{sid,exp:c.exp});
   return access;
  }catch{return unavailable();}
 };
}
