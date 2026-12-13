import React,{useEffect,useRef,useState} from 'react';
import {useBusinessOS} from '../store/BusinessOSContext';
import {effectiveBranch} from '../utils/navigation';
import {canApproveAdjustment} from '../engines/billAdjustmentEngine';
import {canApprovePurchase} from '../engines/procurementEngine';
import {request} from '../services/sharedCheckoutTransport';
import {readReviews,readRefundSales,refundPreview} from '../services/sharedBillingReviews';
import type {ReviewSummary,RefundSale} from '../services/sharedBillingReviews';
import type {PartialRefundInput,RefundTender} from '../engines/sharedPartialRefund';
import {formatINR} from '../utils/formatters';
type Command={action:'REFUND_PARTIAL';input:{key:string;saleId:string;refund:PartialRefundInput}}|{action:'REVIEW_ADJUSTMENT';input:{reviewId:string;decision:'APPROVE'|'REJECT';note:string}};
export const SharedSalesReviewRehearsal:React.FC=()=>{
 const {sessionUser,selectedBranchId}=useBusinessOS(),branch=sessionUser?effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId):'';
 const mayReview=!!sessionUser&&canApproveAdjustment(sessionUser.role),mayRefund=!!sessionUser&&canApprovePurchase(sessionUser.role);
 const key='paanagam-rehearsal-sales-review:'+sessionUser?.uid+':'+branch;
 const [reviews,setReviews]=useState<ReviewSummary[]>([]),[sales,setSales]=useState<RefundSale[]>([]),[selected,setSelected]=useState(''),[qty,setQty]=useState<Record<number,string>>({}),[amounts,setAmounts]=useState<Partial<Record<RefundTender,string>>>({}),[refs,setRefs]=useState<Partial<Record<RefundTender,string>>>({}),[reason,setReason]=useState(''),[pending,setPending]=useState<Command|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');
 const lock=useRef(false);
 const load=async()=>{if(mayReview)setReviews(await readReviews(branch));if(mayRefund)setSales(await readRefundSales(branch));};
 useEffect(()=>{setReady(false);setPending(null);if(!sessionUser||branch!==sessionUser.branchId||!mayReview&&!mayRefund)return;try{const s=sessionStorage.getItem(key);if(s){const c=JSON.parse(s) as Command;if(!['REFUND_PARTIAL','REVIEW_ADJUSTMENT'].includes(c.action)||!c.input)throw Error('Pending command invalid. Reconcile manually.');setPending(c);}setReady(true);}catch(e){setMsg(String(e));return;}void load().catch(e=>setMsg(String(e)));},[key,mayReview,mayRefund]);
 const send=async(c:Command)=>{
  if(lock.current||!ready)return;lock.current=true;setBusy(true);
  try{const previous=sessionStorage.getItem(key);if(previous&&JSON.stringify(JSON.parse(previous))!==JSON.stringify(c))throw Error('Resolve original pending command first.');
   sessionStorage.setItem(key,JSON.stringify(c));setPending(c);
   const ack=await request(branch,c.action,c.input);
   if(ack.ok!==true||(c.action==='REFUND_PARTIAL'?ack.refundId!==c.input.key:ack.reviewId!==c.input.reviewId))throw Error('Missing matching acknowledgement.');
   sessionStorage.removeItem(key);setPending(null);setMsg('Emulator command acknowledged. No live money movement.');setQty({});setAmounts({});setRefs({});setReason('');
   await load();
  }catch(e){setMsg(String(e));}finally{lock.current=false;setBusy(false);}
 };
 const sale=sales.find(s=>s.id===selected),lines=sale?.items.filter(i=>Number(qty[i.index])>0).map(i=>({index:i.index,qty:Number(qty[i.index])}))??[];
 let preview={netPaise:0,taxPaise:0,totalPaise:0};try{if(sale)preview=refundPreview(sale,lines);}catch{}
 const settlements=sale?.tenders.filter(t=>Number(amounts[t.method])>0).map(t=>({method:t.method,amountPaise:Math.round(Number(amounts[t.method])*100),reference:refs[t.method]??''}))??[];
 const valid=!!sale&&preview.totalPaise>0&&settlements.reduce((n,s)=>n+s.amountPaise,0)===preview.totalPaise&&settlements.every(s=>s.reference.trim()&&s.amountPaise<=(sale.tenders.find(t=>t.method===s.method)?.remainingPaise??0))&&!!reason.trim();
 if(!mayReview&&!mayRefund)return <p>Independent manager review permission required.</p>;
 return <section className="space-y-4"><h1 className="text-xl font-bold">Sales records · Adjustments &amp; refunds</h1><p className="text-xs">Emulator only. Discarded returns only; recorded tender references are not payment-provider verification. Use synthetic reasons and references.</p><p role="status">{msg}</p><button disabled={busy||!ready} className="border rounded p-2" onClick={()=>load().catch(e=>setMsg(String(e)))}>Refresh records</button>
 {pending&&<button disabled={busy||!ready} className="border rounded p-2" onClick={()=>send(pending)}>Retry original pending command</button>}
 {mayReview&&<div className="space-y-2"><h2 className="font-semibold">Independent adjustment reviews</h2>{reviews.map(r=><div key={r.id} className="border rounded p-2 text-sm"><p>{r.adjustment.kind} · {r.status} · {r.requesterUid}</p><p>{r.adjustment.reason} · {r.quote.totalPaise===null?'Complimentary tax review required':formatINR(r.quote.totalPaise)}</p>{r.status==='SUBMITTED'&&r.requesterUid!==sessionUser?.uid&&<><button disabled={busy||!!pending||!ready} className="border rounded p-1 mr-2" onClick={()=>{if(window.confirm('Approve this adjustment review?'))void send({action:'REVIEW_ADJUSTMENT',input:{reviewId:r.id,decision:'APPROVE',note:''}});}}>Approve review</button><button disabled={busy||!!pending||!ready} className="border rounded p-1" onClick={()=>{const note=window.prompt('Rejection reason (test data)');if(note?.trim())void send({action:'REVIEW_ADJUSTMENT',input:{reviewId:r.id,decision:'REJECT',note}});}}>Reject</button></>}</div>)}</div>}
 {mayRefund&&<div className="space-y-2"><h2 className="font-semibold">Partial refunds · latest 100 bills</h2><select className="w-full border rounded p-2 bg-transparent" value={selected} onChange={e=>{setSelected(e.target.value);setQty({});setAmounts({});setRefs({});setReason('');}}><option value="">Select original invoice</option>{sales.map(s=><option key={s.id} value={s.id}>{s.billNumber} · {formatINR(s.totalPaise)} · {s.paymentStatus}</option>)}</select>
 {sale&&sale.paymentStatus==='PAID'&&<div className="border rounded p-3 space-y-2">{sale.items.map(i=><label key={i.index} className="block text-xs">{i.name} · {i.qty-i.refundedQty} refundable units<input className="block border rounded p-1 bg-transparent" type="number" step="1" min="0" max={i.qty-i.refundedQty} value={qty[i.index]??''} onChange={e=>setQty(old=>({...old,[i.index]:e.target.value}))}/></label>)}<p>GST reversal {formatINR(preview.taxPaise)} · Refund {formatINR(preview.totalPaise)}</p>
 {sale.tenders.map(t=><div key={t.method} className="space-y-1"><p className="text-xs">{t.method} · Remaining {formatINR(t.remainingPaise)}</p><input aria-label={t.method+' refund rupees'} className="border rounded p-1 bg-transparent" type="number" min="0" max={t.remainingPaise/100} step="0.01" value={amounts[t.method]??''} onChange={e=>setAmounts(old=>({...old,[t.method]:e.target.value}))}/><input aria-label={t.method+' test reference'} maxLength={100} placeholder="Test settlement reference" className="border rounded p-1 bg-transparent" value={refs[t.method]??''} onChange={e=>setRefs(old=>({...old,[t.method]:e.target.value}))}/></div>)}
 <input aria-label="Refund reason" placeholder="Discard reason (test data)" className="w-full border rounded p-2 bg-transparent" maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/><button disabled={!valid||busy||!!pending||!ready} className="border rounded p-2" onClick={()=>{if(window.confirm('Record discarded-item emulator refund? No actual payout or stock restoration.'))void send({action:'REFUND_PARTIAL',input:{key:crypto.randomUUID(),saleId:sale.id,refund:{lines,settlements,reason,disposition:'DISCARDED_NO_RESTOCK'}}});}}>Post partial refund (emulator)</button></div>}</div>}
 </section>;
};
