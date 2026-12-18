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
const products=Array.from({length:24},(_,i)=>({id:String(i),name:i%2?'Traditional Filter Coffee Large':'Fresh Lime Soda',tamilName:'பாரம்பரிய பில்டர் காபி',category:'Drinks',available:true,pricePaise:100,modifiers:[]}));
window.mount=(role,language='en')=>root.render(<RegisterContext.Provider value={{
 sessionUser:{role,uid:'test',branchId:'a',name:'Test'},selectedBranchId:'a',activeShift:{branchId:'a',status:'OPEN'},
 language,products,branches:[],heldBills:[],offlineOutbox:[],isOnline:true,resolveRecipeImage:()=>({url:''})
}}><ExpressCashier/></RegisterContext.Provider>);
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
 await page.evaluate(()=>window.mount('OWNER'));
 await page.waitForSelector('.xc-register[lang=en]');
 const before=await page.evaluate(()=>window.requests);
 await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
 await page.locator('.xc-tabs button').first().tap();
 assert.equal(await page.evaluate(()=>window.requests),before);
 // Simulate verified role resolution while the login tap still has activation.
 await page.evaluate(()=>{
   document.documentElement.requestFullscreen=async()=>{window.requests++;Object.defineProperty(document,"fullscreenElement",{configurable:true,value:document.documentElement})};
   const login=document.createElement("button");login.id="verify";login.style="position:fixed;top:0;z-index:99999";login.textContent="Verify";
   login.onclick=()=>window.mount("CASHIER");document.body.appendChild(login);
 });
 await page.locator("#verify").tap();
 await page.waitForFunction(()=>document.fullscreenElement===document.documentElement);
 assert.equal(await page.evaluate(()=>window.requests),before+1);
 assert.equal(await page.evaluate(()=>JSON.stringify(localStorage)),saved);
 console.log('Cashier landscape, resume, cart and owner isolation passed');
} finally {await browser.close()}
