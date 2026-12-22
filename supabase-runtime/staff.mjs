import {createHmac} from 'node:crypto';
const outlet='branch_valayapatty';
const roles=['BRANCH_MANAGER','CASHIER','INVENTORY_MANAGER'];
const deny={ok:false,status:403};
export function staffAuthorization({owner,verifyClaims,query,key}){
 return async function authorize(request,action){
  if(request.organizationId!=='paanagam'||request.outletId!==outlet)return deny;
  const verified=await owner(request);
  if(action&&(!verified.ok||verified.role!=='OWNER'||verified.aal!=='aal2'||
   !['list','add','invite','cancel','activate','deactivate','revoke'].includes(action.op)))return deny;
  if(!action&&(verified.ok||verified.ownerEnrollment||verified.status!==403))return verified;
  const token=/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(request.authorization??'')?.[1];
  if(!token||token.length>16384)return deny;
  const c=(await verifyClaims(token))?.data?.claims;
  const now=Math.floor(Date.now()/1000);
  if(!c||c.iss!=='https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1'||c.aud!=='authenticated'||c.role!=='authenticated'||
    !Number.isSafeInteger(c.exp)||c.exp<=now||c.nbf>now||!['aal1','aal2'].includes(c.aal)||
    ![c.sub,c.session_id].every(x=>typeof x==='string'&&/^[0-9a-f-]{36}$/.test(x))||
    (action&&(c.sub!==verified.userId||c.aal!=='aal2')))return deny;
  const deadline=Math.min(c.exp,now+20);
  const body=JSON.stringify(action??{op:'lookup'});
  const sign=message=>createHmac('sha256',Buffer.from(key,'hex')).update(message).digest();
  const suffix=[c.sub,c.session_id,deadline].join(':');
  const proof=sign('staff-v1:pos:paanagam:'+outlet+':'+suffix+':'+body);
  const ownerProof=action?sign('v1:pos:paanagam:'+outlet+':aal2:'+suffix):null;
  const result=(await query('select pos.staff_broker_v1($1,$2,$3,$4,$5,$6) as result',
    [c.sub,c.session_id,deadline,body,proof,ownerProof])).rows[0]?.result;
  if(action)return {ok:true,result};
  if(!roles.includes(result?.role)||(result?.role==='BRANCH_MANAGER'&&c.aal!=='aal2'))return {...deny,enroll:result?.enroll===true,pending:result?.pending===true};
  return Object.freeze({ok:true,userId:c.sub,organizationId:'paanagam',outletId:outlet,role:result.role,name:result.name,aal:c.aal});
 };
}
