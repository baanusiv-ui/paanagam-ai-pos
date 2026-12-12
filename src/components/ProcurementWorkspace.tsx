import React,{useState} from 'react';
import {LiveProcurementWorkspace} from './LiveProcurementWorkspace';
import { IngredientPriceHistory } from './IngredientPriceHistory';
import { PurchaseReceivingPanel } from './PurchaseReceivingPanel';
import {useBusinessOS} from '../store/BusinessOSContext';
import {Supplier,PurchaseOrder} from '../types/domain';
import {canDraftPurchase,canManageSupplier,canApprovePurchase,canCancelPurchase,SupplierInput} from '../engines/procurementEngine';
import {effectiveBranch,branchRecords} from '../utils/navigation';
import {canAccessModule,canViewFinancialSecrets} from '../utils/rbac';
import {normalizeUnit} from '../engines/unitConversionEngine';
import {formatINR} from '../utils/formatters';

const blank:SupplierInput={name:'',phone:'',gstin:'',creditDays:0,category:'',contactPerson:''};
const field='w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] p-2 bg-transparent text-sm';
const primary='rounded-lg px-3 py-2 bg-[#6B1D2F] text-white text-sm disabled:opacity-40';
const secondary='rounded-lg px-3 py-2 border border-[#E6DDD0] dark:border-[#2E2422] text-sm disabled:opacity-40';
export const ProcurementWorkspace:React.FC<{mode:'procurement'|'suppliers'}>=({mode})=>{
  const {sessionUser,suppliers,purchaseOrders,ingredients,selectedBranchId,saveProcurementSupplier,deactivateProcurementSupplier,createDraftPurchaseOrder,changePurchaseStatus}=useBusinessOS();
  const [query,setQuery]=useState(''),[status,setStatus]=useState('ALL'),[msg,setMsg]=useState('');
  const [editing,setEditing]=useState<string|null>(null),[supplierForm,setSupplierForm]=useState<SupplierInput>(blank);
  const [supplierId,setSupplierId]=useState(''),[lines,setLines]=useState([{ingredientId:'',qty:'',rate:''}]);
  const [cancelId,setCancelId]=useState(''),[reason,setReason]=useState('');
  if (!sessionUser || !canAccessModule(sessionUser.role,mode)) return <p>Access denied.</p>;
  if(import.meta.env.PROD||sessionUser.isFirebaseUser)return <LiveProcurementWorkspace mode={mode}/>;
  const role=sessionUser.role,branch=effectiveBranch(role,sessionUser.branchId,selectedBranchId);
  const demo=!import.meta.env.PROD&&!sessionUser.isFirebaseUser;
  const mayEdit=demo&&canManageSupplier(role),mayDraft=demo&&canDraftPurchase(role)&&branch!=='ALL';
  const financial=canViewFinancialSecrets(role)||canDraftPurchase(role);
  const orders=branchRecords(purchaseOrders,role,sessionUser.branchId,selectedBranchId);
  const edit=(s?:Supplier)=>{setEditing(s?.id||'new');setSupplierForm(s?{name:s.name,phone:s.phone,gstin:s.gstin,creditDays:s.creditDays,category:s.category||'',contactPerson:s.contactPerson||''}:blank);setMsg('');};
  const changeLine=(n:number,k:'ingredientId'|'qty'|'rate',v:string)=>setLines(old=>old.map((l,i)=>i===n?{...l,[k]:v}:l));
  const transition=(po:PurchaseOrder,next:'SUBMITTED'|'APPROVED'|'ORDERED'|'CANCELLED')=>{const r=changePurchaseStatus(po.id,next,reason);setMsg(r.ok?'Demo order updated.':r.error||'Action rejected.');if(r.ok){setCancelId('');setReason('');}};
  const selected=orders.filter(p=>(status==='ALL'||p.status===status)&&[p.poNumber,suppliers.find(s=>s.id===p.supplierId)?.name||''].some(v=>v.toLowerCase().includes(query.toLowerCase())));
  const total=lines.reduce((sum,l)=>sum+Math.round((Number(l.qty)||0)*(Number(l.rate)||0)*100),0);
  return <div className="space-y-4">
    <h1 className="text-xl font-bold">{mode==='suppliers'?'Supplier directory':'Purchase orders'}</h1>
    <p className="text-xs opacity-70">{demo?'Demo session: changes are in memory only and reset on reload.':'Read-only: shared supplier and purchase persistence is not connected. Existing supplier references are seeded and must be verified before live use.'} PO receiving creates demo plans only; no live stock, supplier bill, payment or vendor message is posted here.</p>
    {mode==='suppliers'?<>
      <div className="flex gap-2"><input aria-label="Search supplier" placeholder="Search supplier" value={query} onChange={e=>setQuery(e.target.value)} className={field}/>{mayEdit&&<button className={primary} onClick={()=>edit()}>Add supplier</button>}</div>
      {editing&&mayEdit&&<form className="rounded-xl border p-4 space-y-3" onSubmit={e=>{e.preventDefault();const r=saveProcurementSupplier(supplierForm,editing==='new'?undefined:editing);setMsg(r.ok?'Demo supplier saved.':r.error||'Failed');if(r.ok)setEditing(null);}}>
        <h2 className="font-bold">{editing==='new'?'New supplier':'Edit supplier'}</h2>
        {(['name','category','contactPerson','phone','gstin'] as const).map(k=><label key={k} className="block text-xs">{k}<input className={field} required={k==='name'} value={supplierForm[k]||''} onChange={e=>setSupplierForm(old=>({...old,[k]:e.target.value}))}/></label>)}
        <label className="block text-xs">Credit days<input className={field} type="number" min="0" max="365" required value={supplierForm.creditDays} onChange={e=>setSupplierForm(old=>({...old,creditDays:Number(e.target.value)}))}/></label>
        <div className="flex gap-2"><button className={primary}>Save demo supplier</button><button type="button" className={secondary} onClick={()=>setEditing(null)}>Cancel</button></div>
      </form>}
      {suppliers.filter(s=>s.name.toLowerCase().includes(query.toLowerCase())).map(s=><section key={s.id} className="rounded-xl border p-3 space-y-1 text-sm"><div className="flex justify-between"><strong>{s.name}</strong><span>{s.active===false?'Inactive':'Active reference'}</span></div><p className="text-xs">{s.category||'Uncategorized'} · Credit {s.creditDays} days</p>{demo&&<p className="text-xs">{s.contactPerson||''} {s.phone} · {s.gstin||'GSTIN not supplied'}</p>}{mayEdit&&<div className="flex gap-2"><button className={secondary} onClick={()=>edit(s)}>Edit</button>{s.active!==false&&<button className={secondary} onClick={()=>{if(window.confirm('Deactivate supplier? Historical orders will remain.')){const r=deactivateProcurementSupplier(s.id);setMsg(r.ok?'Demo supplier deactivated.':r.error||'Failed');}}}>Deactivate</button>}</div>}</section>)}
    </>:<>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{(['DRAFT','SUBMITTED','APPROVED','ORDERED','PARTIALLY_RECEIVED','RECEIVED'] as const).map(s=><div className="rounded border p-3" key={s}><p className="text-xs">{s}</p><strong>{orders.filter(p=>p.status===s).length}</strong></div>)}</div>
      {mayDraft&&<form className="rounded-xl border p-4 space-y-3" onSubmit={e=>{e.preventDefault();const r=createDraftPurchaseOrder({supplierId,items:lines.map(l=>({ingredientId:l.ingredientId,qty:Number(l.qty),unitCostPaise:Number(l.rate)*100}))});setMsg(r.ok?'Demo purchase draft '+r.po?.poNumber:r.error||'Failed');if(r.ok)setLines([{ingredientId:'',qty:'',rate:''}]);}}>
        <h2 className="font-bold">New purchase draft</h2><label className="text-xs">Supplier<select required className={field} value={supplierId} onChange={e=>setSupplierId(e.target.value)}><option value="">Select active supplier</option>{suppliers.filter(s=>s.active!==false).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        {lines.map((l,n)=>{const ing=ingredients.find(i=>i.id===l.ingredientId);return <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end" key={n}><label className="text-xs">Ingredient<select required className={field} value={l.ingredientId} onChange={e=>{const id=e.target.value;setLines(old=>old.map((row,i)=>i===n?{...row,ingredientId:id,rate:''}:row));}}><option value="">Select</option>{ingredients.filter(i=>i.active!==false).map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label><label className="text-xs">Qty ({ing?normalizeUnit(ing.storageUnit||ing.unit):'storage unit'})<input required type="number" min="0.000001" step="any" className={field} value={l.qty} onChange={e=>changeLine(n,'qty',e.target.value)}/></label><label className="text-xs">₹ / storage unit<input required type="number" min="0.000001" step="any" className={field} value={l.rate} onChange={e=>changeLine(n,'rate',e.target.value)}/></label><button type="button" className={secondary} disabled={lines.length===1} onClick={()=>setLines(old=>old.filter((_,i)=>i!==n))}>Remove</button></div>;})}
        <div className="flex flex-wrap gap-2 items-center"><button type="button" className={secondary} disabled={lines.length>=200} onClick={()=>setLines(old=>[...old,{ingredientId:'',qty:'',rate:''}])}>Add item</button><strong>Order subtotal {formatINR(total)}</strong><button className={primary}>Create draft</button></div><p className="text-xs opacity-70">Rates are entered in rupees per storage unit; GST and invoice reconciliation occur at receiving.</p>
      </form>}
      <div className="flex gap-2"><input className={field} placeholder="PO number or supplier" aria-label="Search orders" value={query} onChange={e=>setQuery(e.target.value)}/><select className={field} aria-label="Order status" value={status} onChange={e=>setStatus(e.target.value)}>{['ALL','DRAFT','SUBMITTED','APPROVED','ORDERED','PARTIALLY_RECEIVED','RECEIVED','CANCELLED'].map(s=><option key={s}>{s}</option>)}</select></div>
      {!selected.length&&<p className="text-sm opacity-70">No orders in this scope.</p>}
      {selected.map(po=><section className="rounded-xl border p-3 space-y-2" key={po.id}><div className="flex justify-between"><strong>{po.poNumber}</strong><span>{po.status}</span></div><p className="text-xs">{suppliers.find(s=>s.id===po.supplierId)?.name||po.supplierId}</p>{po.items.map(i=><p key={i.ingredientId} className="text-sm">{ingredients.find(x=>x.id===i.ingredientId)?.name||i.ingredientId}: {i.qty} {i.unit||'storage units'} {financial?' · '+formatINR(Math.round(i.qty*i.unitCostPaise)):''}</p>)}{financial&&<strong>{formatINR(po.totalPaise)}</strong>}{demo&&branch===po.branchId&&<div className="flex flex-wrap gap-2">
        {po.status==='DRAFT'&&mayDraft&&<button className={primary} onClick={()=>transition(po,'SUBMITTED')}>Submit review</button>}
        {po.status==='SUBMITTED'&&canApprovePurchase(role)&&po.createdByUid!==sessionUser.uid&&<button className={primary} onClick={()=>transition(po,'APPROVED')}>Approve</button>}
        {po.status==='APPROVED'&&mayDraft&&<button className={primary} onClick={()=>transition(po,'ORDERED')}>Mark ordered</button>}
        {['DRAFT','SUBMITTED','APPROVED','ORDERED'].includes(po.status)&&canCancelPurchase(role)&&<button className={secondary} onClick={()=>{setCancelId(po.id);setReason('');}}>Cancel order</button>}
        {cancelId===po.id&&<><input aria-label="Cancellation reason" className={field} value={reason} onChange={e=>setReason(e.target.value)}/><button className={primary} disabled={!reason.trim()} onClick={()=>transition(po,'CANCELLED')}>Confirm cancellation</button></>}
      </div>}{['ORDERED','PARTIALLY_RECEIVED','RECEIVED'].includes(po.status)&&<PurchaseReceivingPanel key={po.id} po={po}/>}</section>)}
    </>}{mode==='procurement'&&<IngredientPriceHistory />}<p role="status" className="text-sm">{msg}</p>
  </div>;
};
