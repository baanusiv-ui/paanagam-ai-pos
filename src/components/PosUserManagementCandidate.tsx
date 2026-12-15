import React,{useEffect,useState} from 'react';
import {PosUserManagementPanel} from './PosUserManagementPanel';
type Scope={organizationId:string;outletId:string;role:string;aal:string};
type Invitation={invitation_id:string;display_name:string;email:string;role:string;state:string};
type Result={ok:boolean;status:number;invitationId?:string;state?:string;reviewRequired?:boolean;scope?:Scope;invitations?:Invitation[]};
// The candidate authentication shell provides a fresh verified session token.
// Do not pass a Firebase token, PIN, secret key or manually decoded role claims.
export function PosUserManagementCandidate({getAccessToken}:{getAccessToken:()=>Promise<string|null>}){
 const [scope,setScope]=useState<Scope|null>(null),[rows,setRows]=useState<Invitation[]>([]),[message,setMessage]=useState('Checking authorized session…');
 const [confirmRevoke,setConfirmRevoke]=useState<string|null>(null),[revoking,setRevoking]=useState(false),[revokeMessage,setRevokeMessage]=useState('');
 const request=async(path:string,body?:object):Promise<Result>=>{
  const token=await getAccessToken();if(!token)return {ok:false,status:401};
  const response=await fetch('/api/pos/user-management'+path,{method:body===undefined?'GET':'POST',credentials:'omit',cache:'no-store',headers:{Authorization:'Bearer '+token,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const r=await response.json() as Result;
  return {...r,status:response.status,ok:response.ok&&r.ok===true};
 };
 const refresh=async()=>{const r=await request('/invitations');if(!r.ok){setRows([]);setScope(null);setMessage('Authorized session required.');return;}setRows(r.invitations??[]);};
 useEffect(()=>{
  let cancelled=false;
  setScope(null);setRows([]);setMessage('Checking authorized session…');
  void(async()=>{try{const r=await request('/session');if(cancelled)return;if(!r.ok||!r.scope){setMessage('Owner or administrator MFA session required.');return;}const list=await request('/invitations');if(cancelled)return;if(!list.ok){setMessage('User management unavailable.');return;}setRows(list.invitations??[]);setScope(r.scope);setMessage('');}catch{if(!cancelled)setMessage('User management unavailable.');}})();
  return()=>{cancelled=true;};
 },[getAccessToken]);
 const revoke=async(id:string)=>{
  if(revoking||confirmRevoke!==id)return;
  setRevoking(true);setRevokeMessage('');
  try{
   const r=await request('/invitations/'+encodeURIComponent(id)+'/revoke',{});
   setRevokeMessage(r.ok?'POS access revoked. Other applications are unaffected.':'Revocation not confirmed. Refresh the invitation list and review.');
   await refresh();
  }catch{setRevokeMessage('Revocation outcome uncertain. Review before retrying.');}
  finally{setConfirmRevoke(null);setRevoking(false);}
 };
 if(!scope)return <p role="status">{message}</p>;
 return <div className="space-y-4">
  <PosUserManagementPanel key={scope.organizationId+'/'+scope.outletId} scope={scope}
   invite={async body=>{const r=await request('/invitations',body);await refresh();return r;}}
   activate={async id=>{const r=await request('/invitations/'+encodeURIComponent(id)+'/activate',{});await refresh();return r;}}/>
  <section className="rounded-xl border p-4 space-y-2"><h3 className="font-semibold">Invitation status</h3>
   {rows.length===0?<p>No invitations for this outlet.</p>:rows.map(row=><div key={row.invitation_id} className="border-b py-2 break-words"><p>{row.display_name} — {row.role.replaceAll('_',' ')}</p><p className="text-sm">{row.email} · {row.state.replaceAll('_',' ')}</p><p className="text-xs">Invitation ID: {row.invitation_id}</p>
    {['invited','activated'].includes(row.state)&&<>{confirmRevoke===row.invitation_id?<div><p>Revoke this user's POS access at this outlet? PBOS and the shared login will not be deleted.</p><button type="button" disabled={revoking} onClick={()=>void revoke(row.invitation_id)}>Confirm revoke</button><button type="button" disabled={revoking} onClick={()=>setConfirmRevoke(null)}>Cancel</button></div>:<button type="button" disabled={revoking} onClick={()=>setConfirmRevoke(row.invitation_id)}>Revoke POS access</button>}</>}
    </div>)}
   <p role="status">{revokeMessage}</p>
  </section>
 </div>;
}
