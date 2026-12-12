import React,{useEffect,useRef,useState} from 'react';
import {useBusinessOS} from '../store/BusinessOSContext';
import {effectiveBranch} from '../utils/navigation';
import {getApiAuthHeaders} from '../lib/apiClient';
import type {SharedProductionInput} from '../engines/sharedProductionEngine';
import type {PackingPlanInput} from '../engines/packingEngine';
type View={uid:string;branchId:string;day:string;recipes:{id:string;name:string;version:number;semi:boolean;unit:string}[];lots:{id:string;name:string;batchNumber:string;qtyAvailable:number;initialQty:number;expiryDate:string;packed:boolean;eligible:boolean;materials:{ingredientId:string;name:string;qtyPerPack:number}[]}[];history:{id:string;batchNumber:string;recipeId:string;actualQty:number;plannedQty:number;unit:string;expiryDate:string;status:string;createdAt:string}[]};
type Command={action:'PRODUCE';key:string;input:SharedProductionInput}|{action:'PACK';key:string;input:PackingPlanInput};
const field='w-full border rounded p-2 bg-transparent text-sm';
async function request(branchId:string,action:string,command?:Command){
 const r=await fetch('/api/pos/rehearsal',{method:'POST',cache:'no-store',headers:getApiAuthHeaders({'Content-Type':'application/json'}),body:JSON.stringify({branchId,action,...(command?{idempotencyKey:command.key,input:command.input}:{})})}),d=await r.json().catch(()=>null);
 if(!r.ok||!d?.ok)throw Error(d?.error||'No server acknowledgement.');
 return d;
}
export const SharedProductionRehearsal:React.FC=()=>{
 const {sessionUser,selectedBranchId}=useBusinessOS(),branch=sessionUser?effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId):'';
 const storageKey='paanagam-rehearsal-production:'+sessionUser?.uid+':'+branch;
 const [view,setView]=useState<View|null>(null),[tab,setTab]=useState<'production'|'packing'>('production'),[recipeId,setRecipeId]=useState(''),[planned,setPlanned]=useState(''),[actual,setActual]=useState(''),[expiry,setExpiry]=useState(''),[batchId,setBatchId]=useState(''),[pending,setPending]=useState<Command|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const lock=useRef(false);
 const load=async()=>{const d=await request(branch,'PRODUCTION_CONTEXT') as View;if(d.uid!==sessionUser?.uid||d.branchId!==branch)throw Error('Server context mismatch.');setView(d);};
 useEffect(()=>{let alive=true;setReady(false);setView(null);setPending(null);if(!sessionUser||branch!==sessionUser.branchId)return;
 try{const saved=sessionStorage.getItem(storageKey);if(saved){const c=JSON.parse(saved) as Command;if(!c.key||!['PRODUCE','PACK'].includes(c.action)||!c.input)throw Error('Pending command needs manual reconciliation.');setPending(c);}setReady(true);}catch(e){setMessage(String(e));return;}
 request(branch,'PRODUCTION_CONTEXT').then(d=>{if(d.uid!==sessionUser.uid||d.branchId!==branch)throw Error('Server context mismatch.');if(alive)setView(d);}).catch(e=>{if(alive)setMessage(String(e));});return()=>{alive=false;};},[storageKey,branch,sessionUser?.uid]);
 const send=async(c:Command)=>{
  if(!ready||lock.current)return;
  lock.current=true;setBusy(true);
  try{
   const saved=sessionStorage.getItem(storageKey);
   if(saved&&JSON.stringify(JSON.parse(saved))!==JSON.stringify(c))throw Error('Retry the original unresolved command.');
   sessionStorage.setItem(storageKey,JSON.stringify(c));setPending(c);
   const ack=await request(branch,c.action,c);
   if((c.action==='PRODUCE'?ack.productionId:ack.packingId)!==c.key)throw Error('Mismatched command acknowledgement.');
   sessionStorage.removeItem(storageKey);setPending(null);setMessage('Emulator acknowledged '+c.action+' · '+c.key);setPlanned('');setActual('');setBatchId('');
   try{await load();}catch{setView(null);setMessage('Command acknowledged; refresh failed. Reload server context.');}
  }catch(e){setMessage(String(e)+' — preserve the original command for retry.');}finally{lock.current=false;setBusy(false);}
 };
 const r=view?.recipes.find(x=>x.id===recipeId),lot=view?.lots.find(x=>x.id===batchId&&x.eligible);
 return <section className="space-y-4"><h1 className="text-xl font-bold">Production &amp; packing rehearsal</h1><p className="text-xs">Emulator only. Uses shared inventory, approved recipes and atomic posting. No live stock or legacy writer fallback.</p><p role="status" className="text-sm">{message}</p>
 {pending&&<div className="border rounded p-3"><p>Unresolved {pending.action} · {pending.key}</p><button disabled={busy||!ready} className="border rounded p-2" onClick={()=>send(pending)}>Retry original command</button></div>}
 <button disabled={busy||!ready} className="border rounded p-2 text-xs" onClick={()=>load().catch(e=>setMessage(String(e)))}>Refresh server context</button>
 {view&&<><div className="flex gap-2">{(['production','packing'] as const).map(t=><button key={t} aria-pressed={tab===t} className="border rounded p-2" onClick={()=>setTab(t)}>{t==='production'?'Production':'Packing'}</button>)}</div>
 {tab==='production'?<form className="border rounded p-3 space-y-2" onSubmit={e=>{e.preventDefault();if(!r||pending||!ready||busy)return;void send({action:'PRODUCE',key:crypto.randomUUID(),input:{recipeId:r.id,expectedRecipeVersion:r.version,plannedQty:Number(planned),actualQty:Number(actual),expiryDate:expiry,notes:''}});}}>
 <label className="block text-xs">Approved recipe<select required className={field} value={recipeId} onChange={e=>{setRecipeId(e.target.value);setPlanned('');setActual('');}}><option value="">Select recipe</option>{view.recipes.map(x=><option key={x.id} value={x.id}>{x.name} · v{x.version} · {x.semi?'Semi-finished':'Finished'}</option>)}</select></label>
 <label className="block text-xs">Planned output ({r?.unit??'unit'})<input required type="number" min={r?.semi?'0.000001':'1'} step={r?.semi?'0.000001':'1'} className={field} value={planned} onChange={e=>setPlanned(e.target.value)}/></label>
 <label className="block text-xs">Actual output<input required type="number" min={r?.semi?'0.000001':'1'} step={r?.semi?'0.000001':'1'} max={Number(planned)||undefined} className={field} value={actual} onChange={e=>setActual(e.target.value)}/></label>
 <label className="block text-xs">Expiry date<input required type="date" min={view.day} className={field} value={expiry} onChange={e=>setExpiry(e.target.value)}/></label><p className="text-xs">Yield loss: {Math.max(0,Number(planned)-Number(actual))} {r?.unit}</p>
 <button disabled={!ready||busy||!!pending||!r||Number(actual)<=0||Number(actual)>Number(planned)||!expiry} className="border rounded p-2">Post production (emulator)</button></form>:<div className="border rounded p-3 space-y-2"><label className="block text-xs">Eligible untouched batch<select className={field} value={batchId} onChange={e=>setBatchId(e.target.value)}><option value="">Select batch</option>{view.lots.filter(l=>l.eligible).map(l=><option key={l.id} value={l.id}>{l.name} · {l.batchNumber} · {l.initialQty} units</option>)}</select></label>
 {lot&&<><p>Expiry {lot.expiryDate} · {lot.initialQty} packs, one sale unit per pack</p>{lot.materials.map(m=><p key={m.ingredientId} className="text-xs">{m.name}: {m.qtyPerPack} per pack · {m.qtyPerPack*lot.initialQty} total</p>)}<button disabled={busy||!!pending||!ready} className="border rounded p-2" onClick={()=>{if(window.confirm('Post the entire batch with the approved packing materials in emulator inventory?'))void send({action:'PACK',key:crypto.randomUUID(),input:{batchId:lot.id,packs:lot.initialQty,unitsPerPack:1,materials:lot.materials.map(m=>({ingredientId:m.ingredientId,qtyPerPack:m.qtyPerPack})),notes:''}});}}>Post packing (emulator)</button></>}</div>}
 <h2 className="font-semibold">Production history</h2>{view.history.map(x=><div key={x.id} className="border rounded p-2 text-xs">{x.batchNumber} · {view.recipes.find(r=>r.id===x.recipeId)?.name??x.recipeId} · {x.actualQty}/{x.plannedQty} {x.unit} · {x.status} · Expiry {x.expiryDate}</div>)}
 <h2 className="font-semibold">Finished lots</h2>{view.lots.map(x=><div key={x.id} className="border rounded p-2 text-xs">{x.name} · {x.batchNumber} · {x.qtyAvailable}/{x.initialQty} · {x.packed?'Packed':'Unpacked'} · Expiry {x.expiryDate}</div>)}</>}
 </section>;
};
