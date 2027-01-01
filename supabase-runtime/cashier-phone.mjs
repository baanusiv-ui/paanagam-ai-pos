import {verifyCafe,verifyHint} from './cashier-wifi.mjs';
import {randomBytes,createPublicKey,verify,createHash} from 'node:crypto';
import {OAuth2Client} from 'google-auth-library';
const origin='https://pos.96degree.co.in';
const path='/cashier-phone';
const random=()=>randomBytes(32).toString('base64url');
export function verifyPhone(b,nonce){
 if(typeof b.key!=='string'||!/^[a-zA-Z0-9_-]{122}$/.test(b.key)||typeof b.signature!=='string'||b.signature.length>110)return false;
 const pub=createPublicKey({key:Buffer.from(b.key,'base64url'),type:'spki',format:'der'});
 if(pub.asymmetricKeyDetails?.namedCurve!=='prime256v1'||pub.export({type:'spki',format:'der'}).toString('base64url')!==b.key)return false;
 const raw=b.location;
 if(typeof raw!=='string'||raw.length>100)return false;
 const nums=raw.split(',').map(Number);
 if(nums.length!==3||!nums.every(Number.isFinite))return false;
 const [lat,lon,accuracy]=nums;
 const metres=Math.hypot((lat-11.1246168)*111320,(lon-78.2321723)*109300);
 if(b.action!==undefined&&(typeof b.action!=='string'||!b.action.length||b.action.length>5500))return false;
 const message=b.action===undefined?'cashier-phone-v1:'+nonce+':'+raw:'cashier-bill-v1:'+nonce+':'+raw+':'+b.action;
 return accuracy>0&&accuracy<=20&&metres+accuracy<=50&&verify('sha256',Buffer.from(message),pub,Buffer.from(b.signature,'base64url'));
}
export function mountCashierPhone(app,express,runtime){
 const pending=new Map(),google=new OAuth2Client(runtime.clientId);
 const json=express.json({limit:'8kb',inflate:false});
 const fail=res=>res.status(403).json({ok:false});
 const get=id=>{const v=pending.get(id);return v?.until>Date.now()?v:null};
 app.get(path+'/challenge',(req,res)=>{
  for(const [k,v] of pending)if(v.until<=Date.now())pending.delete(k);
  if(pending.size>=256)return res.sendStatus(429);
  const nonce=random();pending.set(nonce,{until:Date.now()+30000,phase:1});
  res.json({nonce});
 });
 app.post(path+'/prove',json,async(req,res)=>{
  try{
   const b=req.body,n=b.nonce;
   if(get(n)?.phase!==1)return fail(res);
   pending.delete(n);
   const hint=b.action!==undefined&&JSON.parse(b.action)?.op==='gpayHint';
   if(!(hint?verifyHint(b,n):b.wifiKey===undefined?verifyPhone(b,n):verifyCafe(b,n)))return fail(res);
   if(b.action!==undefined){
    const {mobileBilling}=await import('./mobile-billing.mjs');
    return res.json(await mobileBilling(runtime,b.key,b.action));
   }
   const ticket=random();
   pending.set(ticket,{phase:2,key:b.key,until:Date.now()+120000});
   res.json({ticket});
  }catch{return fail(res)}
 });
 app.get(path,(req,res)=>res.type('html').send('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Paanagam Billing</title><main style="font:18px system-ui;margin:12% auto;padding:20px;max-width:420px;color:#532911"><h2>Paanagam Café</h2><p id="note">Only continue if you just scanned your fingerprint in Paanagam Billing on this phone. Use your cashier Google account.</p><div id="login"></div></main><script src="https://accounts.google.com/gsi/client"></script><script src="/cashier-phone/login.js"></script>'));
 app.get(path+'/login.js',(req,res)=>res.type('js').send(`
 const ticket=location.hash.slice(1);
 history.replaceState(null,'',location.pathname);
 const note=document.getElementById('note'),login=document.getElementById('login');
 if(!/^[a-zA-Z0-9_-]{43}$/.test(ticket)||!window.google)note.textContent='Restart pairing from the billing app.';
 else{
 google.accounts.id.initialize({client_id:${JSON.stringify(runtime.clientId)},nonce:ticket,callback:async ({credential})=>{
 login.hidden=true;note.textContent='Checking your account…';
 try{
 const r=await fetch('/cashier-phone/finish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket,credential})});
 const v=await r.json();if(!v.ok)throw Error();
 note.textContent='Phone request saved. Show this phone ID to the owner for approval. Billing remains locked. ID '+v.id;
 }catch{note.textContent='Pairing failed. Check your cashier email and try again from the app. A previously paired phone cannot be replaced here.'}
 }});
 google.accounts.id.renderButton(login,{type:'standard',size:'large'});
 }`));
 app.post(path+'/finish',json,async(req,res)=>{
  try{
   if(req.get('origin')!==origin)return fail(res);
   const {ticket,credential}=req.body,v=get(ticket);
   if(v?.phase!==2)return fail(res);
   pending.delete(ticket);
   const c=(await google.verifyIdToken({idToken:credential,audience:runtime.clientId})).getPayload();
   if(c.nonce!==ticket||c.email_verified!==true||!c.email||!c.sub||c.aud!==runtime.clientId||!Number.isFinite(c.iat)||Math.abs(Date.now()/1000-c.iat)>180)return fail(res);
   if(!await runtime.requestPhone({email:c.email.toLowerCase(),subject:c.sub,key:v.key}))return fail(res);
   res.json({ok:true,id:createHash('sha256').update(Buffer.from(v.key,'base64url')).digest('base64url').slice(0,12)});
  }catch{return fail(res)}
 });
}