import React,{useEffect,useRef,useState} from 'react';
import {useBusinessOS} from '../store/BusinessOSContext';
import {effectiveBranch} from '../utils/navigation';
import {formatINR,normalizeIndianPhone} from '../utils/formatters';
import {readReviews,reviewCartMatches} from '../services/sharedBillingReviews';
import type {ReviewSummary} from '../services/sharedBillingReviews';
import {request} from '../services/sharedCheckoutTransport';
import {calculatePosTotals} from '../engines/posEngine';
import {checkoutQuoteFingerprint} from '../engines/checkoutQuote';
import {checkoutPricingProducts} from '../engines/checkoutGstPolicy';
import type {CheckoutInput} from '../engines/sharedCheckoutEngine';
import {IndexedDbCheckoutStore} from '../services/indexedDbCheckoutStore';
import {recoverOfflineCheckout} from '../services/sharedOfflineCheckout';
import type {OfflineScope,OfflineCheckoutCommand} from '../services/sharedOfflineCheckout';
import {loadRehearsalContext,rehearsalTransport,sendRehearsalCheckout} from '../services/sharedCheckoutTransport';
import type {RehearsalCheckoutContext} from '../services/sharedCheckoutTransport';
const store=new IndexedDbCheckoutStore();
export const SharedCheckoutRehearsal:React.FC=()=>{
 const {sessionUser,selectedBranchId}=useBusinessOS(),branch=sessionUser?effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId):'';
 const uid=sessionUser?.branchId===branch?sessionUser?.uid:undefined;
 return <SharedCheckoutWorkspace key={JSON.stringify([uid,branch])} uid={uid} branch={branch}
   canSetGst={!!uid&&sessionUser?.role==='OWNER'&&branch==='branch_valayapatty'}/>;
};
const SharedCheckoutWorkspace:React.FC<{uid?:string;branch:string;canSetGst:boolean}>=({uid,branch,canSetGst})=>{
 const [context,setContext]=useState<RehearsalCheckoutContext|null>(null),[cart,setCart]=useState<Record<string,number>>({}),[mode,setMode]=useState<'DINE_IN'|'TAKEAWAY'>('DINE_IN'),[tender,setTender]=useState<'CASH'|'UPI'|'CARD'>('CASH'),[message,setMessage]=useState(''),[pending,setPending]=useState<Awaited<ReturnType<IndexedDbCheckoutStore['listForActor']>>>([]),[busy,setBusy]=useState(false),[storageReady,setStorageReady]=useState(false);
 const [reviewReference,setReviewReference]=useState(''),[reviewExpiry,setReviewExpiry]=useState('');
 const [receiptPhone,setReceiptPhone]=useState(''),[receiptConsent,setReceiptConsent]=useState(false);
 const [reviews,setReviews]=useState<ReviewSummary[]>([]),[selectedReview,setSelectedReview]=useState(''),[discount,setDiscount]=useState(''),[reason,setReason]=useState(''),[adjustmentKind,setAdjustmentKind]=useState<'FIXED'|'COMPLIMENTARY'>('FIXED');
 const [refresh,setRefresh]=useState(0);
 const lock=useRef(false);
 const refreshReviews=async()=>{const rows=await readReviews(branch);setReviews(rows.filter(r=>r.requesterUid===uid));};
 const reload=async(scope:Pick<OfflineScope,'uid'|'branchId'>)=>{setStorageReady(false);const list=await store.listForActor(scope);setPending(list);setStorageReady(true);};
 useEffect(()=>{let alive=true;if(!uid||!branch)return;
 const actor={uid,branchId:branch};
 store.listForActor(actor).then(rows=>{if(alive){setPending(rows);setStorageReady(true);}}).catch(e=>{if(alive)setMessage(String(e));});
 const refreshContext=()=>loadRehearsalContext(branch).then(c=>{if(c.scope.uid!==actor.uid)throw Error('Session identity differs from server.');if(alive)setContext(c);}).catch(()=>{if(alive)setContext(null);});
 void refreshContext();
 window.addEventListener('online',refreshContext);
 return()=>{alive=false;window.removeEventListener('online',refreshContext);};},[branch,uid,refresh]);
 const lines=context?checkoutPricingProducts(context.products,context.gstRevision)
  .filter(p=>(cart[p.id]??0)>0).map(product=>({product,qty:cart[product.id],selectedModifiers:[],orderType:mode})):[];
 const totals=calculatePosTotals(lines),unresolved=pending.some(p=>!p.locallyAcknowledged);
 const approved=context?.gstRevision?undefined:reviews.find(r=>r.id===selectedReview&&r.status==='APPROVED'&&r.adjustment.kind==='FIXED'&&r.cart.shiftId===context?.scope.shiftId);
 const payable=approved?.quote.totalPaise??totals.totalPaise;
 const newCart=(txId:string)=>({txId,shiftId:context!.scope.shiftId,orderType:mode,lines:lines.map(l=>({productId:l.product.id,qty:l.qty,modifierIds:[]})),discountPercent:0});
 const submitReview=async()=>{
  if(lock.current||!context||context.gstRevision||!storageReady||unresolved||!lines.length||!reason.trim())return;
  lock.current=true;setBusy(true);
  try{
   // A repeated identical request in the same shift reuses a deterministic identity; no sale is created here.
   const draft=newCart('draft'),adjustment=adjustmentKind==='FIXED'?{kind:'FIXED' as const,amountPaise:Math.round(Number(discount)*100),reason:reason.trim()}:{kind:'COMPLIMENTARY' as const,reason:reason.trim()};
   const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([context.scope,draft,adjustment])));
   const key='adj-'+Array.from(new Uint8Array(hash)).map(x=>x.toString(16).padStart(2,'0')).join('');
   const ack=await request(branch,'SUBMIT_ADJUSTMENT',{key,cart:{...draft,txId:'sale-'+key},adjustment});
   if(ack.ok!==true||ack.reviewId!==key)throw Error('Review acknowledgement mismatch.');
   await refreshReviews();setMessage('Adjustment review submitted. Independent manager decision required.');
  }catch(e){setMessage(String(e));}finally{lock.current=false;setBusy(false);}
 };
 const selectApproved=(r:ReviewSummary)=>{
  if(!context||r.cart.shiftId!==context.scope.shiftId||r.cart.lines.some(l=>!context.products.some(p=>p.id===l.productId)||l.modifierIds.length||l.sizeVariant&&l.sizeVariant!=='REGULAR')||new Set(r.cart.lines.map(l=>l.productId)).size!==r.cart.lines.length){setMessage('Approved cart cannot be restored in this shift.');return;}
  setCart(Object.fromEntries(r.cart.lines.map(l=>[l.productId,l.qty])));setMode(r.cart.orderType);setSelectedReview(r.id);
 };
 const submit=async()=>{
  if(lock.current||!context||!storageReady||unresolved||!lines.length||payable<=0||(selectedReview&&!approved))return;
  lock.current=true;setBusy(true);setMessage('');
  try{
   const draft=newCart(approved?.cart.txId??crypto.randomUUID());
   if(approved&&!reviewCartMatches(approved,draft))throw Error('Approved cart changed. Restore the exact approved cart.');
   const phone=receiptPhone.trim()?normalizeIndianPhone(receiptPhone):null;
   if((phone||receiptConsent)&&(!phone?.valid||!receiptConsent))throw Error('Valid test mobile number and explicit receipt consent required, or leave both blank.');
   const input:CheckoutInput={...draft,...(approved?{adjustmentApprovalId:approved.id}:{}),payments:[{method:tender,amountPaise:payable}],...(phone?.valid&&receiptConsent?{receiptContact:{phone:phone.e164,consent:true as const}}:{})};
   input.expectedQuoteFingerprint=checkoutQuoteFingerprint(input,context.products,context.gstRevision);
   const command:OfflineCheckoutCommand={version:1,scope:context.scope,input,createdAt:new Date().toISOString()};
   await store.put(command);
   // Keep the original intent before any network attempt. A lost response cannot create a new bill.
   setCart({});setSelectedReview('');setReceiptPhone('');setReceiptConsent(false);await reload(context.scope);
   const ack=await sendRehearsalCheckout(command);await store.acknowledge(command,ack);await reload(context.scope);
   setMessage('Emulator acknowledged bill '+ack.billNumber+'. No live receipt or payment sent.');
  }catch(e){setMessage(String(e)+' — reconcile the original pending transaction.');try{await reload(context.scope);}catch{setStorageReady(false);}}finally{lock.current=false;setBusy(false);}
 };
 const recover=async(txId:string,shiftId:string,replay:boolean)=>{
  if(!uid||!branch||lock.current||(replay&&shiftId!==context?.scope.shiftId))return;
  const scope={uid,branchId:branch,shiftId};
  lock.current=true;setBusy(true);
  try{const r=await recoverOfflineCheckout(store,rehearsalTransport,txId,scope,replay);setMessage(r.status==='REVIEW_REQUIRED'?(shiftId===context?.scope.shiftId?'No committed bill found. Confirm original tender and retry the original command only.':'No committed bill found for this shift. Keep the original record for review.'):'Server acknowledged bill '+r.billNumber);await reload(scope);}catch(e){setMessage(String(e));}finally{lock.current=false;setBusy(false);}
 };
 const setGstMode=async(mode:'DORMANT'|'STANDARD')=>{
  if(!canSetGst||lock.current)return;
  lock.current=true;setBusy(true);
  try {
   const reply=await request(branch,'SET_GST_MODE',mode==='STANDARD'?{mode}:{mode,registration:'UNREGISTERED',reviewReference,validThrough:reviewExpiry});
   if(reply.ok!==true||reply.mode!==mode)throw Error('GST settings acknowledgement unavailable.');
   setContext(null);setCart({});setSelectedReview('');
   setRefresh(value=>value+1);
   setMessage(mode==='DORMANT'?'Dormant GST enabled for the emulator outlet.':'Standard GST restored for the emulator outlet.');
  } catch(error) { setMessage(String(error)); }
  finally { lock.current=false;setBusy(false); }
 };
 return <section className="space-y-4"><h1 className="text-xl font-bold">Shared checkout rehearsal</h1><p className="text-sm">Emulator only. No live payment, receipt, inventory or legacy checkout fallback. Requires a provisioned server-side staff shift.</p><p role="status" className="text-sm">{message}</p>
 {canSetGst&&<fieldset className="border rounded p-3 space-y-2" disabled={busy}>
  <legend className="font-semibold">GST rehearsal settings</legend>
  <label className="block text-sm">Unregistered status review reference <input value={reviewReference} onChange={event=>setReviewReference(event.target.value)} maxLength={100} className="border rounded p-1" /></label>
  <label className="block text-sm">Review valid through <input type="date" value={reviewExpiry} onChange={event=>setReviewExpiry(event.target.value)} className="border rounded p-1" /></label>
  <button type="button" className="border rounded p-1 mr-2" disabled={!reviewReference||!reviewExpiry} onClick={()=>void setGstMode('DORMANT')}>Set dormant GST</button>
  <button type="button" className="border rounded p-1" onClick={()=>void setGstMode('STANDARD')}>Restore standard GST</button>
 </fieldset>}
 {uid&&<div className="border rounded p-3 space-y-2"><h2 className="font-semibold">Recovery records</h2>{pending.map(p=><div key={p.txId} className="border rounded p-2 text-xs space-y-1"><p className="break-words">{p.txId} · Shift {p.shiftId} · {p.locallyAcknowledged?'Local acknowledgement (verify on server)':'Pending'}</p><button disabled={busy} className="border rounded p-1 mr-2" onClick={()=>recover(p.txId,p.shiftId,false)}>Reconcile</button>{!p.locallyAcknowledged&&p.shiftId===context?.scope.shiftId&&<button disabled={busy} className="border rounded p-1" onClick={()=>{if(window.confirm('Confirm original tender was recorded; retry this same emulator transaction?'))void recover(p.txId,p.shiftId,true);}}>Retry original</button>}</div>)}{storageReady&&!pending.length&&<p className="text-xs">No stored intents for this outlet.</p>}</div>}
 {!context?<p>Backend checkout context unavailable. Sign in with verified staff and select the assigned outlet. {uid&&<button type="button" className="underline" disabled={busy} onClick={()=>setRefresh(value=>value+1)}>Retry checkout context</button>}</p>:<>
 <p className="text-xs">Server shift: {context.scope.shiftId} · {context.scope.branchId} <button type="button" disabled={busy} className="underline" onClick={()=>{setContext(null);setRefresh(value=>value+1);}}>Refresh checkout context</button></p>
 <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{context.products.map(p=><button key={p.id} disabled={busy||unresolved||!storageReady||!!selectedReview} className="border rounded p-3 text-left" onClick={()=>setCart(old=>({...old,[p.id]:Math.min(1000,(old[p.id]??0)+1)}))}><strong>{p.name}</strong><p className="text-xs">{p.tamilName}</p><p>{formatINR(p.pricePaise)}</p></button>)}</div>
 <div className="border rounded p-3 space-y-2">{lines.map(l=><div key={l.product.id} className="flex justify-between items-center"><span>{l.product.name} × {l.qty}</span><button disabled={busy||unresolved||!!selectedReview} className="border rounded px-2" onClick={()=>setCart(old=>({...old,[l.product.id]:Math.max(0,l.qty-1)}))}>−</button></div>)}
 <label className="block text-sm">Order type <select disabled={busy||!!selectedReview} className="border rounded p-1 bg-transparent" value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="DINE_IN">Dine in</option><option value="TAKEAWAY">Takeaway</option></select></label>
 <label className="block text-sm">Recorded tender <select disabled={busy} className="border rounded p-1 bg-transparent" value={tender} onChange={e=>setTender(e.target.value as typeof tender)}><option>CASH</option><option>UPI</option><option>CARD</option></select></label>
 <fieldset disabled={busy} className="border rounded p-2 space-y-2"><legend className="text-sm font-semibold">Optional WhatsApp receipt (synthetic test only)</legend><label className="block text-sm">Test mobile number <input type="tel" autoComplete="off" maxLength={20} value={receiptPhone} onChange={e=>{setReceiptPhone(e.target.value);setReceiptConsent(false);}} className="border rounded p-1 w-full" /></label><label className="flex gap-2 text-sm"><input type="checkbox" checked={receiptConsent} onChange={e=>setReceiptConsent(e.target.checked)}/>Consent for this purchase receipt only (not marketing)</label><p className="text-xs">Use synthetic numbers only. The original intent is stored in the encrypted device recovery queue. No WhatsApp message is sent by this rehearsal.</p></fieldset>
 {!context.gstRevision&&<div className="border rounded p-2 space-y-2"><h2 className="font-semibold">Bill adjustments</h2><button disabled={busy} className="border rounded p-1" onClick={()=>refreshReviews().catch(e=>setMessage(String(e)))}>Refresh my approvals</button>
 {!selectedReview&&<><label>Adjustment <select value={adjustmentKind} onChange={e=>setAdjustmentKind(e.target.value as typeof adjustmentKind)}><option value="FIXED">Fixed rupee discount</option><option value="COMPLIMENTARY">Complimentary tax review</option></select></label>{adjustmentKind==='FIXED'&&<input aria-label="Discount rupees" type="number" min="0.01" step="0.01" value={discount} onChange={e=>setDiscount(e.target.value)} className="border rounded p-1 w-full"/>}<input aria-label="Adjustment reason" maxLength={500} placeholder="Reason (test data only)" value={reason} onChange={e=>setReason(e.target.value)} className="border rounded p-1 w-full"/><button disabled={busy||unresolved||!lines.length||!reason.trim()||(adjustmentKind==='FIXED'&&(!Number.isFinite(Number(discount))||Number(discount)<=0))} className="border rounded p-1" onClick={()=>submitReview()}>Request independent review</button></>}
 {reviews.map(r=><div className="text-xs border rounded p-1" key={r.id}>{r.adjustment.kind} · {r.status} · {r.quote.totalPaise===null?'Tax review required':formatINR(r.quote.totalPaise)} {r.status==='APPROVED'&&r.adjustment.kind==='FIXED'&&r.cart.shiftId===context.scope.shiftId&&<button disabled={busy||unresolved} className="underline" onClick={()=>selectApproved(r)}>Restore approved cart</button>}</div>)}
 {selectedReview&&<button disabled={busy} className="border rounded p-1" onClick={()=>{setSelectedReview('');setCart({});}}>Clear approved cart</button>}</div>}
 {!context.gstRevision&&<p>GST {formatINR(approved?.quote.taxPaise??totals.taxPaise)}</p>}<strong>Payable {formatINR(payable)}</strong>
 <button disabled={busy||!storageReady||unresolved||!lines.length||payable<=0||(!!selectedReview&&!approved)} className="block border rounded p-2 disabled:opacity-40" onClick={()=>submit()}>Record emulator checkout</button>{unresolved&&<p className="text-xs">Resolve pending intent before starting another checkout.</p>}</div></>}
 </section>;
};
