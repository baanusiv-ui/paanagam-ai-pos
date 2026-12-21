import {app,BrowserWindow,ipcMain,safeStorage,dialog,session,screen} from 'electron';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {existsSync} from 'node:fs';
import {scryptSync,randomBytes,timingSafeEqual} from 'node:crypto';
import {paymentFlow,hostedRequest} from './paytm-flow.mjs';
import {terminal} from './database.mjs';
import {sample,demoActor} from './sample.mjs';
import {offline} from './security.mjs';
import {check,uuid} from './protocol.mjs';
import {printReceipt} from './print.mjs';
import {checkoutFailure} from '../supabase-runtime/cashier.mjs';

process.env.PAANAGAM_SUPABASE_CANDIDATE=process.env.POS_EXPRESS_CANDIDATE='1';
const acceptance=DESKTOP_ACCEPTANCE_ORIGIN;
const endpoint=acceptance||'https://pos.96degree.co.in';
const connected=process.argv.includes('--linked-terminal');
const mode=connected?(acceptance?'acceptance':'commercial'):'training';
const isolated=connected;
const label=connected?(acceptance?'ISOLATED':'COMMERCIAL'):'TRAINING';
const trainingEpoch=Date.parse('2026-12-20T00:00:00Z');
const clock=()=>connected?Date.now():Date.now()+Number(t.get('trainingOffset')||0);
function ownerPin(pin,create=false){
 check(/^\d{8,16}$/.test(pin),'Enter the owner PIN');
 if(!t.get('ownerPin')){
  check(create);
  const salt=randomBytes(16).toString('hex');
  t.set('ownerPin',JSON.stringify({salt,proof:scryptSync(pin,salt,32).toString('hex')}));
 }
 const {salt,proof}=JSON.parse(t.get('ownerPin'));
 check(Date.now()>=Number(t.get('retryPin')||0));
 if(!timingSafeEqual(scryptSync(pin,salt,32),Buffer.from(proof,'hex'))){
  const n=Number(t.get('badPin')||0)+1;
  t.set('badPin',n);t.set('retryPin',Date.now()+Math.min(300000,1000*2**Math.min(9,n)));throw Error('Enter the owner PIN');
 }
 t.set('badPin',0);
}
const page=join(__dirname,'index.html');
const prefs={sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,devTools:false};
let payments,checkoutWindow;
async function showPayment(created){
 if(mode!=='commercial')return;
 const {url,body}=hostedRequest(created);
 const partition='merchant-'+randomBytes(16).toString('hex');
 const isolatedSession=session.fromPartition(partition,{cache:false});
 isolatedSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
 isolatedSession.setPermissionCheckHandler(()=>false);
 isolatedSession.on('will-download',e=>e.preventDefault());
 const popup=new BrowserWindow({parent:win,modal:true,width:780,height:680,autoHideMenuBar:true,webPreferences:{...prefs,partition}});
 checkoutWindow=popup;
 popup.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 const guard=(e,target)=>{
  try{if(new URL(target).origin==='https://securegw.paytmpayments.in')return}catch{}
  e.preventDefault();
 };
 popup.webContents.on('will-navigate',guard);
 popup.webContents.on('will-redirect',guard);
 popup.on('closed',()=>{checkoutWindow=undefined;void isolatedSession.clearStorageData()});
 try{
  await popup.loadURL(url,{postData:[{type:'rawData',bytes:Buffer.from(body)}],extraHeaders:'Content-Type: application/x-www-form-urlencoded\r\n'});
 }catch{if(!popup.isDestroyed())popup.destroy();throw Error('Check payment')}
}
let win,t,actor,token,pairing,grants,working=false,status='Training only';
async function send(body){
 check(isolated&&token&&pairing);
 const r=await fetch(endpoint+'/api/candidate/desktop',{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
 headers:{Authorization:'Bearer '+token,'X-Terminal':pairing,'Content-Type':'application/json'},body:JSON.stringify({...body,mode})});
 if(r.status===409)return {conflict:true};
 if(r.status===401||r.status===403){actor=token=pairing=undefined;t.set('attempts',5);status='Renew authorization';throw Error('Sign in again')}
 check(r.ok);return r.json();
}
async function sync(){
 if(working||!isolated||!token||!actor||Date.now()>=actor.until)return;
 working=true;
 try{status=await t.sync(send)}finally{working=false}
}
async function spool(name,text,width){
 const printer=new BrowserWindow({show:false,webPreferences:prefs});
 try{
  const html='<meta charset=utf-8><style>@page{margin:0}pre{margin:2mm;width:'+(width-5)+'mm;font:10pt monospace;white-space:pre-wrap;overflow-wrap:anywhere}</style><pre>'+(mode==='commercial'?'':label+' ONLY\n')+text.replaceAll('&','&amp;').replaceAll('<','&lt;')+'</pre>';
  await printer.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Spool timeout')),20000);
   printer.webContents.print({silent:true,deviceName:name,margins:{marginType:'none'}},ok=>{clearTimeout(timer);ok?resolve():reject(Error('Spool failed'))});
  });
 }finally{printer.destroy()}
}
const messages={CHECKOUT_STOCK:'Insufficient verified FIFO stock.',CHECKOUT_SHIFT:'Check the active shift.',CHECKOUT_QUOTE:'The price changed. Review the order.',CHECKOUT_TENDER:'Check the exact tender.',CHECKOUT_REVIEW:'Check bill history before retrying.'};
async function handle(op,x){
 if(op==='status')return {isolated,label,configured:!!t.get('ownerPin'),width:Number(t.get('width')||80),start:app.getLoginItemSettings().openAtLogin,now:clock(),signedIn:!!actor,
  sales:actor?t.db.prepare("select count(*) n from payments where method='CASH'").get().n:undefined,
  lastPrint:actor?t.db.prepare("select outcome from print_log order by id desc limit 1").get()?.outcome:undefined,
  cursor:t.get('cursor'),device:t.get('device'),pending:t.db.prepare('select count(*) n from outbox').get().n,status,printer:t.get('printer'),until:actor?.until,role:actor?.role};
 if(op==='switch'){
  if(!connected)ownerPin(x.pin);
  app.relaunch({args:[...process.argv.slice(1).filter(arg=>arg!=='--linked-terminal'),...(!connected?['--linked-terminal']:[])]});
  app.quit();return true;
 }
 if(op==='login'){
  check(!actor);
  if(!isolated){
   if(!t.get('ownerPin'))check(x.confirm===x.pin);
   ownerPin(x.pin,true);
   actor=demoActor(clock());
  }
  else if(x.token){
   token=x.token;pairing=x.pairing;
   const next=await send({op:x.enroll?'enroll':'session',device:t.get('device')});
   check(next.mode===mode&&next.device===t.get('device'));
   if(x.enroll){check(next.enrolled===true);token=pairing=undefined;return 'enrolled'}
   check(next.ok&&next.issued<=Date.now()+60000&&next.until>Date.now());
   check(!t.get('bound')||t.get('bound')===next.userId,'Use the enrolled account');
   if(!t.head())check(await t.pull(send)==='pulled');
   await t.serial(async()=>{
    grants.issue(next,x.pin,pairing);t.set('bound',next.userId);
   });
   actor=next;status='Authenticated';
  }else{const saved=grants.unlock(x.pin);check(saved.grant.mode===mode&&saved.grant.device===t.get('device'));actor=saved.grant;pairing=saved.pairing;status='Offline session'}
  return true;
 }
 if(op==='lock'){checkoutWindow?.destroy();actor=token=pairing=undefined;return true}
 check(actor&&clock()>=actor.issued&&clock()<actor.until,'Sign in again');
 if(op==='command'){
  check(win.getBounds().width>win.getBounds().height&&win.isFullScreen());
  if(['beginPayment','resumePayment'].includes(x.op)){
   check(isolated&&token&&safeStorage.isEncryptionAvailable()&&!checkoutWindow);
   if(x.op==='beginPayment')check(actor.paytmReady===true,'Paytm unavailable. Check terminal configuration.');
   return payments.handle(actor,x);
  }
  if(x.op==='pendingPayment')return payments.pending();
  if(x.op==='ackPayment'){
   const draft=JSON.parse(safeStorage.decryptString(Buffer.from(t.get('pending-paytm'),'base64')));
   check(draft.staff===actor.userId&&draft.input.txId===x.input&&t.db.prepare("select state from merchant_orders where id=?").get(x.input)?.state==='PAID');
   t.set('pending-paytm','');return true;
  }
  if(mode==='commercial')check(!['paytmOrder','paytmStatus'].includes(x.op));
  if(payments.pending())check(!['checkout','close','hold','retrieve','discard'].includes(x.op));
  if(x.op==='checkout'&&x.input?.payments?.some(p=>p.method==='UPI')){
   check(isolated&&token&&x.input.payments.find(p=>p.method==='UPI').reference,'UPI requires an online verified transaction');
  }
  return t.run(actor,x,clock(),async input=>(await send({op:'verify',input})).verified===true);
 }
 if(op==='printers')return (await win.webContents.getPrintersAsync()).map(p=>p.name);
 if(op==='print'){
  const {printer,width}=await t.serial(()=>({printer:t.get('printer'),width:Number(t.get('width')||x.width)}));
  return t.serial(()=>printReceipt(t,printer,x.text,width,spool));
 }
 if(op==='settings'){
  check(actor.role==='OWNER'&&actor.aal==='aal2');
  check((await win.webContents.getPrintersAsync()).some(p=>p.name===x.printer)&&[58,80].includes(x.width));
  await t.serial(()=>{t.set('printer',x.printer);t.set('width',x.width)});
  if(!process.env.PORTABLE_EXECUTABLE_FILE)app.setLoginItemSettings({openAtLogin:x.start===true,args:connected?['--linked-terminal']:[]});
  return true;
 }
 if(op==='backup'){
  check(mode==='training','Use encrypted recovery for linked devices');
  check(actor.role==='OWNER'&&actor.aal==='aal2');
  const out=await dialog.showSaveDialog(win,{defaultPath:'Paanagam-'+Date.now()+'.sqlite'});
  if(out.canceled)return false;
  check(out.filePath&&!existsSync(out.filePath));await t.backup(out.filePath);return true;
 }
 throw Error('Unsupported');
}
async function start(){
 const file=join(app.getPath('userData'),(mode==='acceptance'?'isolated':mode)+'.sqlite');
 status=connected?'Locked':'Local only';
 t=terminal(file,mode);
 payments=paymentFlow({get:t.get,set:t.set,show:showPayment,
  seal:value=>safeStorage.encryptString(value).toString('base64'),
  unseal:value=>safeStorage.decryptString(Buffer.from(value,'base64')),
  run:(a,cmd,reserve)=>{check(a===actor);return t.run(a,cmd,clock(),undefined,reserve)}
 });
 grants=offline(t,safeStorage);
 if(!isolated){
  if(!t.get('trainingOffset'))t.set('trainingOffset',Math.max(0,trainingEpoch-Date.now()));
  await sample(t);
 }
 const partition='persist:paanagam-'+mode;
 session.fromPartition(partition).setPermissionRequestHandler((_w,_p,cb)=>cb(false));
 const display=screen.getAllDisplays().find(d=>d.bounds.width>d.bounds.height)??screen.getPrimaryDisplay();
 win=new BrowserWindow({x:display.bounds.x,y:display.bounds.y,fullscreen:true,kiosk:true,autoHideMenuBar:true,minWidth:900,minHeight:520,webPreferences:{...prefs,partition,preload:join(__dirname,'preload.cjs')}});
 win.on('leave-full-screen',()=>{if(!win.isDestroyed())win.setFullScreen(true)});
 screen.on('display-metrics-changed',()=>{
  const landscape=screen.getAllDisplays().find(d=>d.bounds.width>d.bounds.height);
  if(landscape&&!win.isDestroyed()&&win.getBounds().width<=win.getBounds().height){
   win.setBounds(landscape.bounds);win.setFullScreen(true);
  }
 });
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
 ipcMain.handle('terminal',async(e,op,x)=>{
  check(e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame&&e.senderFrame.url===pathToFileURL(page).href);
  try{
   if(op==='minimize'){win.minimize();return {ok:true,result:true};}
   if(op==='restore'){if(win.isMinimized())win.restore();win.setFullScreen(true);return {ok:true,result:true};}
   if(op==='exit'){win.close();return {ok:true,result:true};}
   return {ok:true,result:await handle(op,x)}
  }catch(error){
   const safe=['Paytm unavailable. Check terminal configuration.','Sign in again','Offline authorization expired','Online renewal required','Online management required','Sync conflict. Stop and reconcile.','UPI requires an online verified transaction','Enter the owner PIN','Select a printer first','Check paper before reprinting from Bills.','Commercial opening not reached'];
   return {ok:false,message:safe.includes(error.message)?error.message:x?.op==='checkout'?messages[checkoutFailure(error)]:'Action unavailable. Verify access and local records.'};
  }
 });
 win.on('restore',()=>win.setFullScreen(true));
 await win.loadFile(page);setInterval(()=>void sync(),5000).unref();
}
if(!app.requestSingleInstanceLock())app.quit();
else app.whenReady().then(start).catch(()=>{dialog.showErrorBox('Paanagam POS','Local database or application unavailable. Preserve the data folder and request support.');app.quit()});
app.on('window-all-closed',()=>app.quit());
