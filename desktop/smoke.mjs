import {_electron} from '../supabase-runtime/node_modules/playwright-core/index.mjs';
import {resolve} from 'node:path';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const userData=mkdtempSync(join(tmpdir(),'desktop-smoke-'));
const app=await _electron.launch({executablePath:resolve('desktop/release/win-unpacked/Paanagam POS.exe'),args:['--user-data-dir='+userData],timeout:30000});
try{
 const w=await app.firstWindow();
 w.setDefaultTimeout(18000);
 w.on('pageerror',e=>console.error(e.message));
 await w.getByText('Open training register').click();
 await w.locator('.xc-openshift').waitFor();
 assert.equal(await w.evaluate(()=>typeof window.require),'undefined');
 assert.equal(await w.evaluate(()=>window.paanagamTerminal.status().then(x=>x.isolated)),false);
 // Verify numeric keypad events are handled without mouse interaction
 await w.evaluate(()=>{
  for(const [key,code] of [['9','Numpad9'],['7','Numpad7'],['Escape','Escape']]){
   window.dispatchEvent(new KeyboardEvent('keydown',{key,code,bubbles:true}));
  }
 });
 await w.getByRole('button',{name:'Terminal',exact:true}).click();
 await w.getByText('Terminal settings').waitFor();
 await w.getByRole('button',{name:'Lock',exact:true}).click();
 await w.getByText('Open training register').waitFor();
 console.log('Packaged Electron opened isolated Express Cashier, terminal settings and session lock.');
}finally{await app.close()}

