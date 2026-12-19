import React,{useState} from 'react';
import type {Manage} from './OpeningCatalogue';
import type {trialEvidence} from '../../services/trialReview';

type View=ReturnType<typeof trialEvidence>&{
 review?:{reviewer:string;at:string;refs:string[]};reviewHash?:string;approval?:{owner:string;at:string}
};
const checks={
 noCash:'Both Lemon Tea bills were trials. No cash changed hands.',
 noUpi:'The merchant statement confirms no ₹20 UPI transfer.',
 simulatedDrawer:'The ₹100 float and ₹500 count were simulated. No real excess remains.',
 noStock:'No ingredients or stock moved.'
};
export function TrialReview({owner,command,refresh}:{owner:boolean;command:Manage;refresh:()=>Promise<unknown>}){
 const [view,set]=useState<View>();
 const [busy,lock]=useState(false);
 const [message,say]=useState('');
 async function run(fields?:FormData){
  if(busy)return;
  lock(true);say('');
  try{
   if(fields&&view){
    const input={...Object.fromEntries(fields),version:view.version,reviewHash:view.reviewHash,
     ...Object.fromEntries(Object.keys(checks).map(k=>[k,fields.has(k)]))};
    await command(owner?'trialApprove':'trialReview',input);
    set(undefined);
    say('Recorded. Refresh to verify the audit entry.');
    await refresh();
   }else set(await command('trialPreview'));
  }catch{
   set(undefined);
   say('Review unavailable or changed. Reload evidence and check the recorded status before trying again.');
  }finally{lock(false);}
 }
 return <section>
  <h3>18 December 2026 · Trial reconciliation</h3>
  <button disabled={busy} onClick={()=>run()}>Load trial evidence</button>
  <p role="status">{message}</p>
  {view&&<>
   {view.links.map(l=><p key={l.saleId}>{l.bill} · {l.method} ₹{l.amountPaise/100}</p>)}
   <p>Shift {view.shiftId} · ₹100 opening + ₹60 cash = ₹160 expected. Counted ₹500. Excess ₹340.</p>
   <p>Approval excludes ₹80 from commercial reports and records a ₹340 count exception. Original bills and balances stay intact. No refund or cash posting occurs.</p>
   {view.review&&<p>Reviewed by {view.review.reviewer} at {view.review.at}. Cash, UPI and count references: {view.review.refs.join(' · ')}</p>}
   {view.approval?<p>Approved by {view.approval.owner} at {view.approval.at}</p>:
    owner!==Boolean(view.review)?<p>{owner?'An independent branch manager must review first.':'Awaiting owner approval.'}</p>:
    <form onSubmit={e=>{e.preventDefault();void run(new FormData(e.currentTarget));}}>
     <fieldset disabled={busy}>
      <legend>Stop if any amount was real or remains uncertain.</legend>
      {!owner&&<div className="ops-grid">{Object.entries({cashRef:'Cash evidence',upiRef:'Merchant statement',countRef:'Count explanation'}).map(([k,label])=>
       <label key={k}>{label} reference<input name={k} required minLength={4} maxLength={80}/></label>)}</div>}
      {Object.entries(checks).map(([k,label])=><p key={k}><label><input type="checkbox" required name={k}/> {label}</label></p>)}
      <button type="submit">{owner?'Approve trial exclusion and count exception':'Attest evidence for owner review'}</button>
     </fieldset>
    </form>}
  </>}
 </section>;
}
