import assets from './catalogue-assets.json' with {type:'json'};
// Disposable Windows runner only. Intercept the main-process HTTP transport
// before attempting enrollment. No requests reach the configured host.
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {_electron} from '../supabase-runtime/node_modules/playwright-core/index.mjs';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
const exe=process.argv[2];
assert.equal(process.env.GITHUB_ACTIONS,'true');
const fresh=()=>mkdtempSync(join(tmpdir(),'pos-outlet-'));
const profile=fresh(),pin='83910562';
let app,page;
const watchdog=setTimeout(()=>{console.error('Outlet acceptance timed out');app?.process().kill();process.exit(1)},150000);
watchdog.unref();
const call=(method,input)=>page.evaluate(([method,input])=>window.paanagamTerminal[method](input),[method,input]);
async function boot(dir,linked){
 console.log('Starting installed app',linked?'linked':'training');
 app=await _electron.launch({executablePath:exe,args:['--user-data-dir='+dir,'--disable-background-networking',...(linked?['--linked-terminal']:[])],timeout:45000});
 page=await app.firstWindow({timeout:20000});console.log('Window opened');
 await app.evaluate(()=>{
  globalThis.intercepted=[];
  globalThis.fetch=async(url,options)=>{
   const {op,mode,device}=JSON.parse(options.body);
   globalThis.intercepted.push({url,op,mode,device});
   return new Response(null,{status:403});
  };
 });
 const status=await call('status');
 assert.equal(status.label,linked?'COMMERCIAL':'TRAINING');
 assert.equal(status.signedIn,false);
 assert.equal(status.pending,0);
 return status.device;
}
async function stop(){
 const child=app.process();
 console.log('Interrupting disposable Electron process');
 const exit=new Promise(resolve=>child.once('exit',resolve));
 assert.ok(child.pid>0 && child.exitCode===null);
 execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:15000});
 await exit;
 await delay(1800);
 execFileSync('powershell.exe',['-NoProfile','-Command', 'if (Get-Process -Name "Paanagam POS Outlet" -ErrorAction SilentlyContinue | Where-Object Path -eq $env:TEST_EXE) {exit 1}'],{windowsHide:true,timeout:10000,env:{...process.env,TEST_EXE:exe}});
 console.log('Exited',child.pid);
 app=null;
}
try{
 const training=await boot(profile,false);
 assert.equal((await call('status')).width,80);
 const icons=assets.filter(x=>x.icon).map(x=>x.icon);
 assert.equal(icons.length,11);
 await page.context().setOffline(true);
 await page.evaluate(async names=>{
  for(const name of names){
   const img=new Image();img.src='icons/'+name;await img.decode();
   if(!img.naturalWidth||!img.naturalHeight)throw Error('Empty icon');
  }
 },icons);
 console.log('Installed offline PNG decode passed for all 11 assets.');
 await page.context().setOffline(false);
 assert.equal(await call('login',{pin,confirm:pin}),true);
 await stop();
 const device=await boot(profile,true);
 assert.notEqual(device,training);
 await assert.rejects(call('login',{pin}));
 await assert.rejects(call('login',{enroll:true,pin,token:randomUUID(),pairing:randomUUID()}));
 await assert.rejects(call('login',{pin,token:randomUUID(),pairing:randomUUID()}));
 assert.deepEqual(await app.evaluate(()=>globalThis.intercepted),['enroll','session'].map(op=>({
  op,mode:'commercial',device,url:'https://pos.96degree.co.in/api/candidate/desktop'
 })));
 assert.equal((await call('command',{op:'open',input:{cash:0,petty:0,requestId:randomUUID()}})).ok,false);
 await stop();
 assert.equal(await boot(profile,true),device);await stop();
 assert.notEqual(await boot(fresh(),true),device);await stop();
 const db=new DatabaseSync(join(profile,'commercial.sqlite'),{readOnly:true});
 for(const table of ['documents','outbox','payments','merchant_orders'])assert.equal(db.prepare('select count(*) n from '+table).get().n,0);
 assert.equal(db.prepare("select count(*) n from meta where k in ('sample','trainingOffset','ownerPin','grant')").get().n,0);
 assert.equal(db.prepare('pragma integrity_check').get().integrity_check,'ok');
 db.close();
 const bundle=readFileSync('desktop/dist/main.cjs','utf8');
 assert.ok(bundle.includes('https://pos.96degree.co.in')&&!bundle.includes('acceptance.invalid'));
 console.log('Installed outlet EXE: clean profiles, stable distinct terminal UUIDs, training PIN rejected, enrollment/session URL intercepted, unauthorized shift blocked, commercial ledger empty.');
}finally{app?.process().kill()}
