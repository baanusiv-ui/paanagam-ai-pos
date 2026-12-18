import React,{useState} from 'react';
import type {Product,Language} from '../../types/domain';
import type {Layout,MenuDisplay} from '../../services/menuDisplay';
import {Dialog} from './dialogs';
import {displayedProducts} from '../../services/menuDisplay';
import {paginate,isSellable} from './logic';

export function MenuDisplaySettings({products,display,language,save,close}:{products:Product[];display:MenuDisplay;language:Language;save:(expectedVersion:number,hiddenProductIds:string[],orderedProductIds:string[],layout:Layout)=>Promise<boolean>;close:()=>void}){
 const tamil=language==='ta';
 const [hidden,setHidden]=useState(()=>new Set(display.hiddenProductIds));
 const [query,search]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState(false);
 const [original]=useState(display);
 const [ordered,order]=useState(()=>displayedProducts(products,{...display,hiddenProductIds:[]}));
 const [category,filter]=useState('');
 const [page,turn]=useState(0);
 const [rows,setRows]=useState(display.rows??4);
 const [columns,setColumns]=useState(display.columns??6);
 const [labels,assign]=useState(display.categories??{});
 const drag=React.useRef('');
 const size=rows*columns;
 const group=(p:Product)=>labels[p.id]?.trim()||p.category;
 const matches=(p:Product)=>!category||group(p)===category;
 const shown=ordered.filter(p=>!hidden.has(p.id)&&matches(p));
 function drop(target:string){
  const from=ordered.findIndex(p=>p.id===drag.current);
  const to=ordered.findIndex(p=>p.id===target);
  if(busy||from<0||to<0||from===to)return;
  const next=ordered.slice();
  next.splice(to,0,...next.splice(from,1));
  order(next);drag.current='';
 }
 function reset(){
  order([...products]);setHidden(new Set());assign({});setRows(4);setColumns(6);turn(0);filter('');search('');
 }
 const {slots,current,pages}=paginate(shown,page,size);
 function move(id:string,delta:number){
  const from=ordered.findIndex(p=>p.id===id);
  const to=ordered.findIndex(p=>p.id===shown[shown.findIndex(p=>p.id===id)+delta]?.id);
  if(from<0||to<0)return;
  const next=[...ordered];
  [next[from],next[to]]=[next[to],next[from]];
  order(next);
  turn(Math.floor((shown.findIndex(p=>p.id===id)+delta)/size));
 }
 const visible=ordered.filter(p=>matches(p)&&[p.name,p.tamilName,p.category,p.sku].some(v=>String(v??'').toLowerCase().includes(query.trim().toLowerCase())));
 const count=products.filter(p=>!hidden.has(p.id)).length;
 async function submit(){
  if(busy)return;
  setBusy(true);setError(false);
  try{if(await save(original.version,ordered.filter(p=>hidden.has(p.id)).map(p=>p.id),ordered.map(p=>p.id),{
    rows,columns,categories:Object.fromEntries(ordered.filter(p=>labels[p.id]?.trim()).map(p=>[p.id,labels[p.id].trim()]))
   }))close();else setError(true);}
  catch{setError(true);}finally{setBusy(false);}
 }
 return <Dialog label={tamil?'மெனு காட்சி':'Menu Display'} wide>
  <h2>{tamil?'பில்லிங் மெனு அமைப்பு':'Billing Menu Configuration'}</h2>
  <div className="xc-actions">
   <label>Rows <select aria-label="Rows" disabled={busy} value={rows} onChange={e=>{setRows(+e.target.value);turn(0)}}>{[2,3,4,5,6].map(n=><option key={n}>{n}</option>)}</select></label>
   <label>Columns <select aria-label="Columns" disabled={busy} value={columns} onChange={e=>{setColumns(+e.target.value);turn(0)}}>{[3,4,5,6,7,8].map(n=><option key={n}>{n}</option>)}</select></label>
   <button disabled={busy} onClick={reset}>Restore Default</button>
  </div>
  <p>Drag rows or use arrows. Category overrides apply only to this billing menu. Clear an override to use the product category.</p>
  <p>{tamil?'பில்லிங் திரையில் காட்ட வேண்டிய பொருட்களை தேர்வு செய்யவும்.':'Choose items to show on the cashier screen. Hidden items remain in the product catalogue and existing bills.'}</p>
  <label>{tamil?'தேடல்':'Search menu'}<input value={query} disabled={busy} onChange={e=>search(e.target.value)} /></label>
  <label>{tamil?'வகை':'Category'}<select aria-label={tamil?'வகை':'Category'} value={category} disabled={busy} onChange={e=>{filter(e.target.value);turn(0)}}>
   <option value="">{tamil?'அனைத்தும்':'All categories'}</option>
   {[...new Set(products.map(group))].map(c=><option key={c}>{c}</option>)}
  </select></label>
  <div className="xc-menu-preview" style={{gridTemplateColumns:'repeat('+columns+',minmax(0,1fr))',gridTemplateRows:'repeat('+rows+',minmax(32px,1fr))'}} aria-label={tamil?'முன்னோட்டம்':'Display preview'}>
   {Array.from({length:size},(_,i)=>{const p=slots[i];return <span key={i}>{p?(tamil?p.tamilName||p.name:p.name):''}</span>;})}
  </div>
  {pages>1&&<div><button disabled={!current} onClick={()=>turn(current-1)}>‹</button> {current+1}/{pages} <button disabled={current+1===pages} onClick={()=>turn(current+1)}>›</button></div>}
  <p role="status">{count} / {products.length} {tamil?'காட்சியில்':'displayed'}</p>
  <div className="xc-menu-display-list">
   {visible.map(p=><div className="xc-display-row" key={p.id} draggable={!busy}
    onDragStart={e=>{drag.current=p.id;e.dataTransfer.setData('text/plain',p.id)}}
    onDragEnd={()=>{drag.current=''}} onDragOver={e=>e.preventDefault()}
    onDrop={e=>{e.preventDefault();drop(p.id)}}>
    <label>
    <input type="checkbox" checked={!hidden.has(p.id)} disabled={busy} onChange={e=>setHidden(old=>{const next=new Set(old);if(e.target.checked)next.delete(p.id);else next.add(p.id);return next;})}/>
    <span>{tamil?p.tamilName||p.name:p.name} · {hidden.has(p.id)?'Add / Show':'Remove / Hide'} · {p.category}{!isSellable(p)?(tamil?' · விற்பனை இல்லை':' · unavailable for sale'):''}</span>
   </label>
   <input aria-label={'Billing category '+p.name} placeholder={p.category} maxLength={48} disabled={busy}
    value={labels[p.id]??''} onChange={e=>{assign({...labels,[p.id]:e.target.value});filter('');turn(0)}}/>
   {!hidden.has(p.id)&&<><button type="button" aria-label={(tamil?'மேலே ':'Move up ')+p.name} disabled={busy||shown[0]===p} onClick={()=>move(p.id,-1)}>↑</button>
   <button type="button" aria-label={(tamil?'கீழே ':'Move down ')+p.name} disabled={busy||shown.at(-1)===p} onClick={()=>move(p.id,1)}>↓</button></>}
   </div>)}
   {!visible.length&&<p>{tamil?'பொருட்கள் இல்லை':'No matching products'}</p>}
  </div>
  {Object.values(labels).some(v=>v.trim().toUpperCase()==='ALL')&&<p role="alert">All is reserved. Choose another billing category.</p>}
  {error&&<p role="alert">{tamil?'சேமிக்க முடியவில்லை. மீண்டும் திறக்கவும்.':'Save not confirmed. Close and refresh the register before retrying.'}</p>}
  <div className="xc-actions">
   <button type="button" disabled={busy} onClick={close}>{tamil?'ரத்து':'Cancel'}</button>
   <button type="button" disabled={busy||Object.values(labels).some(v=>v.trim().toUpperCase()==='ALL')} onClick={()=>void submit()}>{busy?'…':tamil?'சேமி':'Save display'}</button>
  </div>
 </Dialog>;
}
