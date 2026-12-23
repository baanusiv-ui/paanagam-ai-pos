import React,{useState} from 'react';
import {adminRequest} from './OwnerAdmin';
type Candidate={id:string;name:string;fields:Record<string,string|number|boolean|null>};
type Metadata={department:string;taxRate:string;taxInclusive:string;allergens:string;isVeg:string;packagingCost:string};
const blank=():Metadata=>({department:'',taxRate:'',taxInclusive:'',allergens:'',isVeg:'',packagingCost:''});
const number=(s:string)=>/^\d+(\.\d{1,2})?$/.test(s)?Number(s):NaN;
export function DisabledProductSave({candidates,token,busy,setBusy}:{candidates:Candidate[];token:()=>Promise<string|null>;busy:boolean;setBusy:(v:boolean)=>void}){
 const [metadata,setMetadata]=useState<Record<string,Metadata>>(()=>Object.fromEntries(candidates.map(c=>[c.id,blank()])));
 const [review,setReview]=useState<any>(null);
 const [error,setError]=useState('');
 const [result,setResult]=useState('');
 function field(id:string,k:keyof Metadata,value:string){
  setMetadata(old=>({...old,[id]:{...old[id],[k]:value}}));setReview(null);setError('');setResult('');
 }
 function items(){
  return candidates.map(c=>{
   const m=metadata[c.id],tax=number(m.taxRate),packaging=number(m.packagingCost);
   if(!m.department||!['yes','no'].includes(m.taxInclusive)||!['yes','no'].includes(m.isVeg)||!m.allergens.trim()||!Number.isFinite(tax)||tax>100||!Number.isFinite(packaging))throw Error('Complete every field for '+c.name);
   const allergens=m.allergens.trim()==='NONE'?[]:m.allergens.split(',').map(s=>s.trim());
   return {id:c.id,name:c.name,tamilName:String(c.fields.tamilName??''),category:String(c.fields.category??''),pricePaise:Number(c.fields.pricePaise),department:m.department,taxRatePercent:tax,taxInclusive:m.taxInclusive==='yes',allergens,isVeg:m.isVeg==='yes',packagingCostPaise:Math.round(packaging*100)};
  });
 }
 async function validate(){
  setBusy(true);setError('');setResult('');setReview(null);
  try{
   const response=await adminRequest(token,'reviewDisabledProducts',{items:items()});
   if(response?.status==='not_configured')throw Error('Restricted product saving has not been configured.');
   if(response?.status!=='review'||!response.token||!response.requestId||!Array.isArray(response.items))throw Error('Product review unavailable.');
   setReview(response);
  }catch(e){setError(e instanceof Error?e.message:'Product review unavailable')}
  finally{setBusy(false)}
 }
 async function save(){
  if(!review||busy||!window.confirm('Create '+review.items.length+' reviewed products? All will remain unavailable for billing.'))return;
  setBusy(true);setError('');setResult('');
  try{
   const response=await adminRequest(token,'saveDisabledProducts',{items:review.items,requestId:review.requestId,token:review.token});
   if(!['saved','already_saved'].includes(response?.status)||response.requestId!==review.requestId)throw Error('Save unconfirmed. Check current POS products.');
   setResult(response.count+' disabled products saved. BOM and stock approval are separate.');setReview(null);
  }catch(e){setError(e instanceof Error?e.message:'Save unconfirmed. Check current POS products.')}
  finally{setBusy(false)}
 }
 return <section aria-label="New product creation">
  <h3>Create disabled recipe products</h3>
  <p>Complete the required metadata for each product. Type NONE only if you have verified that no allergens need to be recorded. No recipe, stock, or billing activation is included.</p>
  {candidates.map(c=><fieldset key={c.id} disabled={busy}><legend>{c.name} · {c.id}</legend>
   <label>Department <select value={metadata[c.id].department} onChange={e=>field(c.id,'department',e.target.value)}><option value="">Select department</option>{['BEVERAGE','KITCHEN','BAKERY'].map(v=><option key={v}>{v}</option>)}</select></label>
   <label>Tax rate (%) <input inputMode="decimal" value={metadata[c.id].taxRate} onChange={e=>field(c.id,'taxRate',e.target.value)}/></label>
   <label>Tax inclusive <select value={metadata[c.id].taxInclusive} onChange={e=>field(c.id,'taxInclusive',e.target.value)}><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select></label>
   <label>Allergens (comma separated or NONE) <input value={metadata[c.id].allergens} onChange={e=>field(c.id,'allergens',e.target.value)}/></label>
   <label>Vegetarian <select value={metadata[c.id].isVeg} onChange={e=>field(c.id,'isVeg',e.target.value)}><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select></label>
   <label>Packaging cost INR <input inputMode="decimal" value={metadata[c.id].packagingCost} onChange={e=>field(c.id,'packagingCost',e.target.value)}/></label>
  </fieldset>)}
  <button type="button" disabled={busy||!!result} onClick={()=>void validate()}>Server review for creation</button>
  {review&&<><ul>{review.items.map((i:any)=><li key={i.id}>{i.name} · ₹{(i.pricePaise/100).toFixed(2)} · {i.department} · tax {i.taxRatePercent}% {i.taxInclusive?'inclusive':'exclusive'} · {i.isVeg?'vegetarian':'non-vegetarian'} · allergens {i.allergens.join(', ')||'none declared'} · packaging ₹{(i.packagingCostPaise/100).toFixed(2)} · unavailable for billing</li>)}</ul><button type="button" disabled={busy} onClick={()=>void save()}>Approve and create disabled products</button></>}
  {error&&<p role="alert">{error}</p>}{result&&<p role="status">{result}</p>}
 </section>;
}
