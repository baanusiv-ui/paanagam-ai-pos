import React,{useState} from 'react';
import type {Manage} from './OpeningCatalogue';

export function ZeroOpening({command,done}:{command:Manage;done:()=>void}){
 const [payload,show]=useState('');
 const [busy,lock]=useState(false);
 const [error,report]=useState('');
 return <form className="xc-opening" onSubmit={async e=>{
  e.preventDefault();if(busy)return;
  const fields=Object.fromEntries(new FormData(e.currentTarget));
  if(typeof fields.cutoff!=='string'||!Number.isFinite(Date.parse(fields.cutoff))||new Date(fields.cutoff).toISOString()!==fields.cutoff){report('Enter the actual reconciliation cutoff in UTC ISO 8601 format.');return;}
  if(Date.parse(fields.cutoff)>Date.now()){report('The reconciliation cutoff cannot be in the future. Use the actual time when zero balances and legacy-write freeze were verified.');return;}
  lock(true);report('');
  try{
   const result=await command(payload?'approveZero':'previewZero',{...fields,legacyWritesFrozen:fields.frozen==='on',payload});
   if(payload)done();else show(result.payload);
  }catch{report('Opening not confirmed. Check outlet activity, current GST evidence and your verified owner session.');}
  finally{lock(false);}
 }}>
 <p>Valayapatty · GST unregistered · Inventory ₹0 · Financial balance ₹0</p>
 <p>Only for a new outlet with no existing activity. No stock or journal is created.</p>
 <p>Commercial opening: 20 December 2026, 5:00 AM IST. Use the actual reconciliation time below, not the future trading date.</p>
 <label>GST review reference<input required name="reviewReference" readOnly={!!payload} maxLength={100}/></label>
 <label>Evidence valid through<input required name="validThrough" type="date" readOnly={!!payload}/></label>
 <label>Actual reconciliation cutoff in UTC (ISO 8601)<input required name="cutoff" placeholder="YYYY-MM-DDTHH:mm:ss.sssZ" readOnly={!!payload}/></label>
 <label><input type="checkbox" required name="frozen"/> I verified the zero balances and confirmed legacy writes are frozen for this opening.</label>
 {payload&&<>
  <p>Review the exact statement below. Your verified owner MFA session approves it; the server rechecks the zero reconciliation and records the evidence. This is a solo-owner approval, not independent human review.</p>
  <textarea aria-label="Opening statement" readOnly value={payload} rows={6}/>
  <button type="button" disabled={busy} onClick={()=>show('')}>Revise statement</button>
 </>}
 <button disabled={busy}>{payload?'Approve zero opening':'Prepare statement'}</button>
 {error&&<p role="alert">{error}</p>}
 </form>;
}
