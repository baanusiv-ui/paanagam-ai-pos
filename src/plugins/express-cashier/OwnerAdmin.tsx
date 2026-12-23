import React,{useState,useCallback,useEffect} from 'react';
import {OpeningCatalogue} from './OpeningCatalogue';
import {InventoryImport} from './InventoryImport';
import {OwnerFinance} from '../finance/OwnerFinance';
import {MenuDisplaySettings} from './MenuDisplaySettings';
import {OutletStaff} from './OutletStaff';
import type {Stock} from './Receiving';
import type {Product} from '../../types/domain';
import type {MenuDisplay} from '../../services/menuDisplay';

type Token=()=>Promise<string|null>;
export async function adminRequest(token:Token,op:string,input?:unknown){
 const t=await token();
 if(!t)throw Error('Session expired');
 const r=await fetch('/api/candidate/owner-admin',{method:'POST',cache:'no-store',credentials:'omit',
  headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:JSON.stringify({op,input})});
 const v=await r.json();
 if(!r.ok||!v.ok)throw Object.assign(Error('Owner action unavailable'),{code:v.code});
 return v.result;
}

export function OwnerAdmin({token,logout}:{token:Token;logout:()=>void}){
 const [tab,select]=useState('Catalogue');
 const [menu,setMenu]=useState<{products:Product[];display:MenuDisplay}>();
 const [stock,setStock]=useState<Stock>();
 const [note,tell]=useState('');
 const [busy,lock]=useState(false);
 const command=useCallback((op:string,input?:unknown)=>adminRequest(token,op,input),[token]);
 const finance=useCallback((op:string,input?:unknown)=>op==='stock'?command('stock'):command('finance',{op,input}),[command]);
 useEffect(()=>{
  let active=true;
  setMenu(undefined);setStock(undefined);tell('');
  if(tab==='Settings'||tab==='Suppliers'){
   void command(tab==='Settings'?'billingMenu':'stock').then(v=>{
    if(active){if(tab==='Settings')setMenu(v);else setStock(v)}
   }).catch(()=>{if(active)tell('Data unavailable. Recheck owner access and try again.')});
  }
  return ()=>{active=false};
 },[tab,command]);
 const back=()=>select('Catalogue');
 if(tab==='Finance')return <OwnerFinance admin={finance} token={token} logout={logout} openRegister={back}/>;
 return <div className="xc-root ops">
  <header><strong>Owner administration · Valayapatty</strong><button onClick={logout}>Sign out</button></header>
  <nav style={{display:'flex',flexWrap:'wrap',gap:8,overflow:'visible'}}>{['Catalogue','Inventory','Suppliers','Staff','Finance','Settings'].map(t=>
   <button key={t} style={{whiteSpace:'normal',flex:'0 0 auto',padding:'10px 14px'}} disabled={busy} aria-pressed={t===tab} onClick={()=>select(t)}>{t}</button>)}</nav>
  <main><h2>{tab}</h2><p>Billing, payment collection and printing are disabled. Sign out and continue with Google to return to reports.</p>
   <p role="status">{note}</p>
   {tab==='Catalogue'&&<OpeningCatalogue admin command={command} close={back} openInventory={()=>select('Inventory')} openExpenses={()=>select('Finance')}/>}
   {tab==='Inventory'&&<InventoryImport run={v=>command('inventoryImport',v)} refresh={()=>tell('Inventory updated.')}/>}
   {tab==='Staff'&&<OutletStaff admin command={command}/>}
   {tab==='Suppliers'&&stock&&<><form onSubmit={async e=>{
    e.preventDefault();if(busy)return;
    const form=e.currentTarget,values=new FormData(form);
    lock(true);tell('');
    try{
     await command('purchase',{op:'supplier',revision:stock.revision,name:values.get('name'),phone:values.get('phone'),creditDays:Number(values.get('creditDays')),gstin:values.get('gstin')});
     form.reset();setStock(await command('stock'));tell('Supplier saved.');
    }catch{tell('Save unconfirmed. Refresh suppliers before retrying.')}finally{lock(false)}
   }}>
    <label>Supplier name<input name="name" required maxLength={160}/></label>
    <label>Phone<input name="phone" type="tel"/></label>
    <label>GSTIN<input name="gstin" maxLength={15}/></label>
    <label>Credit days<input name="creditDays" type="number" min={0} max={365} defaultValue={0} required/></label>
    <button disabled={busy}>Add supplier</button>
   </form>{stock.suppliers.map(s=><p key={s.id}>{s.name}</p>)}</>}
   {tab==='Settings'&&menu&&<MenuDisplaySettings language="en" products={menu.products} display={menu.display} close={back}
    save={async(expectedVersion,hiddenProductIds,orderedProductIds,layout)=>{
     await command('saveMenuDisplay',{expectedVersion,hiddenProductIds,orderedProductIds,...layout});return true;
    }}/>}
  </main>
 </div>;
}
