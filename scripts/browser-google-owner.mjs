import {createGoogleOwnerHttp,ownerOrigins,candidateCsp} from '../supabase-runtime/google-owner-http.mjs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

// Run the real hosted workspace and finance handlers. Only external identity
// verification and database responses are synthetic.
import 'tsx/esm';
import express from 'express';
import {createHmac} from 'node:crypto';
import {createGoogleOwnerStore} from '../supabase-runtime/google-owner-store.mjs';
import {createGoogleOwnerAuthorization} from '../supabase-runtime/google-owner-authorization.mjs';
import {applyInventoryReleaseHold,mountOwnerPreview} from '../supabase-runtime/inventory-release.mjs';
const {mountCashier}=await import('../supabase-runtime/cashier.mjs');
const {mountFinance}=await import('../supabase-runtime/finance.mjs');
const {reconcileInventoryBaseline}=await import('../src/services/posInventoryBaseline.ts');
const key='b'.repeat(64),uid='11111111-1111-4111-8111-111111111111',sid='22222222-2222-4222-8222-222222222222';
Object.assign(process.env,{RENDER:'true',POS_OWNER_AUTH_POLICY:'google_only',PAANAGAM_SUPABASE_CANDIDATE:'1',
 POS_EXPRESS_CANDIDATE:'1',POS_OWNER_BROKER_KEY_HEX:key});
applyInventoryReleaseHold(process.env);
const outletId='branch_valayapatty',scope={organizationId:'paanagam',outletId};
const verifyClaims=async token=>['access.test.fixture','renewed.test.fixture'].includes(token)?{data:{claims:{
 iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',role:'authenticated',aud:'authenticated',is_anonymous:false,
 aal:'aal1',exp:Math.floor(Date.now()/1000)+3600,sub:uid,session_id:sid}}}:{error:true};
const sign=parts=>createHmac('sha256',Buffer.from(key,'hex')).update(parts.join(':')).digest('hex');
const procurement={revision:7,suppliers:[],purchaseOrders:[]};
const query=async(sql,args)=>{
 if(sql.startsWith('select collection_path,document_id,body')){
  assert.deepEqual(args,['paanagam',outletId,uid]);
  return {rows:[{collection_path:'posProcurement',body:procurement},
   {collection_path:'branches',body:{active:true}},
   {collection_path:'posInventory',body:{state:'RECONCILED_READ_ONLY'}}]};
 }
 if(sql.includes('pos.append_purchase_v1')){
  const body=JSON.parse(args[2]);
  assert.equal(body.op,'supplier');
  assert.equal(body.revision,procurement.revision);
  assert.equal(args[3],sign(['purchase-v1','pos','paanagam',outletId,uid,args[1],args[2]]));
  procurement.suppliers.push(body.item);
  procurement.revision++;
  return {rows:[]};
 }
 if(sql.includes('pos_google.verify_google_owner_v1')){
  assert.deepEqual(args.slice(0,2),[uid,sid]);
  assert.equal(args[3].toString('hex'),sign(['google-lookup-v1','pos',uid,sid,args[2]]));
  return {rows:[{role:'OWNER'}]};
 }
 assert.match(sql,/pos\.finance_command_v1/);
 assert.equal(args[2],JSON.stringify({op:'list'}));
 assert.equal(args[3],sign(['finance-v1','pos','paanagam',outletId,uid,args[1],args[2]]));
 return {rows:[{result:{rows:[]}}]};
};
const {lookup}=createGoogleOwnerStore({key,verifyClaims,query});
const authorize=createGoogleOwnerAuthorization({mode:'google_only',requiredOwner:async()=>null,verifyClaims,lookup});
const pool={async connect(){return {release(){},async query(sql,args){
 if(['BEGIN ISOLATION LEVEL SERIALIZABLE READ ONLY','COMMIT','ROLLBACK'].includes(sql))return {rows:[]};
 assert.match(sql,/^select .* from pos\.checkout_candidate_documents /);
 assert.deepEqual(args.slice(0,2),['paanagam',outletId]);
 const body=({posProcurement:procurement,branches:{active:true},users:{uid,branchId:outletId,active:false,role:'CASHIER'},
  posInventory:{...reconcileInventoryBaseline(outletId,[],[]),branchId:outletId,state:'RECONCILED_READ_ONLY',
   legacyWritesFrozen:true,sourceRevision:'fixture',preparedBy:'one',verifiedBy:'two'}})[args[2]];
 return {rows:body?[{body}]:[]};
}}}};
const app=express(),runtime={authorize,query,pool,scope,googleHttp:true};
const {mountOwnerAdmin}=await import('../supabase-runtime/owner-admin.mjs');
mountOwnerAdmin(app,runtime,express);
mountOwnerPreview(app,express);
mountCashier(app,runtime,express,Date.now,true);
mountFinance(app,runtime,express);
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
const server=app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
try{
 for(const origin of ownerOrigins){
 const page=await browser.newPage();
 const completed=new Set(),failures=[];
 let cookieProof,attempts=0;
 const handle=createGoogleOwnerHttp({mode:'google_only',origin:ownerOrigins[0],now:()=>Math.floor(Date.now()/1000)+2,
  createChallenge:(app,secret,t)=>({secret,id:'a'.repeat(64),nonce:'b'.repeat(64),issuedAt:t,expiresAt:t+300}),
  publicChallenge:c=>c,store:{budget:async()=>true,issue:async c=>{cookieProof=c.secret;}},
  exchange:async input=>input.browserSecret===cookieProof&&input.credential==='fixture.id.signature'
   ?{ok:true,accessToken:'access.test.fixture',refreshToken:'refresh'}:{ok:false}});

 page.setDefaultTimeout(8000);
 await page.route('**/*',async route=>{
  const url=route.request().url();
  if(url===origin+'/api/candidate/session'){
   const access=await authorize({...scope,authorization:await route.request().headerValue('authorization')});
   const {ok,role,aal,authenticationMethod}=access;
   return route.fulfill({status:ok?200:403,json:{ok,role,aal,authenticationMethod,ownerTools:origin===ownerOrigins[0],expressEnabled:true}});
  }
  if([origin+'/api/candidate/cashier',origin+'/api/candidate/finance',origin+'/api/candidate/owner-admin'].includes(url)){
   const req=route.request(),op=req.postDataJSON().op;
   const result=await fetch('http://127.0.0.1:'+server.address().port+new URL(url).pathname,{
    method:'POST',headers:{authorization:await req.headerValue('authorization'),'content-type':'application/json'},body:req.postData()});
   const json=await result.json();
   if(result.ok&&json.ok&&!json.result?.error)completed.add(op);
   else failures.push([op,result.status,json.code]);
   return route.fulfill({status:result.status,json});
  }
  if(url.startsWith(origin+'/api/candidate/google-owner/')){
   const req=route.request(),headers=await req.allHeaders(),operation=url.split('/').pop();
   // Chromium adds Fetch Metadata after Playwright interception. Model only
   // verified same-origin fetches here. Negative cases run against the handler.
   assert.equal(new URL(req.frame().url()).origin,origin);
   assert.equal(headers.origin,origin);
   headers['sec-fetch-site']??='same-origin';
   const response=await handle({operation,method:req.method(),headers,body:req.postDataJSON()});
   if(response.status!==200)console.log('Fixture response',operation,response.status,response.body.code);
   const out={...response.headers};
   // First challenge deliberately loses its cookie. The next attempt must recover.
   if(operation==='challenge'&&++attempts===1)delete out['Set-Cookie'];
   return route.fulfill({status:response.status,headers:out,json:response.body});
  }
  if(url===origin+'/entry.js')return route.fulfill({contentType:'application/javascript',body:bundle.outputFiles[0].text});
  if(url===origin+'/')return route.fulfill({headers:{'Content-Security-Policy':candidateCsp(true)},contentType:'text/html',body:'<div id="root"></div>'});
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
 await page.goto(origin+'/');
 await page.evaluate(()=>{
  localStorage.setItem('paanagam-pos-private-browser-v1','yes');
  let token='password',listener;
  window.calls=[];
  window.renew=()=>{token='renewed.test.fixture';listener('TOKEN_REFRESHED')};
  window.fixture={auth:{
   onAuthStateChange(fn){listener=fn;return {data:{subscription:{unsubscribe(){}}}}},
   async getSession(){return {data:{session:token?{access_token:token}:null}}},
   async setSession(s){token=s.access_token;return {data:{session:s}}},
   async signOut({scope}){if(scope!=='local')throw Error();token=null;listener('SIGNED_OUT');return {}}
  }};
  const network=window.fetch.bind(window);
  window.fetch=async(path,opts)=>{
   window.calls.push(path);
   if(path==='/api/candidate/config')return Response.json({ownerPreview:true,googleOwnerClientId:'fixture'});
   if(path.startsWith('/api/candidate/google-owner/'))return network(path,opts);
   if(path.endsWith('/session')){
    window.calls.push(token);
    if(token==='password')return Response.json({ok:true,role:'OWNER',aal:'aal2',expressEnabled:true});
    return network(path,opts);
   }
   if(path.endsWith('/cashier')||path.endsWith('/finance')||path.endsWith('/owner-admin'))return network(path,opts);
   window.unexpected=true;throw Error();
  };
 });
 await page.addScriptTag({url:origin+'/entry.js'});
 const button=page.getByRole('button',{name:'Continue with Google'});
 await button.waitFor();
 await page.waitForFunction(()=>document.getElementById('pos-owner-mode-notice')?.textContent==='Owner preview · Read only · No billing or posting');
 assert.equal(await page.locator('#pos-owner-mode-notice').count(),1);
 assert.ok((await page.title()).startsWith('Owner preview ·'));
 assert.equal(await page.locator('input').count(),0);
 assert.equal(await page.getByRole('button').count(),1);
 await button.click();
 await page.getByText(/COOKIE_MISSING/).waitFor();
 await page.getByRole('button',{name:'Retry'}).click();
 await button.waitFor();
 const cookies=await page.context().cookies(origin);
 assert.ok(cookies.some(c=>c.name==='__Host-pos-google-owner'&&c.httpOnly&&c.secure&&c.sameSite==='Strict'&&c.domain===new URL(origin).hostname));
 await button.click();
 await page.getByRole('heading',{name:'Owner dashboard'}).waitFor();
 const expectedMode=origin===ownerOrigins[0]?'Owner administration · Commercial billing disabled':'Owner preview · Read only · No billing or posting';
 await page.waitForFunction(expected=>document.getElementById('pos-owner-mode-notice')?.textContent===expected,expectedMode);
 assert.equal(await page.locator('#pos-owner-mode-notice').count(),1);
 assert.ok((await page.title()).startsWith(origin===ownerOrigins[0]?'Owner administration ·':'Owner preview ·'));
 assert.equal((await page.context().cookies(origin)).length,0);
 const click=name=>page.getByRole('button',{name,exact:true}).click();
 const openGroup=async(group,sub)=>{
  const nav=page.getByRole('navigation',{name:'Owner modules'});
  const groupBtn=nav.getByRole('button',{name:group,exact:true});
  const expanded=await groupBtn.getAttribute('aria-expanded');
  if(expanded==='false')await groupBtn.click();
  if(sub)await nav.getByRole('button',{name:sub,exact:true}).click();
 };
 const navGroups=await page.getByRole('navigation',{name:'Owner modules'}).locator('.nav-group').count();
 assert.equal(navGroups,8,'Expected exactly 8 canonical navigation groups in Supabase dashboard');
 assert.equal(await page.getByText(/verify authenticator/i).count(),0);
 if(origin===ownerOrigins[0]){
  await openGroup('Purchases','Suppliers');
  await page.getByRole('navigation',{name:'Breadcrumb'}).getByText('Purchases').waitFor();
  await page.getByLabel('Supplier name').fill('Synthetic supplier');
  await click('Add supplier');
  await page.getByText('Supplier saved.').waitFor();
  await page.getByText('Synthetic supplier',{exact:true}).waitFor();
  assert.equal(procurement.revision,8);
  await openGroup('Menu & Recipes','Menu');
  await page.getByText('Approved opening catalogue required.').waitFor();
  await click('Back');
 }
 await openGroup('Inventory','Stock');
 await page.getByText('Latest 50 stock movements').waitFor();
 await openGroup('Purchases','Record purchases');
 // Ordinary verified Google owner sessions use the single-save purchase workflow.
 await page.getByText(/Enter or upload purchases, then Save purchase/).waitFor();
 await page.getByText(/Use a valid Google owner session/).waitFor();
 await openGroup('Finance','Accounts');
 await click('Reports');
 if(origin===ownerOrigins[0])await page.getByRole('button',{name:'Add entry',exact:true}).first().waitFor();
 else assert.equal(await page.getByRole('button',{name:/Add entry|Print report|Staff|Reverse|Correct/}).count(),0);
 await page.waitForLoadState('networkidle');
 for(const op of ['workspace','stock','movements','billingMenu','inventoryImport','list'])assert.ok(completed.has(op),op);
 await click('Owner dashboard');
 await page.evaluate(()=>window.renew());
 await page.waitForFunction(()=>window.calls.includes('renewed.test.fixture'));
 await page.getByRole('button',{name:'Sign out'}).click();
 await button.waitFor();
 await page.waitForFunction(()=>document.getElementById('pos-owner-mode-notice')?.textContent==='Owner preview · Read only · No billing or posting');
 assert.equal(await page.locator('#pos-owner-mode-notice').count(),1);
 assert.ok((await page.title()).startsWith('Owner preview ·'));
 assert.equal(await page.getByRole('heading',{name:'Owner dashboard'}).count(),0);
 assert.equal(await page.evaluate(()=>window.disabled&&!window.unexpected),true);
 await page.evaluate(()=>{Object.defineProperty(window,'sessionStorage',{get(){throw Error('private failure');}});});
 await page.addScriptTag({url:origin+'/entry.js'});
 await page.getByText(/SESSION_STORAGE/).waitFor();
 assert.equal(await page.getByText(/private failure/).count(),0);
 assert.deepEqual(failures,[]);
 await page.close();
 }
 console.log('Both origins, cookie recovery, Google-only component, password rejection, workspace, renewal and sign-out passed');
}finally{server.close();await browser.close();}
