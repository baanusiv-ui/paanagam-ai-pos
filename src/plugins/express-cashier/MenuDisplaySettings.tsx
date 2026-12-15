import React,{useState} from 'react';
import type {Product,Language} from '../../types/domain';
import type {MenuDisplay} from '../../services/menuDisplay';
import {Dialog} from './dialogs';
import {isSellable} from './logic';

export function MenuDisplaySettings({products,display,language,save,close}:{products:Product[];display:MenuDisplay;language:Language;save:(expectedVersion:number,hiddenProductIds:string[])=>Promise<boolean>;close:()=>void}){
 const tamil=language==='ta';
 const [hidden,setHidden]=useState(()=>new Set(display.hiddenProductIds));
 const [query,search]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState(false);
 const visible=products.filter(p=>[p.name,p.tamilName,p.category,p.sku].some(v=>String(v??'').toLowerCase().includes(query.trim().toLowerCase())));
 const count=products.filter(p=>!hidden.has(p.id)).length;
 async function submit(){
  if(busy)return;
  setBusy(true);setError(false);
  try{if(await save(display.version,products.filter(p=>hidden.has(p.id)).map(p=>p.id)))close();else setError(true);}
  catch{setError(true);}finally{setBusy(false);}
 }
 return <Dialog label={tamil?'மெனு காட்சி':'Menu Display'} wide>
  <h2>{tamil?'மெனு காட்சி':'Menu Display'}</h2>
  <p>{tamil?'பில்லிங் திரையில் காட்ட வேண்டிய பொருட்களை தேர்வு செய்யவும்.':'Choose items to show on the cashier screen. Hidden items remain in the product catalogue and existing bills.'}</p>
  <label>{tamil?'தேடல்':'Search menu'}<input value={query} disabled={busy} onChange={e=>search(e.target.value)} /></label>
  <p role="status">{count} / {products.length} {tamil?'காட்சியில்':'displayed'}</p>
  <div className="xc-menu-display-list">
   {visible.map(p=><label key={p.id}>
    <input type="checkbox" checked={!hidden.has(p.id)} disabled={busy} onChange={e=>setHidden(old=>{const next=new Set(old);if(e.target.checked)next.delete(p.id);else next.add(p.id);return next;})}/>
    <span>{tamil?p.tamilName||p.name:p.name} · {p.category}{!isSellable(p)?(tamil?' · விற்பனை இல்லை':' · unavailable for sale'):''}</span>
   </label>)}
   {!visible.length&&<p>{tamil?'பொருட்கள் இல்லை':'No matching products'}</p>}
  </div>
  {error&&<p role="alert">{tamil?'சேமிக்க முடியவில்லை. மீண்டும் திறக்கவும்.':'Save not confirmed. Close and refresh the register before retrying.'}</p>}
  <div className="xc-actions">
   <button type="button" disabled={busy} onClick={close}>{tamil?'ரத்து':'Cancel'}</button>
   <button type="button" disabled={busy} onClick={()=>void submit()}>{busy?'…':tamil?'சேமி':'Save display'}</button>
  </div>
 </Dialog>;
}
