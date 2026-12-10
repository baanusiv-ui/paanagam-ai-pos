import React,{useEffect,useRef,useState} from 'react';
import {useBusinessOS} from '../store/BusinessOSContext';
import {effectiveBranch} from '../utils/navigation';
import {formatINR} from '../utils/formatters';
import {calculatePosTotals} from '../engines/posEngine';
import {checkoutQuoteFingerprint} from '../engines/checkoutQuote';
import type {CheckoutInput} from '../engines/sharedCheckoutEngine';
import type {Product} from '../types/domain';
import {IndexedDbCheckoutStore} from '../services/indexedDbCheckoutStore';
import {recoverOfflineCheckout} from '../services/sharedOfflineCheckout';
import type {OfflineScope,OfflineCheckoutCommand} from '../services/sharedOfflineCheckout';
import {loadRehearsalContext,rehearsalTransport,sendRehearsalCheckout} from '../services/sharedCheckoutTransport';
const store=new IndexedDbCheckoutStore();
export const SharedCheckoutRehearsal:React.FC=()=>{
 const {sessionUser,selectedBranchId}=useBusinessOS(),branch=sessionUser?effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId):'';
 const [context,setContext]=useState<{scope:OfflineScope;products:Product[]}|null>(null),[cart,setCart]=useState<Record<string,number>>({}),[mode,setMode]=useState<'DINE_IN'|'TAKEAWAY'>('DINE_IN'),[tender,setTender]=useState<'CASH'|'UPI'|'CARD'>('CASH'),[message,setMessage]=useState(''),[pending,setPending]=useState<{txId:string;createdAt:string;locallyAcknowledged:boolean}[]>([]),[busy,setBusy]=useState(false),[storageReady,setStorageReady]=useState(false);
 const lock=useRef(false);
 const reload=async(scope:OfflineScope)=>{setStorageReady(false);const list=await store.list(scope);setPending(list);setStorageReady(true);};
 useEffect(()=>{let alive=true;setContext(null);setStorageReady(false);setCart({});setPending([]);if(!sessionUser||!branch||branch!==sessionUser.branchId)return;
 loadRehearsalContext(branch).then(async c=>{if(c.scope.uid!==sessionUser.uid)throw Error('Session identity differs from server.');const rows=await store.list(c.scope);if(alive){setContext(c);setPending(rows);setStorageReady(true);}}).catch(e=>{if(alive)setMessage(String(e));});return()=>{alive=false;};},[branch,sessionUser?.uid]);
 const lines=context?.products.filter(p=>(cart[p.id]??0)>0).map(product=>({product,qty:cart[product.id],selectedModifiers:[],orderType:mode}))??[];
 const totals=calculatePosTotals(lines),unresolved=pending.some(p=>!p.locallyAcknowledged);
 const submit=async()=>{
  if(lock.current||!context||!storageReady||unresolved||!lines.length||totals.totalPaise<=0)return;
  lock.current=true;setBusy(true);setMessage('');
  try{
   const input:CheckoutInput={txId:crypto.randomUUID(),shiftId:context.scope.shiftId,orderType:mode,lines:lines.map(l=>({productId:l.product.id,qty:l.qty,modifierIds:[]})),discountPercent:0,payments:[{method:tender,amountPaise:totals.totalPaise}]};
   input.expectedQuoteFingerprint=checkoutQuoteFingerprint(input,context.products);
   const command:OfflineCheckoutCommand={version:1,scope:context.scope,input,createdAt:new Date().toISOString()};
   await store.put(command);
   // Keep the original intent before any network attempt. A lost response cannot create a new bill.
   setCart({});await reload(context.scope);
   const ack=await sendRehearsalCheckout(command);await store.acknowledge(command,ack);await reload(context.scope);
   setMessage('Emulator acknowledged bill '+ack.billNumber+'. No live receipt or payment sent.');
  }catch(e){setMessage(String(e)+' — reconcile the original pending transaction.');try{await reload(context.scope);}catch{setStorageReady(false);}}finally{lock.current=false;setBusy(false);}
 };
 const recover=async(txId:string,replay:boolean)=>{
  if(!context||lock.current)return;lock.current=true;setBusy(true);
  try{const r=await recoverOfflineCheckout(store,rehearsalTransport,txId,context.scope,replay);setMessage(r.status==='REVIEW_REQUIRED'?'No committed bill found. Confirm original tender and retry the original command only.':'Server acknowledged bill '+r.billNumber);await reload(context.scope);}catch(e){setMessage(String(e));}finally{lock.current=false;setBusy(false);}
 };
 return <section className="space-y-4"><h1 className="text-xl font-bold">Shared checkout rehearsal</h1><p className="text-sm">Emulator only. No live payment, receipt, inventory or legacy checkout fallback. Requires a provisioned server-side staff shift.</p><p role="status" className="text-sm">{message}</p>
 {!context?<p>Backend checkout context unavailable. Sign in with verified staff and select the assigned outlet.</p>:<>
 <p className="text-xs">Server shift: {context.scope.shiftId} · {context.scope.branchId}</p>
 <div className="border rounded p-3 space-y-2"><h2 className="font-semibold">Recovery records</h2>{pending.map(p=><div key={p.txId} className="border rounded p-2 text-xs space-y-1"><p>{p.txId} · {p.locallyAcknowledged?'Local acknowledgement (verify on server)':'Pending'}</p><button disabled={busy} className="border rounded p-1 mr-2" onClick={()=>recover(p.txId,false)}>Reconcile</button>{!p.locallyAcknowledged&&<button disabled={busy} className="border rounded p-1" onClick={()=>{if(window.confirm('Confirm original tender was recorded; retry this same emulator transaction?'))void recover(p.txId,true);}}>Retry original</button>}</div>)}{!pending.length&&<p className="text-xs">No stored intents for this shift.</p>}</div>
 <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{context.products.map(p=><button key={p.id} disabled={busy||unresolved||!storageReady} className="border rounded p-3 text-left" onClick={()=>setCart(old=>({...old,[p.id]:Math.min(1000,(old[p.id]??0)+1)}))}><strong>{p.name}</strong><p className="text-xs">{p.tamilName}</p><p>{formatINR(p.pricePaise)}</p></button>)}</div>
 <div className="border rounded p-3 space-y-2">{lines.map(l=><div key={l.product.id} className="flex justify-between items-center"><span>{l.product.name} × {l.qty}</span><button disabled={busy||unresolved} className="border rounded px-2" onClick={()=>setCart(old=>({...old,[l.product.id]:Math.max(0,l.qty-1)}))}>−</button></div>)}
 <label className="block text-sm">Order type <select disabled={busy} className="border rounded p-1 bg-transparent" value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="DINE_IN">Dine in</option><option value="TAKEAWAY">Takeaway</option></select></label>
 <label className="block text-sm">Recorded tender <select disabled={busy} className="border rounded p-1 bg-transparent" value={tender} onChange={e=>setTender(e.target.value as typeof tender)}><option>CASH</option><option>UPI</option><option>CARD</option></select></label>
 <p>GST {formatINR(totals.taxPaise)}</p><strong>Payable {formatINR(totals.totalPaise)}</strong>
 <button disabled={busy||!storageReady||unresolved||!lines.length||totals.totalPaise<=0} className="block border rounded p-2 disabled:opacity-40" onClick={()=>submit()}>Record emulator checkout</button>{unresolved&&<p className="text-xs">Resolve pending intent before starting another checkout.</p>}</div></>}
 </section>;
};
