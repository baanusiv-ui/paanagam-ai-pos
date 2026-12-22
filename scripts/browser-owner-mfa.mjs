import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const {chromium}=createRequire(import.meta.url)(process.env.POS_BROWSER_TOOL_PATH);
// Bundle the actual login entry. Only external boundaries and post-login screens are replaced.
const bundle=await build({
 entryPoints:['src/supabase-candidate.tsx'],bundle:true,write:false,loader:{'.css':'empty'},
 define:{'process.env.NODE_ENV':'"production"'},
 plugins:[{name:'isolated-auth',setup(b){
  const replacements={
   'browser.mjs':'export const createCandidateBrowserClient=(_key,storage)=>{window.selectedStorage=storage===localStorage?"persistent":"tab";return window.fixture}',
   'pwa-register':'export const registerPwa=()=>{}',
   OwnerHome:'export const OwnerHome=()=>"Authorized dashboard"',
   OpeningRegister:'export const OpeningRegister=()=>"Register"'
  };
  b.onResolve({filter:/\/(browser\.mjs|pwa-register|OwnerHome|OpeningRegister)$/},a=>({path:a.path.split('/').pop(),namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:replacements[a.path]}));
 }}]
});
const browser=await chromium.launch({headless:true});
try{
 for(const [mode,expected] of Object.entries({
  all:'Authorized dashboard',totp:'Authorized dashboard',duplicate:'Authorized dashboard',
  expired:'Session expired',missing:'No verified TOTP',api:'Could not load authenticators',
  challenge:'Authenticator verification failed',refresh:'Session refresh failed',
  low:'AAL2 verification incomplete',denied:'Access denied',staff:'Access denied',enroll:'private setup key',
  setup:'Authorized dashboard',invalid:'Authenticator verification failed',revoked:'no longer authorized',
  setupExpired:'Session expired',otherOutlet:'No verified TOTP',setupDenied:'Access denied'
 })){
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('**/*',route=>route.request().url()==='http://127.0.0.1/'?
   route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}):route.abort());
  await page.goto('http://127.0.0.1/');
  await page.evaluate(mode=>{
   const calls=window.calls=[];
   const eligible=['setup','invalid','revoked','setupExpired','setupDenied'].includes(mode);
   const factor={id:'existing',factor_type:'totp',status:'verified'};
   const unrelated=[{...factor,id:'phone',factor_type:'phone'},{...factor,id:'pending',status:'unverified'}];
   const failure={error:new Error('PRIVATE_FIXTURE_ERROR')};
   let listener;
   const session={access_token:'initial'};
   window.fixture={auth:{
    onAuthStateChange(fn){listener=fn;return {data:{subscription:{unsubscribe(){}}}};},
    async getSession(){calls.push('session');return {data:{session:['expired','setupExpired'].includes(mode)&&calls.includes('initial')?null:session}};},
    async refreshSession(){calls.push('refresh');return mode==='refresh'?failure:{data:{session:{access_token:'fresh'}}};},
    mfa:{
     async listFactors(){
      calls.push('list');
      if(mode==='api')throw failure.error;
      if(mode==='totp')return {data:{totp:[factor]}};
      if(eligible||['missing','otherOutlet','enroll'].includes(mode))return {data:{totp:[],all:unrelated}};
      return {data:{all:[...unrelated,factor],...(mode==='duplicate'?{totp:[factor]}:{})}};
     },
     async enroll(input){
      calls.push(input.factorType==='totp'&&input.friendlyName?'enroll':'unexpected');
      return {data:{id:'new',totp:{secret:'fixture',qr_code:'data:image/svg+xml;utf-8,<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'}}};
     },
     async challengeAndVerify({factorId,code}){
      calls.push(factorId,code==='123456'?'code':'bad');
      if(mode==='challenge'||mode==='invalid')return failure;
      listener('MFA_CHALLENGE_VERIFIED',session);
      return {data:{access_token:'unrefreshed'}};
     },
     async getAuthenticatorAssuranceLevel(t){calls.push('aal:'+t);return {data:{currentLevel:mode==='low'?'aal1':'aal2'}};}
    }
   }};
   window.fetch=async(url,options)=>{
    if(url==='/api/candidate/config')return Response.json({ownerPreview:mode!=='enroll'});
    if(url!=='/api/candidate/session')throw Error('Unexpected route');
    const token=options.headers.Authorization.split(' ')[1];
    calls.push(token);
    if(token==='initial'&&eligible){
     const permitted=mode!=='revoked'||calls.filter(c=>c==='initial').length===1;
     return Response.json({ok:false,ownerEnrollment:permitted},{status:403});
    }
    if(token!=='fresh'||mode==='denied'||mode==='setupDenied')return Response.json({ok:false,enroll:mode==='enroll'},{status:403});
    return Response.json({ok:true,role:mode==='staff'?'CASHIER':'OWNER',aal:'aal2',expressEnabled:true});
   };
  },mode);

  // Opt in for a verified-owner scenario and for a non-owner deployment.
  // Owner preview alone may use the chosen persistent storage backend.
  if(['totp','enroll'].includes(mode))await page.evaluate(()=>localStorage.setItem('paanagam-pos-private-browser-v1','yes'));
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.waitForFunction(()=>window.selectedStorage);
  assert.equal(await page.evaluate(()=>window.selectedStorage),mode==='totp'?'persistent':'tab');
  await page.waitForFunction(()=>window.calls.includes('initial'));
  if(mode!=='enroll')await page.getByText(/Restricted owner preview/).waitFor();
  const setup=['setup','invalid','revoked','setupExpired','setupDenied'].includes(mode);
  if(mode==='otherOutlet')assert.equal(await page.getByText('Set up authenticator').count(),0);
  await page.getByRole('button',{name:setup?'Set up authenticator':mode==='enroll'?/Set up or verify/:/Verify existing/}).click();
  const enrolled=['setup','invalid','setupDenied'].includes(mode);
  if(enrolled){
   await page.getByText('fixture',{exact:true}).waitFor();
   await page.getByRole('img',{name:/Scan this QR/}).waitFor();
   await page.waitForFunction(()=>document.querySelector('.auth img')?.naturalWidth>0);
   assert.equal(await page.getByText('Authorized dashboard').count(),0);
  }
  if(!['expired','missing','api','enroll','setupExpired','revoked','otherOutlet'].includes(mode)){
   await page.getByLabel('Six-digit authenticator code').fill(mode==='invalid'?'000000':'123456');
   await page.getByRole('button',{name:'Verify MFA'}).click();
  }
  await page.getByText(expected,{exact:false}).waitFor();
  const calls=await page.evaluate(()=>window.calls);
  const expired=['expired','setupExpired'].includes(mode);
  assert.deepEqual(calls.slice(calls.indexOf('initial')+1,expired?undefined:calls.indexOf('list')+1),expired?['session']:['session','list']);
  if(mode==='invalid')assert.ok(calls.includes('bad')&&!calls.includes('refresh'));
  if(enrolled)assert.equal(calls.filter(x=>x==='initial').length,2);
  assert.equal(calls.includes('enroll'),enrolled||mode==='enroll');
  assert.equal(calls.includes('list'),!expired);
  assert.equal(calls.includes('fresh'),['all','totp','duplicate','denied','staff','setup','setupDenied'].includes(mode));
  if(calls.includes('fresh'))assert.deepEqual(calls.slice(-5),[enrolled?'new':'existing','code','refresh','aal:fresh','fresh']);
  assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE_FIXTURE_ERROR|Controlled trials/);
  await page.close();
  console.log('CandidateAuth passed',mode);
 }
}finally{await browser.close();}
