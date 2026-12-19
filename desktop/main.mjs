import {app,BrowserWindow,ipcMain,safeStorage,dialog,session} from 'electron';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {existsSync} from 'node:fs';
import {terminal} from './database.mjs';
import {sample,demoActor} from './sample.mjs';
import {offline} from './security.mjs';
import {check,uuid} from './protocol.mjs';
import {printReceipt} from './print.mjs';
import {checkoutFailure} from '../supabase-runtime/cashier.mjs';

process.env.PAANAGAM_SUPABASE_CANDIDATE=process.env.POS_EXPRESS_CANDIDATE='1';
const endpoint=DESKTOP_ACCEPTANCE_ORIGIN;
const isolated=!!endpoint;
const page=join(__dirname,'index.html');
const prefs={sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,devTools:false};
let win,t,actor,token,pairing,grants,working=false,status='Training only';
async function send(body){
 check(isolated&&token&&pairing);
 const r=await fetch(endpoint+'/api/candidate/desktop',{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
 headers:{Authorization:'Bearer '+token,'X-Terminal':pairing,'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(r.status===409)return {conflict:true};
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
  const html='<meta charset=utf-8><style>@page{margin:0}pre{margin:2mm;width:'+(width-5)+'mm;font:10pt monospace;white-space:pre-wrap;overflow-wrap:anywhere}</style><pre>ACCEPTANCE ONLY\n'+text.replaceAll('&','&amp;').replaceAll('<','&lt;')+'</pre>';
  await printer.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Spool timeout')),20000);
   printer.webContents.print({silent:true,deviceName:name,margins:{marginType:'none'}},ok=>{clearTimeout(timer);ok?resolve():reject(Error('Spool failed'))});
  });
 }finally{printer.destroy()}
}
const messages={CHECKOUT_STOCK:'Insufficient verified FIFO stock.',CHECKOUT_SHIFT:'Check the active shift.',CHECKOUT_QUOTE:'The price changed. Review the order.',CHECKOUT_TENDER:'Check the exact tender.',CHECKOUT_REVIEW:'Check bill history before retrying.'};
async function handle(op,x){
 if(op==='status')return {isolated,device:t.get('device'),pending:t.db.prepare('select count(*) n from outbox').get().n,status,printer:t.get('printer'),until:actor?.until,role:actor?.role};
 if(op==='login'){
  if(!isolated)actor=demoActor();
  else if(x.token){
   token=x.token;pairing=x.pairing;
   const next=await send({op:'session',device:t.get('device')});
   check(next.ok&&next.issued<=Date.now()+60000&&next.until>Date.now());
   check(!t.get('bound')||t.get('bound')===next.userId,'Use the enrolled account');
   await t.serial(async()=>{
    if(!t.head()){
     let more;
     do{
      const result=await send({op:'pull',device:t.get('device'),cursor:t.get('cursor')||'0'});
      check(Array.isArray(result.rows));
      await t.transaction(()=>{for(const r of result.rows)t.put(r.path,r.id,r.body,true);t.set('cursor',result.cursor)});
      more=result.more;
     }while(more);
    }
    grants.issue(next,x.pin,pairing);t.set('bound',next.userId);
   });
   actor=next;
  }else{const saved=grants.unlock(x.pin);actor=saved.grant;pairing=saved.pairing}
  return true;
 }
 if(op==='lock'){actor=token=pairing=undefined;return true}
 check(actor&&Date.now()<actor.until,'Sign in again');
 if(op==='command'){
  if(x.op==='checkout'&&x.input?.payments?.[0]?.method==='UPI'){
   check(isolated&&token&&x.input.payments[0].reference,'UPI requires an online verified transaction');
  }
  return t.run(actor,x,Date.now(),async input=>(await send({op:'verify',input})).verified===true);
 }
 if(op==='printers')return (await win.webContents.getPrintersAsync()).map(p=>p.name);
 if(op==='print')return t.serial(()=>printReceipt(t,t.get('printer'),x.text,Number(t.get('width')||x.width),spool));
 if(op==='settings'){
  check((await win.webContents.getPrintersAsync()).some(p=>p.name===x.printer)&&[58,80].includes(x.width));
  await t.serial(()=>{t.set('printer',x.printer);t.set('width',x.width)});
  if(!process.env.PORTABLE_EXECUTABLE_FILE)app.setLoginItemSettings({openAtLogin:x.start===true});
  return true;
 }
 if(op==='backup'){
  check(actor.role==='OWNER'&&actor.aal==='aal2');
  const out=await dialog.showSaveDialog(win,{defaultPath:'Paanagam-'+Date.now()+'.sqlite'});
  if(out.canceled)return false;
  check(out.filePath&&!existsSync(out.filePath));await t.backup(out.filePath);return true;
 }
 throw Error('Unsupported');
}
async function start(){
 const file=join(app.getPath('userData'),isolated?'isolated.sqlite':'training.sqlite');
 t=terminal(file);grants=offline(t,safeStorage);
 if(!isolated)await sample(t);
 session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
 win=new BrowserWindow({fullscreen:true,autoHideMenuBar:true,minWidth:900,minHeight:520,webPreferences:{...prefs,preload:join(__dirname,'preload.cjs')}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
 ipcMain.handle('terminal',async(e,op,x)=>{
  check(e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame&&e.senderFrame.url===pathToFileURL(page).href);
  try{return {ok:true,result:await handle(op,x)}}catch(error){
   const safe=['Sign in again','Offline authorization expired','Online renewal required','Online management required','Sync conflict. Stop and reconcile.','UPI requires an online verified transaction','Select a printer first','Check paper before reprinting from Bills.','Commercial opening not reached'];
   return {ok:false,message:safe.includes(error.message)?error.message:x?.op==='checkout'?messages[checkoutFailure(error)]:'Action unavailable. Verify access and local records.'};
  }
 });
 await win.loadFile(page);setInterval(()=>void sync(),5000).unref();
}
if(!app.requestSingleInstanceLock())app.quit();
else app.whenReady().then(start).catch(()=>{dialog.showErrorBox('Paanagam POS','Local database or application unavailable. Preserve the data folder and request support.');app.quit()});
app.on('window-all-closed',()=>app.quit());

