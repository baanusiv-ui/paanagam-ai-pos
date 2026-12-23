import {createHmac} from 'node:crypto';
const grants=new WeakSet();
export const isAdminGrant=a=>grants.has(a);
export const adminOperations=['catalogue','editCatalogue','inventoryImport','billingMenu','saveMenuDisplay','stock','movements'];
export function adminMirror(a,user){
 return grants.has(a)&&(user===undefined||user?.uid===a.userId&&user.branchId===a.outletId&&user.active===false&&user.role==='CASHIER');
}
export async function authorizeAdmin({owner,verifyClaims,query,key},request){
 if(process.env.RENDER!=='true'||process.env.POS_OWNER_AUTH_POLICY!=='google_only'||process.env.POS_EXPRESS_CANDIDATE!=='1'||process.env.PAANAGAM_SUPABASE_CANDIDATE!=='1')return null;
 const access=await owner(request);
 if(!access?.ok||access.role!=='OWNER'||access.aal!=='aal2'||access.organizationId!=='paanagam'||access.outletId!=='branch_valayapatty')return null;
 const token=/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(request.authorization??'')?.[1];
 if(!token||token.length>16384)return null;
 const verified=await verifyClaims(token),c=verified?.data?.claims,now=Math.floor(Date.now()/1000);
 if(verified?.error||!c||c.aal!=='aal2'||c.sub!==access.userId||c.aud!=='authenticated'||c.role!=='authenticated'||c.is_anonymous!==false||
  c.iss!=='https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1'||!Number.isSafeInteger(c.exp)||c.exp<=now||c.nbf>now||
  !/^[0-9a-f-]{36}$/.test(c.session_id??'')||!/^[a-f0-9]{64}$/.test(key??''))return null;
 const until=Math.min(now+20,c.exp);
 const proof=createHmac('sha256',Buffer.from(key,'hex')).update(['owner-mfa-v1','pos','paanagam',access.outletId,'aal2',c.sub,c.session_id,until].join(':')).digest();
 const result=await query('select pos_google.owner_admin_v1($1,$2,$3,$4) as allowed',[c.sub,c.session_id,until,proof]);
 if(result.rows[0]?.allowed!==true)return null;
 const grant=Object.freeze({...access,authenticationMethod:'google_admin_aal2'});
 grants.add(grant);
 return grant;
}
