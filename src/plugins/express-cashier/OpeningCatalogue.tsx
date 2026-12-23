import {SmartImportPreview} from './SmartImportPreview';
import {ingredientKey} from '../../engines/ownerIngredients';
import {watchPurchases} from './purchaseUpdates';
import {OutletStaff} from './OutletStaff';
import {printText} from '../../utils/printReceipt';
import {ZeroOpening,type FreshOpeningSummary} from './ZeroOpening';
import React,{useState,useEffect,useRef} from 'react';
import type {Book} from '../../services/openingBook';
import {Dialog} from './dialogs';

type Summary={review?:ReturnType<typeof import('../../services/masterReview').reviewMasters>;hasBaseline:boolean;freshOpening?:FreshOpeningSummary;preparedAvailable?:boolean;book?:Book;links?:{id:string;bom?:{id:string;version:number;hash:string}}[];ingredients:{id:string;name:string;unit:string}[];staff:{name:string;role:string;active:boolean}[]};
export type Manage=(op:string,input?:unknown)=>Promise<any>;
export function OpeningCatalogue({command,close,openExpenses,openInventory,admin=false}:{admin?:boolean;command:Manage;openInventory?:()=>void;close:()=>void;openExpenses?:()=>void}){
 const [data,set]=useState<Summary>();
 const [unavailable,failed]=useState(false);
 const [query,search]=useState('');
 const [pending,filter]=useState(false);
 const [tab,choose]=useState('Products');
 const [busy,lock]=useState(false);
 const [message,report]=useState('');
 const [source,file]=useState('');
 const generation=useRef(0);
 const current=useRef(command);
 current.current=command;
 async function load(){
  const version=++generation.current;
  try{
   const next=await current.current('catalogue');
   if(generation.current===version){set(next);failed(false);}
  }catch{
   if(generation.current===version){
    set(undefined);
    failed(true);
   }
  }
 }
 useEffect(()=>{
  void load();
  const stop=tab==='Recipes'?watchPurchases(()=>{
   set(previous=>previous?{...previous,review:undefined}:previous);
   void load();
  },load):undefined;
  return ()=>{generation.current++;stop?.();};
 },[tab]);
 async function save(input:unknown){
  if(busy||!window.confirm('Approve this catalogue change for the current outlet?'))return;
  lock(true);
  try{const result=await command('editCatalogue',input);await load();report(admin?'Saved for this outlet. Refresh open registers before checkout.':result?.websiteSync==='refreshed'?'Saved. Website menu refresh acknowledged. Reopen the register to refresh other terminals.':'Saved. Website refresh not confirmed; public menu will retry on its normal refresh. Reopen the register to refresh other terminals.');}
  catch{report('Change rejected. Verify the file, price and revision, then reopen.');}
  finally{lock(false);}
 }
 const book=data?.book;
 const matches=(...fields:string[])=>fields.join(' ').toLowerCase().includes(query.toLowerCase().trim());
 const products=book?.recipes.filter(p=>matches(p.id,p.name,p.category)&&(!pending||!p.pricePaise||
   (p.tracking==='FIFO'&&data?.review?.products.find(x=>x.id===p.id)?.purchaseCost==null)))??[];
 return <Dialog wide label="Owner catalogue">
  <div className="xc-actions"><h2>Owner catalogue</h2>{openInventory&&<button disabled={busy} onClick={openInventory}>Inventory</button>}{openExpenses&&<button disabled={busy} onClick={openExpenses}>Investments &amp; Expenses</button>}<button disabled={busy} onClick={close}>Close</button></div>
  <nav className="xc-actions">{(admin?['Products','Recipes','Ingredients','Smart Import']:['Products','Recipes','Ingredients','Staff','Opening','Device']).map(t=><button key={t} aria-pressed={tab===t} onClick={()=>choose(t)}>{t}</button>)}</nav>
  <p role="status">{unavailable?'Owner catalogue unavailable. Check your connection and owner access.':message}</p>
  {['Products','Recipes','Ingredients'].includes(tab)&&<div className="xc-actions">
   <input aria-label="Search catalogue" placeholder="Name, category or ID" value={query} onChange={e=>search(e.target.value)}/>
   <label><input type="checkbox" checked={pending} onChange={e=>filter(e.target.checked)}/> Needs review</label>
   {book&&!data?.review&&<span>Cost review unavailable</span>}
  </div>}
  {admin&&tab==='Smart Import'&&data&&<SmartImportPreview ingredients={data.ingredients}/>}
  {tab==='Recipes'&&<p>Costs update automatically from posted purchases plus energy. Packaging and separate labour are excluded.</p>}
  {data&&tab==='Opening'&&(data.hasBaseline?<p>Opening already recorded. No reset is permitted.</p>:book?<ZeroOpening command={command} done={close} freshOpening={data.freshOpening}/>:<p>Import the approved catalogue first.</p>)}
  {admin&&data&&!book&&<p>Approved opening catalogue required.</p>}
  {!admin&&data&&!book&&tab==='Products'&&<section>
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
   <button type="reset" disabled={busy}>Cancel</button>
  </form>)}</>}
  {book&&tab==='Recipes'&&<><p>Source note · Sugar {book.sugarNote}. No automatic conversion or BOM approval.</p>
  {products.map(r=>{
   const bom=data?.links?.find(l=>l.id===r.id)?.bom;
   const linked=!!bom&&r.bom?.hash===bom.hash&&r.bom.id===bom.id&&r.bom.version===bom.version;
   const review=data?.review?.products.find(p=>p.id===r.id);
   const prompt=review?.missingPurchases.length
    ? 'Please enter or verify the purchase for '+review.missingPurchases.join(', ')+'.'
    : review?.purchaseCost==null?'Please check the approved recipe, units, yield and energy allocation.'
    : review.purchaseMargin==null?'Please confirm the selling price.':'';
   return <details key={r.id}><summary>
    {r.name} · {r.category} · {r.tracking==='BILLING_ONLY'?'Billing only':linked?'Approved':review?.status??'Pending BOM'}
    {linked&&review&&<span style={{display:'block'}} aria-live="polite">
     Cost per serving <strong>{review.purchaseCost!=null?'₹'+(review.purchaseCost/100).toFixed(2):''}</strong>
     {' · '}Gross margin <strong>{review.purchaseMargin!=null?review.purchaseMargin+'%':''}</strong>
     {prompt&&<span style={{display:'block'}}>{prompt}</span>}
    </span>}
   </summary>
    {review?.inputs.map((l,index)=><p key={index}>Approved batch · {l.id} · {l.qty} {l.unit} · prep {l.prep}% · cook {l.cook}% · extra loss {l.waste==null?'unspecified':l.waste+'%'}</p>)}
    <strong>Source notes only · other sizes require separate approval</strong>
    {r.lines.map(([name,size,amount],i)=><p key={i}>{size} · {name} · {amount}</p>)}
    {r.tracking==='FIFO'&&(bom?<button disabled={busy} onClick={()=>save({id:r.id,expectedVersion:book.version,action:linked?'unlink':'link',hash:bom.hash,tracking:r.tracking,pricePaise:r.pricePaise})}>
     {linked?'Unlink':'Link approved BOM'} {bom.id} · v{bom.version}
    </button>:<p>No unique approved BOM for this product. Billing is disabled.</p>)}
   </details>;
  })}</>}
  {tab==='Ingredients'&&<><p>Purchase history and verified master rates are separate from FIFO valuation. Rates in paise per storage unit.</p>
   {data?.review?data.review.masters.filter(i=>(matches(i.id,i.name,i.unit,...(i.boms??[]).map(b=>b.name))||ingredientKey(i.name)===ingredientKey(query))&&(!pending||i.issues.length)).map(i=>
    <details key={i.id}><summary>{i.name} · {i.unit} · {i.issues.join(' · ')||'Ready'}</summary>
     <p>{i.id} · Master rate {i.rate??'unavailable'}</p>
     <p>Linked BOMs · {i.boms?.map(b=>b.name).join(', ')||'No approved link'}</p>
     <p>Recorded purchases (newest first)</p>
     {i.history.length?i.history.map((h,n)=><p key={n}>{h.date} · {h.rate??'unverified'}</p>):<p>No purchase history available</p>}
    </details>):data?.ingredients.filter(i=>matches(i.id,i.name)).map(i=><p key={i.id}>{i.name} · {i.unit}</p>)}</>}
  {tab==='Device'&&<DeviceChecks/>}
  {tab==='Staff'&&<OutletStaff command={command}/>}
 </Dialog>;
}

// A failed costing read must never change the purchase acknowledgement.
export function PurchaseCostNotice({command,close}:{command:Manage;close:()=>void}){
 const [snapshot,set]=useState<Summary|null>();
 useEffect(()=>{
  let live=true;
  void command('catalogue').then(next=>{if(live)set(next);},()=>{if(live)set(null);});
  return ()=>{live=false;};
 },[]);
 const products=snapshot?.review?.products.filter(p=>p.inputs.length);
 const missing=[...new Set(products?.flatMap(p=>p.missingPurchases))];
 return <aside aria-label="Purchase costing" style={{position:'fixed',right:12,bottom:12,zIndex:10000,
   background:'#fff',color:'#17334b',padding:14,borderRadius:12,boxShadow:'0 2px 16px #0003',
   maxWidth:'min(420px,90vw)',maxHeight:'42vh',overflow:'auto'}}>
  <button style={{float:'right'}} onClick={close}>Dismiss</button>
  <strong>Purchase posted</strong>
  <div role="status">
   {snapshot===undefined?'Calculating recipe costs…':!products?.length?'No linked recipe costs available.':
    <>
     {missing.length>0&&<p>Please enter or verify purchases for {missing.join(', ')}.</p>}
     <table><thead><tr><th>Recipe</th><th>Cost / serving</th><th>Gross margin</th></tr></thead>
      <tbody>{products.map(p=><tr key={p.id}>
       <td>{snapshot?.book?.recipes.find(r=>r.id===p.id)?.name??p.id}</td>
       <td>{p.purchaseCost==null?'':'₹'+(p.purchaseCost/100).toFixed(2)}</td>
       <td>{p.purchaseMargin==null?'':p.purchaseMargin+'%'}</td>
      </tr>)}</tbody>
     </table>
     <small>At posting · Includes energy. Excludes separate labour and packaging.</small>
    </>}
  </div>
 </aside>;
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
