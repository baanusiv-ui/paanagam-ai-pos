import React,{useState} from 'react';
const roles=['BRANCH_MANAGER','CASHIER','KITCHEN_STAFF','ACCOUNTANT','INVENTORY_MANAGER','PURCHASE_MANAGER','MARKETING_MANAGER','HOUSEKEEPING_STAFF','MAINTENANCE_STAFF','AUDITOR'] as const;
type StaffRole=typeof roles[number];
type InviteResult={ok:boolean;status:number;invitationId?:string;state?:string;reviewRequired?:boolean};
type Props={scope:{organizationId:string;outletId:string;role:string;aal:string};invite:(input:{displayName:string;email:string;role:StaffRole})=>Promise<InviteResult>;activate:(invitationId:string)=>Promise<InviteResult>};
// Render only with the verified Supabase session and authenticated server transport.
// This component never reads or stores credentials and does not use the legacy PIN directory.
export function PosUserManagementPanel({scope,invite,activate}:Props){
 const [name,setName]=useState(''),[email,setEmail]=useState(''),[role,setRole]=useState<StaffRole>('CASHIER'),[invitationId,setInvitationId]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 if(!['OWNER','SUPER_ADMIN','ADMIN'].includes(scope.role)||scope.aal!=='aal2')return <p>Verified owner or administrator with MFA required.</p>;
 const run=async(action:()=>Promise<InviteResult>)=>{
  if(busy)return;
  setBusy(true);setMessage('');
  try{const r=await action();if(r.invitationId)setInvitationId(r.invitationId);
   setMessage(r.ok?(r.state==='activated'?'POS access approved.':'Invitation issued. Access pending email verification and approval.'):(r.reviewRequired?'Invitation outcome needs reconciliation. Do not resend.':r.status===409?'Cannot proceed: duplicate invitation or verification/approval still pending.':'Request rejected or unavailable.'));
  }catch{setMessage('Request outcome uncertain. Reconcile before retrying.');}finally{setBusy(false);}
 };
 return <section className="rounded-xl border p-4 space-y-3">
  <h2 className="font-bold">POS User Management</h2>
  <p className="text-sm">Invite staff for {scope.outletId}. Public registration remains disabled. Each new account needs email verification and separate POS approval.</p>
  <form className="grid gap-3" onSubmit={e=>{e.preventDefault();void run(()=>invite({displayName:name,email,role}));}}>
   <label>Full name<input className="block w-full rounded border p-2 bg-transparent" required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>
   <label>Email<input className="block w-full rounded border p-2 bg-transparent" required type="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/></label>
   <label>POS role<select className="block w-full rounded border p-2 bg-transparent" value={role} onChange={e=>setRole(e.target.value as StaffRole)}>{roles.map(r=><option key={r} value={r}>{r.replaceAll('_',' ')}</option>)}</select></label>
   <button className="min-h-11 rounded bg-[#6B1D2F] text-white px-4" disabled={busy} type="submit">Send invitation</button>
  </form>
  <form className="grid gap-3" onSubmit={e=>{e.preventDefault();void run(()=>activate(invitationId.trim()));}}>
   <label>Invitation ID<input className="block w-full rounded border p-2 bg-transparent" required value={invitationId} onChange={e=>setInvitationId(e.target.value)}/></label>
   <button type="submit" disabled={busy} className="min-h-11 rounded border px-4">Approve verified user</button>
  </form>
  <p role="status">{message}</p>
 </section>;
}
