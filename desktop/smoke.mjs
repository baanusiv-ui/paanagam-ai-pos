import {_electron} from '../supabase-runtime/node_modules/playwright-core/index.mjs';
import {resolve,join} from 'node:path';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
const userData=mkdtempSync(join(tmpdir(),'pos-e2e-'));
const executablePath=resolve('desktop/release/win-unpacked/Paanagam POS.exe');
let app,w;
async function press(keys){
 for(const k of keys)await w.keyboard.press('Numpad'+({'!':'Enter','+':'Add','-':'Subtract','*':'Multiply'}[k]??k));
}
async function launch(first){
 app=await _electron.launch({executablePath,args:['--user-data-dir='+userData],timeout:45000});
 w=await app.firstWindow();w.setDefaultTimeout(12000);
 w.on('pageerror',e=>console.error(e.message));
 assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen()),true);
 assert.equal(await w.evaluate(()=>typeof window.require),'undefined');
 await w.context().setOffline(true);
 await w.locator('[name=pin]').waitFor();
 await press('10593746!');
 if(first){await w.locator('[name=confirm]:focus').waitFor();await press('10593746!')}
}
const status=()=>w.evaluate(()=>window.paanagamTerminal.status());
try{
 await launch(true);
 await w.locator('.xc-openshift input:focus').waitFor();
 await press('0!');
 await w.locator('.xc-tile').first().waitFor();
 assert.equal((await status()).label,'TRAINING');
 assert.deepEqual(await w.locator('.xc-tile').first().evaluate(el=>{
  const grid=el.parentElement;
  return [grid.children.length,getComputedStyle(grid).gridTemplateRows.split(' ').length,getComputedStyle(grid).gridTemplateColumns.split(' ').length];
 }),[24,4,6]);
 await press('01');
 await w.locator('.xc-badge').getByText('1',{exact:true}).or(w.locator('.xc-badge')).first().waitFor();
 await press('+');
 await w.locator('.xc-badge').filter({hasText:'2'}).waitFor();
 await press('91');
 await w.locator('.xc-tender').waitFor();
 await press('20!!');
 await w.locator('.xc-tile').first().waitFor();
 assert.equal((await status()).sales,1);
 assert.equal((await status()).pending,2);
 console.log('Offline keypad-only PIN, shift, product, quantity, cash and repeated Enter committed exactly once.');
 const running=await app.evaluate(({app})=>({pid:process.pid,profile:app.getPath('userData')}));
 assert.equal(resolve(running.profile),resolve(userData));
 const stopped=new Promise(resolve=>app.once('close',resolve));
 process.kill(running.pid,'SIGKILL');await stopped;app=null;w=null;
 await launch(false);
 await w.locator('.xc-tile').first().waitFor();
 assert.equal((await status()).sales,1);
 assert.equal((await status()).pending,2);
 await press('96');
 await w.getByText('Check printer and paper before retrying.').waitFor();
 assert.equal((await status()).sales,1);
 console.log('Abrupt exit and offline restart preserved one bill. Numeric reprint without printer failed safely.');
 await w.getByRole('button',{name:'Terminal',exact:true}).click();
 await w.getByText('Terminal settings').waitFor();
 await w.getByRole('button',{name:'Back to register',exact:true}).click();
 await press('99!');
 await w.locator('.xc-count input:focus').waitFor();
 for(const field of ['0','0','0','0','1','0','0','0'])await press(field+'!');
 await w.locator('.xc-summary').waitFor();
 await w.locator('.xc-actions button:focus').waitFor();
 await press('!');
 await w.locator('[name=pin]').waitFor();
 const native=()=>app.evaluate(({BrowserWindow})=>{
  const win=BrowserWindow.getAllWindows()[0],bounds=win.getBounds();
  return {minimized:win.isMinimized(),fullscreen:win.isFullScreen(),landscape:bounds.width>bounds.height};
 });
 async function waitNative(matches){
  for(let attempt=0;attempt<80;attempt++){
   if(matches(await native()))return;
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.fail('Unexpected Windows state '+JSON.stringify(await native()));
 }
 await w.getByRole('button',{name:'Minimize',exact:true}).click();
 await waitNative(s=>s.minimized);
 await w.evaluate(()=>window.paanagamTerminal.restore());
 await waitNative(s=>!s.minimized&&s.fullscreen&&s.landscape);
 await w.getByRole('button',{name:'Restore',exact:true}).click();
 w.once('dialog',dialog=>dialog.dismiss());
 await w.getByRole('button',{name:'Exit',exact:true}).click();
 await w.locator('[name=pin]').waitFor();
 console.log('Minimize, restore to fullscreen landscape and cancelled safe exit verified.');
 await app.close();app=null;
 const db=new DatabaseSync(join(userData,'training.sqlite'),{readOnly:true});
 assert.equal(db.prepare("select json_extract(body,'$.status') status from documents where path='shifts'").get().status,'CLOSED');
 assert.equal(db.prepare("select json_extract(body,'$.cashVariancePaise') variance from documents where path='shifts'").get().variance,0);
 console.log('Numeric blind close with one ₹20 note reconciled to zero variance.');
 assert.equal(db.prepare('select sum(paise) total from payments').get().total,2000);
 assert.equal(db.prepare("select json_extract(body,'$.remainingQty') qty from documents where id='lot'").get().qty,80);
 assert.equal(db.prepare("pragma integrity_check").get().integrity_check,'ok');db.close();
 console.log('Reconciled ₹20, 20 ml FIFO consumption and two durable commands. No physical printer or live UPI claimed.');
}catch(e){
 if(w&&!w.isClosed())console.error((await w.locator('body').innerText()).slice(0,550));
 throw e;
}finally{await app?.close()}
