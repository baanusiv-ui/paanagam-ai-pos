import {mountDesktop} from './desktop-sync.mjs';
import express from 'express';
import {resolve} from 'node:path';
import {createCandidateRuntime} from './server.mjs';
import { applyInventoryReleaseHold, inventoryReleaseStatus, mountOwnerPreview } from './inventory-release.mjs';
// Scope the hold to this hosted process. No persistent environment or database changes.
const ownerPreview=process.env.RENDER==='true';
if(ownerPreview) applyInventoryReleaseHold(process.env);
const runtime=await createCandidateRuntime();
const app=express();
app.disable('x-powered-by');
app.use((_req,res,next)=>{
 res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://dmazzhiyljwxwthkzsuv.supabase.co; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});
 next();
});
if(ownerPreview)mountOwnerPreview(app,express);
app.get('/api/candidate/config',(_req,res)=>res.json({ownerPreview,publishableKey:runtime.publishable,googleLoginPreview:process.env.POS_GOOGLE_LOGIN_PREVIEW==='1'}));
app.get('/api/candidate/release',(_req,res)=>res.json({...inventoryReleaseStatus(process.env),ownerPreview}));
app.get('/api/candidate/session',async(req,res)=>{
 try{
  const r=await runtime.authorize({authorization:req.get('authorization'),...runtime.scope});
  if(!r.ok)return res.status(r.status).json({ok:false,ownerEnrollment:r.ownerEnrollment,enroll:r.enroll,pending:r.pending});
  return res.json({ok:true,role:r.role,aal:r.aal,expressEnabled:process.env.POS_EXPRESS_CANDIDATE==='1'});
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
 if(process.env.POS_DESKTOP_ISOLATED_ACCEPTANCE!=='1')mountDesktop(app,runtime,express);
 const {mountPublicIntegrations}=await import('./public-integrations.mjs');
 mountPublicIntegrations(app,runtime.pool,express);
 if(process.env.POS_META_RECEIPTS_ENABLED==='1'&&(!process.env.POS_META_APP_SECRET||!process.env.POS_META_VERIFY_TOKEN))throw Error('POS delivery verification required');
 if(process.env.POS_META_RECEIPTS_ENABLED==='1'&&(process.env.POS_WEB_COMMERCIAL_APPROVED==='1'||(process.env.POS_DESKTOP_COMMERCIAL_APPROVED==='1'&&process.env.POS_DESKTOP_SINGLE_WRITER==='1'))){
  const {dispatchNextReceipt}=await import('../src/services/expressReceipts.ts');
  const poll=async()=>{
   try{await dispatchNextReceipt(runtime.pool,process.env);}
   catch{console.warn('Receipt worker unavailable');}
   finally{setTimeout(poll,15000).unref();}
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
app.use('/api/pos/user-management',(_req,res)=>res.status(403).json({ok:false}));
app.use('/api',(_req,res)=>res.status(404).json({ok:false}));
app.use(express.static(resolve('dist-supabase-candidate'),{index:false,fallthrough:true}));
app.get('/',(_req,res)=>res.redirect('/supabase-candidate.html'));
app.get(['/expenses','/expenses/'],(_req,res)=>res.sendFile(resolve('dist-supabase-candidate/expenses.html')));
const port=Number(process.env.PORT??8080);
if(!Number.isInteger(port)||port<1||port>65535){await runtime.pool.end();throw Error('Invalid port');}
const server=app.listen(port,process.env.RENDER==='true'?'0.0.0.0':'127.0.0.1',()=>console.log('Isolated POS candidate listening'));
for(const sig of ['SIGTERM','SIGINT'])process.once(sig,()=>server.close(async()=>{await runtime.pool.end();process.exit(0);}));
