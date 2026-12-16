import React,{useState} from 'react';
import {useBusinessOS} from './candidateContext';
import type {Stock} from './Receiving';
import {formatINR} from '../../utils/formatters';

export function Purchasing({data,reload}:{data:Stock;reload:(s:Stock)=>void}){
 const os=useBusinessOS();
 const [busy,lock]=useState(false),[message,report]=useState('');
 const manager=['OWNER','BRANCH_MANAGER'].includes(os.sessionUser.role);
 async function send(input:object,form?:HTMLFormElement){
  if(busy||!os.purchase||!os.stock)return;
  lock(true);report('');
  try{
   await os.purchase({...input,revision:data.revision});
   form?.reset();
   reload(await os.stock());
   report('Updated. Stock changes only when a delivery is received.');
  }catch{report('Could not confirm this change. Reopen Stock and check the order number, rates and independent approval.');}
  finally{lock(false);}
 }
 const disabled=busy||!os.isOnline;
 return <section>
 <p role="status">{message}</p>
 {manager&&<details><summary>Add supplier</summary>
 <form onSubmit={e=>{
  e.preventDefault();const f=new FormData(e.currentTarget);
  void send({op:'supplier',name:f.get('supplier'),phone:f.get('phone'),gstin:f.get('gstin'),creditDays:Number(f.get('days'))},e.currentTarget);
 }}>
 <label>Supplier name<input required name="supplier" maxLength={160}/></label>
 <label>Phone (optional)<input name="phone" type="tel"/></label>
 <label>GSTIN if registered<input name="gstin" maxLength={15}/></label>
 <label>Credit days<input required type="number" min="0" max="365" name="days"/></label>
 <button disabled={disabled}>Save supplier</button></form></details>}
 {!!data.suppliers?.length&&<details><summary>New purchase order</summary>
 <p>Use the exact storage units shown. A different owner or manager must approve the order.</p>
 <form onSubmit={e=>{
  e.preventDefault();const f=new FormData(e.currentTarget);
  const items=data.stock.flatMap((s,i)=>{
   const qty=Number(f.get('amount'+i)),rate=Number(f.get('rate'+i));
   return qty||rate?[{ingredientId:s.id,qty,unitCostPaise:Math.round(rate*1000000)/10000}]:[];
  });
  if(!items.length||items.some(i=>i.qty<=0||i.unitCostPaise<=0)){report('Enter both quantity and rate for each item ordered.');return;}
  void send({op:'submit',supplierId:f.get('supplierId'),poNumber:f.get('poNumber'),items},e.currentTarget);
 }}>
 <label>Order number<input name="poNumber" maxLength={64} required/></label>
 <label>Supplier<select name="supplierId" required><option value="">Select supplier</option>
 {data.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
 {data.stock.map((s,i)=><fieldset key={s.id}><legend>{s.name}</legend>
 <label>Quantity ({s.unit})<input type="number" min="0" step="0.000001" name={'amount'+i}/></label>
 <label>Net ₹ per {s.unit}<input type="number" min="0" step="0.000001" name={'rate'+i}/></label></fieldset>)}
 <button disabled={disabled}>Submit for approval</button></form></details>}
 {data.pending?.map(o=><details key={o.id}><summary>{o.poNumber} · {o.status} · {formatINR(o.totalPaise)}</summary>
 <p>{data.suppliers.find(s=>s.id===o.supplierId)?.name}</p>
 {o.items.map(l=><p key={l.ingredientId}>{data.stock.find(s=>s.id===l.ingredientId)?.name} · {l.qty} {l.unit} × ₹{l.unitCostPaise/100}</p>)}
 {manager&&o.status==='SUBMITTED'&&o.createdByUid!==os.sessionUser.uid&&<button disabled={disabled} onClick={()=>send({op:'approve',id:o.id})}>Approve order</button>}
 {manager&&o.status==='APPROVED'&&<button disabled={disabled} onClick={()=>send({op:'order',id:o.id})}>Confirm order placed with supplier</button>}
 {manager&&<button disabled={disabled} onClick={()=>{const reason=window.prompt('Reason for cancelling this order');if(reason?.trim())void send({op:'cancel',id:o.id,reason});}}>Cancel order</button>}
 </details>)}
 </section>;
}
