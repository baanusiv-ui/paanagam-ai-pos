import React, { useState } from 'react';
import {LiveStockAuditWorkspace} from './LiveStockAuditWorkspace';
import { useBusinessOS } from '../store/BusinessOSContext';
import { canManageWastageAndStock, canViewFinancialSecrets } from '../utils/rbac';
import { effectiveBranch, istDateKey } from '../utils/navigation';
import { formatINR } from '../utils/formatters';
import { AuditSnapshotRow, snapshotStock, submitStockAudit, planStockAuditApproval, StockAuditSession } from '../engines/stockAuditEngine';

export const StockAuditWorkspace: React.FC = () => {
  const { sessionUser, selectedBranchId, ingredients, batches } = useBusinessOS();
  const [snapshot,setSnapshot] = useState<AuditSnapshotRow[]>([]);
  const [scope,setScope] = useState('');
  const [inputs,setInputs] = useState<Record<string,{qty:string;reason:string}>>({});
  const [notes,setNotes] = useState('');
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState('ALL');
  const [session,setSession] = useState<StockAuditSession|null>(null);
  const [message,setMessage] = useState('');
  const [reviewPreview,setReviewPreview] = useState('');
  if (!sessionUser || !canManageWastageAndStock(sessionUser.role)) return <p>Stock counting requires authorized inventory access.</p>;
  if(import.meta.env.PROD||sessionUser.isFirebaseUser)return <LiveStockAuditWorkspace/>;
  const branch = effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId);
  const showCost = canViewFinancialSecrets(sessionUser.role);
  const now = () => new Date().toISOString();
  const start = () => {
    try {
      setSnapshot(snapshotStock(ingredients,batches,branch,istDateKey(now())));
      setScope(branch);setInputs({});setSession(null);setMessage('');setReviewPreview('');
    } catch(e) {setMessage(String(e));}
  };
  const counted = snapshot.filter(r=>inputs[r.ingredientId]?.qty?.trim() !== undefined && inputs[r.ingredientId].qty.trim() !== '');
  const missing = counted.filter(r=>Number(inputs[r.ingredientId].qty)<r.systemQty).length;
  const excess = counted.filter(r=>Number(inputs[r.ingredientId].qty)>r.systemQty).length;
  const submit = () => {
    try {
      if (scope !== branch) throw Error('Branch changed. Start a new count.');
      const t=now();
      setSession(submitStockAudit({id:crypto.randomUUID(),branchId:branch,countedBy:sessionUser.uid,day:istDateKey(t),createdAt:t,notes,snapshot,counts:counted.map(r=>({ingredientId:r.ingredientId,countedQty:Number(inputs[r.ingredientId].qty),reason:inputs[r.ingredientId].reason})),batches}));
      setMessage('Review package created locally. No stock has been posted.');
    } catch(e) {setMessage(String(e));}
  };
  const preview = () => {
    if (!session) return;
    try {
      const t=now();
      const p=planStockAuditApproval(session,batches,'simulation-only-reviewer',istDateKey(t),t);
      setReviewPreview('Simulation only: '+p.movements.length+' batch adjustment(s), '+p.journals.length+' journal(s). No changes saved.');
    } catch(e) {setReviewPreview(String(e));}
  };
  const change = (id:string,key:'qty'|'reason',value:string) => setInputs(old=>({...old,[id]:{qty:old[id]?.qty??'',reason:old[id]?.reason??'',[key]:value}}));
  return <section className="rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] p-4 space-y-4">
    <div><h2 className="font-bold">Consolidated stock verification</h2><p className="text-xs opacity-70">Count eligible usable ingredient stock in its storage unit. Excludes expired and blocked lots. Local review preview only; live submission and approval require shared authorized persistence.</p></div>
    <button type="button" onClick={start} disabled={branch==='ALL'} className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white disabled:opacity-40">Start / reset count</button>
    {snapshot.length>0 && scope===branch && !session && <>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
        <div>Counted: {counted.length}/{snapshot.length}</div><div>Matched: {counted.length-missing-excess}</div><div>Shortage: {missing}</div><div>Excess: {excess}</div>
      </div>
      <div className="flex flex-wrap gap-2"><input aria-label="Find ingredient" placeholder="Search ingredient" value={query} onChange={e=>setQuery(e.target.value)} className="rounded border p-2 bg-transparent"/><select aria-label="Count filter" value={filter} onChange={e=>setFilter(e.target.value)} className="rounded border p-2 bg-transparent"><option value="ALL">All</option><option value="UNCOUNTED">Uncounted</option><option value="VARIANCE">Variance</option></select></div>
      <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><th>Ingredient</th><th>Unit</th><th>System</th><th>Counted</th><th>Variance reason</th></tr></thead><tbody>
      {snapshot.filter(r=>r.name.toLowerCase().includes(query.toLowerCase())&&(filter==='ALL'||(filter==='UNCOUNTED'?!inputs[r.ingredientId]?.qty:!!inputs[r.ingredientId]?.qty&&Number(inputs[r.ingredientId].qty)!==r.systemQty))).map(r=><tr key={r.ingredientId} className="border-b border-[#E6DDD0] dark:border-[#2E2422]"><td className="py-2">{r.name}</td><td>{r.unit}</td><td>{r.systemQty}</td><td><input aria-label={'Physical count '+r.name} type="number" min="0" step="0.000001" value={inputs[r.ingredientId]?.qty??''} onChange={e=>change(r.ingredientId,'qty',e.target.value)} className="w-24 border rounded p-2 bg-transparent"/></td><td><input aria-label={'Variance reason '+r.name} value={inputs[r.ingredientId]?.reason??''} onChange={e=>change(r.ingredientId,'reason',e.target.value)} className="border rounded p-2 bg-transparent"/></td></tr>)}
      </tbody></table></div>
      <textarea aria-label="Session notes" placeholder="Count notes" value={notes} onChange={e=>setNotes(e.target.value)} className="w-full border rounded p-2 bg-transparent"/>
      <button type="button" disabled={!counted.length} onClick={submit} className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white disabled:opacity-40">Prepare review ({counted.length} counted items)</button>
      <p className="text-xs opacity-70">Blank rows are uncounted, not zero. Only counted rows are included.</p>
    </>}
    {session && scope===branch && <div className="space-y-2"><h3 className="font-bold">Local review package · {session.rows.length} items</h3>
      {session.rows.map(r=><div className="text-xs border-b py-2" key={r.ingredientId}>{r.name}: {r.systemQty} → {r.countedQty} {r.unit} · variance {r.variance} · {r.reason || 'Matched'} {showCost ? ' · '+(r.lossPaise===null?'Valuation unresolved':formatINR(r.lossPaise)) : ''}</div>)}
      <button type="button" onClick={preview} className="border rounded px-3 py-2 text-sm">Simulate independent approval</button><p role="status" className="text-xs">{reviewPreview}</p>
      <p className="text-xs opacity-70">This is an in-memory review package, not a submitted production audit. Leaving the workspace discards it. Surpluses need verified source and cost; stock changes require a recount.</p></div>}
    <p role="status" className="text-xs">{message}</p>
  </section>;
};
