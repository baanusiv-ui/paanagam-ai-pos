import React,{useState} from 'react';
import type {Manage} from './OpeningCatalogue';

export function ZeroOpening({command,done}:{command:Manage;done:()=>void}){
 const [payload,show]=useState('');
 const [busy,lock]=useState(false);
 const [error,report]=useState('');
 return <form className="xc-opening" onSubmit={async e=>{
  e.preventDefault();if(busy)return;
  const fields=Object.fromEntries(new FormData(e.currentTarget));
  lock(true);report('');
  try{
   const result=await command(payload?'approveZero':'previewZero',{...fields,legacyWritesFrozen:fields.frozen==='on',payload});
   if(payload)done();else show(result.payload);
  }catch{report('Opening not confirmed. Check outlet activity, the trusted public keys, current GST evidence and both approvals.');}
  finally{lock(false);}
 }}>
 <p>Valayapatty · GST unregistered · Inventory ₹0 · Financial balance ₹0</p>
 <p>Only for a new outlet with no existing activity. No stock or journal is created.</p>
 <label>GST review reference<input required name="reviewReference" readOnly={!!payload} maxLength={100}/></label>
 <label>Evidence valid through<input required name="validThrough" type="date" readOnly={!!payload}/></label>
 <label>Cutoff in UTC (ISO 8601)<input required name="cutoff" placeholder="YYYY-MM-DDTHH:mm:ss.sssZ" readOnly={!!payload}/></label>
 <label><input type="checkbox" required name="frozen"/> I verified the zero balances and confirmed legacy writes are frozen for this opening.</label>
 {payload&&<>
  <p>Have the owner and independent verifier sign this exact UTF-8 text with their approved Ed25519 keys. Enter only base64 signatures.</p>
  <textarea aria-label="Opening statement" readOnly value={payload} rows={6}/>
  <label>Owner signature<input required name="ownerSignature" autoComplete="off"/></label>
  <label>Verifier signature<input required name="reviewerSignature" autoComplete="off"/></label>
  <button type="button" disabled={busy} onClick={()=>show('')}>Revise statement</button>
 </>}
 <button disabled={busy}>{payload?'Approve zero opening':'Prepare statement'}</button>
 {error&&<p role="alert">{error}</p>}
 </form>;
}
