import React,{useState} from 'react';
type Preview={status:string;outputName?:string;batchCostPaise?:number|null;costPerGramPaise?:number|null;issues?:string[];lines?:{sourceId:string;name:string;quantity:number;unit:string;masterId:string|null;costPaise:number|null;shortfall:number|null;storageUnit:string|null}[]};
export function PremixFifoReview({command}:{command:(op:string,input?:unknown)=>Promise<any>}){
 const [expiry,setExpiry]=useState(''),[acceptance,setAcceptance]=useState<{status:string;issues?:string[];rawCostPaise?:number;wasteCostPaise?:number;outputValuePaise?:number;unitCostPaise?:number}>();
 const [batch,setBatch]=useState('PM002'),[yieldText,setYield]=useState(''),[busy,setBusy]=useState(false),[result,setResult]=useState<Preview>(),[error,setError]=useState('');
 const review=async(e:React.FormEvent)=>{e.preventDefault();if(busy)return;setBusy(true);setResult(undefined);setAcceptance(undefined);setError('');
  try{
   const s=await command('recipeDraftSnapshot');
   if(s?.status!=='ok')throw Error('Validated workbook snapshot unavailable.');
   const r=await command('premixFifoPreview',{batchId:batch.trim(),actualYieldGrams:Number(yieldText),revision:s.revision});
   if(r?.status!=='preview')throw Error('Premix FIFO preview is not enabled.');
   setResult(r);
   if(expiry&&r.issues?.length===0){const v=await command('premixProductionAcceptance',{batchId:batch.trim(),actualYieldGrams:Number(yieldText),revision:s.revision,expiryDate:expiry});setAcceptance(v);}
  }catch(e){setError(e instanceof Error?e.message:'Preview unavailable.');}finally{setBusy(false);}
 };
 const rupees=(v:number|null|undefined,precision=2)=>typeof v==='number'?'₹'+(v/100).toFixed(precision):'Pending';
 return <section aria-label="Semi-finished FIFO costing"><h3>Semi-finished batch costing</h3><p>Read-only FIFO/FEFO estimate using eligible POS lots and measured usable output. Does not post production or alter stock.</p>
 <form onSubmit={review}><label>Batch SKU <input required maxLength={100} value={batch} disabled={busy} onChange={e=>{setBatch(e.target.value);setResult(undefined);setAcceptance(undefined)}}/></label><label>Measured usable output (g) <input required type="number" min="0.000001" step="0.000001" value={yieldText} disabled={busy} onChange={e=>{setYield(e.target.value);setResult(undefined);setAcceptance(undefined)}}/></label><label>Validated expiry (optional for production rehearsal) <input type="date" value={expiry} disabled={busy} onChange={e=>{setExpiry(e.target.value);setAcceptance(undefined)}}/></label><button disabled={busy}>Preview FIFO cost</button></form>
 <p role="status">{error}</p>{result&&<><h4>{result.outputName}</h4><p>Estimated batch cost: {rupees(result.batchCostPaise)} · Estimated cost/g: {rupees(result.costPerGramPaise,4)}</p>
 {result.issues?.map((x,i)=><p key={i}>{x}</p>)}<ul>{result.lines?.map(l=><li key={l.sourceId}>{l.name} · {l.quantity} {l.unit} · {l.masterId??'Unmatched'} · {rupees(l.costPaise)}{l.shortfall?' · Shortfall '+l.shortfall+' '+l.storageUnit:''}</li>)}</ul><p>Recheck stock and approval in a production transaction before posting.</p>{acceptance&&<section><h4>Approved production rehearsal: {acceptance.status}</h4>{acceptance.issues?.map((x,i)=><p key={i}>{x}</p>)}{acceptance.status==='rehearsed'&&<p>Raw cost {rupees(acceptance.rawCostPaise)} · Waste expense {rupees(acceptance.wasteCostPaise)} · Output stock value {rupees(acceptance.outputValuePaise)} · Ledger cost/g {rupees(acceptance.unitCostPaise,4)}</p>}<p>Diagnostic only; production posting is not enabled.</p></section>}</>}
 </section>;
}
