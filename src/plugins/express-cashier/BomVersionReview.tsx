import React,{useState} from 'react';
type Draft={productId:string;version:number;yieldPortions:number;lines:{ingredientId:string;quantity:number;unit:string}[]};
type Review={status:'review';draft:Draft;reviewId:string;decision:'PENDING'|'APPROVE'|'REVOKE'};
export function BomVersionReview({command}:{command:(op:string,input?:unknown)=>Promise<any>}){
 const [id,setId]=useState(''),[version,setVersion]=useState('1'),[review,setReview]=useState<Review>(),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const read=async(productId:string,v:number)=>{
  const r=await command('bomVersionReview',{productId,version:v,decision:'READ'});
  if(r?.status!=='review')throw Error(r?.status==='not_configured'?'Saved-version review is not configured.':'Saved version unavailable.');
  setReview(r);
 };
 const inspect=async(e:React.FormEvent)=>{
  e.preventDefault();if(busy)return;setBusy(true);setReview(undefined);setMessage('');
  try{await read(id.trim(),Number(version));}catch(e){setMessage(e instanceof Error?e.message:'Version unavailable.');}finally{setBusy(false);}
 };
 const decide=async(decision:'APPROVE'|'REVOKE')=>{
  if(!review||busy||!window.confirm(decision==='APPROVE'?'Record approval of this saved version? The live BOM will not change.':'Revoke this draft approval? The live BOM will not change.'))return;
  const snapshot=review;setBusy(true);setReview(undefined);setMessage('');
  try{
   const requestNonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
   const r=await command('bomVersionReview',{productId:snapshot.draft.productId,version:snapshot.draft.version,decision,expectedReview:snapshot.reviewId,requestNonce});
   if(!['recorded','already_recorded'].includes(r?.status))throw Error('Decision unconfirmed');
   await read(snapshot.draft.productId,snapshot.draft.version);setMessage('Decision recorded. Live catalogue unchanged.');
  }catch{setMessage('Decision unconfirmed. Read the saved version again before retrying.');}finally{setBusy(false);}
 };
 return <section aria-label="Saved BOM version approval"><h3>Saved BOM version approval</h3><p>Review and approve or revoke a saved draft. Approval is not publication.</p>
 <form onSubmit={inspect}><label>Product ID <input required maxLength={128} pattern="[A-Za-z0-9_-]+" value={id} disabled={busy} onChange={e=>{setId(e.target.value);setReview(undefined)}}/></label><label>Version <input required type="number" min={1} max={1000000} step={1} value={version} disabled={busy} onChange={e=>{setVersion(e.target.value);setReview(undefined)}}/></label><button disabled={busy}>Read saved version</button></form>
 <p role="status">{message}</p>{review&&<><p>{review.draft.productId} · v{review.draft.version} · {review.decision} · Yield {review.draft.yieldPortions}</p><ul>{review.draft.lines.map(l=><li key={l.ingredientId}>{l.ingredientId} · {l.quantity} {l.unit}</li>)}</ul><button disabled={busy} onClick={()=>void decide(review.decision==='APPROVE'?'REVOKE':'APPROVE')}>{review.decision==='APPROVE'?'Revoke draft approval':'Record draft approval'}</button></>}
 </section>;
}
