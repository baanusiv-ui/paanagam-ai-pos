import React,{useEffect,useState} from 'react';
import type {Manage} from './OpeningCatalogue';

const roles={CASHIER:'Cashier',BRANCH_MANAGER:'Manager',INVENTORY_MANAGER:'Inventory'};
type Staff={id:string;email:string;name:string;role:keyof typeof roles;state:string;claimed:boolean;expires?:string};
export function OutletStaff({command,admin=false,drafts=false}:{drafts?:boolean;admin?:boolean;command:Manage}){
 const [rows,set]=useState<Staff[]>([]);
 const [busy,lock]=useState(false);
 const [note,report]=useState('');
 const [invite,show]=useState<{email:string;code:string}>();
 async function run(op:string,staff?:Staff,details?:Record<string,string>){
  if(busy)return;
  if(['activate','deactivate','revoke','cancel'].includes(op)&&!window.confirm(
    op==='activate'?'Have you verified the identity and role of '+staff?.email+'?':op==='cancel'?'Invalidate this invitation?':'End all POS sessions for '+staff?.email+'?'))return;
  lock(true);report('');show(undefined);
  try{
   if(op!=='list'){
    const result=await command('staff',{op,id:staff?.id,...details});
    if(result.duplicate){report("This email already exists. Refresh the roster.");return;}
    if(result.code&&staff)show({email:staff.email,code:result.code});
    report(op==='add'&&admin?'Draft saved. Activation remains disabled.':op==='add'?'Staff saved. Choose Invite Staff to issue a code.':'Staff record updated.');
   }
   try{set(await command('staff',{op:'list'}));}
   catch{report(op==='add'?'Saved. Refresh the roster to view the entry.':'Roster unavailable. Sign in again with your owner Google account.');}
  }catch{report('Could not confirm staff changes. Refresh the roster and check for a duplicate email or expired session.');}
  finally{lock(false);}
 }
 useEffect(()=>{void run('list');},[]);
 return <section>
  <h3>Valayapatty · Staff</h3>
  <p>Owner · OWNER · Active</p>
  <form onSubmit={e=>{
   e.preventDefault();
   const fields=new FormData(e.currentTarget);
   void run('add',undefined,{name:String(fields.get('name')),email:String(fields.get('email')),role:String(fields.get('role'))});
  }}>
   <label>Full name <input name="name" maxLength={100} required/></label>
   <label>Work email <input name="email" type="email" maxLength={254} required/></label>
   <label>Role <select name="role">{Object.entries(roles).filter(([id])=>!drafts||id==="CASHIER").map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
   <button disabled={busy}>{drafts?'Save cashier draft':'Add Staff'}</button>
  </form>
  {drafts?<p>Saving a cashier draft does not enable sign-in or billing.</p>:<p>Cashiers handle billing and shifts. Managers can also refund and receive stock. Inventory staff can view stock and receive approved orders.</p>}
  <button disabled={busy} onClick={()=>run('list')}>Refresh roster</button>
  <p role="status">{note}</p>
  {invite&&<section>
   <strong>Send this code privately to {invite.email} only.</strong>
   <p>Use Accept invitation on the POS sign-in page within 24 hours. This single-use code replaces any previous code. No email is sent automatically.</p>
   <input aria-label="Private invitation code" readOnly value={invite.code} onFocus={e=>e.currentTarget.select()}/>
   <button onClick={()=>show(undefined)}>Hide code</button>
  </section>}
  {rows.map(s=><section key={s.id}>
   <h4>{s.name} · {roles[s.role]}</h4><p>{s.email} · {s.state==='reserved'?
    (!s.expires?'Draft':Date.parse(s.expires)<Date.now()?'Expired':s.claimed?(s.role==='BRANCH_MANAGER'?'Setting up MFA':'Claimed, signing in'):'Invitation issued'):
    s.state==='invited'?'Awaiting owner activation':s.state==='activated'?'Active':'Inactive'}</p>
   {!drafts&&<div className="xc-actions">
   {s.state==='reserved'&&<>{!admin&&<button disabled={busy} onClick={()=>run('invite',s)}>Invite Staff</button>}
   {s.expires&&<button disabled={busy} onClick={()=>run('cancel',s)}>Cancel invitation</button>}</>}
   {!admin&&['invited','revoked'].includes(s.state)&&<button disabled={busy} onClick={()=>run('activate',s)}>Activate</button>}
   {s.state==='activated'&&<><button disabled={busy} onClick={()=>run('deactivate',s)}>Deactivate</button>
   <button disabled={busy} onClick={()=>run('revoke',s)}>Revoke POS sessions</button></>}
   </div>}
  </section>)}
 </section>;
}
