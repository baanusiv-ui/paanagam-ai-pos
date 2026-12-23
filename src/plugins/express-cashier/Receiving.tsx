import {StockBalances} from './StockBalances';
import {InventoryImport} from './InventoryImport';
import {Purchasing} from './Purchasing';
import React,{useEffect,useState} from 'react';
import type {PurchaseOrder} from '../../types/domain';
import {formatINR} from '../../utils/formatters';
import {Dialog} from './dialogs';
import {useBusinessOS} from './candidateContext';

export type Stock={commercialFinance?:import('../../services/unifiedCashFlow').CommercialFinance;purchaseFinance?:import('../../services/purchaseFinanceModel').PurchaseFinanceRow[];receipts?:{id:string;date:string;invoice:string;supplier:string;total:number;lines:number}[];revision:number;pending:PurchaseOrder[];suppliers:{id:string;name:string}[];orders:PurchaseOrder[];stock:{id:string;name:string;unit:string;quantity:number}[]};
export function Receiving({close,ordersOnly=false}:{close:()=>void;ordersOnly?:boolean}){
 const os=useBusinessOS();
 const [data,load]=useState<Stock>();
 const [error,warn]=useState('');
 const [busy,lock]=useState(false);
 const [view,setView]=useState(ordersOnly?'orders':os.inventoryImport?'inventory':'balances');
 const [poId,pick]=useState('');
 const [key]=useState(()=>crypto.randomUUID());
 const ta=os.language==='ta';
 const title=ordersOnly?(ta?'கொள்முதல் ஆணைகள்':'Purchase orders'):ta?'சரக்கு':'Stock';
 useEffect(()=>{void os.stock?.().then(load).catch(()=>warn('Verified inventory unavailable.'));},[]);
 const po=data?.orders.find(p=>p.id===poId);
 async function receive(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!po||busy||!os.receive)return;
  lock(true);warn('');
  try{
   const f=new FormData(e.currentTarget);
   const field=(k:string)=>String(f.get(k)??'').trim();
   const lines=po.items.flatMap((item,i)=>{
    const qty=Number(field('qty'+i));
    if(!qty)return [];
    const expiryDate=field('expires'+i);
    return [{ingredientId:item.ingredientId,qty,batchCode:field('batch'+i),...(expiryDate?{expiryDate}:{}),
     netPaise:Math.round(qty*item.unitCostPaise),cgstPaise:Math.round(Number(field('cgst'+i))*100),sgstPaise:Math.round(Number(field('sgst'+i))*100),igstPaise:Math.round(Number(field('igst'+i))*100)}];
   });
   const receipt={invoiceNumber:field('number'),invoiceDate:field('date'),taxTreatment:'NON_RECOVERABLE',
    invoiceTotalPaise:Math.round(Number(field('total'))*100),lines};
   if(!lines.length||!await os.receive({key,poId,receipt}))throw Error();
   close();
  }catch{warn('Receipt not confirmed. Check the invoice, lot codes, expiry dates and quantities before retrying.');}
  finally{lock(false);}
 }
 return <Dialog label={title} wide>
 <header className="stock-heading"><h2>{title}</h2>
 <button disabled={busy} onClick={close}>{ta?'மூடு':'Close'}</button></header>
 {!ordersOnly&&<nav aria-label={title} className="stock-tabs">
 {[
   ...(os.inventoryImport ? [['inventory',ta?'பொருட்கள் மற்றும் கொள்முதல்':'Ingredients & purchases']] : []),
   ['balances',ta?'கையிருப்பு':'Stock on hand'],
   ['orders',ta?'கொள்முதல் ஆணைகள்':'Purchase orders'],
 ].map(([id,label])=><button key={id} type="button" disabled={busy} aria-pressed={view===id}
   onClick={()=>setView(id)}>{label}</button>)}
 </nav>}
 {error&&<p role="alert">{error}</p>}
 {!ordersOnly&&os.inventoryImport&&<div hidden={view!=='inventory'}>
   <InventoryImport run={os.inventoryImport} refresh={()=>os.stock?.().then(load)}/>
 </div>}
 {data&&view==='balances'&&<StockBalances stock={data.stock} ta={ta}/>}
 {data&&<div hidden={view!=='orders'}>
 {os.purchase&&<Purchasing key={data.revision} data={data} reload={load}/>}
 <h3>{ta?'கொள்முதல் வரவு':'Receive an approved purchase order'}</h3>
 {data.receipts&&<details><summary>Purchase history ({data.receipts?.length??0})</summary>
 {data.receipts?.map(r=><p key={r.id}>{r.date} · {r.supplier} · {r.invoice} · {r.lines} lots · ₹{(r.total/100).toFixed(2)}</p>)}</details>}
 {!data.orders.length?<p>No outstanding approved orders.</p>:<select value={poId} disabled={busy} aria-label="Purchase order" onChange={e=>pick(e.target.value)}>
 <option value="">Select order</option>{data.orders.map(o=><option key={o.id} value={o.id}>{o.poNumber}</option>)}</select>}
 {po&&<form key={po.id} onSubmit={receive}>
 <p>Enter exact invoiced amounts. Leave taxes blank for untaxed items. Supplier tax is included in stock cost.</p>
 <label>Invoice number<input name="number" required maxLength={100}/></label>
 <label>Invoice date<input name="date" type="date" required/></label>
 {po.items.map((item,i)=>{
  const left=Number((item.qty-(item.receivedQty??0)).toFixed(6));
  if(left<=0)return null;
  return <fieldset key={item.ingredientId}><legend>{data.stock.find(s=>s.id===item.ingredientId)?.name} · {formatINR(item.unitCostPaise)} / {item.unit}</legend>
   <label>Quantity received (up to {left})<input name={'qty'+i} type="number" min="0" max={left} step="0.000001"/></label>
   {['cgst','sgst','igst'].map(t=><label key={t}>{t.toUpperCase()} for this line (₹)<input name={t+i} type="number" min="0" step="0.01"/></label>)}
   <label>Batch code<input name={'batch'+i} maxLength={100}/></label>
   <label>Expiry date<input name={'expires'+i} type="date"/></label></fieldset>;
 })}
 <label>Invoice total (₹)<input name="total" type="number" required min="0.01" step="0.01"/></label>
 <button className="xc-primary" disabled={busy||!os.isOnline}>Record receipt</button>
 </form>}
 </div>}
 </Dialog>;
}
