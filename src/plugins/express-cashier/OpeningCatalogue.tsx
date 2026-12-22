import {OutletStaff} from './OutletStaff';
import {printText} from '../../utils/printReceipt';
import {ZeroOpening,type FreshOpeningSummary} from './ZeroOpening';
import React,{useState,useEffect} from 'react';
import type {Book} from '../../services/openingBook';
import {Dialog} from './dialogs';

type Summary={review?:ReturnType<typeof import('../../services/masterReview').reviewMasters>;hasBaseline:boolean;freshOpening?:FreshOpeningSummary;preparedAvailable?:boolean;book?:Book;links?:{id:string;bom?:{id:string;version:number;hash:string}}[];ingredients:{id:string;name:string;unit:string}[];staff:{name:string;role:string;active:boolean}[]};
export type Manage=(op:string,input?:unknown)=>Promise<any>;
export function OpeningCatalogue({command,close,openExpenses,openInventory}:{command:Manage;openInventory?:()=>void;close:()=>void;openExpenses?:()=>void}){
 const [data,set]=useState<Summary>();
 const [query,search]=useState('');
 const [pending,filter]=useState(false);
 const [tab,choose]=useState('Products');
 const [busy,lock]=useState(false);
 const [message,report]=useState('');
 const [source,file]=useState('');
 async function load(){
  try{set(await command('catalogue'));}catch{report('Owner access or outlet setup unavailable.');}
 }
 useEffect(()=>{void load();},[]);
 async function save(input:unknown){
  if(busy||!window.confirm('Approve this catalogue change for the current outlet?'))return;
  lock(true);
  try{const result=await command('editCatalogue',input);await load();report(result?.websiteSync==='refreshed'?'Saved. Website menu refresh acknowledged. Reopen the register to refresh other terminals.':'Saved. Website refresh not confirmed; public menu will retry on its normal refresh. Reopen the register to refresh other terminals.');}
  catch{report('Change rejected. Verify the file, price and revision, then reopen.');}
  finally{lock(false);}
 }
 const book=data?.book;
 const matches=(...fields:string[])=>fields.join(' ').toLowerCase().includes(query.toLowerCase().trim());
 const products=book?.recipes.filter(p=>matches(p.id,p.name,p.category)&&(!pending||!p.pricePaise||
   (p.tracking==='FIFO'&&data?.review?.products.find(x=>x.id===p.id)?.cost==null)))??[];
 return <Dialog wide label="Owner catalogue">
  <div className="xc-actions"><h2>Owner catalogue</h2>{openInventory&&<button disabled={busy} onClick={openInventory}>Inventory</button>}{openExpenses&&<button disabled={busy} onClick={openExpenses}>Investments &amp; Expenses</button>}<button disabled={busy} onClick={close}>Close</button></div>
  <nav className="xc-actions">{['Products','Recipes','Ingredients','Staff','Opening','Device'].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>choose(t)}>{t}</button>)}</nav>
  <p role="status">{message}</p>
  {['Products','Recipes','Ingredients'].includes(tab)&&<div className="xc-actions">
   <input aria-label="Search catalogue" placeholder="Name, category or ID" value={query} onChange={e=>search(e.target.value)}/>
   <label><input type="checkbox" checked={pending} onChange={e=>filter(e.target.checked)}/> Needs review</label>
   {book&&!data?.review&&<span>Cost review unavailable</span>}
  </div>}
  {data&&tab==='Opening'&&(data.hasBaseline?<p>Opening already recorded. No reset is permitted.</p>:book?<ZeroOpening command={command} done={close} freshOpening={data.freshOpening}/>:<p>Import the approved catalogue first.</p>)}
  {data&&!book&&tab==='Products'&&<section>
   {data.preparedAvailable&&<><p>Owner-confirmed regular prices and approved BOM links are prepared. Import once using your verified owner session. No stock or balances are posted.</p><button disabled={busy} onClick={()=>save({importPrepared:true})}>Import confirmed catalogue and BOMs</button></>}
   <details><summary>Advanced catalogue recovery</summary><p>Import the approved HOT_BEVERAGES file only if the prepared catalogue is unavailable. Prices start disabled. No stock or balances are posted.</p>
   <input aria-label="Opening JSON" type="file" accept=".json" onChange={async e=>{const f=e.target.files?.[0];file('');if(f&&f.size<50000)file(await f.text());}}/>
   <button disabled={!source||busy} onClick={()=>save({source})}>Import 10 recipes</button></details>
  </section>}
  {book&&tab==='Products'&&<><p>Regular 90 ml · Leave price blank to disable. FIFO requires an independently approved BOM and stock.</p>
  {products.map(r=><form className="xc-book-row" key={r.id+book.version} onSubmit={e=>{
   e.preventDefault();const values=new FormData(e.currentTarget),amount=String(values.get('price')||'');
   void save({id:r.id,expectedVersion:book.version,tracking:r.tracking,pricePaise:amount?Math.round(Number(amount)*100):null});
  }}>
   <strong>{r.name} · {r.category}<small> {r.id} · {r.pricePaise?'Priced':'Disabled'}</small></strong>
   <input name="price" aria-label={r.name+' INR'} type="number" min="0.01" step="0.01" placeholder="INR" defaultValue={r.pricePaise?r.pricePaise/100:''}/>
   <span>{r.tracking==='FIFO'?'FIFO':'Billing only'}</span>
   <button disabled={busy}>Save</button>
  </form>)}</>}
  {book&&tab==='Recipes'&&<><p>Source note · Sugar {book.sugarNote}. No automatic conversion or BOM approval.</p>
  {products.map(r=>{
   const bom=data?.links?.find(l=>l.id===r.id)?.bom;
   const linked=!!bom&&r.bom?.hash===bom.hash&&r.bom.id===bom.id&&r.bom.version===bom.version;
   const review=data?.review?.products.find(p=>p.id===r.id);
   return <details key={r.id}><summary>{r.name} · {r.category} · {r.tracking==='BILLING_ONLY'?'Billing only':review?.status??(linked?'Linked':'Pending BOM')}</summary>
    {linked&&<p>Regular 90 ml · Ingredient cost per serving {review?.cost!=null?'₹'+(review.cost/100).toFixed(2):'unavailable'} · Ingredient margin {review?.margin!=null?review.margin+'%':'unavailable'}. Excludes packaging, labour and energy.</p>}
    {review?.inputs.map((l,index)=><p key={index}>Approved batch · {l.id} · {l.qty} {l.unit} · prep {l.prep}% · cook {l.cook}% · extra loss {l.waste==null?'unspecified':l.waste+'%'}</p>)}
    <strong>Source notes only · other sizes require separate approval</strong>
    {r.lines.map(([name,size,amount],i)=><p key={i}>{size} · {name} · {amount}</p>)}
    {r.tracking==='FIFO'&&(bom?<button disabled={busy} onClick={()=>save({id:r.id,expectedVersion:book.version,action:linked?'unlink':'link',hash:bom.hash,tracking:r.tracking,pricePaise:r.pricePaise})}>
     {linked?'Unlink':'Link approved BOM'} {bom.id} · v{bom.version}
    </button>:<p>No unique approved BOM for this product. Billing is disabled.</p>)}
   </details>;
  })}</>}
  {tab==='Ingredients'&&<><p>Purchase history and verified master rates are separate from FIFO valuation. Rates in paise per storage unit.</p>
   {data?.review?data.review.masters.filter(i=>matches(i.id,i.name,i.unit)&&(!pending||i.issues.length)).map(i=>
    <details key={i.id}><summary>{i.name} · {i.unit} · {i.issues.join(' · ')||'Ready'}</summary>
     <p>{i.id} · Master rate {i.rate??'unavailable'}</p>
     <p>Recorded purchases (newest first)</p>
     {i.history.length?i.history.map((h,n)=><p key={n}>{h.date} · {h.rate??'unverified'}</p>):<p>No purchase history available</p>}
    </details>):data?.ingredients.filter(i=>matches(i.id,i.name)).map(i=><p key={i.id}>{i.name} · {i.unit}</p>)}</>}
  {tab==='Device'&&<DeviceChecks/>}
  {tab==='Staff'&&<OutletStaff command={command}/>}
 </Dialog>;
}

function DeviceChecks(){
 const [status,setStatus]=useState('');
 const [auto,setAuto]=useState(false);
 useEffect(()=>{try{setAuto(localStorage.getItem('pos_auto_print_80')==='1');}catch{setStatus('Device storage unavailable.');}},[]);
 function checkStorage(){
  try{
   const key='pos_device_probe_'+crypto.randomUUID();
   localStorage.setItem(key,key);
   const ok=localStorage.getItem(key)===key;
   localStorage.removeItem(key);
   setStatus(ok?'Local storage read and write passed. Check recovery separately.':'Storage verification failed.');
  }catch{setStatus('Device storage unavailable.');}
 }
 return <section>
  <h3>Cashier device</h3>
  <p>Keep this browser profile on the register. Clearing its data can lose unconfirmed cash orders.</p>
  <button onClick={checkStorage}>Check local storage</button>
  <p role="status">{status}</p>
  <button onClick={()=>printText('Paanagam • Printer alignment\n1234567890  ₹  தமிழ்\nEnd of check',80)}>Check 80 mm printer</button>
  <p>Verify the paper output before enabling the browser print dialog after each sale.</p>
  <label><input type="checkbox" checked={auto} onChange={e=>{
   try{localStorage.setItem('pos_auto_print_80',e.target.checked?'1':'0');setAuto(e.target.checked);}
   catch{setStatus('Printer preference could not be saved.');}
  }}/> Print receipts on this device</label>
 </section>;
}
