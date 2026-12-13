import React,{useState} from 'react';
import {useBusinessOS} from '../store/BusinessOSContext';
import {canExecuteProduction,canViewFinancialSecrets} from '../utils/rbac';
import {effectiveBranch,istDateKey} from '../utils/navigation';
import {isBatchEligibleForConsumption} from '../engines/fifoEngine';
import {normalizeUnit} from '../engines/unitConversionEngine';
import {planPacking,PackingPlan} from '../engines/packingEngine';
import {formatINR} from '../utils/formatters';

const field='w-full rounded-lg border p-2 bg-transparent text-sm';
export const PackingWorkspace:React.FC=()=>{
 const {sessionUser,selectedBranchId,finishedGoodsBatches,productionBatches,ingredients,batches,products}=useBusinessOS();
 const [batchId,setBatchId]=useState(''),[packs,setPacks]=useState(''),[units,setUnits]=useState('1'),[materials,setMaterials]=useState([{ingredientId:'',qty:''}]),[notes,setNotes]=useState(''),[plans,setPlans]=useState<PackingPlan[]>([]),[msg,setMsg]=useState('');
 if(!sessionUser||!canExecuteProduction(sessionUser.role))return <p>Authorized production staff only.</p>;
 const branch=effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId),day=istDateKey(new Date().toISOString());
 const demo=!import.meta.env.PROD&&!sessionUser.isFirebaseUser;
 const financial=canViewFinancialSecrets(sessionUser.role);
 const scope=plans.filter(p=>p.branchId===branch);
 const eligible=finishedGoodsBatches.filter(f=>f.productionBatchId&&isBatchEligibleForConsumption(f,branch,day)&&productionBatches.some(p=>p.id===f.productionBatchId&&p.branchId===branch&&p.targetType==='FINISHED_PRODUCT'&&p.status==='COMPLETED'&&p.productId===f.productId));
 const remaining=(id:string,qty:number)=>Math.max(0,qty-scope.filter(p=>p.batchId===id).reduce((s,p)=>s+p.finishedUnits,0));
 const change=(idx:number,key:'ingredientId'|'qty',value:string)=>setMaterials(old=>old.map((m,i)=>i===idx?{...m,[key]:value}:m));
 const selected=eligible.find(f=>f.id===batchId);
 return <section className="space-y-4">
 <div><h2 className="font-bold text-lg">Packing management</h2><p className="text-xs opacity-70">Plan packs from completed finished-goods batches, retain original lot and expiry, and estimate additional packaging requirements. Planning only: existing production/BOM packaging deductions are not repeated. No inventory, sale or accounting posting.</p></div>
 <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm"><div className="rounded border p-3">Eligible batches<br/><strong>{eligible.length}</strong></div><div className="rounded border p-3">Local plans<br/><strong>{scope.length}</strong></div><div className="rounded border p-3">Planned packs<br/><strong>{scope.reduce((s,p)=>s+p.packs,0)}</strong></div></div>
 {!demo&&<p className="rounded border p-3 text-xs">Live packing submission is disabled until shared transactional persistence and packaging accounting are verified.</p>}
 {demo&&branch!=='ALL'&&<form className="rounded-xl border p-4 space-y-3" onSubmit={e=>{e.preventDefault();try{const now=new Date().toISOString();const plan=planPacking({id:crypto.randomUUID(),input:{batchId,packs:Number(packs),unitsPerPack:Number(units),materials:materials.map(m=>({ingredientId:m.ingredientId,qtyPerPack:Number(m.qty)})),notes},actor:{uid:sessionUser.uid,role:sessionUser.role,branchId:branch},finished:finishedGoodsBatches,production:productionBatches,ingredients,batches,prior:plans,day:istDateKey(now),now});setPlans(old=>[plan,...old]);setPacks('');setMsg('Local packing plan created. No stock posted.');}catch(err){setMsg(String(err));}}}>
 <label className="block text-xs">Finished-goods batch<select className={field} required value={batchId} onChange={e=>setBatchId(e.target.value)}><option value="">Select completed batch</option>{eligible.map(f=><option key={f.id} value={f.id}>{products.find(p=>p.id===f.productId)?.name||f.productId} · {f.batchNumber} · {remaining(f.id,f.qtyAvailable)} unplanned</option>)}</select></label>
 {selected&&<p className="text-xs">Source lot {selected.batchNumber} · Expiry {selected.expiryDate} · {remaining(selected.id,selected.qtyAvailable)} units available for local planning.</p>}
 <div className="grid grid-cols-2 gap-2"><label className="text-xs">Number of packs<input required className={field} type="number" min="1" step="1" value={packs} onChange={e=>setPacks(e.target.value)}/></label><label className="text-xs">Finished units per pack<input required className={field} type="number" min="1" step="1" value={units} onChange={e=>setUnits(e.target.value)}/></label></div>
 <h3 className="font-semibold text-sm">Additional packaging materials</h3>
 {materials.map((m,i)=>{const ing=ingredients.find(x=>x.id===m.ingredientId);return <div key={i} className="grid grid-cols-2 sm:grid-cols-3 gap-2 items-end"><label className="text-xs">Material<select required className={field} value={m.ingredientId} onChange={e=>change(i,'ingredientId',e.target.value)}><option value="">Select packaging</option>{ingredients.filter(x=>x.active!==false&&x.defaultClassification==='PACKAGING').map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label className="text-xs">Qty per pack ({ing?normalizeUnit(ing.storageUnit||ing.unit):'unit'})<input required className={field} type="number" min="0.000001" step="0.000001" value={m.qty} onChange={e=>change(i,'qty',e.target.value)}/></label><button type="button" disabled={materials.length===1} className="border rounded p-2 text-xs disabled:opacity-40" onClick={()=>setMaterials(old=>old.filter((_,n)=>n!==i))}>Remove</button></div>;})}
 <button type="button" disabled={materials.length>=100} className="border rounded p-2 text-xs" onClick={()=>setMaterials(old=>[...old,{ingredientId:'',qty:''}])}>Add material</button>
 <label className="block text-xs">Packing notes<textarea className={field} value={notes} onChange={e=>setNotes(e.target.value)} maxLength={500}/></label>
 <p className="text-xs opacity-70">Enter only additional materials; do not include materials already charged through production or the sale BOM. Plans are in memory and discarded when leaving this workspace.</p>
 <button className="bg-[#6B1D2F] text-white rounded-lg px-3 py-2 text-sm">Prepare packing plan</button></form>}
 <p role="status" className="text-sm">{msg}</p>
 {scope.map(p=><div key={p.id} className="rounded-xl border p-3 space-y-2 text-sm"><strong>{products.find(x=>x.id===p.productId)?.name||p.productId} · {p.packs} packs × {p.unitsPerPack}</strong><p className="text-xs">Lot {p.batchNumber} · Expiry {p.expiryDate} · Planned only</p><div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><th>Material</th><th>Required</th><th>Available</th><th>Shortage</th>{financial&&<th>Cost estimate</th>}</tr></thead><tbody>{p.materials.map(m=><tr key={m.ingredientId} className="border-b"><td className="py-2">{m.name}</td><td>{m.requiredQty} {m.unit}</td><td>{m.availableQty}</td><td>{m.shortageQty}</td>{financial&&<td>{m.estimatedCostPaise===null?'Unverified':formatINR(m.estimatedCostPaise)}</td>}</tr>)}</tbody></table></div>{financial&&<p>Additional materials estimate: {p.estimatedMaterialCostPaise===null?'Incomplete':formatINR(p.estimatedMaterialCostPaise)}</p>}<p className="text-xs">{p.notes}</p><button className="underline text-xs" onClick={()=>setPlans(old=>old.filter(x=>x.id!==p.id))}>Discard local plan</button></div>)}
 </section>;
};
