import React,{useState} from 'react';
import {useBusinessOS} from '../store/BusinessOSContext';
import {PurchaseOrder} from '../types/domain';
import {canManageWastageAndStock} from '../utils/rbac';
import {effectiveBranch,istDateKey} from '../utils/navigation';
import {formatINR} from '../utils/formatters';
import {ReceiptInput} from '../engines/purchaseReceiptEngine';

const field='w-full border rounded p-2 bg-transparent text-xs';
type Line={qty:string;net:string;batchCode:string;expiryDate:string;cgst:string;sgst:string;igst:string};
const empty=():Line=>({qty:'',net:'',batchCode:'',expiryDate:'',cgst:'0',sgst:'0',igst:'0'});
const parseMoney=(v:string)=>{const n=Number(v);return v.trim()!==''&&Number.isFinite(n)&&n>=0&&Math.abs(n*100-Math.round(n*100))<1e-6?Math.round(n*100):NaN;};
export const PurchaseReceivingPanel:React.FC<{po:PurchaseOrder}>=({po})=>{
 const {sessionUser,ingredients,selectedBranchId,purchaseReceiptPlans,recordDemoPurchaseReceipt}=useBusinessOS();
 const [open,setOpen]=useState(false),[values,setValues]=useState<Record<string,Line>>({}),[invoice,setInvoice]=useState(''),[date,setDate]=useState(''),[total,setTotal]=useState(''),[taxTreatment,setTaxTreatment]=useState<ReceiptInput['taxTreatment']|''>(''),[msg,setMsg]=useState('');
 if(!sessionUser)return null;
 const authorized=canManageWastageAndStock(sessionUser.role)&&effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId)===po.branchId;
 const demo=!import.meta.env.PROD&&!sessionUser.isFirebaseUser;
 const allowed=demo&&authorized&&['ORDERED','PARTIALLY_RECEIVED'].includes(po.status);
 const receipts=authorized&&demo?purchaseReceiptPlans.filter(r=>r.poId===po.id):[];
 const outstanding=po.items.filter(l=>(l.receivedQty??0)<l.qty);
 const change=(id:string,k:keyof Line,value:string)=>setValues(old=>({...old,[id]:{...(old[id]||empty()),[k]:value}}));
 const chosen=outstanding.filter(l=>(values[l.ingredientId]?.qty||'').trim()!==''&&Number(values[l.ingredientId].qty)!==0);
 const payload=chosen.map(l=>{const v=values[l.ingredientId];return {ingredientId:l.ingredientId,qty:Number(v.qty),netPaise:parseMoney(v.net),cgstPaise:parseMoney(v.cgst),sgstPaise:parseMoney(v.sgst),igstPaise:parseMoney(v.igst),batchCode:v.batchCode,expiryDate:v.expiryDate||undefined};});
 const computed=payload.reduce((s,l)=>s+l.netPaise+l.cgstPaise+l.sgstPaise+l.igstPaise,0);
 return <section className="border rounded-lg p-3 space-y-2">
   <h3 className="font-semibold text-sm">Goods receiving & invoice reconciliation</h3>
   {po.items.map(l=><p className="text-xs" key={l.ingredientId}>{ingredients.find(i=>i.id===l.ingredientId)?.name||l.ingredientId}: {l.receivedQty??0} / {l.qty} {l.unit||'storage units'} received · remaining {Number((l.qty-(l.receivedQty??0)).toFixed(6))}</p>)}
   {allowed&&<button type="button" className="border rounded px-3 py-2 text-xs" onClick={()=>{setOpen(!open);setMsg('');}}> {open?'Close receiving':'Prepare partial / full receipt'} </button>}
   {!allowed&&po.status!=='RECEIVED'&&<p className="text-xs opacity-70">Receipt posting requires authorized demo access or future shared transactional persistence.</p>}
   {open&&allowed&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();if(!taxTreatment){setMsg('Select invoice tax treatment.');return;}const r=recordDemoPurchaseReceipt(po.id,{invoiceNumber:invoice,invoiceDate:date,invoiceTotalPaise:parseMoney(total),taxTreatment,lines:payload});setMsg(r.ok?'Demo receipt reconciled. No live balances posted.':r.error||'Receipt rejected.');if(r.ok){setValues({});setInvoice('');setDate('');setTotal('');setTaxTreatment('');setOpen(false);}}}>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><label className="text-xs">Supplier invoice no.<input required className={field} value={invoice} onChange={e=>setInvoice(e.target.value)}/></label><label className="text-xs">Invoice date<input required type="date" max={istDateKey(new Date().toISOString())} className={field} value={date} onChange={e=>setDate(e.target.value)}/></label></div>
    <div className="flex flex-wrap gap-2"><button type="button" className="border rounded p-2 text-xs" onClick={()=>setValues(old=>Object.fromEntries(outstanding.map(l=>[l.ingredientId,{...(old[l.ingredientId]||empty()),qty:String(Number((l.qty-(l.receivedQty??0)).toFixed(6)))}])))}>Set all outstanding</button><button type="button" className="border rounded p-2 text-xs" onClick={()=>setValues({})}>Clear quantities</button></div>
    {outstanding.map(l=>{const ing=ingredients.find(i=>i.id===l.ingredientId),v=values[l.ingredientId]||empty();return <div key={l.ingredientId} className="rounded border p-2 space-y-2"><strong className="text-xs">{ing?.name||l.ingredientId} · approved rate {formatINR(l.unitCostPaise)}/{l.unit}</strong><div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
     <label className="text-xs">Received ({l.unit})<input type="number" min="0" max={Number((l.qty-(l.receivedQty??0)).toFixed(6))} step="0.000001" className={field} value={v.qty} onChange={e=>change(l.ingredientId,'qty',e.target.value)}/></label>
     <label className="text-xs">Actual invoice net ₹<input type="number" min="0" step="0.01" className={field} value={v.net} onChange={e=>change(l.ingredientId,'net',e.target.value)}/></label>
     <label className="text-xs">Actual lot code<input className={field} value={v.batchCode} onChange={e=>change(l.ingredientId,'batchCode',e.target.value)}/></label>
     <label className="text-xs">Expiry{ing?.perishable?' (required)':''}<input type="date" className={field} value={v.expiryDate} onChange={e=>change(l.ingredientId,'expiryDate',e.target.value)}/></label>
     {(['cgst','sgst','igst'] as const).map(k=><label key={k} className="text-xs">{k.toUpperCase()} ₹<input type="number" min="0" step="0.01" className={field} value={v[k]} onChange={e=>change(l.ingredientId,k,e.target.value)}/></label>)}
    </div><p className="text-xs">Expected net {formatINR(Math.round((Number(v.qty)||0)*l.unitCostPaise))}</p></div>;})}
    <label className="block text-xs">Tax treatment<select required className={field} value={taxTreatment} onChange={e=>setTaxTreatment(e.target.value as ReceiptInput['taxTreatment']|'')}><option value="">Select verified treatment</option><option value="NON_RECOVERABLE">No recoverable GST / capitalize verified non-recoverable tax</option><option value="RECOVERABLE">Recoverable GST (mapping pending)</option></select></label>
    <label className="block text-xs">Actual invoice total ₹<input type="number" min="0.01" step="0.01" required className={field} value={total} onChange={e=>setTotal(e.target.value)}/></label>
    <p className="text-xs">Computed receipt total: {Number.isFinite(computed)?formatINR(computed):'Invalid input'}. Price discrepancies and unreconciled invoices must be resolved before receipt.</p>
    <button type="submit" disabled={!chosen.length||!taxTreatment||!Number.isFinite(computed)||parseMoney(total)!==computed} className="bg-[#6B1D2F] text-white rounded px-3 py-2 text-xs disabled:opacity-40">Record demo receipt plan</button>
   </form>}
   {receipts.map(r=><div key={r.id} className="rounded border p-2 text-xs space-y-1"><strong>Demo invoice {r.invoiceNumber}</strong><p>Net {formatINR(r.netPaise)} · GST {formatINR(r.taxPaise)} · Total {formatINR(r.totalPaise)}</p><p>{r.batches.length} FIFO lot plan(s) · Inventory debit {formatINR(r.journal.totalDebitPaise)} · Supplier payable credit {formatINR(r.journal.totalCreditPaise)}</p><p className="opacity-70">Not posted to live inventory or accounts.</p></div>)}
   <p role="status" className="text-xs">{msg}</p>
 </section>;
};
