import {outletMenuCache} from '../../services/menuDisplay';
import {approvedProductPhoto} from '../../services/approvedProductPhoto';
import {Operations} from './Operations';
import {sendPrint} from './pbx1';
import type {Sale} from '../../types/domain';
import {InventoryImport} from './InventoryImport';
import {Dialog} from './dialogs';
import {Receiving} from './Receiving';
import {announcePurchase} from './purchaseUpdates';
import {OpeningCatalogue,PurchaseCostNotice} from './OpeningCatalogue';
import React,{useEffect,useRef,useState} from 'react';
import {RegisterContext,type RegisterState} from './candidateContext';
import {ExpressCashier} from './ExpressCashier';
import {toSavedLines,unitPrice} from './logic';
import {checkoutQuoteFingerprint} from '../../engines/checkoutQuote';
import {checkoutPricingProducts} from '../../engines/checkoutGstPolicy';
import type {Language} from '../../types/domain';

const registerMessages:Record<string,string>={
 FIRST_SHIFT_ZERO:'For the first shift enter ₹0 for both opening cash and petty cash. If cash is present, contact the owner.',
 INVALID_OPENING:'Enter valid opening cash and petty cash amounts between ₹0 and ₹10,00,000.',
 SHIFT_EXISTS:'A shift is already open. Reload to check the active shift.',
 SHIFT_STALE:'This opening request has expired. Reload the register.',
 REGISTER_ACCESS:'Register access denied. Sign in again or ask the owner to verify your role and outlet.',
 REGISTER_MEMBERSHIP:'Your staff record or outlet is inactive or does not match. Contact the owner.',
 REGISTER_SHIFT:'An existing shift requires manager review. Resume on the assigned account or ask an owner or manager to open Dashboard → Shifts.',
 REGISTER_POLICY:'Opening or GST evidence needs owner review.',
 REGISTER_STOCK:'Stock reconciliation needs owner review.',
 REGISTER_PERMISSION:'The register service lacks database permissions. Contact the owner.',
 REGISTER_LOAD:'Register data could not be loaded. Retry or contact the owner.',
 COMMERCIAL_HOLD:'Commercial billing is not approved. Ask the owner to complete release checks.',
 DESKTOP_AUTHORITY:'The approved desktop terminal owns billing. Use the assigned terminal.',
};
class RegisterFailure extends Error{
 constructor(message:string,readonly canCheckOpening=false){super(message);}
}
const queuedReceipts=new WeakSet<object>();
const pendingKey=(s:RegisterState)=>'express_pending_cash:'+s.sessionUser.uid+':'+s.sessionUser.branchId;
export function OpeningRegister({cashOnly=false,ownerTools,googleDashboard=false,token,logout,openExpenses,workspace,back,register}:{cashOnly?:boolean;ownerTools?:boolean;googleDashboard?:boolean;workspace?:boolean;back?:()=>void;register?:()=>void;token:()=>Promise<string|null>;logout:()=>void;openExpenses?:()=>void}){
 const [postedFor,showCosts]=useState<string>();
 const [previewExcel,setPreviewExcel]=useState(false);
 const [setup,configure]=useState(false);
 const [state,set]=useState<RegisterState>();
 const [language,setLanguage]=useState<Language>('en');
 const [error,notify]=useState('');
 const [openingChecks,setOpeningChecks]=useState<{ownerMirror:boolean;outlet:boolean;gstEvidence:boolean;inventoryBaselinePresent:boolean;sellableProducts:number;approvedLinkedRecipes:number}>();
 const [review,allowReview]=useState(false);
 const [merchantPending,merchantQueue]=useState(false);
 const [pending,queue]=useState(false);
 const [confirmed,showReceipt]=useState('');
 const opening=useRef(false);
 const requestId=useRef<string|null>(null);
 const [openingBusy,setOpeningBusy]=useState(false);
 const [printNotice,printStatus]=useState('');
 useEffect(()=>{
  if(!printNotice)return;
  const timer=window.setTimeout(()=>printStatus(''),6000);
  return ()=>clearTimeout(timer);
 },[printNotice]);
 const printed=useRef(new Set<string>());
 function printConfirmed(receipt:{sale:Sale;deduplicated?:boolean}){
  const p=state?.printer;
  if(!p||!p.auto||p.mode==='off'||printed.current.has(receipt.sale.id))return;
  if(receipt.deduplicated){printStatus('Payment confirmed. Check paper before reprinting from Bills.');return;}
  printed.current.add(receipt.sale.id);
  if(printed.current.size>300)printed.current.delete(printed.current.values().next().value!);
  let previousBrowser=false;
  try{previousBrowser=localStorage.getItem('pos_auto_print_80')==='1';}catch{/* Optional device preference. */}
  const output=p.mode==='usb'&&!p.vendor&&previousBrowser
   ?{...p,mode:'browser' as const}:p;
  void sendPrint(output,receipt.sale).then(()=>{
   if(output.mode==='android')printStatus('Check RawBT. If no paper printed, tap Reprint in Bills.');
  }).catch(()=>printStatus('Payment confirmed. Check printer and paper. Use Bills to reprint.'));
 }
 const nextCheck=useRef(0);
 const reconnect=useRef(false);
 const reading=useRef(false);
 const reconciling=useRef(false);
 const [checking,check]=useState(false);
 const [readFailed,failRead]=useState(false);
 const [online,network]=useState((Boolean((window as any).paanagamTerminal)||navigator.onLine));
 useEffect(()=>{
  if(workspace||!state||state.sessionUser.role==="INVENTORY_MANAGER")return;
  const {branchId,uid}=state.sessionUser;
  if(state.menuDisplay)outletMenuCache(branchId,uid,state.menuDisplay);
  else if(!online){
   const cached=outletMenuCache(branchId,uid);
   if(cached)set(current=>current===state?{...current,menuDisplay:cached}:current);
  }
 },[state,online,workspace]);
 async function command(op:string,input?:unknown){
  if(op==='receive'||op==='inventoryImport'){
   const result=await request(op,input);
   const posted=op==='receive'?result?.id&&!result.deduplicated:
     result?.posted&&(input as {draft?:{purchases?:unknown[]}}|undefined)?.draft?.purchases?.length;
   if(posted){
    announcePurchase(op,result);
    if(!googleDashboard&&state?.sessionUser.role==='OWNER')showCosts(state.sessionUser.uid+':'+(result.posted??result.id));
   }
   return result;
  }
  if(!['catalogue','trialPreview','trialReview','trialApprove','checkout','reconcile','billingMenu','workspace','reviewClose','stock','movements','state','open','openingReadiness'].includes(op))return request(op,input);
  const controller=new AbortController();
  let timer:number|undefined;
  try{
   return await Promise.race([request(op,input,controller.signal),new Promise<never>((_,reject)=>{
    timer=window.setTimeout(()=>{
     controller.abort();
     reject(Error('Register timeout'));
    },20000);
   })]);
  }finally{window.clearTimeout(timer);}
 }
 async function request(op:string,input?:unknown,signal?:AbortSignal){
  const terminal=(window as any).paanagamTerminal;
  if(terminal&&!googleDashboard&&!cashOnly){
   const reply=await terminal.command({op,input,shiftId:state?.activeShift?.id});
   if(!reply.ok)throw new RegisterFailure(reply.message);
   if(op==='state'&&reply.result.printer&&reply.result.printer.mode!=='off'){
    const device=await terminal.status();
    reply.result.printer={...reply.result.printer,width:device.width};
   }
   return reply.result;
  }
  const t=await token();
  signal?.throwIfAborted();
  if(!t)throw new RegisterFailure('Session expired. Sign in again.');
  const r=await fetch('/api/candidate/cashier',{signal,method:'POST',cache:'no-store',credentials:'omit',
   headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},
   body:JSON.stringify({op,input,shiftId:state?.activeShift?.id})});
  if(r.status===403){if(state?.sessionUser.role&&state.sessionUser.role!=='OWNER')logout();set(undefined);notify('Session expired. Sign in again.');}
  if(op==='open'&&r.status>=500)throw Error('Unknown shift outcome');
  if(!r.ok&&op==='workspace'){
   const failure=await r.json().catch(()=>null);
   const code=typeof failure?.code==='string'&&Object.hasOwn(registerMessages,failure.code)?failure.code:null;
   const message=r.status===403||r.status===401?'Session expired or access denied. Sign in again.':
    code==='REGISTER_MEMBERSHIP'?'Outlet or role mismatch. Contact the owner.':'Dashboard unavailable. Retry shortly.';
   throw new RegisterFailure(message+' (HTTP '+r.status+(code?' '+code:'')+')');
  }
  if(!r.ok&&(op==='state'||op==='open')){

   const failure=await r.json().catch(()=>null);
   if(op==='open'&&(!failure?.code||failure.code==='SHIFT_EXISTS'))throw Error('Check shift');
   if(failure?.code==='OPENING_SCHEDULED'&&Number.isFinite(Date.parse(failure.commercialOpeningAt))){
    throw new RegisterFailure('Commercial shifts start '+new Date(failure.commercialOpeningAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST.');
   }
   const code=typeof failure?.code==='string'&&Object.hasOwn(registerMessages,failure.code)?failure.code:null;
   const message=code?registerMessages[code]:r.status===403?'Session expired or access denied. Sign in again.':'Register service unavailable. Retry shortly.';
   throw new RegisterFailure(message+' (HTTP '+r.status+')',failure?.canCheckOpening===true);
  }
  if(!r.ok&&op==='checkout'){
   const failure=await r.json().catch(()=>null);
   const messages:Record<string,string>={
    CHECKOUT_STOCK:'Insufficient verified ingredient stock. Ask the owner to receive actual stock before billing.',
    CHECKOUT_SHIFT:'Shift unavailable or cash count submitted. Check shift status.',
    CHECKOUT_QUOTE:'Price snapshot changed. Reconcile the original order before retrying.',
    CHECKOUT_TENDER:'Payment total or tender is invalid. Check the payment amounts.',
    COMMERCIAL_HOLD:'Commercial billing is not approved. Do not collect payment again.',
    DESKTOP_AUTHORITY:'The approved desktop terminal owns billing. Reconcile on the assigned terminal.',
    CHECKOUT_REVIEW:'Payment not confirmed. Check bill history before retrying.'
   };
   throw new RegisterFailure(typeof failure?.code==='string'&&Object.hasOwn(messages,failure.code)?messages[failure.code]:messages.CHECKOUT_REVIEW);
  }
  if(!r.ok)throw Error('Register request rejected');
  const body=await r.json();
  if(!body.ok)throw Error('No acknowledgement');
  return body.result;
 }
 async function reload(){
  if(reading.current)return;
  reading.current=true;
  check(true);
  try{
   const next:RegisterState=await command(workspace?'workspace':'state');
   nextCheck.current=performance.now()+(next.openingDelayMs??10000)+500;
   failRead(false);
   if((window as any).paanagamTerminal&&!workspace)merchantQueue(await command('pendingPayment'));
   set(next);
   if(next.activeShift)requestId.current=null;
   queue(!workspace&&Boolean(localStorage.getItem(pendingKey(next))));
   setOpeningChecks(undefined);
   notify('');
   return next;
  }
  catch(reason){
   if(googleDashboard)set(undefined);
   failRead(true);
   setOpeningChecks(undefined);
   notify(reason instanceof RegisterFailure?reason.message:'Register connection failed. Check the network and retry.');
   if(!(reason instanceof RegisterFailure&&reason.canCheckOpening))return;
   try{
    const result=await command('openingReadiness');
    if(result?.diagnosticOnly===true)setOpeningChecks(result.checks);
   }catch{setOpeningChecks(undefined);}
  }finally{
   reading.current=false;
   check(false);
  }
 }
 // Only refresh the server decision. Never start a shift from a timer or wake event.
 useEffect(()=>{
  if(workspace||checking||state?.activeShift||!online||openingBusy||pending||state?.sessionUser.role==='INVENTORY_MANAGER')return;
  const refresh=()=>{if(!opening.current&&!document.hidden)void reload();};
  if(reconnect.current){reconnect.current=false;refresh();}
  const delay=readFailed?10000:state?.commercialOpeningAt?Math.min(Math.max(0,nextCheck.current-performance.now()),2147483647):null;
  const timer=delay===null?undefined:window.setTimeout(refresh,delay);
  window.addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',refresh);
  return ()=>{
   window.clearTimeout(timer);
   window.removeEventListener('pageshow',refresh);
   document.removeEventListener('visibilitychange',refresh);
  };
 },[state,online,openingBusy,pending,readFailed,checking,workspace]);
 useEffect(()=>{
  void reload();
  const refreshed=()=>{if(!opening.current&&!reading.current)void reload()};
  if((window as any).paanagamTerminal)window.addEventListener('pos-catalogue',refreshed);
  const update=()=>{reconnect.current=(Boolean((window as any).paanagamTerminal)||navigator.onLine);network((Boolean((window as any).paanagamTerminal)||navigator.onLine));};
  window.addEventListener('online',update);window.addEventListener('offline',update);
  return ()=>{window.removeEventListener('pos-catalogue',refreshed);window.removeEventListener('online',update);window.removeEventListener('offline',update);};
 },[]);
 useEffect(()=>{
  if(workspace||!state||!online)return;
  if(state.sessionUser.role==='INVENTORY_MANAGER'){
   const timer=window.setInterval(()=>{void command('state').catch(()=>{});},30000);
   return ()=>window.clearInterval(timer);
  }
  let stopped=false,busy=false;
  async function sync(){
   if(document.hidden||busy)return;
   busy=true;
   try{
    const {printer,...menuDisplay}=await command('menuDisplay');
    if(!stopped)set(current=>{
     if(!current)return current;
     const next=menuDisplay.version>(current.menuDisplay?.version??0)?{...current,menuDisplay}:current;
     return printer&&printer.version>(next.printer?.version??-1)?{...next,printer}:next;
    });
   }catch{/* retain the last confirmed display during a network interruption */}
   finally{busy=false;}
  }
  const timer=window.setInterval(sync,15000);
  document.addEventListener('visibilitychange',sync);
  void sync();
  return ()=>{stopped=true;clearInterval(timer);document.removeEventListener('visibilitychange',sync);};
 },[online,state?.sessionUser.uid,state?.sessionUser.branchId]);
 const canPreviewExcel=!state&&openingChecks?.ownerMirror&&openingChecks.outlet&&openingChecks.inventoryBaselinePresent;
 if(canPreviewExcel&&previewExcel)return <div className="xc-root"><Dialog wide label="Record purchases">
  <button onClick={()=>setPreviewExcel(false)}>Close purchases</button>
  <p role="status">{error}</p>
  <p>Record actual invoices for registered ingredients. Checkout and shift controls remain unavailable.</p>
  <InventoryImport purchaseOnly refresh={()=>{}} run={input=>command('inventoryImport',input)}/>
 </Dialog></div>;
 if(!state&&setup&&openingChecks?.ownerMirror&&openingChecks.outlet)return <div className="xc-root"><OpeningCatalogue command={command} close={()=>{configure(false);void reload();}}/></div>;
 if(!state)return <main className="auth"><h1>{workspace?'Outlet dashboard':'Express Cashier'}</h1>{back&&<button onClick={back}>Back to dashboard</button>}{workspace&&openExpenses&&<button onClick={openExpenses}>Investments &amp; Expenses</button>}<p role="status">{error||'Loading register…'}</p>
 {openingChecks&&<section aria-label="Opening setup checks">
 <h2>Opening setup checks</h2>
 <p>Owner register record: {openingChecks.ownerMirror?'Present':'Pending'}</p>
 <p>Active outlet: {openingChecks.outlet?'Present':'Pending'}</p>
 <p>Current unregistered GST evidence: {openingChecks.gstEvidence?'Present':'Pending'}</p>
 <p>Inventory baseline marker: {openingChecks.inventoryBaselinePresent?'Present':'Pending'}</p>
 <p>Available products: {openingChecks.sellableProducts}</p>
 <p>Products meeting recipe policy: {openingChecks.approvedLinkedRecipes}</p>
 {openingChecks.ownerMirror&&openingChecks.outlet&&<button disabled={!online} onClick={()=>configure(true)}>Manage opening catalogue</button>}
 {canPreviewExcel&&<button disabled={!online} onClick={()=>setPreviewExcel(true)}>Record purchases / Excel Import</button>}
 <p>These checks are diagnostic only. Stock, costing and checkout validation remain required.</p>
 </section>}
 <button onClick={reload}>Retry</button><button onClick={logout}>Sign out</button></main>;
 const branch=state.sessionUser.branchId;
 const key=pendingKey(state);
 const cartKey='paanagam_express_cart_v1:'+state.sessionUser.uid+':'+branch;
 async function release(){
  if(reconciling.current||!(Boolean((window as any).paanagamTerminal)||navigator.onLine))return;
  reconciling.current=true;
  try{
   const raw=localStorage.getItem(key);
   if(!raw)return;
   const result=await command('reconcile',JSON.parse(raw));
   if(result.status!=='UNACKNOWLEDGED'||raw!==localStorage.getItem(key))throw Error();
   localStorage.removeItem(key);queue(false);allowReview(false);await reload();
  }catch{notify('Could not verify the original order. Reconcile before proceeding.');}finally{reconciling.current=false;}
 }
 async function recover(){
  if(reconciling.current||!(Boolean((window as any).paanagamTerminal)||navigator.onLine))return;
  reconciling.current=true;
  try{
   const order=JSON.parse(localStorage.getItem(key)||'null');
   if(!order||order.receiptContact||order.payments?.length!==1||order.payments[0].method!=='CASH')throw Error();
   const result=await command('checkout',order);
   if(!result.sale?.billNumber||result.sale.id!==order.txId||result.sale.taxPaise!==0)throw Error();
   if(JSON.parse(localStorage.getItem(cartKey)||'null')?.txId===order.txId)localStorage.removeItem(cartKey);
   if(localStorage.getItem(key)!==JSON.stringify(order))throw Error();
   localStorage.removeItem(key);queue(false);allowReview(false);
   printConfirmed(result);
   showReceipt(result.sale.billNumber);
   await reload();
  }catch(e){allowReview(true);notify(e instanceof RegisterFailure?e.message:'Payment not confirmed. Keep this device and reconcile the original order before charging again.');}finally{reconciling.current=false;}
 }
 async function resumePayment(){
  if(reconciling.current)return;
  reconciling.current=true;
  try{
   const result=await command('resumePayment');
   if(!['FAILED','PAID','RECORDED'].includes(result.state)){
    notify('Payment not confirmed. Keep the original order and check again. Do not collect twice.');return;
   }
   if(JSON.parse(localStorage.getItem(cartKey)||'null')?.txId===result.txId)localStorage.removeItem(cartKey);
   if(result.state!=='FAILED')await command('ackPayment',result.txId);
   merchantQueue(false);
   if(result.bill){printConfirmed(result.bill);showReceipt(result.bill.sale.billNumber)}
   await reload();
   notify(result.state==='FAILED'?'Paytm confirmed failure. Start a new order.':result.state==='RECORDED'?'Already recorded. Check Bills before reprinting.':'');
  }catch{notify('Reconcile the original Paytm order online with the same operator. Do not charge again.')}
  finally{reconciling.current=false}
 }
 if(merchantPending)return <main className="auth"><h1>Paytm reconciliation</h1>
 <p>Close the payment window when finished. Check the original payment before starting another bill.</p>
 <button onClick={resumePayment}>Check Paytm status</button><button onClick={logout}>Sign out</button><p role="alert">{error}</p></main>;
 if(pending)return <main className="auth"><h1>Cash payment pending</h1>
 <p>No bill has been confirmed on this device. Do not collect payment twice.</p>
 <button disabled={!online} onClick={recover}>Reconcile original order</button><button onClick={logout}>Sign out</button>
 {review&&<button disabled={!online} onClick={release}>Check for an existing bill and return unpaid order to cart</button>}
 <p role="alert">{error}</p></main>;
 if(confirmed)return <main className="auth"><h1>Bill confirmed</h1><p>{confirmed}</p><button onClick={()=>showReceipt('')}>Next order</button></main>;
 async function startShift(cash:number,petty:number){
  if(opening.current||reading.current||readFailed||!online||!state||state.activeShift||state.commercialOpeningAt)return;
  opening.current=true;
  setOpeningBusy(true);
  try{
   requestId.current??=crypto.randomUUID();
   await command('open',{cash,petty,requestId:requestId.current});
   await reload();
  }catch(reason){
   if(reason instanceof RegisterFailure){
    failRead(true);
    notify(reason.message);
    return;
   }
   // The response may have been lost after commit. Read state before offering a retry.
   const latest=await reload();
   if(latest&&!latest.activeShift)notify('No active shift found. Check the amounts and retry Start Shift.');
  }finally{
   opening.current=false;
   setOpeningBusy(false);
  }
 }
 async function post(op:string,input:unknown){
  try{await command(op,input);await reload();return true;}
  catch{notify('Action not confirmed. Reload before retrying.');return false;}
 }
 return <RegisterContext.Provider value={{
  ...state,language,setLanguage,logout,selectedBranchId:branch,isOnline:online,
  products:checkoutPricingProducts(state.products,state.revision),
  offlineOutbox:[],syncOfflineOutboxNow:reload,returnRefunds:[],pettyCashExpenses:[],
  resolveRecipeImage:({productId})=>({url:approvedProductPhoto(productId)}),
  savePrinter:!cashOnly&&state.sessionUser.role==='OWNER'?async input=>{
   const printer=await command('savePrinter',input);
   set(prev=>prev?{...prev,printer}:prev);
   return printer;
  }:undefined,
  receiptPrinterConfig:{autoPrintOnSale:false,connectionType:'BROWSER_PRINT',printerName:'',networkIp:'',paperWidthMm:80,headerEnglish:'Paanagam',headerTamil:'',gstin:'',footerNote:'',kickCashDrawer:false,gatewayConnected:false},
  saveMenuDisplay:async(expectedVersion,hiddenProductIds,orderedProductIds,layout)=>{
   try{
    const menuDisplay=await command('saveMenuDisplay',{expectedVersion,hiddenProductIds,orderedProductIds,...layout});
    set(current=>current&&current.sessionUser.uid===state.sessionUser.uid&&current.sessionUser.branchId===branch?{...current,menuDisplay}:current);
    return true;
   }catch{return false;}
  },
  manageCatalogue:async(op,input)=>{const result=await command(op,input);if(op==='editCatalogue')await reload();return result;},
  inventoryImport:state.sessionUser.role==='OWNER'?input=>command('inventoryImport',input):undefined,
  purchase:input=>command('purchase',input),
  stock:state.sessionUser.role==='CASHIER'?undefined:()=>command('stock'),receive:input=>post('receive',input),
  recordRefund:!cashOnly&&['OWNER','BRANCH_MANAGER'].includes(state.sessionUser.role)?(saleId,previous,refund)=>post('recordRefund',{saleId,previous,refund}):undefined,
  openingBusy,checking,readFailed,recheck:reload,openNewShift:startShift,
  submitBlindShiftClose:async v=>({ok:await post('close',{...v,billCount:state.sales.length,refundCount:state.sales.reduce((n,s)=>n+(s.sharedRefundSummary?.count??0),0)})}),
  holdPosCart:v=>post('hold',{orderType:v.orderType,lines:toSavedLines(v.lines).map((l,i)=>({...l,unitPricePaise:unitPrice(v.lines[i])}))}),
  resumeHeldBill:id=>post('retrieve',{id}),deleteHeldBill:id=>void post('discard',{id}),
  completePosSale:async v=>{
   const cashTender=!v.phone&&v.splits.length===1&&v.splits[0].method==='CASH';
   if(cashOnly&&(!online||!cashTender))return {ok:false,error:'Connect to the outlet and choose cash.'};
   if(!online&&!cashTender)return {ok:false,error:'Reconnect to confirm electronic payments or a phone receipt.'};
   if(!state.activeShift||!['DINE_IN','TAKEAWAY'].includes(v.orderType))return {ok:false,error:'Choose one order type for this bill.'};
   const input={txId:v.txId,shiftId:state.activeShift.id,orderType:v.orderType as 'DINE_IN'|'TAKEAWAY',discountPercent:0,
    lines:v.lines.map(l=>({productId:l.product.id,qty:l.qty,sizeVariant:l.sizeVariant,modifierIds:l.selectedModifiers.map(m=>m.id)})),
    payments:v.splits,...(v.phone?{receiptContact:{phone:v.phone,consent:true}}:{})};
   const order={...input,expectedQuoteFingerprint:checkoutQuoteFingerprint(input,state.products,state.revision)};
   if((window as any).paanagamTerminal&&v.splits.some(p=>p.method==='UPI')){
    if(!navigator.onLine)return {ok:false,error:'Reconnect before starting Paytm.'};
    try{await command('beginPayment',order)}
    catch(e){
     await reload();
     return {ok:false,error:e instanceof RegisterFailure?e.message:'Check the original payment before retrying.'};
    }
    await reload();
    return {ok:false,error:'Check the original Paytm order. Do not collect again.'};
   }
   if(cashTender){
    if(localStorage.getItem(key)){queue(true);return {ok:false};}
    localStorage.setItem(key,JSON.stringify(order));
    if(!online){queue(true);return {ok:false};}
   }
   let receipt;
   try{receipt=await command('checkout',order);}
   catch(e){
    const message=e instanceof RegisterFailure?e.message:'Payment not confirmed. Check bill history before retrying.';
    if(cashTender){notify(message);allowReview(true);queue(true);}
    return {ok:false,error:message};
   }
   if(receipt?.sale?.id!==v.txId||receipt.sale.taxPaise!==0||!receipt.sale.billNumber){
    if(cashTender)queue(true);
    return {ok:false,error:'Receipt mismatch. Check bill history before retrying.'};
   }
   printConfirmed(receipt);
   if(receipt.receiptQueued===true)queuedReceipts.add(receipt.sale);
   if(cashTender&&localStorage.getItem(key)===JSON.stringify(order))localStorage.removeItem(key);
   await reload();
   return {ok:true,sale:receipt.sale};
  },
  // The outbox entry is committed with the sale. Never send from the browser.
  sendWhatsAppReceipt:async({sale})=>queuedReceipts.has(sale)?{ok:true,item:{status:'QUEUED'}}:{ok:false}
 }}>
 {googleDashboard?(state.overview?<Operations readOnly ownerTools={ownerTools} token={token} command={command} data={state.overview} refresh={reload} register={register??(()=>{})} cashEnabled={!!register}/>:<button onClick={logout}>Sign out</button>):workspace&&state.overview&&register?<Operations token={token} command={command} data={state.overview} refresh={reload} register={register} finance={openExpenses}/>:state.sessionUser.role==='INVENTORY_MANAGER'?<div className="xc-root"><Receiving close={logout}/></div>:<ExpressCashier cashOnly={cashOnly} back={back} openExpenses={openExpenses} key={`${state.sessionUser.uid}:${state.sessionUser.role}:${branch}`}/>}
 {postedFor&&state.sessionUser.role==='OWNER'&&postedFor.startsWith(state.sessionUser.uid+':')&&
   <PurchaseCostNotice key={postedFor} command={command} close={()=>showCosts(undefined)}/>}
 {printNotice&&<button className="xc-print-notice" role="status" onClick={()=>printStatus('')}>{printNotice} ×</button>}
 {error&&<button role="alert" style={{position:'fixed',bottom:0,zIndex:9999}} onClick={reload}>{error}</button>}
 </RegisterContext.Provider>;
}
