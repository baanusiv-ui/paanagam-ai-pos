import {mountGoogleOwnerHttp,candidateCsp} from './google-owner-http.mjs';
import {applyPosCors,isPreviewOwnerOrigin,isPreviewReadOnlyAllowed} from './cors.mjs';
import {mountDesktop} from './desktop-sync.mjs';
import express from 'express';
import {resolve} from 'node:path';
import {createCandidateRuntime} from './server.mjs';
import { cashOperation,cashReleaseRequested,applyInventoryReleaseHold, inventoryReleaseStatus, mountOwnerPreview } from './inventory-release.mjs';
// Scope the hold to this hosted process. No persistent environment or database changes.
const ownerPreview=process.env.RENDER==='true';
const cashRequest=cashReleaseRequested(process.env);
if(ownerPreview) applyInventoryReleaseHold(process.env);
const runtime=await createCandidateRuntime();
const googleOnly=Boolean(runtime.googleHttp);
if(cashRequest&&googleOnly){
 const {cashPreflight}=await import('../src/services/cashPreflight.ts');
 try{
  if(await cashPreflight(runtime.pool)){
   runtime.cashRelease=true;
   process.env.POS_WEB_COMMERCIAL_APPROVED='1';
  }else console.warn('Cash preflight incomplete');
 }catch{console.warn('Cash preflight unavailable')}
}
const contentSecurityPolicy=candidateCsp(googleOnly);
const app=express();
app.disable('x-powered-by');
app.use((_req,res,next)=>{
 res.set({'Cache-Control':'no-store','Referrer-Policy':googleOnly?'strict-origin':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':contentSecurityPolicy});
 next();
});
app.use('/api/candidate',applyPosCors);
// Restrict AI Studio preview origins to strictly read-only owner access (no billing/posting).
// Never pre-parse bodies for production origins or google-owner routes (they enforce their own limits).
app.use('/api/candidate',(req,res,next)=>{
 if(!isPreviewOwnerOrigin(req.get('origin')))return next();
 if(req.method==='OPTIONS'||req.method==='GET'||req.path==='/google-owner/challenge'||req.path==='/google-owner/exchange'){
  return isPreviewReadOnlyAllowed(req.method,req.path,undefined)?next():res.status(403).json({ok:false,code:'PREVIEW_READ_ONLY'});
 }
 return express.json({limit:'64kb'})(req,res,err=>{
  if(err)return res.status(400).json({ok:false});
  if(isPreviewReadOnlyAllowed(req.method,req.path,req.body))return next();
  return res.status(403).json({ok:false,code:'PREVIEW_READ_ONLY'});
 });
});
if(googleOnly){
 if(process.env.POS_ANDROID_ENTRY==='1'){
  const {mountMobile}=await import('./mobile-entry.mjs');
  mountMobile(app,express,runtime);
 }
 const {mountCashierPhone}=await import('./cashier-phone.mjs');
 mountCashierPhone(app,express,runtime);
 mountGoogleOwnerHttp(app,express,runtime.googleHttp);
 const {mountOwnerAdmin}=await import('./owner-admin.mjs');
 mountOwnerAdmin(app,runtime,express);
 app.use('/api/candidate/cashier',express.json({limit:'64kb'}),(req,res,next)=>{
  if(req.method!=='POST'||!(runtime.cashRelease&&cashOperation(req.body?.op))&&!['workspace','ownerReview','billingMenu','stock','movements','inventoryImport'].includes(req.body?.op))return res.status(403).json({ok:false});
  next();
 });
 app.use('/api/candidate/finance',express.json({limit:'4kb'}),(req,res,next)=>req.method==='POST'&&req.body?.op==='list'?next():res.status(403).json({ok:false}));
}
// Signed receipt status routes are transport ingress, not owner administration.
// Mount them before the hosted preview's broad POST denial; signatures, exact sender,
// minimized status-only records and POS correlation remain mandatory.
if(process.env.POS_EXPRESS_CANDIDATE==='1'){
 const {mountPublicIntegrations}=await import('./public-integrations.mjs');
 mountPublicIntegrations(app,runtime.pool,express);
}
if(ownerPreview)mountOwnerPreview(app,express,runtime.cashRelease===true);
app.get('/api/candidate/config',(_req,res)=>res.json({
 ownerPreview,
 publishableKey:runtime.publishable,
 googleOwnerClientId:runtime.clientId,
 googleLoginPreview:!googleOnly&&process.env.POS_GOOGLE_LOGIN_PREVIEW==='1',
 previewAuthEnabled:process.env.POS_AISTUDIO_PREVIEW_AUTH_ENABLED==='1',
 capabilities:{
  googleOnly,
  cashRelease:runtime.cashRelease===true,
  purchaseAmendmentEnabled:process.env.POS_PURCHASE_AMENDMENT_APPROVED==='1',
  websiteMenuSyncEnabled:typeof process.env.POS_MENU_SYNC_TOKEN==='string'&&process.env.POS_MENU_SYNC_TOKEN.length>=32,
  metaReceiptsEnabled:process.env.POS_META_RECEIPTS_ENABLED==='1',
  pbosExchangeEnabled:process.env.POS_PBOS_EXCHANGE_REHEARSAL==='1',
 },
}));
app.get('/api/candidate/release',(_req,res)=>res.json({...inventoryReleaseStatus(process.env),ownerPreview}));
app.get('/api/candidate/session',async(req,res)=>{
 try{
  const r=await runtime.authorize({authorization:req.get('authorization'),...runtime.scope});
  if(!r.ok)return res.status(r.status).json({ok:false,ownerEnrollment:r.ownerEnrollment,enroll:r.enroll,pending:r.pending});
  const previewReadOnly=isPreviewOwnerOrigin(req.get('origin'));
  return res.json({
   ok:true,
   cashRelease:previewReadOnly?false:runtime.cashRelease===true,
   ownerTools:googleOnly,
   adminReady:runtime.adminReady===true,
   previewReadOnly,
   role:r.role,
   aal:r.aal,
   authenticationMethod:r.authenticationMethod,
   expressEnabled:process.env.POS_EXPRESS_CANDIDATE==='1',
  });
 }catch{return res.status(503).json({ok:false});}
});
const {mountFinance}=await import('./finance.mjs');
mountFinance(app,runtime,express);
if(process.env.POS_EXPRESS_CANDIDATE==='1'){
 if(!ownerPreview&&process.env.POS_META_RECEIPTS_ENABLED==='1'){
  // A single non-blocking, read-only probe per process. Never log provider responses.
  void import('../src/services/expressReceipts.ts').then(m=>m.receiptReadiness(process.env))
   .then(status=>console.info('POS WhatsApp readiness',JSON.stringify(status)))
   .catch(()=>console.warn('POS WhatsApp readiness unavailable'));
 }
 const {mountCashier}=await import('./cashier.mjs');
 mountCashier(app,runtime,express,Date.now,true);
 if(!googleOnly&&process.env.POS_DESKTOP_ISOLATED_ACCEPTANCE!=='1')mountDesktop(app,runtime,express);
 if(process.env.POS_META_RECEIPTS_ENABLED==='1'&&!(process.env.POS_META_APP_SECRET?.trim()&&process.env.POS_META_VERIFY_TOKEN?.trim())&&!/^[a-f0-9]{64}$/i.test(process.env.POS_WHATSAPP_RELAY_KEY_HEX??''))throw Error('POS delivery verification required');
 if(process.env.POS_META_RECEIPTS_ENABLED==='1'&&(process.env.POS_WEB_COMMERCIAL_APPROVED==='1'||(process.env.POS_DESKTOP_COMMERCIAL_APPROVED==='1'&&process.env.POS_DESKTOP_SINGLE_WRITER==='1'))){
  const {dispatchNextReceipt}=await import('../src/services/expressReceipts.ts');
  const poll=async()=>{
   try{await dispatchNextReceipt(runtime.pool,process.env);}
   catch{console.warn('Receipt worker unavailable');}
   finally{setTimeout(poll,15000).unref();}
  };
  void poll();
 }
 // Independent operational alerts; never alter the cashier release or receipt switches.
 if(googleOnly&&process.env.POS_INVENTORY_ALERTS_ENABLED==='1'){
  const {dispatchInventoryAlert}=await import('../src/services/posInventoryAlerts.ts');
  let previous='';
  const poll=async()=>{
   try{
    const state=await dispatchInventoryAlert(runtime.pool,process.env);
    if(state!==previous){console.info('POS inventory alerts',state);previous=state;}
   }catch{if(previous!=='UNAVAILABLE')console.warn('POS inventory alerts unavailable');previous='UNAVAILABLE';}
   finally{setTimeout(poll,300000).unref();}
  };
  void poll();
 }
 if(process.env.POS_PBOS_EXCHANGE_REHEARSAL==='1'){
  const {createPosExchangeTick}=await import('../src/services/pos-exchange-tick.ts');
  const tick=createPosExchangeTick({pool:runtime.pool});
  const poll=()=>tick().then(r=>{if(r.state==='reconciliation_required')console.warn('Candidate reconciliation required');}).catch(()=>console.warn('Candidate sync unavailable'));
  void poll();
  setInterval(poll,60000).unref();
 }
}
// Auth administration is isolated from this runtime.
app.use('/api/pos/user-management',(_req,res)=>res.status(403).json({ok:false,code:'FORBIDDEN'}));
app.use('/api',(_req,res)=>res.status(404).json({ok:false,code:'NOT_FOUND'}));
// Ensure /api/* errors always return structured JSON, never Express HTML error pages.
app.use('/api',(err,_req,res,_next)=>{
 if(err?.type==='entity.parse.failed'||err instanceof SyntaxError){
  return res.status(400).json({ok:false,code:'INVALID_JSON'});
 }
 if(err?.type==='entity.too.large'){
  return res.status(413).json({ok:false,code:'PAYLOAD_TOO_LARGE'});
 }
 return res.status(500).json({ok:false,code:'INTERNAL_ERROR'});
});
app.use(express.static(resolve('dist-supabase-candidate'),{index:false,fallthrough:true}));
app.get('/',(_req,res)=>res.redirect('/supabase-candidate.html'));
app.get(['/expenses','/expenses/'],(_req,res)=>res.sendFile(resolve('dist-supabase-candidate/expenses.html')));
const port=Number(process.env.PORT??8080);
if(!Number.isInteger(port)||port<1||port>65535){await runtime.pool.end();throw Error('Invalid port');}
const server=app.listen(port,process.env.RENDER==='true'?'0.0.0.0':'127.0.0.1',()=>console.log('Isolated POS candidate listening'));
for(const sig of ['SIGTERM','SIGINT'])process.once(sig,()=>server.close(async()=>{await runtime.pool.end();process.exit(0);}));
