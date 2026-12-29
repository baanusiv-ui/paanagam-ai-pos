import React,{useEffect,useState} from 'react';
import {coffeeBatchCalculation,coffeeLocalPreparationTime,coffeePreparationUtc,coffeeExpiryFromPreparation} from '../../services/coffeeReleaseForm';
const ist=(at:string)=>at?new Date(at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':'—';
export function FilterCoffeeRelease({command}:{command:(op:string,input?:unknown)=>Promise<any>}){
 const [status,setStatus]=useState('loading'),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[review,setReview]=useState<any>();
 const [powder,setPowder]=useState(''),[yieldMl,setYield]=useState(''),[cups,setCups]=useState('0'),[prepared,setPrepared]=useState(()=>coffeeLocalPreparationTime());
 const [confirmed,setConfirmed]=useState(false),[publish,setPublish]=useState(true);
 const calculated=coffeeBatchCalculation(powder,yieldMl,cups),expiry=coffeeExpiryFromPreparation(prepared);
 const reread=()=>command('filterCoffeeReleaseStatus').then(r=>setStatus(r.status)).catch(()=>setStatus('unavailable'));
 useEffect(()=>{void reread()},[command]);
 if(status==='released')return <section aria-label="Filter Coffee release"><h3>Filter Coffee released · ₹20 / 90 ml</h3><p>The first batch is recorded. Reload billing; complete any prepared unpaid order before new coffee sales; future batches require the authorised production workflow.</p></section>;
 if(status!=='not_released')return null;
 function clear(){setReview(undefined);setMessage('');setConfirmed(false);}
 function resetReview(){setReview(undefined);setMessage('');}
 async function preview(e:React.FormEvent){
  e.preventDefault();if(busy)return;
  if(calculated.error){setMessage(calculated.error);return;}
  const at=coffeePreparationUtc(prepared);
  if(!at||Date.parse(at)>Date.now()){setMessage('Enter the actual preparation time (IST).');return;}
  if(!confirmed){setMessage('Confirm the three physical stock statements.');return;}
  setBusy(true);resetReview();
  try{
   const common={powderGrams:calculated.grams,waterMl:calculated.waterMl,actualYieldMl:calculated.actualYieldMl,preparedAt:at,refrigerated:confirmed,rawNotAlreadyDeducted:confirmed,publishWeb:publish};
   const input=calculated.pendingCups>0?{...common,allOutputAccountedFor:confirmed,preparedUnbilledCups:calculated.pendingCups,remainingDecoctionMl:Number(yieldMl)}:{...common,allOutputRemaining:confirmed};
   const r=await command('reviewFilterCoffeeRelease',input);
   if(r.status==='not_configured'&&calculated.pendingCups>0){setMessage('Prepared unpaid order reconciliation is not enabled yet. No stock was posted.');return;}
   if(r.status!=='review')throw Error('Review unavailable');setReview(r);
  }catch{setMessage('Unable to review the batch. Check actual stock and sign in again as owner if needed. No stock was posted.')}finally{setBusy(false)}
 }
 async function commit(){
  if(!review||busy)return;
  if(!window.confirm(review.input.preparedUnbilledCups?'Post the batch once, then bill the existing '+review.input.preparedUnbilledCups+'-cup unpaid order before any new coffee sale?':'Post this measured batch once and enable Filter Coffee at ₹20?'))return;
  const snapshot=review;setBusy(true);setReview(undefined);
  try{const r=await command('confirmFilterCoffeeRelease',{input:snapshot.input,token:snapshot.token});if(r.status!=='saved')throw Error('Unconfirmed');
   setStatus('released');
  }catch{setMessage('Release not confirmed. Reload its status before retrying.');await reread()}finally{setBusy(false)}
 }
 return <section aria-label="Filter Coffee release">
  <h3>Initial Filter Coffee release · ₹20 / 90 ml</h3>
  <p>Enter the powder weight, decoction still in the container, and any cups already prepared for an unpaid order. Everything else is calculated automatically.</p>
  <form onSubmit={preview}>
   <fieldset disabled={busy}><legend>Measured batch</legend>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,220px),1fr))',gap:12}}>
     <label>1. Coffee powder used (g)<input type="number" min="0.000001" max="20000" step="any" required value={powder} onChange={e=>{setPowder(e.target.value);clear()}} placeholder="e.g. 100"/></label>
     <label>2. Remaining decoction (ml)<input type="number" min="0" max={calculated.expectedMl||undefined} step="any" required value={yieldMl} onChange={e=>{setYield(e.target.value);clear()}} placeholder="Measure remaining decoction"/></label>
     <label>3. Cups prepared but not yet billed<input type="number" min="0" max="50" step="1" required value={cups} onChange={e=>{setCups(e.target.value);clear()}}/></label>
    </div>
    <div aria-live="polite" style={{padding:'12px 0'}}>
     <strong>Automatic calculation</strong>
     <p>Water: {calculated.waterMl||'—'} ml · Expected decoction: {calculated.expectedMl||'—'} ml ({calculated.expectedCups||0} cups)</p>
     {calculated.expectedMl>0&&calculated.expectedBulkMl>=0&&<p>Expected remaining after prepared cups: <strong>{calculated.expectedBulkMl} ml</strong>. <button type="button" onClick={()=>{setYield(String(calculated.expectedBulkMl));clear()}}>Matches actual measurement · use {calculated.expectedBulkMl} ml</button></p>}
     <p>Total produced: {calculated.actualYieldMl||'—'} ml · <strong>{calculated.bulkCups} fresh cups available</strong>{calculated.remainderMl>0?' + '+calculated.remainderMl+' ml':''} · {calculated.pendingCups} prepared cups awaiting billing. Each cup uses 20 ml decoction, 70 ml milk and 5 g sugar.</p>
    </div>
    <label>Preparation time (IST, change if made earlier)<input type="datetime-local" required value={prepared} onChange={e=>{setPrepared(e.target.value);clear()}}/></label>
    <p>Expiry: <strong>{ist(expiry)}</strong> (calculated 48 hours)</p>
    <label><input type="checkbox" required checked={confirmed} onChange={e=>{setConfirmed(e.target.checked);resetReview()}}/>I confirm the preparation time is correct, this batch is refrigerated, raw powder and water have not been posted as consumed, and the entire output is accounted for. Prepared cups shown above are for the same unpaid order (not sold, discarded, or already recorded).</label>
    <label><input type="checkbox" checked={publish} onChange={e=>{setPublish(e.target.checked);resetReview()}}/>Publish on the website when stock is available and the prepared order is billed</label>
    <button type="submit">Review batch and automatic FIFO cost</button>
   </fieldset>
  </form>
  <p role="status">{message}</p>
  {review&&<div><h4>Ready to post</h4><p>{review.input.actualYieldMl} ml produced{review.input.preparedUnbilledCups?' · '+review.input.remainingDecoctionMl+' ml remaining · '+review.input.preparedUnbilledCups+' cups awaiting billing':''} · up to {review.portions} total coffees. Raw FIFO batch cost ₹{(review.batchCostPaise/100).toFixed(2)}. Expiry {ist(review.expiry)}.</p>
    <button type="button" disabled={busy} onClick={()=>void commit()}>Post batch and enable ₹20 Filter Coffee</button>
    <button type="button" disabled={busy} onClick={resetReview}>Cancel review</button></div>}
 </section>;
}
