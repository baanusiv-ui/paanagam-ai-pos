import {RegistrationQueuePaste} from './RegistrationQueuePaste';
import {SheetEntryPreview} from './SheetEntryPreview';
import {OwnerAdmin,adminRequest} from './OwnerAdmin';
import {OwnerFinance} from '../finance/OwnerFinance';
import {TrialReview} from './TrialReview';
import {MenuDisplaySettings} from './MenuDisplaySettings';
import type {MenuDisplay} from '../../services/menuDisplay';
import type {Product} from '../../types/domain';
import React,{useEffect,useState} from 'react';
import {useBusinessOS} from './candidateContext';
import {OpeningCatalogue,type Manage} from './OpeningCatalogue';
import {InventoryImport} from './InventoryImport';
import {StockBalances} from './StockBalances';
import {Receiving,type Stock} from './Receiving';
import {PrinterSettings} from './PrinterSettings';
import {OutletStaff} from './OutletStaff';
import {formatINR as money} from '../../utils/formatters';
import {summarize,type Summary,type FinanceRow} from '../../services/ownerFinanceModel';
import {consolidateCashFlow} from '../../services/unifiedCashFlow';
import {summarizePurchases} from '../../services/purchaseFinanceModel';

export type Overview={
 trialApproved?:boolean;version:string;issue:string;receiptWorker:boolean;exchangeWorker:boolean;held:number;bills:number;refunds:number;revenue:number;cost:number;
 active?:{id:string;opened:string;name:string;own:boolean;drawerExpensePaise?:number;cashier:boolean};
 history:{closed:string;resolution?:string;variance:number;petty:number;counted:boolean;reviewed:boolean}[];
};
const when=(iso:string)=>new Date(iso).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST';
const amount=(v:number)=>Number.isSafeInteger(v)?money(v):'Unavailable';
const units=['500','200','100','50','20','10','coins','petty'];
function Review({data,command,refresh}:{data:Overview;command:Manage;refresh:()=>Promise<unknown>}){
 const [busy,lock]=useState(false);
 const [notice,say]=useState('');
 const [failed,block]=useState(false);
 async function close(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(busy||failed||!data.active)return;
  const fields=new FormData(e.currentTarget);
  const values=units.map(k=>String(fields.get(k)??'').trim());
  if(values.some((v,i)=>!(i<6?/^\d{1,6}$/:/^\d{1,6}(\.\d{1,2})?$/).test(v)))return say('Count each denomination. Enter 0 only for empty groups.');
  const remarks=String(fields.get('reason')??'').trim();
  if(!data.active.own&&remarks.length<5)return say('Explain why the cashier cannot close this shift.');
  const denominations=Object.fromEntries(units.slice(0,6).map((k,i)=>[k,Number(values[i])]));
  denominations.coinsPaise=Math.round(Number(values[6])*100);
  lock(true);
  try{
   await command(data.active.own?'close':'reviewClose',{id:data.active.id,version:data.version,billCount:data.bills,refundCount:data.refunds,
    remarks,denominations,countedPettyCashPaise:Math.round(Number(values[7])*100),confirmed:fields.has('confirmed')});
   block(true);say('Closure confirmed. Refresh for the reconciliation.');
   await refresh();
  }catch{block(true);say('Closure not confirmed. Refresh and check shift history before another count.');}
  finally{lock(false);}
 }
 const countForm=<>
 <p>Stop billing and sync all devices. Record drawer expenses before counting. Enter 0 for empty groups. Confirming closes this shift permanently.</p>
 <form onSubmit={close} onInvalid={()=>say('Fill in every count and tick the physical verification box before closing.')}><fieldset disabled={busy||failed}><legend>Physical count</legend>
 <div className="ops-grid">{units.map((k,i)=><label key={k}>{i<6?'₹'+k+' notes':i===6?'Coins (₹)':'Petty cash (₹)'}<input name={k} required inputMode={i<6?'numeric':'decimal'}/></label>)}</div>
 {!data.active?.own&&<label>Review reason<input required name="reason" minLength={5} maxLength={500}/></label>}
 <label><input type="checkbox" name="confirmed" required/> Billing stopped, all devices synced, amounts physically verified</label>
 <button type="submit">{busy?'Submitting count…':'Confirm count and close shift'}</button></fieldset></form>
 <p role="status">{notice}</p></>;
 return data.active?.own?<div aria-label="Close my shift">{countForm}</div>:
  <details><summary>Manager review and blind close</summary>{countForm}</details>;
}
type CountItem={ingredientId:string;name:string;systemQty:number;unit:string};
type ReviewEvent={key:string;by:string;at:string;status:string;reviewer?:string;reviewedAt?:string;note?:string;canReview:boolean;stale:boolean;
 rows:(CountItem&{countedQty:number;variance:number;lossPaise:number|null;reason:string})[]};
function StockReview({stock,command,refreshStock}:{stock:Stock;command:Manage;refreshStock:()=>void}){
 const [rows,setRows]=useState<{date:string;ingredient:string;kind:string;quantity:number}[]>();
 const [error,warn]=useState(false);
 const [book,load]=useState<{revision:string;items:CountItem[];history:ReviewEvent[]}>();
 const [busy,lock]=useState(false),[message,tell]=useState(''),[search,filter]=useState('');
 const [counts,change]=useState<Record<string,string>>({}),[reasons,explain]=useState<Record<string,string>>({});
 const [notes,note]=useState<Record<string,string>>({});
 const reload=()=>{
  void command('movements').then(setRows).catch(()=>warn(true));
  void command('physicalStock').then(load).catch(()=>tell('Stock review unavailable. Check access and reload.'));
 };
 useEffect(reload,[]);
 const selected=book?.items.filter(i=>counts[i.ingredientId])??[];
 const invalid=selected.some(({ingredientId:id,systemQty,unit})=>!/^\d{1,9}(\.\d{1,6})?$/.test(counts[id])||
  +counts[id]>1e8||(['nos','pkt','tray','box'].includes(unit)&&!Number.isInteger(+counts[id]))||
  (+counts[id]!==systemQty&&!reasons[id]?.trim()));
 async function save(action:string,key:string){
  if(busy||!window.confirm(action==='submit'?'Submit entered quantities for independent review?':
    action==='approve'?'Approve and post the listed stock changes?':'Reject this count without changing stock?'))return;
  lock(true);
  try{
   const result=await command('physicalStock',action==='submit'?{action,key,revision:book?.revision,
    counts:selected.map(({ingredientId:id})=>({ingredientId:id,countedQty:+counts[id],reason:reasons[id]??''}))}:{action,key,note:notes[key]});
   tell('Count '+result.status);load(undefined);change({});explain({});note({});reload();refreshStock();
  }catch{tell('Unable to confirm. Check history and current stock before retrying.')}
  finally{lock(false)}
 }
 return <>
 <h3>Physical count comparison</h3>
 <p>Count usable, unexpired stock. Leave unchecked quantities blank. A different owner must review each submission. Surplus needs a verified source.</p>
 <p role="status">{message}</p>
 <input aria-label="Search ingredients" placeholder="Search ingredients" value={search} onChange={e=>filter(e.target.value)}/>
 <fieldset disabled={busy}><div className="ops-grid">{book?.items.filter(i=>i.name.toLowerCase().includes(search.toLowerCase())).map(i=>{
  const id=i.ingredientId,value=counts[id]??'';
  return <article key={id}><label>{i.name} · {i.systemQty} {i.unit}<input value={value} inputMode="decimal" placeholder="Physical quantity" onChange={e=>change({...counts,[id]:e.target.value})}/></label>
   {value!==''&&<><output>{/^\d{1,9}(\.\d{1,6})?$/.test(value)?'Variance '+Number((Number(value)-i.systemQty).toFixed(6))+' '+i.unit:'Enter a nonnegative quantity.'}</output>
    <input aria-label={'Reason for '+i.name} maxLength={250} placeholder="Reason for variance" value={reasons[id]??''} onChange={e=>explain({...reasons,[id]:e.target.value})}/></>}</article>;
 })}</div>
 {invalid&&<p>Check quantities, whole pieces and reasons for each difference.</p>}
 <button disabled={!selected.length||invalid} onClick={()=>save('submit',crypto.randomUUID())}>Submit {selected.length} counts</button>
 <h3>Count history</h3>
 {book?.history.map(e=>{
  const blocked=e.stale||e.rows.some(r=>r.variance>0||r.lossPaise===null);
  return <details key={e.key}><summary>{when(e.at)} · {e.by} · {e.status}</summary>
  {e.rows.map(r=><p key={r.ingredientId}>{r.name} · {r.systemQty} → {r.countedQty} {r.unit} · {r.reason} {r.lossPaise!==null&&' · loss ₹'+(r.lossPaise/100).toFixed(2)}</p>)}
  {e.reviewer&&<p>{e.reviewer} · {when(e.reviewedAt!)} · {e.note}</p>}
  {e.canReview&&<>{blocked&&<p>Reject and reconcile the source or recount changed stock.</p>}
  <input aria-label="Review note" placeholder="Review note" maxLength={250} value={notes[e.key]??''} onChange={v=>note({...notes,[e.key]:v.target.value})}/>
  <button disabled={blocked||!!selected.length||!notes[e.key]?.trim()} onClick={()=>save('approve',e.key)}>Approve</button>
  <button disabled={!!selected.length||!notes[e.key]?.trim()} onClick={()=>save('reject',e.key)}>Reject</button></>}
  </details>
 })}</fieldset>
 <h3>Latest 50 stock movements</h3>
 {error?'Movement history unavailable. Refresh to retry.':!rows?'Loading history…':!rows.length?'No stock movements recorded.':
 rows.map((m,i)=><p key={i}>{when(m.date)} · {stock.stock.find(s=>s.id===m.ingredient)?.name??m.ingredient} · {m.kind} · {m.quantity}</p>)}
 </>
}
export function Operations({cashEnabled=false,ownerTools,readOnly=false,data,command,refresh,register,finance,token}:{cashEnabled?:boolean;ownerTools?:boolean;readOnly?:boolean;data:Overview;command:Manage;refresh:()=>Promise<unknown>;register:()=>void;finance?:()=>void;token:()=>Promise<string|null>}){
 const os=useBusinessOS();
 const owner=os.sessionUser.role==='OWNER';
 const [tab,setTab]=useState('Dashboard');
 const [waStatus,setWaStatus]=useState('');
 const [search,filter]=useState('');
 const [openGroup,setOpenGroup]=useState<string>('dashboard');
 const [mobileNavOpen,setMobileNavOpen]=useState(false);
 const ownerGroups: {id:string;label:string;items:{key:string;label:string}[]}[] = [
  {id:'dashboard',label:'Dashboard',items:[{key:'Dashboard',label:'Dashboard'}]},
  {id:'billing',label:'Billing',items:[{key:'Cashier',label:'Cashier'},{key:'Shifts',label:'Shifts'}]},
  {id:'menu_recipes',label:'Menu & Recipes',items:[
   {key:'Menu',label:'Menu'},
   {key:'Ingredients',label:'Ingredients'},
   {key:'Recipes / BOM',label:'Recipes / BOM'},
   {key:'Food costing',label:'Food costing'},
   ...(ownerTools&&owner?[{key:'Recipe drafts',label:'Recipe drafts'}]:[]),
  ]},
  {id:'inventory',label:'Inventory',items:[{key:'Inventory',label:'Stock'},{key:'FIFO',label:'FIFO'}]},
  {id:'purchases',label:'Purchases',items:[{key:'Suppliers',label:'Suppliers'},{key:'Purchase history',label:'Purchase history'},{key:'Record purchases',label:'Record purchases'}]},
  {id:'finance',label:'Finance',items:[{key:'Investments & Expenses',label:'Investments & Expenses'},{key:'Finance',label:'Accounts'}]},
  {id:'reports',label:'Reports',items:[{key:'Reports',label:'Reports'}]},
  {id:'administration',label:'Administration',items:[
   {key:'Staff',label:'Staff'},
   {key:'Settings',label:'Settings'},
   ...(ownerTools&&owner?[{key:'Smart Data Entry',label:'Smart Data Entry'}]:[]),
  ]},
 ];
 const activeGroup = ownerGroups.find(g=>g.items.some(i=>i.key===tab)) ?? ownerGroups[0];
 const activeItem = activeGroup.items.find(i=>i.key===tab) ?? activeGroup.items[0];
 const matches=(name:string)=>name.toLowerCase().includes(search.trim().toLowerCase());
 const go=(next:string)=>{
  filter('');
  setTab(next);
  const found=ownerGroups.find(g=>g.items.some(i=>i.key===next));
  if(found)setOpenGroup(found.id);
  setMobileNavOpen(false);
 };
 const [funds,setFunds]=useState<Summary>();
 const [manualRows,setManualRows]=useState<FinanceRow[]>();
 const [stock,setStock]=useState<Stock>();
 const [epoch,bump]=useState(0);
 const [showPrinter,printer]=useState(false);
 const [inventoryView,viewInventory]=useState(os.inventoryImport?'Register & buy':'Stock on hand');
 const back=()=>{go('Dashboard');viewInventory(os.inventoryImport?'Register & buy':'Stock on hand');printer(false);void refresh()};
 useEffect(()=>{
  let valid=true;
  const abort=new AbortController();
  setStock(undefined);setFunds(undefined);setManualRows(undefined);
  if(readOnly&&!owner)return;
  void os.stock?.().then(s=>{if(valid)setStock(s)}).catch(()=>{});
  if(owner)void (async()=>{
   const t=await token();
   if(!t||!valid)return;
   const r=await fetch('/api/candidate/finance',{method:'POST',credentials:'omit',cache:'no-store',signal:abort.signal,
    headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:JSON.stringify({op:'list'})});
   const body=await r.json();
   if(valid&&r.ok&&body.ok){setFunds(summarize(body.result.rows));setManualRows(body.result.rows);}
  })().catch(()=>{});
  return ()=>{valid=false;abort.abort()};
 },[data,owner,readOnly]);
 const active=data.active;
 const blocked=Boolean(data.issue||active&&!active.own);
 const [menu,setMenu]=useState<{display:MenuDisplay;products:Product[]}>();
 const [review,setReview]=useState<{review:ReturnType<typeof import('../../services/masterReview').reviewMasters>|null;fifo:{ingredient:string;code:string;date:string;remaining:number;value:number}[]}|null>();
 const [staff,setStaff]=useState<{name:string;role:string;active:boolean}[]|null>();
 const section=tab==='Staff'?'staff':['Ingredients','Recipes / BOM','Food costing','FIFO'].includes(tab)?'inventory':'';
 useEffect(()=>{
  if(!readOnly||!owner||!section)return;
  let valid=true;
  setReview(undefined);setStaff(undefined);
  void command('ownerReview',section==='staff'?{section}:undefined).then(v=>{
   if(valid){if(section==='staff')setStaff(v);else setReview(v)}
  }).catch(()=>{if(valid){setReview(null);setStaff(null)}});
  return ()=>{valid=false};
 },[section,owner,readOnly,data,epoch]);
 const ingredientName=(id:string)=>review?.review?.masters.find(m=>m.id===id)?.name??stock?.stock.find(m=>m.id===id)?.name??id;
 const [loadingMenu,loadMenu]=useState(false);
 const [menuError,menuFailed]=useState(false);
 const [moves,setMoves]=useState<{date:string;ingredient:string;kind:string;quantity:number}[]>();
 const [moveError,setMoveError]=useState(false);
 useEffect(()=>{
  if(!readOnly||!owner)return;
  let valid=true;
  setMoveError(false);menuFailed(false);setMoves(undefined);setMenu(undefined);
  void command('movements').then(v=>{if(valid)setMoves(v)}).catch(()=>{if(valid)setMoveError(true)});
  void command('billingMenu').then(v=>{if(valid)setMenu(v)}).catch(()=>{if(valid)menuFailed(true)});
  return ()=>{valid=false};
 },[readOnly,owner,data,epoch]);
 const totals=manualRows&&stock?.purchaseFinance&&stock?.commercialFinance?consolidateCashFlow(manualRows,stock.purchaseFinance,stock.commercialFinance):undefined;
 const salesFlow=stock?.commercialFinance;
 const net=salesFlow&&!salesFlow.reviewRequired?salesFlow.flows.reduce((sum,row)=>sum+row.cashPaise+row.clearingPaise,0):null;
 if(readOnly&&owner&&['Finance','Investments & Expenses'].includes(tab))return ownerTools?
  <OwnerAdmin module="Finance" drawerShiftId={active?.own?active.id:undefined} token={token} logout={os.logout} navigate={t=>{go(t);void refresh()}}/>:<OwnerFinance readOnly token={token} logout={os.logout} openRegister={back}/>;
 if(readOnly)return <div className={`xc-root ops owner-workspace${mobileNavOpen?' nav-open':''}`}>
  <header>
   <button type="button" className="nav-toggle" aria-expanded={mobileNavOpen} aria-controls="owner-sidebar-nav" onClick={()=>setMobileNavOpen(v=>!v)}>Menu</button>
   <strong>Paanagam · Valayapatty</strong>
   {tab!=='Dashboard'&&<button type="button" onClick={back}>Back</button>}
   <button type="button" onClick={()=>{bump(n=>n+1);void refresh()}}>Refresh</button>
   <button type="button" onClick={os.logout}>Sign out</button>
  </header>
  <nav id="owner-sidebar-nav" aria-label="Owner modules">
   {ownerGroups.map(group=>{
    const isCurrentGroup = activeGroup.id===group.id;
    const isExpanded = openGroup===group.id || isCurrentGroup;
    const single = group.items.length===1;
    if(single){
     const only=group.items[0];
     return <div key={group.id} className={`nav-group${isCurrentGroup?' active':''}`}>
      <button type="button" className="nav-group-btn" aria-pressed={tab===only.key} aria-current={tab===only.key?'page':undefined} onClick={()=>go(only.key)}>{group.label}</button>
     </div>;
    }
    return <div key={group.id} className={`nav-group${isCurrentGroup?' active':''}`}>
     <button type="button" className="nav-group-btn" aria-expanded={isExpanded} onClick={()=>setOpenGroup(isExpanded?'':group.id)}>
      <span>{group.label}</span>
      <span className="nav-chevron" aria-hidden="true">{isExpanded?'▾':'▸'}</span>
     </button>
     {isExpanded&&<div className="nav-subitems">
      {group.items.map(item=>(
       <button key={item.key} type="button" className="nav-subitem-btn" aria-pressed={tab===item.key} aria-current={tab===item.key?'page':undefined} onClick={()=>go(item.key)}>{item.label}</button>
      ))}
     </div>}
    </div>;
   })}
  </nav>
  <main key={tab}>
   <nav className="owner-breadcrumb" aria-label="Breadcrumb">
    <button type="button" className="breadcrumb-link" onClick={back}>Dashboard</button>
    {activeGroup.id!=='dashboard'&&<>
     <span aria-hidden="true">/</span>
     <span>{activeGroup.label}</span>
    </>}
    {activeItem.key!=='Dashboard'&&<>
     <span aria-hidden="true">/</span>
     <span aria-current="page">{activeItem.label}</span>
    </>}
   </nav>
   <h2>Owner dashboard</h2><h3>{activeItem.key==='Dashboard'?'Dashboard':activeItem.label}</h3>
  {['Menu','Ingredients','Recipes / BOM','Food costing','FIFO','Purchase history','Staff'].includes(tab)&&<label>Search {tab} <input type="search" value={search} onChange={e=>filter(e.target.value)}/></label>}
  {ownerTools&&owner&&tab==='Smart Data Entry'&&<><RegistrationQueuePaste token={token}/><SheetEntryPreview token={token} command={command}/></>}
  {ownerTools&&owner&&['Menu','Suppliers','Settings','Recipe drafts'].includes(tab)&&<OwnerAdmin key={tab+epoch} module={tab==='Menu'?'Catalogue':tab} navigate={go} token={token} logout={os.logout}/>}
  {tab==='Menu'&&(menuError?'Menu unavailable':menu?.products.filter(p=>matches(p.name)).map(p=><p key={p.id}>{p.name} · {amount(p.pricePaise)}</p>))}
  {tab==='Menu'&&menu&&<section><h3>Approved price verification</h3>{[['Classic Milk Tea',1500],['Ginger Tea',1700],['Filter Coffee',2000]].map(([name,price])=>{
 const matches=menu.products.filter(p=>p.name.trim().toLowerCase()===String(name).toLowerCase());
 return <p key={name}>{name}: approved {amount(Number(price))} · {matches.length===1?amount(matches[0].pricePaise)+(matches[0].pricePaise===price?' · Verified':' · Price mismatch'):matches.length?'Duplicate names — review':'Not found in billing menu'}</p>;
 })}<p>Save the reviewed price in Products. Missing items require a verified product record.</p></section>}
 {tab==='Ingredients'&&owner&&os.inventoryImport&&<><p>Ingredient review and draft preview only. Use verified administration for master changes.</p><button type="button" className="xc-primary" onClick={()=>go('Record purchases')}>Record purchases</button><p>Open the purchase workspace to save purchases and update stock.</p><InventoryImport previewOnly run={os.inventoryImport} refresh={()=>os.stock?.().then(setStock)}/></>}
 {!ownerTools&&tab==='Suppliers'&&(stock?.suppliers?<>{stock.suppliers.map(s=><p key={s.id}>{s.name}</p>)}{!stock.suppliers.length&&<p>No suppliers returned.</p>}</>:<p>Supplier data unavailable.</p>)}
 {owner&&tab==='Reports'&&<GpayReview token={token}/>}
 {tab==='Reports'&&<section><p>Net commercial sales {net===null?'Unavailable':amount(net)} · Excluded bills {salesFlow?.excludedBills??'Unavailable'}</p><p>Available funds {totals&&!totals.reviewRequired?amount(totals.availablePaise):'Review required'}</p><p>Manual ledger spending {funds?amount(funds.spentPaise):'Unavailable'}</p><p>Inventory purchases {stock?.purchaseFinance?amount(summarizePurchases(stock.purchaseFinance).totalPaise):'Unavailable'}</p><p>Trial figures are not commercial acceptance.</p></section>}
 {tab==='Settings'&&<section><p>Google owner session</p><p>WhatsApp receipts: {data.receiptWorker?'Enabled':'Off'}</p><p>PBOS exchange: {data.exchangeWorker?'Enabled':'Off'}</p><p>Printing is disabled.</p>{ownerTools&&owner&&<div style={{display:'flex',flexWrap:'wrap',gap:8,marginTop:8}}>
   <button type="button" onClick={()=>{void adminRequest(token,'receiptReadiness').then(r=>setWaStatus(JSON.stringify(r,null,2))).catch(()=>setWaStatus('Receipt readiness check unavailable.'))}}>Check Meta readiness</button>
   <button type="button" onClick={()=>{void adminRequest(token,'sendDemoReceipt',{recipient:'+917871797171'}).then(r=>setWaStatus(JSON.stringify(r,null,2))).catch(()=>setWaStatus('DEMO-001 test send unavailable.'))}}>Send DEMO-001 test (₹35)</button>
   {waStatus&&<pre style={{width:'100%',overflow:'auto',background:'#f2ede1',padding:10,borderRadius:8,fontSize:12}}>{waStatus}</pre>}
  </div>}</section>}
 {section==='inventory'&&(!review?<p>{review===null?'Inventory review unavailable':'Loading inventory…'}</p>:
  tab==='FIFO'?<section><h3>Eligible lots · oldest received first</h3>
   {!review.fifo.length&&<p>No eligible lots.</p>}
   {review.fifo.filter(l=>matches(ingredientName(l.ingredient))).map((l,i)=><p key={i}>{ingredientName(l.ingredient)} · {l.code} · {when(l.date)} · {l.remaining} {stock?.stock.find(m=>m.id===l.ingredient)?.unit} · {amount(l.value)}</p>)}</section>:
  !review.review?<p>Catalogue review unavailable.</p>:
  tab==='Ingredients'?review.review.masters.filter(m=>matches(m.name)).map(m=><p key={m.id}>{m.name} · {m.unit} · {m.issues.join(', ')||'No issues flagged'}</p>):
  review.review.products.filter(p=>matches(menu?.products.find(m=>m.id===p.id)?.name??p.id)).map(p=><section key={p.id}>
   <h3>{menu?.products.find(m=>m.id===p.id)?.name??p.id}</h3><p>{p.status}</p>
   {tab==='Recipes / BOM'?p.inputs.map((l,i)=><p key={i}>{ingredientName(l.id)} · {l.qty} {l.unit} per batch</p>):
    <><p>Ingredients per serving from purchases {p.ingredientPurchasePaise===null?'pending':amount(p.ingredientPurchasePaise)}</p>
    <p>Suggested price (3 × ingredients) {p.suggestedPricePaise===null?'pending':amount(p.suggestedPricePaise)} · Owner sets the final menu price</p>
    <p>Cost including energy {p.purchaseCost===null?'pending':amount(p.purchaseCost)} · Margin {p.purchaseMargin===null?'pending':p.purchaseMargin+'%'}</p>
    {!!p.missingPurchases.length&&<p>Missing purchases · {p.missingPurchases.join(', ')}</p>}</>}
  </section>))}
 {tab==='Staff'&&ownerTools&&owner&&<OutletStaff admin drafts command={(op,input)=>adminRequest(token,op,input)}/>}
 {tab==='Staff'&&<section><h3>Outlet register records</h3>
  <p>Google owner accounts are separate. Register access remains on hold.</p>
  {!staff?<p>{staff===null?'Staff review unavailable':'Loading records…'}</p>:staff.length?
   staff.filter(s=>matches(s.name)).map((s,i)=><p key={i}>{s.name} · {s.role} · {s.active?'Active':'Inactive'}</p>):<p>No staff records.</p>}</section>}
 {owner&&active?.own&&(tab==='Dashboard'||tab==='Cashier')&&<button type="button" onClick={()=>go('Shifts')}>Close my shift</button>}
 {tab==='Shifts'&&owner&&<section><h3>{active?.own?'Close my shift':'Shift close'}</h3>
 <button type="button" onClick={async()=>{if(await refresh())bump(n=>n+1)}}>Refresh shift</button>
 {data.issue&&<p role="alert">{data.issue}</p>}
 {active?<><p>{active.name} · {when(active.opened)} · {data.bills} bills · Drawer expenses {amount(active.drawerExpensePaise??0)}</p>
 {active.own?!cashEnabled?<p role="alert">Shift close requires an authorized cash register session. Refresh and sign in again as the owner.</p>:!data.issue&&<Review key={data.version+epoch} data={data} command={command} refresh={refresh}/>:<p>Close this shift on the cashier device.</p>}</>:<p>No open shift</p>}
 <h4>Shift reconciliation · latest 30</h4>{data.history.map(h=><p key={h.closed}>{when(h.closed)} · Cash variance {amount(h.variance)} · Petty variance {amount(h.petty)}
 {h.resolution?<><br/><strong>{h.resolution} · Unexplained ₹0</strong></>:h.variance||h.petty?<strong> · Review required</strong>:null}</p>)}</section>}
 {['Cashier','Shifts'].includes(tab)&&(cashEnabled?<button onClick={register}>Open cash register</button>:<p>Cash register unavailable. Check release approval, GST, approved recipes and usable purchase lots.</p>)}
 {tab==='Inventory'&&stock&&<><StockBalances stock={stock.stock} ta={os.language==='ta'}/>
   <h3>Latest 50 stock movements</h3>
   {moveError?'Movement history unavailable':moves?.map((m,i)=><p key={i}>{when(m.date)} · {stock.stock.find(s=>s.id===m.ingredient)?.name??m.ingredient} · {m.kind} · {m.quantity}</p>)}</>}
  {tab==='Purchase history'&&stock?.receipts?.filter(r=>matches(r.supplier+" "+r.invoice)).map(r=><p key={r.id}>{r.date} · {r.supplier} · {r.invoice} · {r.lines} lots · ₹{(r.total/100).toFixed(2)}</p>)}
  {tab==='Purchase history'&&stock?.receipts?.length===0&&<p>No purchases recorded.</p>}
  {['Inventory','Purchase history'].includes(tab)&&!stock&&<p>Stock unavailable. Refresh to retry.</p>}
  {tab==='Record purchases'&&owner&&os.inventoryImport&&<>
   <p>Enter or upload purchases, then Save purchase. Stock and accounting update together. Use a valid Google owner session.</p>
   <InventoryImport purchaseOnly inbox={()=>adminRequest(token,'finance',{op:'list'})} run={os.inventoryImport} refresh={()=>{bump(n=>n+1);return os.stock?.().then(setStock)}}/></>}
  {tab==='Dashboard'&&<section><h3>Commercial sales</h3>
  <p>{net===null?'Unavailable':amount(net)} · Trial bills excluded</p>
  {stock&&<><label>Ingredients with available stock <meter min={0} max={stock.stock.length||1} value={stock.stock.filter(s=>s.quantity>0).length}/></label>
  <p>{stock.stock.filter(s=>s.quantity<=0).length} ingredients without usable stock</p></>}
  <p>{data.bills} current bills · {data.refunds} refunds · {data.held} held orders</p>
  <p>Direct purchases enabled. {cashEnabled?'Cash checkout enabled.':'Cash checkout awaiting preflight.'}</p></section>}</main></div>;
 const tabs=owner?['Dashboard','Cashier','Shifts','Catalogue','Inventory','Purchases',...(os.inventoryImport?['Record purchases']:[]),'Finance','Reports','Staff','Settings']:['Dashboard','Cashier','Shifts','Inventory','Purchases','Reports'];
 const shortage=stock?.stock.filter(i=>i.quantity<=0);
 const consolidated=manualRows&&stock?.purchaseFinance&&stock?.commercialFinance?consolidateCashFlow(manualRows,stock.purchaseFinance,stock.commercialFinance):undefined;
 return <div className="xc-root ops">
 <header><strong>Paanagam · Valayapatty</strong>
 {tab!=='Dashboard'&&<button onClick={back}>Back to dashboard</button>}
 <button onClick={async()=>{if(await refresh())bump(n=>n+1)}}>Refresh</button><button onClick={os.logout}>Sign out</button></header>
 <nav aria-label="Outlet modules">{tabs.map(t=><button key={t} aria-pressed={tab===t} onClick={()=>go(t)}>{t}</button>)}</nav>
 <main key={tab}><h2>{tab}</h2>
 {['Dashboard','Cashier','Shifts'].includes(tab)&&<section>
 <h3>{active?'Open shift · '+active.name:'No open shift'}</h3>
 {active&&<p>{when(active.opened)} · {data.bills} bills · {data.refunds} refunds</p>}
 <p>{data.held} held orders · {os.isOnline?'Online':'Offline — reconnect before making changes'}</p>
 {data.issue&&<p role="alert">{data.issue}</p>}
 {active&&!active.own&&<p>Resume on the assigned cashier’s account. A different account cannot take over billing.</p>}
 {!blocked&&<button onClick={register}>{active?'Resume register':'Open register'}</button>}
 {tab!=='Shifts'&&<button onClick={()=>go('Shifts')}>Review shifts</button>}
 {tab==='Shifts'&&active&&!active.own&&active.cashier&&!data.issue&&<Review key={data.version+epoch} data={data} command={command} refresh={refresh}/>}
 </section>}
 {['Dashboard','Reports'].includes(tab)&&<><h3>{data.trialApproved?'Commercial totals · ₹80 trial excluded':'Outlet totals · all recorded bills'}</h3><div className="ops-grid">
 {Object.entries({'Sales after refunds':amount(data.revenue),'Cost of goods':amount(data.cost),'Gross profit':amount(data.revenue-data.cost),
 'Zero stock':shortage?String(shortage.length):'Unavailable',...(owner?{'Manual ledger spending':funds?amount(funds.spentPaise):'Unavailable','Inventory purchases':stock?.purchaseFinance?amount(summarizePurchases(stock.purchaseFinance).totalPaise):'Unavailable','Business funds remaining':consolidated&&!consolidated.reviewRequired?amount(consolidated.availablePaise):'Review / unavailable'}:{})}).map(([k,v])=><article key={k}>{k}<h3>{v}</h3></article>)}</div>
 {owner&&<p>Business funds include verified commercial collections and paid purchases; digital clearing is not bank cash. Drawer cash is verified at blind close.</p>}
 {shortage?.length?<p>Check stock · {shortage.map(i=>i.name).join(', ')}</p>:null}</>}
 {tab==='Reports'&&<TrialReview owner={owner} command={command} refresh={refresh}/>}
 {['Shifts','Reports'].includes(tab)&&<section><h3>Last 30 closures · cash and petty cash variances</h3>
 {!data.history.length&&<p>No closed shifts.</p>}
 {data.history.map((s,i)=><p key={i}>{when(s.closed)} · {s.reviewed?'Manager review':'Register close'} · {s.counted?'Blind count recorded':'Check count record'} · {amount(s.variance)} / {amount(s.petty)}{s.resolution&&<strong> · {s.resolution} · Unexplained ₹0</strong>}</p>)}</section>}
 {tab==='Catalogue'&&<OpeningCatalogue command={command} close={back} openInventory={()=>go('Inventory')} openExpenses={finance}/>}
 {tab==='Staff'&&(ownerTools&&owner?<OutletStaff admin drafts command={(op,input)=>adminRequest(token,op,input)}/>:<OutletStaff command={command}/>)}
 {tab==='Finance'&&<><p>Record owner capital, spending and reversals. Review audit history in the ledger. Bill refunds require an active authorized register.</p><button onClick={finance}>Investments &amp; Expenses</button></>}
 {tab==='Inventory'&&<>
 <nav className="stock-tabs" aria-label="Inventory tasks">
 {[(os.inventoryImport?'Register & buy':''),'Stock on hand','Physical count','Purchase orders'].filter(Boolean).map(label=>
   <button key={label} aria-pressed={inventoryView===label} onClick={()=>viewInventory(label)}>{label}</button>)}
 </nav>
 {os.inventoryImport&&<div hidden={inventoryView!=='Register & buy'}>
   <InventoryImport run={os.inventoryImport} refresh={()=>os.stock?.().then(setStock)}/>
 </div>}
 {inventoryView==='Stock on hand'&&(stock?<StockBalances stock={stock.stock} ta={os.language==='ta'}/>:<p>Stock unavailable. Refresh to retry.</p>)}
 {inventoryView==='Physical count'&&(stock?<StockReview refreshStock={()=>void os.stock?.().then(setStock).catch(()=>setStock(undefined))} key={epoch} stock={stock} command={command}/>:<p>Stock unavailable. Refresh to retry.</p>)}
 {inventoryView==='Purchase orders'&&<Receiving ordersOnly close={()=>{viewInventory('Stock on hand');void os.stock?.().then(setStock).catch(()=>setStock(undefined))}}/>}
 </>}
 {tab==='Purchases'&&<Receiving ordersOnly close={back}/>}
 {tab==='Record purchases'&&owner&&os.inventoryImport&&<InventoryImport purchaseOnly inbox={()=>adminRequest(token,'finance',{op:'list'})} run={os.inventoryImport} refresh={()=>os.stock?.().then(setStock)}/>}
 {owner&&tab==='Settings'&&<><h3>Admin · POS Settings</h3>
 <button disabled={loadingMenu||!os.saveMenuDisplay} onClick={async()=>{
  loadMenu(true);menuFailed(false);
  try{setMenu(await command('billingMenu'))}catch{menuFailed(true)}finally{loadMenu(false)}
 }}>{loadingMenu?'Loading menu…':'Billing Menu Configuration'}</button>
 {menuError&&<p role="alert">Could not load the outlet menu. Check connectivity and retry.</p>}
 {menu&&os.saveMenuDisplay&&<MenuDisplaySettings {...menu} language={os.language} save={os.saveMenuDisplay} close={()=>setMenu(undefined)}/>}<p>Valayapatty · Owner MFA verified</p><p>WhatsApp receipt worker · {data.receiptWorker?'Enabled':'Off'}. Delivery requires consent and provider confirmation.</p>
 <p>PBOS exchange · {data.exchangeWorker?'Enabled':'Off'}. Check reconciliation separately.</p>
 <p>Printer · {os.printer?os.printer.model+' / '+os.printer.width+' mm / '+os.printer.mode:'Unavailable'}. Use Test Print to confirm the connection.</p>
 {os.printer&&os.savePrinter?<><button onClick={()=>printer(true)}>Printer Settings</button>{showPrinter&&<PrinterSettings current={os.printer} save={os.savePrinter} close={()=>printer(false)}/>}</>:<p>Printer configuration unavailable.</p>}</>}
 </main></div>
}

function GpayReview({token}:{token:()=>Promise<string|null>}){
 const [data,set]=useState<any>(),[busy,lock]=useState(false),[msg,note]=useState('');
 async function run(input?:unknown){
  if(busy)return;
  lock(true);note('');
  try{
   if(input)await adminRequest(token,'gpayReview',input);
   set(await adminRequest(token,'gpayReview'));
   if(input)note('Merchant history verification recorded.');
  }catch{note('Could not confirm. Refresh and check the reference, amount, payment time and previous matches.')}
  finally{lock(false)}
 }
 return <section><h3>GPay Business · UPI reconciliation</h3>
 <p>Alerts suggest matches. Check the successful credit in merchant history before verifying.</p>
 <button disabled={busy} onClick={()=>void run()}>{data?'Refresh payments':'Review payments'}</button>
 <p role="status">{busy?'Checking…':msg}</p>
 {data&&<><p>{data.checkout?'Cashier UPI enabled':'Cashier UPI on hold'} · {data.enabled?'Review enabled':'Verification on hold'}</p>
 {data.hints.map((h:any)=><p key={h.noticeId||h.reference}>{h.reference?'UTR '+h.reference:'No UTR · displayed time '+h.displayTime+' · date unknown'} · {amount(h.amount)} · {h.reason} · Received {when(new Date(h.receivedAt).toISOString())}</p>)}
 {data.bills.map((b:any)=><article key={b.bill}><b>{b.number} · {amount(b.amount)}</b>
 <p>{when(new Date(b.at).toISOString())} · {b.status}</p>
 <p>{b.link?'Verified reference':b.reference?'Recorded reference':'Suggested reference'} {b.link?.reference||b.reference||b.suggested||'—'}</p>
 {!b.link&&!b.review&&data.enabled&&<details><summary>Verify against merchant history</summary>
 <form onSubmit={e=>{e.preventDefault();const v=new FormData(e.currentTarget);
 void run({bill:b.bill,amount:Math.round(Number(v.get('amount'))*100),reference:String(v.get('utr')).trim(),paymentAt:Date.parse(v.get('at')+'+05:30'),confirmed:v.has('confirmed')})}}>
 <label>UTR from merchant history<input name="utr" required pattern="[0-9]{12}" inputMode="numeric"/></label>
 <label>Received ₹<input type="number" name="amount" step="0.01" min="0.01" required/></label>
 <label>Payment time in India<input type="datetime-local" step="1" name="at" required/></label>
 <label><input type="checkbox" name="confirmed" required/> I checked this merchant, successful credit, order, amount, time and UTR.</label>
 <button disabled={busy}>Record verification</button></form></details>}</article>)}</>}
 </section>
}
