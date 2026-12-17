import React,{useState} from 'react';
import type {Sale} from '../../types/domain';
import {formatINR} from '../../utils/formatters';
import {sendPrint} from './pbx1';
import {Dialog} from './dialogs';
import {useBusinessOS} from './candidateContext';

export function BillHistory({close}:{close:()=>void}){
 const os=useBusinessOS();
 const [printing,lockPrint]=useState(false);
 const [status,say]=useState('');
 const [id,select]=useState('');
 const sale=os.sales.find(row=>row.id===id);
 const label=os.language==='ta'?'பில்கள்':'Bills';
 return <Dialog label={label} wide>
 <div className="xc-actions"><button onClick={close}>{os.language==='ta'?'மூடு':'Close'}</button></div>
 <h2>{label} · {os.sales.length}</h2>
 {sale&&os.printer&&<><div className="xc-actions">
 {(['primary','browser'] as const).map(mode=><button key={mode} type="button" disabled={printing||(mode==='primary'&&os.printer?.mode==='off')} onClick={async()=>{
  if(!os.printer||printing)return;
  lockPrint(true);
  try{say(await sendPrint(mode==='browser'?{...os.printer,mode:'browser'}:os.printer,sale,true));}
  catch{say('Check printer connection and paper before retrying.');}
  finally{lockPrint(false);}
 }}>{mode==='primary'?'Reprint':'Browser print'}</button>)}
 </div><p role="status">{status}</p></>}
 {sale?<Refund key={sale.id} sale={sale} done={close}/>:os.sales.slice().sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(s=>
 <div key={s.id} className="xc-actions"><button onClick={()=>select(s.id)}>{s.billNumber} · {formatINR(s.totalPaise)} · {s.paymentStatus}</button></div>)}
 </Dialog>;
}
function Refund({sale,done}:{sale:Sale;done:()=>void}){
 const os=useBusinessOS();
 const prior=sale.sharedRefundSummary;
 const [qty,set]=useState(sale.items.map(()=>0));
 const [reason,explain]=useState('');
 const [ref,reference]=useState('');
 const [busy,lock]=useState(false);
 const [problem,show]=useState(false);
 const lines=qty.map((n,index)=>({index,qty:n})).filter(l=>l.qty>0);
 const due=lines.reduce((sum,{index,qty})=>{
  const item=sale.items[index],prev=prior?.quantities[index]??0;
  const share=(n:number)=>Number(BigInt(item.lineTotalPaise)*BigInt(n)/BigInt(item.qty));
  return sum+share(prev+qty)-share(prev);
 },0);
 const tender=sale.paymentSplits[0];
 const available=Boolean(os.recordRefund)&&sale.paymentStatus==='PAID'&&sale.paymentSplits.length===1&&['CASH','CARD','UPI'].includes(tender.method);
 const tamil=os.language==='ta';
 return <form onSubmit={async e=>{
  e.preventDefault();
  if(!due||!available||busy||!reason.trim()||!ref.trim())return;
  lock(true);
  const ok=await os.recordRefund?.(sale.id,prior?.count??0,{lines,reason,disposition:'DISCARDED_NO_RESTOCK',
   settlements:[{method:tender.method,amountPaise:due,reference:ref}]});
  if(ok)done();else{lock(false);show(true);}
 }}>
 <p>{sale.billNumber} · {formatINR(sale.totalPaise)}</p>
 {sale.items.map((item,i)=>{
  const remaining=item.qty-(prior?.quantities[i]??0);
  return <label key={i}>{tamil?item.tamilName||item.name:item.name} × {item.qty} · {formatINR(item.lineTotalPaise)}
   {available&&remaining>0&&<input type="number" min={0} max={remaining} step={1} value={qty[i]} onChange={e=>{
    const n=Number(e.target.value);
    if(Number.isSafeInteger(n)&&n>=0&&n<=remaining)set(qty.map((v,j)=>j===i?n:v));
   }}/>}</label>;
 })}
 {available?<><p>{tamil?'திரும்ப வழங்கிய தொகையை மட்டும் பதிவு செய்யவும். இருப்பு சேர்க்கப்படாது.':'Record a refund already made. This does not transfer funds or restock prepared items.'}</p>
 <label>{tamil?'காரணம்':'Reason'}<input required maxLength={500} value={reason} onChange={e=>explain(e.target.value)}/></label>
 <label>{tamil?'பணத்திருப்புக் குறிப்பு':'Settlement reference'}<input required maxLength={100} value={ref} onChange={e=>reference(e.target.value)}/></label>
 <button className="xc-primary" disabled={!due||busy||!os.isOnline}>{tamil?'பதிவு செய்':'Record refund'} · {tender.method} · {formatINR(due)}</button>
 {problem&&<p role="alert">Refund not confirmed. Check this bill before retrying.</p>}</>:<p>Reversed and split-payment bills are read-only here.</p>}
 </form>;
}
