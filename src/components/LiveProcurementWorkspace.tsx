import React,{useEffect,useRef,useState} from 'react';
import {getApiAuthHeaders} from '../lib/apiClient';
import {useBusinessOS} from '../store/BusinessOSContext';
import {canDraftPurchase,canManageSupplier,canApprovePurchase,canCancelPurchase} from '../engines/procurementEngine';
import {canAccessModule,canManageWastageAndStock} from '../utils/rbac';
import {effectiveBranch} from '../utils/navigation';
import type {Supplier,PurchaseOrder,Ingredient} from '../types/domain';
import {LiveReceiptReviewPanel,ReceiptReviewSummary} from './LiveReceiptReviewPanel';
import {formatINR} from '../utils/formatters';
type View={suppliers:Supplier[];orders:PurchaseOrder[];ingredients:Pick<Ingredient,'id'|'name'|'unit'|'storageUnit'|'perishable'>[];receiptReviews?:ReceiptReviewSummary[];revision:number};
const blank={name:'',phone:'',gstin:'',creditDays:0,category:'',contactPerson:''};
const field='w-full rounded border p-2 bg-transparent text-sm';
export const LiveProcurementWorkspace:React.FC<{mode:'procurement'|'suppliers';rehearsal?:boolean}>=({mode,rehearsal=false})=>{
 const {sessionUser,selectedBranchId}=useBusinessOS();
 const url=rehearsal?'/api/pos/rehearsal/procurement':'/api/pos/procurement';
 const branch=sessionUser?effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId):'';
 const [view,setView]=useState<View|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [form,setForm]=useState(blank),[editId,setEditId]=useState(''),[supplierId,setSupplierId]=useState(''),[lines,setLines]=useState([{ingredientId:'',qty:'',rate:''}]);
 const pending=useRef<{payload:string;key:string}|null>(null);
 const inFlight=useRef(false);
 const load=async()=>{
  const r=await fetch(url+'?branchId='+encodeURIComponent(branch),{headers:getApiAuthHeaders()});
  const data=await r.json();
  if(!r.ok||!data.ok)throw Error(data.error||'Shared procurement unavailable.');
  setView(data);
 };
 useEffect(()=>{setView(null);setMessage('');if(!sessionUser||branch!==sessionUser.branchId)return;let active=true;fetch(url+'?branchId='+encodeURIComponent(branch),{headers:getApiAuthHeaders()}).then(async r=>{const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'Shared procurement unavailable.');if(active)setView(d);}).catch(e=>{if(active)setMessage(String(e));});return()=>{active=false;};},[branch,sessionUser?.uid,sessionUser?.role,url]);
 const send=async(command:Record<string,unknown>)=>{
  if(inFlight.current||!view)return false;
  const payload=JSON.stringify(command);
  if(pending.current&&pending.current.payload!==payload){setMessage('Retry the previous unacknowledged command unchanged before making another change.');return false;}
  const key=pending.current?.key??crypto.randomUUID();
  pending.current={payload,key};inFlight.current=true;setBusy(true);setMessage('');
  try{
   const r=await fetch(url+'/commands',{method:'POST',headers:getApiAuthHeaders({'Content-Type':'application/json'}),body:JSON.stringify({branchId:branch,idempotencyKey:key,command})});
   const d=await r.json();
   if(!r.ok||!d.ok){if(!rehearsal&&r.status>=400&&r.status<500)pending.current=null;throw Error(d.error||'No server acknowledgement. Retry unchanged.');}
   pending.current=null;setMessage(command.kind==='POST_APPROVED'?'Emulator receipt posting acknowledged.':('Server committed command · revision '+d.revision));
   try{await load();}catch(e){setView(null);setMessage('Command committed; refresh failed. Reload to retrieve the authoritative state.');}
   return true;
  }catch(e){setMessage(String(e));return false;}finally{inFlight.current=false;setBusy(false);}
 };
 if(!sessionUser||!canAccessModule(sessionUser.role,mode))return <p>Access denied.</p>;
 if(branch!==sessionUser.branchId)return <p>Select your assigned outlet for shared procurement. Cross-outlet administration is not enabled.</p>;
 const role=sessionUser.role;
 return <div className="space-y-4"><h1 className="text-xl font-bold">{mode==='suppliers'?'Shared supplier directory':'Shared purchase orders'}</h1><p className="text-xs opacity-70">{rehearsal?'Emulator only: supplier, PO and invoice review; approved GRN posting writes rehearsal stock and payable records. No live posting.':'Server-authoritative supplier, PO lifecycle and invoice review. Live stock and payable posting remain gated.'} No demo supplier records are imported.</p><p role="status" className="text-sm">{message}</p>{!view?<button className="border rounded p-2 text-sm" onClick={()=>load().catch(e=>setMessage(String(e)))}>Refresh server state</button>:<>
 <p className="text-xs">Acknowledged revision {view.revision}</p>{pending.current&&<button disabled={busy} className="border rounded p-2 text-xs" onClick={()=>send(JSON.parse(pending.current!.payload))}>Retry original unacknowledged command</button>}
 {mode==='suppliers'?<>{canManageSupplier(role)&&<form className="rounded border p-3 space-y-2" onSubmit={async e=>{e.preventDefault();if(await send({kind:'SAVE_SUPPLIER',...(editId?{id:editId}:{}),input:form})){setForm(blank);setEditId('');}}}><strong>{editId?'Edit supplier':'Add supplier'}</strong>{(['name','phone','gstin','category','contactPerson'] as const).map(k=><label key={k} className="block text-xs">{k}<input className={field} required={k==='name'} value={form[k]} onChange={e=>setForm(old=>({...old,[k]:e.target.value}))}/></label>)}<label className="block text-xs">Credit days<input type="number" min="0" max="365" className={field} value={form.creditDays} onChange={e=>setForm(old=>({...old,creditDays:Number(e.target.value)}))}/></label><button disabled={busy} className="border rounded p-2">Save supplier</button><button type="button" className="p-2" onClick={()=>{setForm(blank);setEditId('');}}>Clear</button></form>}
 {view.suppliers.map(s=><div className="border rounded p-3 space-y-1 text-sm" key={s.id}><strong>{s.name}</strong><p>{s.active===false?'Inactive':'Active'} · {s.creditDays} credit days · {s.gstin||'No GSTIN'}</p>{canManageSupplier(role)&&<div className="flex gap-2"><button disabled={busy} className="underline" onClick={()=>{setEditId(s.id);setForm({name:s.name,phone:s.phone,gstin:s.gstin,creditDays:s.creditDays,category:s.category||'',contactPerson:s.contactPerson||''});}}>Edit</button>{s.active!==false&&<button disabled={busy} className="underline" onClick={()=>{if(window.confirm('Deactivate this supplier?'))void send({kind:'DEACTIVATE_SUPPLIER',id:s.id});}}>Deactivate</button>}</div>}</div>)}</>:<>
 {canDraftPurchase(role)&&<form className="rounded border p-3 space-y-2" onSubmit={async e=>{e.preventDefault();if(await send({kind:'CREATE_PO',supplierId,items:lines.map(l=>({ingredientId:l.ingredientId,qty:Number(l.qty),unitCostPaise:Number(l.rate)*100}))}))setLines([{ingredientId:'',qty:'',rate:''}]);}}><strong>New purchase draft</strong><select required className={field} value={supplierId} onChange={e=>setSupplierId(e.target.value)}><option value="">Select supplier</option>{view.suppliers.filter(s=>s.active!==false).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>{lines.map((l,i)=><div key={i} className="grid grid-cols-2 sm:grid-cols-4 gap-2"><select required className={field} value={l.ingredientId} onChange={e=>setLines(old=>old.map((x,n)=>n===i?{...x,ingredientId:e.target.value}:x))}><option value="">Select ingredient</option>{view.ingredients.map(x=><option key={x.id} value={x.id}>{x.name} ({x.storageUnit||x.unit})</option>)}</select><input required type="number" min="0.000001" step="any" className={field} placeholder="Qty in storage unit" value={l.qty} onChange={e=>setLines(old=>old.map((x,n)=>n===i?{...x,qty:e.target.value}:x))}/><input required type="number" min="0.000001" step="any" className={field} placeholder="₹ / storage unit" value={l.rate} onChange={e=>setLines(old=>old.map((x,n)=>n===i?{...x,rate:e.target.value}:x))}/><button type="button" disabled={lines.length===1} className="border rounded p-2" onClick={()=>setLines(old=>old.filter((_,n)=>n!==i))}>Remove</button></div>)}<button type="button" disabled={lines.length>=200} className="border rounded p-2 mr-2" onClick={()=>setLines(old=>[...old,{ingredientId:'',qty:'',rate:''}])}>Add line</button><button disabled={busy} className="border rounded p-2">Create draft</button></form>}
 {view.orders.map(o=><div key={o.id} className="rounded border p-3 text-sm space-y-2"><strong>{o.poNumber} · {o.status}</strong><p>{view.suppliers.find(s=>s.id===o.supplierId)?.name||o.supplierId} · {formatINR(o.totalPaise)}</p>{o.items.map(i=><p key={i.ingredientId}>{view.ingredients.find(x=>x.id===i.ingredientId)?.name||i.ingredientId}: {i.receivedQty??0} / {i.qty} {i.unit} received</p>)}<div className="flex flex-wrap gap-2">{o.status==='DRAFT'&&canDraftPurchase(role)&&<button disabled={busy} className="border rounded p-2" onClick={()=>send({kind:'TRANSITION_PO',id:o.id,next:'SUBMITTED'})}>Submit</button>}{o.status==='SUBMITTED'&&canApprovePurchase(role)&&o.createdByUid!==sessionUser.uid&&<button disabled={busy} className="border rounded p-2" onClick={()=>send({kind:'TRANSITION_PO',id:o.id,next:'APPROVED'})}>Approve</button>}{o.status==='APPROVED'&&canDraftPurchase(role)&&<button disabled={busy} className="border rounded p-2" onClick={()=>send({kind:'TRANSITION_PO',id:o.id,next:'ORDERED'})}>Mark ordered</button>}{['DRAFT','SUBMITTED','APPROVED','ORDERED'].includes(o.status)&&canCancelPurchase(role)&&<button disabled={busy} className="border rounded p-2" onClick={()=>{const reason=window.prompt('Cancellation reason');if(reason?.trim())void send({kind:'TRANSITION_PO',id:o.id,next:'CANCELLED',reason});}}>Cancel PO</button>}</div>{['ORDERED','PARTIALLY_RECEIVED','RECEIVED'].includes(o.status)&&<LiveReceiptReviewPanel key={o.id} po={o} ingredients={view.ingredients} reviews={(view.receiptReviews??[]).filter(r=>r.poId===o.id)} rehearsal={rehearsal} canReceive={o.status!=='RECEIVED'&&canManageWastageAndStock(role)} canReview={canApprovePurchase(role)} uid={sessionUser.uid} busy={busy} send={send}/>}</div>)}</>}
 </>}</div>;
};
