import React,{useEffect,useRef,useState} from 'react';
import {request} from '../services/sharedCheckoutTransport';
import {formatINR} from '../utils/formatters';
type Pending={id:string;saleId:string;createdAt:string;cashPaise:number;eligibleShifts:{id:string;cashierUid:string;canReview:boolean}[]};
type View={pendingRefunds:Pending[];attributions:{refundId:string;shiftId:string;cashPaise:number}[];drawers:{shiftId:string;attributedCashRefundPaise:number;unattributedEligibleCashRefundPaise:number;drawerSubtotalPaise:number}[]};
export const DrawerSettlementReview:React.FC<{branch:string}>=({branch})=>{
 const [view,setView]=useState<View|null>(null),[refundId,setRefundId]=useState(''),[shiftId,setShiftId]=useState(''),[evidence,setEvidence]=useState(''),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false);
 const load=async()=>{const d=await request(branch,'SETTLEMENT_CONTEXT');if(d.ok!==true||!Array.isArray(d.pendingRefunds)||!Array.isArray(d.drawers)||!Array.isArray(d.attributions))throw Error('Settlement context unavailable.');setView(d);};
 useEffect(()=>{setView(null);setRefundId('');setShiftId('');setEvidence('');void load().catch(e=>setMsg(String(e)));},[branch]);
 const refund=view?.pendingRefunds.find(r=>r.id===refundId);
 const submit=async()=>{if(lock.current||!refund||!refund.eligibleShifts.some(s=>s.id===shiftId&&s.canReview)||!evidence.trim())return;
 lock.current=true;setBusy(true);try{
 const d=await request(branch,'ATTRIBUTE_REFUND_DRAWER',{refundId,shiftId,evidenceRef:evidence.trim()});
 if(d.ok!==true||d.refundId!==refundId)throw Error('Attribution acknowledgement missing.');
 setMsg('Emulator attribution recorded; no additional journal or payout.');setRefundId('');setShiftId('');setEvidence('');await load();
 }catch(e){setMsg(String(e)+' — refresh before retrying the same attribution.');}finally{lock.current=false;setBusy(false);}};
 return <section className="border rounded p-3 space-y-2"><h2 className="font-semibold">Cash refund drawer attribution</h2><p className="text-xs">Select the actual paying shift, not necessarily the original sale shift. An independent reviewer must record a synthetic evidence reference. This is not provider verification.</p><p role="status">{msg}</p><button className="border rounded p-1" disabled={busy} onClick={()=>load().catch(e=>setMsg(String(e)))}>Refresh settlement review</button>
 {view&&<><label className="block text-xs">Unattributed cash refund<select className="block w-full border rounded p-1 bg-transparent" value={refundId} onChange={e=>{setRefundId(e.target.value);setShiftId('');}}><option value="">Select refund</option>{view.pendingRefunds.map(r=><option key={r.id} value={r.id}>{r.id} · {formatINR(r.cashPaise)}</option>)}</select></label>
 {refund&&<><label className="block text-xs">Paying shift<select className="block w-full border rounded p-1 bg-transparent" value={shiftId} onChange={e=>setShiftId(e.target.value)}><option value="">Select paying drawer</option>{refund.eligibleShifts.map(s=><option key={s.id} value={s.id} disabled={!s.canReview}>{s.id} · {s.cashierUid}</option>)}</select></label><input aria-label="Synthetic drawer evidence reference" placeholder="Test evidence reference" maxLength={100} className="border rounded p-1 w-full bg-transparent" value={evidence} onChange={e=>setEvidence(e.target.value)}/><button disabled={busy||!shiftId||!evidence.trim()} className="border rounded p-2" onClick={()=>{if(window.confirm('Attribute recorded emulator cash reversal to this paying drawer?'))void submit();}}>Record attribution</button></>}
 {view.drawers.map(d=><div key={d.shiftId} className="border rounded p-2 text-xs"><p>{d.shiftId}</p><p>Attributed cash refunds {formatINR(d.attributedCashRefundPaise)}</p><p>Potential unattributed refunds {formatINR(d.unattributedEligibleCashRefundPaise)} (may overlap across drawers)</p><p>Drawer subtotal before other cash movements {formatINR(d.drawerSubtotalPaise)}</p></div>)}
 <p className="text-xs">{view.attributions.length} recorded attributions. Petty cash source reconciliation and bank/provider statement evidence pending. Final shift closure blocked.</p></>}
 </section>;
};
