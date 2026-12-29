import React,{useEffect,useState} from 'react';
export function FilterCoffeeRelease({command}:{command:(op:string,input?:unknown)=>Promise<any>}){
 const [status,setStatus]=useState('loading'),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[review,setReview]=useState<any>();
 const [powder,setPowder]=useState(''),[water,setWater]=useState(''),[yieldMl,setYield]=useState(''),[prepared,setPrepared]=useState('');
 const [refrigerated,setRefrigerated]=useState(false),[notDeducted,setNotDeducted]=useState(false),[allRemaining,setRemaining]=useState(false),[publish,setPublish]=useState(false);
 const reread=()=>command('filterCoffeeReleaseStatus').then(r=>setStatus(r.status)).catch(()=>setStatus('unavailable'));
 useEffect(()=>{void reread()},[command]);
 if(status==='released')return <section aria-label="Filter Coffee release"><h3>Filter Coffee initial release</h3><p>Initial release already recorded. A new batch needs the authorised production workflow.</p></section>;
 if(status!=='not_released')return null;
 function clear(){setReview(undefined);setMessage('');}
 async function preview(e:React.FormEvent){
  e.preventDefault();if(busy)return;setBusy(true);clear();
  try{
   const at=new Date(prepared.length===16?prepared+':00+05:30':prepared+'+05:30').toISOString();
   const input={powderGrams:Number(powder),waterMl:Number(water),actualYieldMl:Number(yieldMl),preparedAt:at,refrigerated,rawNotAlreadyDeducted:notDeducted,allOutputRemaining:allRemaining,publishWeb:publish};
   const r=await command('reviewFilterCoffeeRelease',input);
   if(r.status!=='review')throw Error('Review unavailable');setReview(r);
  }catch{setMessage('Cannot preview. Recheck the batch, current stock, expiry, owner access and release settings.')}finally{setBusy(false)}
 }
 async function commit(){
  if(!review||busy)return;
  if(!window.confirm('Record the measured decoction and its exact FIFO raw consumption, approve the two recipes and enable only Filter Coffee at its existing ₹20 price?'))return;
  const snapshot=review;setBusy(true);setReview(undefined);
  try{const r=await command('confirmFilterCoffeeRelease',{input:snapshot.input,token:snapshot.token});if(r.status!=='saved')throw Error('Unconfirmed');
   setMessage('Release recorded. Reload the billing register.');setStatus('released');
  }catch{setMessage('Release not confirmed. Reload its status before retrying.');await reread()}finally{setBusy(false)}
 }
 return <section aria-label="Filter Coffee release">
  <h3>Initial Filter Coffee release · ₹20 / 90 ml</h3>
  <p>Single first release. Sale uses 20 ml verified decoction, milk 70 ml and sugar 5 g. Powder is consumed only in production. Expiry is capped at 48 hours from preparation.</p>
  <form onSubmit={preview}>
   <fieldset disabled={busy}><legend>Measured batch</legend>
    <label>Powder grams<input type="number" min="0.000001" step="any" required value={powder} onChange={e=>{setPowder(e.target.value);clear()}}/></label>
    <label>Water ml<input type="number" min="0.000001" step="any" required value={water} onChange={e=>{setWater(e.target.value);clear()}}/></label>
    <label>Actual unused decoction ml<input type="number" min="0.000001" step="any" required value={yieldMl} onChange={e=>{setYield(e.target.value);clear()}}/></label>
    <label>Preparation time (IST)<input type="datetime-local" required value={prepared} onChange={e=>{setPrepared(e.target.value);clear()}}/></label>
    <label><input type="checkbox" required checked={refrigerated} onChange={e=>{setRefrigerated(e.target.checked);clear()}}/>Refrigerated according to the kitchen SOP</label>
    <label><input type="checkbox" required checked={notDeducted} onChange={e=>{setNotDeducted(e.target.checked);clear()}}/>Raw powder and water have not already been posted as consumed</label>
    <label><input type="checkbox" required checked={allRemaining} onChange={e=>{setRemaining(e.target.checked);clear()}}/>Entire measured output is still available; no cups have been used</label>
    <label><input type="checkbox" checked={publish} onChange={e=>{setPublish(e.target.checked);clear()}}/>Show on public menu only while ingredients are available</label>
    <button type="submit">Review release (no stock changes)</button>
   </fieldset>
  </form>
  <p role="status">{message}</p>
  {review&&<div><p>Prepared {review.input.actualYieldMl} ml; up to {review.portions} servings. Batch raw FIFO cost ₹{(review.batchCostPaise/100).toFixed(2)}. Expiry {new Date(review.expiry).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST.</p>
    <button type="button" disabled={busy} onClick={()=>void commit()}>Confirm stock posting and activate Filter Coffee</button>
    <button type="button" disabled={busy} onClick={clear}>Cancel review</button></div>}
 </section>;
}
