import React,{useRef,useState} from 'react';
import type {Stock} from './Receiving';
import {formatINR} from '../../utils/formatters';

export function PurchaseAmendmentReview({command}:{command:(op:string,input?:unknown)=>Promise<any>}){
 const [receipts,setReceipts]=useState<NonNullable<Stock['receipts']>>([]);
 const [loaded,setLoaded]=useState(false),[selected,select]=useState('');
 const [amount,setAmount]=useState(''),[reason,setReason]=useState('');
 const [busy,setBusy]=useState(false),[note,setNote]=useState('');
 const [preview,setPreview]=useState<any>();
 const active=useRef(false);
 const receipt=receipts.find(r=>r.id===selected);
 async function load(){
  if(active.current)return;active.current=true;setBusy(true);setNote('');setPreview(undefined);select('');setAmount('');setReason('');
  try{const data:Stock=await command('stock');setReceipts(data.receipts??[]);setLoaded(true)}
  catch{setReceipts([]);setLoaded(false);setNote('Purchase history unavailable. Sign in as owner and retry.')}
  finally{active.current=false;setBusy(false)}
 }
 async function submit(e:React.FormEvent){
  e.preventDefault();if(active.current||!receipt)return;
  if(!/^\d+(\.\d{1,2})?$/.test(amount)||reason.trim().length<3){setNote('Enter a valid corrected amount and reason.');return}
  const paise=Math.round(Number(amount)*100);
  if(!Number.isSafeInteger(paise)||paise<=0||paise>=receipt.total){setNote('Corrected amount must be positive and lower than the posted amount.');return}
  active.current=true;setBusy(true);setPreview(undefined);setNote('');
  try{const result=await command('purchaseAmendmentPreview',{receiptId:receipt.id,expectedTotalPaise:receipt.total,correctedTotalPaise:paise,reason:reason.trim()});
   if(result?.status==='preview_only')setPreview(result);
   else setNote(result?.status==='manual_review'?result.message:'Review unavailable. Reload purchase history.');
  }catch{setNote('Review rejected. Reload verified purchase history before retrying.')}
  finally{active.current=false;setBusy(false)}
 }
 async function save(){
  if(active.current||!receipt||!preview?.canPost||!preview.token)return;
  active.current=true;setBusy(true);setNote('');
  try{const result=await command('purchaseAmendmentSave',{receiptId:receipt.id,expectedTotalPaise:receipt.total,
    correctedTotalPaise:preview.correctedTotalPaise,reason:reason.trim(),token:preview.token});
   if(result?.status!=='saved')throw Error();
   setPreview(undefined);select('');setLoaded(false);setReceipts([]);setNote('Correction saved. Reload purchase history and FIFO balances.');
  }catch{setPreview(undefined);setNote('Save not confirmed. Reload history; independent payment evidence may be missing or the stock may have changed.')}
  finally{active.current=false;setBusy(false)}
 }
 return <details><summary>Purchase history · Review price correction</summary>
  <p>Review existing purchases without changing stock, payments or finance. Saving requires atomic posting approval and independently verified payment evidence.</p>
  <button type="button" disabled={busy} onClick={()=>void load()}>{loaded?'Refresh purchase history':'Load purchase history'}</button>
  {loaded&&<label>Purchase receipt<select disabled={busy} value={selected} onChange={e=>{
   const id=e.target.value;select(id);setAmount(String((receipts.find(r=>r.id===id)?.total??0)/100));setReason('');setPreview(undefined);setNote('');
  }}><option value="">Choose purchase</option>{receipts.map(r=><option key={r.id} value={r.id}>{r.date} · {r.supplier} · {r.invoice} · {formatINR(r.total)}</option>)}</select></label>}
  {receipt&&<form onSubmit={submit}>
   <p>Posted amount: {formatINR(receipt.total)}</p>
   <label>Corrected invoice amount (₹)<input required disabled={busy} type="number" min="0.01" step="0.01" value={amount} onChange={e=>{setAmount(e.target.value);setPreview(undefined)}}/></label>
   <label>Reason<input required disabled={busy} maxLength={500} value={reason} onChange={e=>{setReason(e.target.value);setPreview(undefined)}}/></label>
   <button type="submit" disabled={busy}>Review correction</button>
  </form>}
  {note&&<p role="status">{note}</p>}
  {preview&&<section aria-label="Purchase correction preview">
   <p>Original payment: {preview.payment}</p>
   <p>Quantity: {preview.originalQty} {preview.unit}; remaining: {preview.remainingQty} {preview.unit}</p>
   <p>Corrected invoice: {formatINR(preview.correctedTotalPaise)}</p>
   <p>Inventory reduction: {formatINR(preview.inventoryReductionPaise)}</p>
   <p>Consumed-stock cost reduction: {formatINR(preview.consumedCostReductionPaise)}</p>
   <p>Total correction: {formatINR(preview.totalAdjustmentPaise)}</p>
   <p role="status">{preview.message}</p>
   {preview.canPost&&<button type="button" disabled={busy} onClick={()=>void save()}>Save verified correction</button>}
  </section>}
 </details>
}
