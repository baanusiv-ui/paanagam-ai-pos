import React,{useState} from 'react';
import {adminRequest} from './OwnerAdmin';
type Candidate={id:string;name:string;fields:Record<string,string|number|boolean|null>};
export function IngredientRegistration({candidates,token,busy,setBusy}:{candidates:Candidate[];token:()=>Promise<string|null>;busy:boolean;setBusy:(v:boolean)=>void}){
 const [metadata,setMetadata]=useState<Record<string,{perishable:string;shelfLifeDays:string;reorder:string}>>(()=>Object.fromEntries(candidates.map(c=>[c.id,{perishable:c.fields.category==='Packaging'?'no':String(c.fields.perishable??''),shelfLifeDays:String(c.fields.shelfLifeDays??''),reorder:String(c.fields.reorderLevel??(c.fields.category==='Packaging'?0:''))}])));
 const packagingOnly=candidates.every(c=>c.fields.category==='Packaging');
 const [review,setReview]=useState<any>(null),[error,setError]=useState(''),[result,setResult]=useState('');
 function edit(id:string,key:'perishable'|'shelfLifeDays'|'reorder',value:string){
  setMetadata(old=>({...old,[id]:{...old[id],[key]:value}}));setReview(null);setResult('');setError('');
 }
 function items(){
  return candidates.map(c=>{
   const m=metadata[c.id],perishable=m.perishable==='yes',reorder=Number(m.reorder),days=Number(m.shelfLifeDays);
   if(!['yes','no'].includes(m.perishable)||!/^\d+(\.\d{1,6})?$/.test(m.reorder)||!Number.isFinite(reorder)||reorder>1e8||perishable&&(!/^\d+$/.test(m.shelfLifeDays)||!Number.isInteger(days)||days<1||days>3650))throw Error('Complete required fields for '+c.name);
   return {id:c.id,name:c.name,unit:String(c.fields.unit),category:String(c.fields.category),reorderLevel:reorder,perishable,shelfLifeDays:perishable?days:null};
  });
 }
 async function validate(){
  setBusy(true);setReview(null);setResult('');setError('');
  try{
   const response=await adminRequest(token,'reviewIngredientRegistration',{items:items()});
   if(response?.status==='not_configured')throw Error('Restricted ingredient registration has not been configured.');
   if(response?.status!=='review'||!response.token||!Array.isArray(response.items)||!Array.isArray(response.added))throw Error('Registration review unavailable.');
   setReview(response);
  }catch(e){setError(e instanceof Error?e.message:'Registration review unavailable')}
  finally{setBusy(false)}
 }
 async function save(){
  if(!review||busy)return;
  setBusy(true);setError('');setResult('');
  try{
   const fresh=await adminRequest(token,'reviewIngredientRegistration',{items:review.items});
   if(fresh?.status!=='review'||!fresh.token||JSON.stringify(fresh.added)!==JSON.stringify(review.added))throw Error('Registration details changed. Review again.');
   const response=await adminRequest(token,'saveIngredientRegistration',{items:fresh.items,token:fresh.token});
   if(response?.status!=='saved'||response.count!==review.items.length)throw Error('Save unconfirmed. Check Import History before retrying.');
   setResult(response.count+' ingredients registered at zero stock. Record actual purchases separately.');setReview(null);
  }catch(e){setReview(null);setError((e instanceof Error?e.message:'Registration unconfirmed')+' Check Import History before retrying.')}
  finally{setBusy(false)}
 }
 return <section aria-label="Ingredient registration">
  <h3>Register ingredients at zero stock</h3>
  <p>Confirm storage units, reorder levels and perishability. Packaging uses nos; Premix uses g or whole nos and is created inactive until its approved production recipe is linked. Supplier and purchase costs must come from real receipts. No stock or finance entry is created.</p>
  {packagingOnly&&<p>{candidates.length} packaging items · zero reorder level (unless edited) · non-perishable · zero stock.</p>}
  <details open={!packagingOnly}><summary>Edit storage and reorder details</summary>
  {candidates.map(c=><fieldset key={c.id} disabled={busy}><legend>{c.name} · {c.id} · {String(c.fields.unit)}</legend>
   <label>Reorder level <input inputMode="decimal" value={metadata[c.id].reorder} onChange={e=>edit(c.id,'reorder',e.target.value)}/></label>
   <label>Perishable <select value={metadata[c.id].perishable} onChange={e=>edit(c.id,'perishable',e.target.value)}><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select></label>
   {metadata[c.id].perishable==='yes'&&<label>Shelf life days <input inputMode="numeric" value={metadata[c.id].shelfLifeDays} onChange={e=>edit(c.id,'shelfLifeDays',e.target.value)}/></label>}
  </fieldset>)}</details>
  <button type="button" disabled={busy||!!result} onClick={()=>void validate()}>Review registration</button>
  {review&&<><ul>{review.added.map((i:any)=><li key={i.id}>{i.name} · {i.storageUnit} · {i.category} · {i.defaultClassification} · {i.active===false?'inactive, recipe link required':'active'} · reorder {i.reorderLevel} · {i.perishable?'perishable, '+i.shelfLifeDays+' days':'non-perishable'} · uncosted · zero stock</li>)}</ul><button type="button" disabled={busy} onClick={()=>void save()}>Save registration</button></>}
  {error&&<p role="alert">{error}</p>}{result&&<p role="status">{result}</p>}
 </section>;
}
