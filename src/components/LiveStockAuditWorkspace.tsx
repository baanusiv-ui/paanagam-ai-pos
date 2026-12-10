import React,{useEffect,useRef,useState} from 'react';
import {getApiAuthHeaders} from '../lib/apiClient';
import {useBusinessOS} from '../store/BusinessOSContext';
import {effectiveBranch} from '../utils/navigation';
import {canApprovePurchase} from '../engines/procurementEngine';
import {formatINR} from '../utils/formatters';
type Row={ingredientId:string;name:string;unit:string;systemQty:number;countedQty?:number;variance?:number;reason?:string;lossPaise?:number|null};
type Session={id:string;countedBy:string;createdAt:string;status:string;snapshot:Row[];rows?:Row[];reviewNote?:string};
export const LiveStockAuditWorkspace:React.FC=()=>{
 const {sessionUser,selectedBranchId}=useBusinessOS();
 const branch=sessionUser?effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId):'';
 const [sessions,setSessions]=useState<Session[]>([]),[ready,setReady]=useState(false),[message,setMessage]=useState(''),[selected,setSelected]=useState(''),[counts,setCounts]=useState<Record<string,{qty:string;reason:string}>>({}),[notes,setNotes]=useState(''),[busy,setBusy]=useState(false),[search,setSearch]=useState('');
 const pending=useRef<{key:string;payload:string}|null>(null),lock=useRef(false);
 const url='/api/pos/stock-audit';
 const load=async()=>{const r=await fetch(url+'?branchId='+encodeURIComponent(branch),{headers:getApiAuthHeaders()}),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'Shared stock audit unavailable.');setSessions(d.sessions);setReady(true);};
 useEffect(()=>{let active=true;setReady(false);if(!sessionUser||branch!==sessionUser.branchId)return;fetch(url+'?branchId='+encodeURIComponent(branch),{headers:getApiAuthHeaders()}).then(async r=>{const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'Shared stock audit unavailable.');if(active){setSessions(d.sessions);setReady(true);}}).catch(e=>{if(active)setMessage(String(e));});return()=>{active=false;};},[branch,sessionUser?.uid,sessionUser?.role]);
 const send=async(command:Record<string,unknown>)=>{
  if(lock.current||!ready)return;
  const payload=JSON.stringify(command);
  if(pending.current&&pending.current.payload!==payload){setMessage('Retry the previous unacknowledged command unchanged.');return;}
  const key=pending.current?.key??crypto.randomUUID();pending.current={key,payload};lock.current=true;setBusy(true);
  try{const r=await fetch(url+'/commands',{method:'POST',headers:getApiAuthHeaders({'Content-Type':'application/json'}),body:JSON.stringify({branchId:branch,idempotencyKey:key,command})}),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'No server acknowledgement.');pending.current=null;setMessage('Server acknowledged '+String(command.kind)+'. No stock posted.');setSelected(d.id);setCounts({});setNotes('');try{await load();}catch{setReady(false);setMessage('Command acknowledged; refresh failed. Reload server state.');}}catch(e){setMessage(String(e));}finally{lock.current=false;setBusy(false);}
 };
 if(!sessionUser||branch!==sessionUser.branchId)return <p>Select your assigned outlet for shared stock audit.</p>;
 const s=sessions.find(x=>x.id===selected),editable=s?.status==='DRAFT'&&s.countedBy===sessionUser.uid;
 const chosen=s?.snapshot.filter(r=>counts[r.ingredientId]?.qty?.trim()!==' '&&Boolean(counts[r.ingredientId]?.qty?.trim()))??[];
 const field='w-full rounded border p-2 bg-transparent text-xs';
 return <section className="space-y-3"><h2 className="font-bold">Shared stock verification</h2><p className="text-xs opacity-70">Counts use a reconciled read-only inventory baseline. Server acknowledgements save review records only, not inventory deductions. Blank count rows are excluded.</p><p role="status" className="text-xs">{message}</p>
 {!ready?<button type="button" className="border rounded p-2 text-xs" onClick={()=>load().catch(e=>setMessage(String(e)))}>Refresh baseline</button>:<>
 <button disabled={busy} type="button" className="border rounded p-2 text-xs" onClick={()=>send({kind:'START'})}>Start server count</button>
 {pending.current&&<button disabled={busy} type="button" className="border rounded p-2 text-xs" onClick={()=>send(JSON.parse(pending.current!.payload))}>Retry previous command</button>}
 <div className="space-y-1">{sessions.map(a=><button type="button" key={a.id} disabled={busy} className="block w-full text-left border rounded p-2 text-xs" onClick={()=>{setSelected(a.id);setCounts({});setNotes('');}}>{a.createdAt} · {a.status.replaceAll('_',' ')} · {a.id.slice(0,8)}</button>)}</div>
 {s&&<div className="space-y-2"><strong>{s.status.replaceAll('_',' ')}</strong>{editable&&<><input className={field} placeholder="Search ingredient" value={search} onChange={e=>setSearch(e.target.value)}/><div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><th>Ingredient</th><th>System</th><th>Count</th><th>Reason</th></tr></thead><tbody>{s.snapshot.filter(r=>r.name.toLowerCase().includes(search.toLowerCase())).map(r=><tr key={r.ingredientId}><td>{r.name}</td><td>{r.systemQty} {r.unit}</td><td><input aria-label={'Count '+r.name} className={field} type="number" min="0" step="0.000001" value={counts[r.ingredientId]?.qty??''} onChange={e=>setCounts(old=>({...old,[r.ingredientId]:{qty:e.target.value,reason:old[r.ingredientId]?.reason??''}}))}/></td><td><input aria-label={'Reason '+r.name} className={field} value={counts[r.ingredientId]?.reason??''} onChange={e=>setCounts(old=>({...old,[r.ingredientId]:{qty:old[r.ingredientId]?.qty??'',reason:e.target.value}}))}/></td></tr>)}</tbody></table></div><textarea className={field} placeholder="Count notes" value={notes} maxLength={1000} onChange={e=>setNotes(e.target.value)}/><button disabled={busy||!chosen.length||chosen.some(r=>!Number.isFinite(Number(counts[r.ingredientId].qty))||Number(counts[r.ingredientId].qty)<0)} className="border rounded p-2" onClick={()=>send({kind:'SUBMIT',id:s.id,notes,counts:chosen.map(r=>({ingredientId:r.ingredientId,countedQty:Number(counts[r.ingredientId].qty),reason:counts[r.ingredientId].reason}))})}>Submit {chosen.length} counted rows</button></>}
 {s.rows?.map(r=><p className="text-xs" key={r.ingredientId}>{r.name}: {r.systemQty} → {r.countedQty} {r.unit} · variance {r.variance} · {r.reason||'Matched'}{r.lossPaise===undefined?'':r.lossPaise===null?' · Valuation unresolved':' · '+formatINR(r.lossPaise)}</p>)}
 {s.status==='SUBMITTED'&&s.countedBy!==sessionUser.uid&&canApprovePurchase(sessionUser.role)&&<div className="flex gap-2"><button disabled={busy} className="border rounded p-2" onClick={()=>send({kind:'APPROVE',id:s.id})}>Approve review</button><button disabled={busy} className="border rounded p-2" onClick={()=>{const reason=window.prompt('Rejection reason');if(reason?.trim())void send({kind:'REJECT',id:s.id,reason});}}>Reject</button></div>}{s.reviewNote&&<p className="text-xs">{s.reviewNote}</p>}</div>}</>}
 </section>;
};
