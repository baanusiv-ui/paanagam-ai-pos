import React,{useState} from 'react';
import {useBusinessOS} from '../store/BusinessOSContext';
import {branchRecords} from '../utils/navigation';
import {canViewFinancialSecrets} from '../utils/rbac';
import {canDraftPurchase} from '../engines/procurementEngine';
import {normalizeUnit} from '../engines/unitConversionEngine';
import {formatINR,formatISTDate} from '../utils/formatters';
export const IngredientPriceHistory:React.FC=()=>{
 const {sessionUser,selectedBranchId,ingredients,batches,suppliers,purchaseReceiptPlans}=useBusinessOS();
 const [query,setQuery]=useState(''),[supplier,setSupplier]=useState('ALL'),[page,setPage]=useState(0);
 if(!sessionUser||!(canViewFinancialSecrets(sessionUser.role)||canDraftPurchase(sessionUser.role)))return null;
 const scope=(rows:typeof batches)=>branchRecords(rows,sessionUser.role,sessionUser.branchId,selectedBranchId);
 const demo=!import.meta.env.PROD&&!sessionUser.isFirebaseUser;
 const actual=scope(batches).filter(b=>b.sourceType==='PURCHASE');
 const planned=demo?scope(purchaseReceiptPlans.flatMap(r=>r.batches)):[];
 const rows=[...actual.map(b=>({b,source:'Recorded purchase lot'})),...planned.map(b=>({b,source:'Demo receipt plan (not posted)'}))].filter(({b})=>(supplier==='ALL'||b.supplierId===supplier)&&[ingredients.find(i=>i.id===b.ingredientId)?.name||b.ingredientId,b.batchCode].some(v=>v.toLowerCase().includes(query.toLowerCase()))).sort((a,b)=>b.b.receivedAt.localeCompare(a.b.receivedAt));
 const visible=rows.slice(page*25,page*25+25);
 return <details className="rounded-xl border p-4 space-y-3"><summary className="font-semibold cursor-pointer">Ingredient price history</summary><p className="text-xs opacity-70">Branch-scoped purchase lots, including historical depleted lots. Rates are recorded inventory costs per storage unit; demo receipt plans are explicitly separate. Unknown cost is never shown as free stock.</p>
 <div className="flex flex-wrap gap-2"><input className="border rounded p-2 bg-transparent" aria-label="Search ingredient or lot" placeholder="Search ingredient or lot" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/><select className="border rounded p-2 bg-transparent" aria-label="Filter supplier" value={supplier} onChange={e=>{setSupplier(e.target.value);setPage(0);}}><option value="ALL">All suppliers</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
 <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><th>Date</th><th>Ingredient / lot</th><th>Supplier</th><th>Rate / storage unit</th><th>Source</th></tr></thead><tbody>{visible.map(({b,source})=>{const ing=ingredients.find(i=>i.id===b.ingredientId);return <tr key={source+b.id} className="border-b"><td className="py-2">{formatISTDate(b.receivedAt)}</td><td>{ing?.name||b.ingredientId} · {b.batchCode}</td><td>{suppliers.find(s=>s.id===b.supplierId)?.name||b.supplierId}</td><td>{Number.isFinite(b.unitCostPaise)&&b.unitCostPaise>0?'₹'+(b.unitCostPaise/100).toLocaleString('en-IN',{maximumFractionDigits:6}):'Unverified'} / {ing?normalizeUnit(ing.storageUnit||ing.unit):'unit'}</td><td>{source}</td></tr>;})}</tbody></table></div>
 {!rows.length&&<p className="text-xs opacity-70">No recorded purchase lots in this scope.</p>}<div className="flex items-center gap-3 text-xs"><button disabled={page===0} className="border rounded p-2 disabled:opacity-40" onClick={()=>setPage(p=>p-1)}>Previous</button><span>{rows.length} records</span><button disabled={(page+1)*25>=rows.length} className="border rounded p-2 disabled:opacity-40" onClick={()=>setPage(p=>p+1)}>Next</button></div></details>;
};
