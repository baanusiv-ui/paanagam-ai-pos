import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const {chromium}=createRequire(import.meta.url)(process.env.POS_BROWSER_TOOL_PATH);
// Bundle the actual login entry. Only external boundaries are replaced.
const bundle=await build({
 entryPoints:['src/supabase-candidate.tsx'],bundle:true,write:false,format:"iife",loader:{'.css':'empty','.svg':'empty','.jpg':'empty'},
 define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
 plugins:[{name:'isolated-auth',setup(b){
  const replacements={
   'browser.mjs':'export const createCandidateBrowserClient=(_,storage,google)=>{if(storage!==sessionStorage||google!==true)throw Error();return window.fixture}',
   'pwa-register':'export const registerPwa=()=>{}',
  };
  b.onResolve({filter:/\/(browser\.mjs|pwa-register)$/},a=>({path:a.path.split('/').pop(),namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:replacements[a.path]}));
 }}]
});
// Synthetic GIS and Supabase adapters. All network requests stay in this browser fixture.
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage();
 page.setDefaultTimeout(8000);
 await page.route('**/*',route=>{
  const url=route.request().url();
  if(url==='http://127.0.0.1/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
  if(url==='https://accounts.google.com/gsi/client')return route.fulfill({
   contentType:'application/javascript',body:`let options;
   window.google={accounts:{id:{
    initialize(v){options=v},
    disableAutoSelect(){window.disabled=true},
    renderButton(el,opts){
     if(options.nonce!=='b'.repeat(64)||options.auto_select||opts.text!=='continue_with')throw Error();
     const button=document.createElement('button');
     button.textContent='Continue with Google';
     button.onclick=()=>options.callback({credential:'fixture.id.signature'});
     el.append(button);
    }
   }}};`});
  return route.abort();
 });
 await page.goto('http://127.0.0.1/');
 await page.evaluate(()=>{
  localStorage.setItem('paanagam-pos-private-browser-v1','yes');
  let token='password',listener;
  window.calls=[];
  window.renew=()=>{token='renewed';listener('TOKEN_REFRESHED')};
  window.fixture={auth:{
   onAuthStateChange(fn){listener=fn;return {data:{subscription:{unsubscribe(){}}}}},
   async getSession(){return {data:{session:token?{access_token:token}:null}}},
   async setSession(s){token=s.access_token;return {data:{session:s}}},
   async signOut({scope}){if(scope!=='local')throw Error();token=null;listener('SIGNED_OUT');return {}}
  }};
  window.fetch=async(path,opts)=>{
   window.calls.push(path);
   if(path==='/api/candidate/config')return Response.json({ownerPreview:true,googleOwnerClientId:'fixture'});
   if(path.endsWith('/challenge'))return Response.json({ok:true,nonce:'b'.repeat(64),id:'a'.repeat(64),expiresAt:Math.floor(Date.now()/1000)+299});
   if(path.endsWith('/exchange')){
    if(opts.credentials!=='same-origin'||JSON.parse(opts.body).credential!=='fixture.id.signature')throw Error();
    return Response.json({ok:true,accessToken:'access.test.fixture',refreshToken:'refresh'});
   }
   if(path.endsWith('/session')){
    window.calls.push(token);
    if(token==='password')return Response.json({ok:true,role:'OWNER',aal:'aal2',expressEnabled:true});
    return Response.json({ok:true,role:'OWNER',aal:'aal1',authenticationMethod:'google_session',expressEnabled:true});
   }
   if(path.endsWith('/cashier')&&JSON.parse(opts.body).op==='workspace'){
    return Response.json({ok:true,result:{sessionUser:{uid:'fixture',role:'OWNER',branchId:'branch_valayapatty'},branches:[],products:[],sales:[],heldBills:[],overview:{revenue:100,cost:50,held:0,bills:0,refunds:0}}});
   }
   if(path.endsWith('/finance')&&JSON.parse(opts.body).op==='list')return Response.json({ok:true,result:{rows:[]}});
   if(path.endsWith('/cashier')){
    const result=({stock:{stock:[],receipts:[],purchaseFinance:[]},billingMenu:{products:[]},movements:[],
     inventoryImport:{master:[],lots:[],vendors:[],history:[]}})[JSON.parse(opts.body).op];
    if(result)return Response.json({ok:true,result});
   }
   window.unexpected=true;throw Error();
  };
 });
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const button=page.getByRole('button',{name:'Continue with Google'});
 await button.waitFor();
 assert.equal(await page.locator('input').count(),0);
 assert.equal(await page.getByRole('button').count(),1);
 await button.click();
 await page.getByRole('heading',{name:'Owner dashboard'}).waitFor();
 const click=name=>page.getByRole('button',{name,exact:true}).click();
 await click('Inventory');
 await page.getByText('Latest 50 stock movements').waitFor();
 await click('Record purchases');
 await page.getByText(/Confirm within five minutes/).waitFor();
 await click('Finance');
 await click('Reports');
 assert.equal(await page.getByRole('button',{name:/Add entry|Print report|Staff|Reverse|Correct/}).count(),0);
 await click('Owner dashboard');
 await page.evaluate(()=>window.renew());
 await page.waitForFunction(()=>window.calls.includes('renewed'));
 await page.getByRole('button',{name:'Sign out'}).click();
 await button.waitFor();
 assert.equal(await page.getByRole('heading',{name:'Owner dashboard'}).count(),0);
 assert.equal(await page.evaluate(()=>window.disabled&&!window.unexpected),true);
 console.log('Google-only component, password rejection, workspace, renewal and sign-out passed');
}finally{await browser.close();}
