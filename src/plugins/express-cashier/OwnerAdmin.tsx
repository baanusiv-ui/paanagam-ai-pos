import {WaBatchDraftReview} from './WaBatchDraftReview';
import {FilterCoffeeRelease} from './FilterCoffeeRelease';
import {PremixFifoReview} from './PremixFifoReview';
import {BomVersionReview} from './BomVersionReview';
import {RecipeDraftReview} from './RecipeDraftReview';
import React,{useState,useCallback,useEffect} from 'react';
import {OpeningCatalogue} from './OpeningCatalogue';
import {InventoryImport} from './InventoryImport';
import {PurchaseAmendmentReview} from './PurchaseAmendmentReview';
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
 if(!r.ok||!v.ok){
  const messages:Record<string,string>={
   GOOGLE_REVERIFY_REQUIRED:'Google verification expired. Sign out and sign in with Google again, then retry.',
   INGREDIENT_REVIEW_EXPIRED:'Inventory changed or the review expired. Retry the save to re-check current inventory.',
   INGREDIENT_ALREADY_EXISTS:'One or more selected ingredients already exist or failed registration validation.'
  };
  throw Object.assign(Error(messages[v.code]??'Owner action unavailable'),{code:v.code});
 }
 return v.result;
}

export function OwnerAdmin({token,logout,module,navigate,drawerShiftId}:{drawerShiftId?:string;token:Token;logout:()=>void;module?:string;navigate?:(tab:string)=>void}){
 const [current,setCurrent]=useState('Catalogue');
 const tab=module??current,select=navigate??setCurrent;
 const [menu,setMenu]=useState<{products:Product[];display:MenuDisplay}>();
 const [menuOpen,setMenuOpen]=useState(false);
 const [stock,setStock]=useState<Stock>();
 const [note,tell]=useState('');
 const [busy,lock]=useState(false);
 const command=useCallback((op:string,input?:unknown)=>adminRequest(token,op,input),[token]);
 const loadDrafts=useCallback(()=>command('recipeDraftSnapshot'),[command]);
 const finance=useCallback((op:string,input?:unknown)=>op==='stock'?command('stock'):command('finance',{op,input}),[command]);
 useEffect(()=>{
  let active=true;
  setMenuOpen(false);setMenu(undefined);setStock(undefined);tell('');
  if(tab==='Settings'||tab==='Suppliers'){
   void command(tab==='Settings'?'billingMenu':'stock').then(v=>{
    if(active){if(tab==='Settings')setMenu(v);else setStock(v)}
   }).catch(()=>{if(active)tell('Data unavailable. Recheck owner access and try again.')});
  }
  return ()=>{active=false};
 },[tab,command]);
 const back=()=>select(module?'Dashboard':'Catalogue');
 if(tab==='Finance')return <OwnerFinance drawerShiftId={drawerShiftId} admin={finance} token={token} logout={logout} openRegister={back}/>;
 return <div className={module?"owner-editor":"xc-root ops"}>{!module&&<>
  <header><strong>Owner administration · Valayapatty</strong><button onClick={logout}>Sign out</button></header>
  <nav style={{display:'flex',flexWrap:'wrap',gap:8,overflow:'visible'}}>{['Catalogue','Recipe drafts','Inventory','Suppliers','Staff','Finance','Settings'].map(t=>
   <button key={t} style={{whiteSpace:'normal',flex:'0 0 auto',padding:'10px 14px'}} disabled={busy} aria-pressed={t===tab} onClick={()=>select(t)}>{t}</button>)}</nav>
  </>}
  <div><h2>{tab}</h2>
   <p role="status">{note}</p>
   {tab==='Catalogue'&&<OpeningCatalogue admin command={command} close={back} openInventory={()=>select('Inventory')} openExpenses={()=>select('Finance')}/>}
   {tab==='Recipe drafts'&&<><WaBatchDraftReview command={command}/><FilterCoffeeRelease command={command}/><RecipeDraftReview load={loadDrafts}/><BomVersionReview command={command}/><PremixFifoReview command={command}/></>}
   {tab==='Inventory'&&<><InventoryImport run={v=>command('inventoryImport',v)} refresh={()=>tell('Inventory updated.')}/><PurchaseAmendmentReview command={command}/></>}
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
    <button disabled={busy}>Add supplier</button><button type="reset" disabled={busy}>Cancel</button>
   </form>{stock.suppliers.map(s=><p key={s.id}>{s.name}</p>)}</>}
   {tab==='Settings'&&<button type="button" disabled={!menu} onClick={()=>setMenuOpen(true)}>Billing Menu Configuration</button>}
   {tab==='Settings'&&menu&&menuOpen&&<MenuDisplaySettings language="en" products={menu.products} display={menu.display} close={()=>setMenuOpen(false)}
    save={async(expectedVersion,hiddenProductIds,orderedProductIds,layout)=>{
     await command('saveMenuDisplay',{expectedVersion,hiddenProductIds,orderedProductIds,...layout});return true;
    }}/>}
  </div>
 </div>;
}
