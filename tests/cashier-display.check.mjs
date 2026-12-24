// Isolated Android Chrome emulation. No backend, persistent profile or checkout.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from '../supabase-runtime/node_modules/playwright-core/index.mjs';

const bundle=await build({bundle:true,define:{'import.meta.env':'{}'},write:false,outdir:'display-fixture',loader:{'.jpg':'dataurl','.png':'dataurl'},
  stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
import React from 'react';
import {createRoot} from 'react-dom/client';
import './src/supabase-candidate.css';
import {RegisterContext} from './src/plugins/express-cashier/candidateContext';
import {ExpressCashier} from './src/plugins/express-cashier/ExpressCashier';
const root=createRoot(document.getElementById('root'));
const products=Array.from({length:48},(_,i)=>({id:String(i),name:i%2?'Traditional Filter Coffee Large':'Fresh Lime Soda',tamilName:'பாரம்பரிய பில்டர் காபி',category:'Drinks',available:true,pricePaise:100,modifiers:[]}));
window.mount=(role,language='en',menuDisplay={version:0,hiddenProductIds:[]})=>root.render(<RegisterContext.Provider value={{
 sessionUser:{role,uid:role,branchId:'a',name:'Test'},selectedBranchId:'a',activeShift:{branchId:'a',status:'OPEN'},
 language,products,menuDisplay,saveMenuDisplay:async(version,hiddenProductIds,orderedProductIds,layout)=>{
   window.savedMenu={version:version+1,hiddenProductIds,orderedProductIds,...layout};return true;
 },branches:[],heldBills:['first','second'].map(id=>({id,branchId:'a',createdByUid:role,createdAt:new Date().toISOString(),discountPercent:0,
   lines:[{productId:'0',qty:2,modifierIds:[],unitPricePaise:100}]})),
 holdPosCart:()=>new Promise(resolve=>{window.finishHold=resolve}),
 resumeHeldBill:id=>new Promise(resolve=>{window.claims.push(id);window.finishClaim=resolve}),
 offlineOutbox:[],isOnline:true,resolveRecipeImage:()=>({url:''})
}}><ExpressCashier key={role}/></RegisterContext.Provider>);
window.requests=0;
Object.defineProperty(document,'fullscreenEnabled',{value:true});
document.documentElement.requestFullscreen=async()=>{window.requests++;throw new Error('Browser denial')};
window.mount('CASHIER');
`}});
const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
try {
 const page=await browser.newPage({isMobile:true,hasTouch:true,deviceScaleFactor:2,viewport:{width:915,height:412},
   userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36'});
 page.setDefaultTimeout(4000);
 page.on('pageerror',e=>console.error(e.message));
 await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width"><div id="root"></div>'}));
 await page.goto('http://localhost/');
 const asset=ext=>bundle.outputFiles.find(f=>f.path.endsWith(ext)).text;
 await page.addStyleTag({content:asset('.css')});
 await page.addScriptTag({content:asset('.js')});
 await page.locator('.xc-tile').first().tap();
 assert.equal(await page.locator('.xc-qhead img').count(),0);
 await page.locator('.xc-dialog button[type=submit]').tap();
 await page.waitForSelector('.xc-badge');
 const saved=await page.evaluate(()=>JSON.stringify(localStorage));
 assert.ok(saved.includes('paanagam_express_cart'));
 const count=await page.evaluate(()=>window.requests);
 assert.ok(count>=1);
 await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
 await page.evaluate(()=>{
  const d=document.createElement('div');d.setAttribute('role','dialog');
  d.innerHTML='<button id="detect" style="position:fixed;top:0;z-index:99999">Detect</button>';document.body.appendChild(d);
 });
 await page.locator('#detect').tap();
 assert.equal(await page.evaluate(()=>window.requests),count);
 await page.evaluate(()=>document.querySelector('#detect').parentElement.remove());
 await page.locator('.xc-tabs button').first().tap();
 assert.equal(await page.evaluate(()=>window.requests),count+1);
 for(const lang of ['en','ta']){
  await page.evaluate(l=>window.mount('CASHIER',l),lang);
  await page.waitForSelector('.xc-register[lang='+lang+']');
  for(const [width,height] of [[640,280],[720,300],[568,320],[667,375],[780,350],[960,540],[1024,550],[640,360],[740,320],[800,360],[844,390],[915,412],[1024,600],[1280,720]]){
   await page.setViewportSize({width,height});
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const result=await page.evaluate(()=>{
    const tiles=[...document.querySelectorAll('.xc-tile')], buttons=[...document.querySelectorAll('.xc-footer button')];
    const bad=[...tiles,...buttons,...document.querySelectorAll('.xc-tname,.xc-tile-meta')].filter(el=>{
     const b=el.getBoundingClientRect();
     if(el.parentElement.matches(".xc-tile")){const t=el.parentElement.getBoundingClientRect();if(b.top<t.top-1||b.bottom>t.bottom+1)return true;}
     return !b.height||b.right>innerWidth+1||b.bottom>innerHeight+1||b.left<0||el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1;
    });
    return [tiles.length,new Set(tiles.map(t=>t.offsetTop)).size,new Set(tiles.map(t=>t.offsetLeft)).size,buttons.length,
      document.querySelectorAll('.xc-tile img').length,bad.slice(0,2).map(t=>[t.className,t.scrollHeight,t.clientHeight,t.scrollWidth,t.clientWidth])];
   });
   assert.deepEqual(result,[24,4,6,4,0,[]],lang+' '+width+'x'+height+' '+JSON.stringify(result));
  }
 }
 await page.setViewportSize({width:390,height:844});
 await page.locator('.xc-landscape-hint').waitFor();
 assert.equal(await page.locator('.xc-grid').isVisible(),false);
 assert.equal(await page.evaluate(()=>JSON.stringify(localStorage)),saved);
 await page.setViewportSize({width:844,height:390});
 await page.evaluate(()=>window.mount('OWNER'));await page.waitForSelector('.xc-register[lang=en]');
 await page.waitForSelector('.xc-register[lang=en]');
 const before=await page.evaluate(()=>window.requests);
 await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
 await page.locator('.xc-tabs button').first().tap();
 assert.equal(await page.evaluate(()=>window.requests),before);
 await page.getByRole('button',{name:'Tools',exact:true}).tap();
 await page.getByRole('button',{name:'Menu Display',exact:true}).tap();
 await page.getByLabel('Rows',{exact:true}).selectOption('2');
 await page.getByLabel('Columns',{exact:true}).selectOption('3');
 assert.equal(await page.locator('.xc-menu-preview span').count(),6);
 const rows=page.locator('.xc-display-row');
 await rows.nth(0).dragTo(rows.nth(1));
 await rows.nth(0).locator('input:not([type=checkbox])').fill('Special');
 await rows.nth(1).getByRole('checkbox').uncheck();
 await page.getByRole('button',{name:'Save display'}).tap();
 await page.waitForFunction(()=>Boolean(window.savedMenu));
 const layout=await page.evaluate(()=>window.savedMenu);
 assert.deepEqual(layout.orderedProductIds.slice(0,2),['1','0']);
 assert.deepEqual(layout.hiddenProductIds,['0']);
 assert.equal(layout.categories['1'],'Special');
 await page.evaluate(()=>window.mount('CASHIER','en',window.savedMenu));
 await page.waitForFunction(()=>document.querySelectorAll('.xc-tile').length===6);
 await page.getByRole('button',{name:'next page'}).tap();
 await page.getByRole('button',{name:'Special',exact:true}).tap();
 assert.equal(await page.locator('.xc-tile').count(),1);
 assert.equal(await page.evaluate(()=>JSON.stringify(localStorage)),saved);
 await page.evaluate(()=>window.mount('OWNER'));await page.waitForSelector('.xc-register[lang=en]');
 await page.getByRole('button',{name:'Tools',exact:true}).tap();
 await page.getByRole('button',{name:'Menu Display',exact:true}).tap();
 await page.getByLabel('Rows',{exact:true}).selectOption('6');
 await page.getByLabel('Columns',{exact:true}).selectOption('8');
 assert.equal(await page.locator('.xc-menu-preview span').count(),48);
 await page.getByRole('button',{name:'Restore Default'}).tap();
 assert.equal(await page.locator('.xc-menu-preview span').count(),24);
 await page.getByRole('button',{name:'Cancel',exact:true}).tap();
 assert.deepEqual(await page.evaluate(()=>window.savedMenu),layout);
 await page.evaluate(()=>window.mount('CASHIER','ta',{version:2,rows:6,columns:8,hiddenProductIds:[]}));
 await page.waitForFunction(()=>document.querySelectorAll('.xc-tile').length===48);
 await page.locator('.xc-tile').last().scrollIntoViewIfNeeded();
 assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.xc-footer button')].every(b=>b.getBoundingClientRect().bottom<=innerHeight)),true);
 await page.evaluate(()=>window.mount('OWNER'));
 await page.waitForSelector('.xc-register[lang=en]');
 const afterMenu=await page.evaluate(()=>window.requests);
 // Simulate verified role resolution while the login tap still has activation.
 await page.evaluate(()=>{
   document.documentElement.requestFullscreen=async()=>{window.requests++;Object.defineProperty(document,"fullscreenElement",{configurable:true,value:document.documentElement})};
   const login=document.createElement("button");login.id="verify";login.style="position:fixed;top:0;z-index:99999";login.textContent="Verify";
   login.onclick=()=>window.mount("CASHIER");document.body.appendChild(login);
 });
 await page.locator("#verify").tap();
 await page.waitForFunction(()=>document.fullscreenElement===document.documentElement);
 assert.equal(await page.evaluate(()=>window.requests),afterMenu+1);
 assert.equal(await page.evaluate(()=>JSON.stringify(localStorage)),saved);
 // Keep input locked until a hold is acknowledged. Two rapid claims may consume only one bill.
 // Fullscreen activation can precede the remounted cashier's cart-restoration effect.
 // Wait for the real restored cart and enabled Hold control, not just fullscreen.
 await page.waitForFunction(()=>{const register=document.querySelector('.xc-register');const hold=register?.querySelector('.xc-footer button');return !!register?.querySelector('.xc-badge')&&!!hold&&!hold.disabled&&!register.hasAttribute('inert');});
 await page.evaluate(()=>{window.claims=[];window.finishHold=undefined});
 await page.locator('.xc-footer button').first().tap();
 await page.waitForFunction(()=>typeof window.finishHold==='function');
 await page.waitForSelector('.xc-register[inert]');
 assert.equal(await page.locator('.xc-badge').count(),1);
 await page.evaluate(()=>window.finishHold(true));
 await page.waitForSelector('.xc-register:not([inert])');
 await page.locator('.xc-footer button').nth(1).tap();
 await page.waitForSelector('.xc-heldrow');
 await page.evaluate(()=>document.querySelectorAll('.xc-heldrow .xc-primary').forEach(b=>b.click()));
 assert.deepEqual(await page.evaluate(()=>window.claims),['first']);
 await page.evaluate(()=>window.finishClaim(true));
 await page.waitForSelector('.xc-register:not([inert]) .xc-badge');
 assert.equal(await page.locator('.xc-badge').innerText(),'2');
 console.log('Cashier landscape, resume, cart and owner isolation passed');
} finally {await browser.close()}
