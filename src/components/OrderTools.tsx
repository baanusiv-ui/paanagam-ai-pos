import { useBusinessOS } from '../store/BusinessOSContext';
import { calculatePosTotals } from '../engines/posEngine';
import React, { useRef, useState } from 'react';
import type { Product } from '../types/domain';
import { parseVoiceOrder } from '../utils/voiceBilling';
import { useLocalList } from '../utils/useLocalList';
import { formatINR } from '../utils/formatters';
import { istDateKey } from '../utils/navigation';

type Channel = 'DINE_IN' | 'TAKEAWAY';
type Booking = { id:string; branch:string; day:string; seats:number; table:string };
type Speech = { lang:string; start():void; onresult:(event:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void; onerror:()=>void };
type SpeechWindow = Window & { SpeechRecognition?:new()=>Speech; webkitSpeechRecognition?:new()=>Speech };

export function OrderTools({products, branch, ta, busy, apply, clear, hold}:{
  products:Product[]; branch:string; ta:boolean; busy:boolean;
  apply:(items:{product:Product;quantity:number}[],channel?:Channel,table?:string,payment?:'CASH'|'CARD'|'UPI')=>boolean;
  clear:()=>void; hold:()=>void;
}) {
  const { receiveIncomingOnlineOrder }=useBusinessOS();
  const [words,setWords]=useState('');
  const [qty,setQty]=useState<Record<string,number>>({});
  const [mode,setMode]=useState<Channel|'ONLINE'>('TAKEAWAY');
  const [table,setTable]=useState('');
  const [bookings,setBookings]=useLocalList<Booking>('reservations');
  const dialog=useRef<HTMLDialogElement>(null);
  const menu=products.filter(p=>p.available && p.productType!=='RESALE');
  const parsed=parseVoiceOrder(words,menu);
  const basket=menu.filter(p=>qty[p.id]>0).map(product=>({product,quantity:qty[product.id]}));
  const amount=calculatePosTotals(basket.map(i=>({product:i.product,qty:i.quantity,selectedModifiers:[]}))).totalPaise;
  function submit(){
    if(mode==='ONLINE'){
      const result=receiveIncomingOnlineOrder({
        sourceProjectId:'pos-storefront',channel:'STOREFRONT',branchId:branch,
        externalOrderId:'WEB-'+crypto.randomUUID(),customerName:'Storefront pickup',customerPhone:'',
        orderType:'TAKEAWAY',totalPaise:amount,items:basket.map(({product:p,quantity})=>({
          productId:p.id,sku:p.sku,name:p.name,qty:quantity,pricePaise:p.pricePaise
        }))
      });
      if(!result.ok)return;
      alert('Sent to Online Orders on this register for payment review. Keep this session open.');
    } else if(!apply(basket,mode,mode==='DINE_IN'?table.trim():undefined))return;
    setQty({});setTable('');dialog.current?.close();
  }
  const speech=window as SpeechWindow;
  const Mic=speech.SpeechRecognition || speech.webkitSpeechRecognition;
  const today=istDateKey(new Date().toISOString());
  return <fieldset disabled={busy || !branch || branch==='ALL'} className="lg:col-span-12 flex flex-wrap items-center gap-2 text-sm [&_button]:rounded-lg [&_button]:border [&_button]:px-3 [&_button]:py-2 [&_input]:border [&_input]:p-2">
    <button type="button" onClick={()=>dialog.current?.showModal()}>{ta?'வாடிக்கையாளர் மெனு':'Storefront & reservations'}</button>
    <input className="flex-1 min-w-40" aria-label="Voice order" value={words} placeholder={ta?'இரண்டு காபி':'Two filter coffee and one ginger tea'} onChange={e=>setWords(e.target.value)}/>
    {Mic && <button type="button" onClick={()=>{
      const mic=new Mic();
      mic.lang=ta?'ta-IN':'en-IN';
      mic.onresult=e=>setWords(e.results[0][0].transcript);
      mic.onerror=()=>alert('Voice input unavailable. Type the order instead.');
      mic.start();
    }}>🎙 {ta?'பேசவும்':'Speak'}</button>}
    {words && <div className="w-full flex flex-wrap items-center gap-3">
      {parsed.items.map(i=><strong key={i.product.id}>{i.quantity} × {i.product.name}</strong>)}
      {parsed.paymentMethod} {parsed.channel}
      {parsed.unmatchedText && <span>Unmatched · {parsed.unmatchedText}</span>}
      {parsed.action ? <button onClick={()=>{if(parsed.action==='hold_order')hold();else clear();setWords('')}}>
        {parsed.action==='hold_order'?'Confirm hold':'Confirm clear cart'}</button> :
        <button disabled={!parsed.items.length || !!parsed.unmatchedText || parsed.channel==='delivery'} onClick={()=>{
          apply(parsed.items,parsed.channel==='takeaway'?'TAKEAWAY':parsed.channel==='dine-in'?'DINE_IN':undefined,undefined,
            parsed.paymentMethod==='cash'?'CASH':parsed.paymentMethod==='upi'?'UPI':parsed.paymentMethod==='card'?'CARD':undefined);
          setWords('');
        }}>Add reviewed items</button>}
    </div>}
    <dialog ref={dialog} className="m-auto w-[94vw] max-w-4xl rounded-2xl p-5 space-y-4 backdrop:bg-black/50">
      <header className="flex justify-between items-center"><strong>Paanagam · {branch}</strong><button onClick={()=>dialog.current?.close()}>Close</button></header>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[42vh] overflow-auto">
        {menu.map(p=><div key={p.id} className="rounded-xl border p-3 space-y-2">
          <strong>{ta?p.tamilName||p.name:p.name}</strong><p>{formatINR(p.pricePaise)}</p>
          <div className="flex items-center gap-3">
            <button disabled={!qty[p.id]} onClick={()=>setQty({...qty,[p.id]:qty[p.id]-1})}>−</button>
            {qty[p.id]||0}
            <button disabled={qty[p.id]>=99} onClick={()=>setQty({...qty,[p.id]:(qty[p.id]||0)+1})}>+</button>
          </div>
        </div>)}
      </div>
      <div className="flex flex-wrap gap-3">
        <select aria-label="Order type" value={mode} onChange={e=>setMode(e.target.value as Channel | 'ONLINE')}>
          <option value="ONLINE">Online pickup · pending review</option><option value="TAKEAWAY">Takeaway</option><option value="DINE_IN">Dine in / table QR</option>
        </select>
        {mode==='DINE_IN' && <input value={table} placeholder="Table number" onChange={e=>setTable(e.target.value)}/>}
        <button className="bg-emerald-900 text-white" disabled={!basket.length || (mode==='DINE_IN'&&!table.trim())}
          onClick={submit}>
          {mode==='ONLINE'?'Request pickup':'Add to register'} · {formatINR(amount)} before discounts
        </button>
      </div>
      <details><summary>Table reservations · this register</summary>
        <form className="flex flex-wrap gap-2 py-2" onSubmit={e=>{
          e.preventDefault();
          const data=new FormData(e.currentTarget);
          const day=String(data.get('day')), table=String(data.get('table')).trim();
          if(!table || bookings.some(b=>b.branch===branch&&b.day===day&&b.table===table))return alert('Choose an available table.');
          setBookings(prev=>[...prev,{id:crypto.randomUUID(),branch,day,table,seats:Number(data.get('seats'))}]);
          e.currentTarget.reset();
        }}>
          <input type="date" required min={today} defaultValue={today} name="day"/>
          <input required name="table" placeholder="Table"/>
          <input type="number" required min="1" max="100" defaultValue="4" name="seats" aria-label="Guests"/>
          <button>Reserve table</button>
        </form>
        {bookings.filter(b=>b.branch===branch&&b.day>=today).map(b=><p key={b.id}>{b.day} · {b.table} · {b.seats} guests <button onClick={()=>setBookings(prev=>prev.filter(row=>row.id!==b.id))}>Cancel</button></p>)}
      </details>
    </dialog>
  </fieldset>;
}
