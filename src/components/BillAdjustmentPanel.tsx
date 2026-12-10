import React,{useState} from 'react';
import {CartLineInput} from '../engines/posEngine';
import {planBillAdjustment} from '../engines/billAdjustmentEngine';
import {formatINR} from '../utils/formatters';
export const BillAdjustmentPanel:React.FC<{lines:CartLineInput[]}>=({lines})=>{
 const [mode,setMode]=useState<'FIXED'|'COMPLIMENTARY'>('FIXED'),[amount,setAmount]=useState(''),[reason,setReason]=useState('');
 let plan:ReturnType<typeof planBillAdjustment>|null=null,error='';
 try{
  const n=Number(amount);
  if(mode==='FIXED'&&(!amount.trim()||!Number.isFinite(n)||Math.abs(n*100-Math.round(n*100))>1e-6))throw Error('Enter an amount in rupees with at most two decimals.');
  plan=planBillAdjustment(lines,mode==='FIXED'?{kind:mode,amountPaise:Math.round(n*100),reason}:{kind:mode,reason});
 }catch(e){error=e instanceof Error?e.message:String(e);}
 const field='w-full border rounded p-2 bg-transparent text-xs';
 return <details className="rounded-lg border p-3 space-y-2"><summary className="font-semibold text-xs cursor-pointer">Fixed discount / complimentary review (preview)</summary>
 <p className="text-xs opacity-70">Preview only, separate from the active checkout. Existing percentage discount is not combined with this plan. No sale, tax invoice, payment, stock or receipt is created.</p>
 <label className="block text-xs">Adjustment type<select className={field} value={mode} onChange={e=>setMode(e.target.value as 'FIXED'|'COMPLIMENTARY')}><option value="FIXED">Fixed ₹ discount on taxable subtotal</option><option value="COMPLIMENTARY">Complimentary / free issue review</option></select></label>
 {mode==='FIXED'&&<label className="block text-xs">Fixed taxable discount ₹<input className={field} type="number" min="0.01" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label>}
 <label className="block text-xs">Reason for manager review<textarea className={field} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
 {error&&<p className="text-xs opacity-70" role="status">{error}</p>}
 {plan&&<div className="space-y-1 text-xs"><p>Original bill: {formatINR(plan.originalTotalPaise)}</p>{plan.kind==='FIXED'&&plan.totalPaise!==null&&plan.taxPaise!==null&&plan.discountPaise!==null?<><p>Taxable discount: {formatINR(plan.discountPaise)}</p><p>Adjusted tax: {formatINR(plan.taxPaise)}</p><strong>Estimated payable: {formatINR(plan.totalPaise)}</strong><div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><th>Item</th><th>Discount</th><th>Tax</th><th>Payable</th></tr></thead><tbody>{plan.lines.map((l,i)=><tr key={i}><td>{l.name}</td><td>{formatINR(l.discountPaise)}</td><td>{formatINR(l.taxPaise)}</td><td>{formatINR(l.totalPaise)}</td></tr>)}</tbody></table></div></>:<p>Complimentary request: customer consideration proposed as zero; tax, stock cost and accounting treatment require review. No zero-cash receipt generated.</p>}<p className="font-medium">Independent manager approval required. Live adjustment posting is disabled pending shared authorized workflow.</p></div>}
 </details>;
};
