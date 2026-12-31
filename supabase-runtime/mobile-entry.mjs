import {mountDevice} from './device-entry.mjs';
import {ownerOrigins} from './google-owner-http.mjs';
import {randomBytes,randomInt,createHash} from 'node:crypto';
import {googleSession} from './google-owner-authorization.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const hex=/^[a-f0-9]{64}$/;
export function permitted(path,b){
 if(path==='/api/candidate/cashier'&&b?.op==='inventoryImport'){
  const d=b.input?.draft;
  return b.input==null||!!(Array.isArray(d?.ingredients)&&!d.ingredients.length&&Array.isArray(d?.purchases)&&d.purchases.length);
 }
 const f=b?.input;
 return path==='/api/candidate/owner-admin'&&b?.op==='finance'&&f?.op==='create'&&
 ['DAILY','OWNER_CAPITAL','ADDITIONAL_CAPITAL'].includes(f.input?.entryType)&&f.input.confirmDuplicate===false;
}
export function mountMobile(app,express,runtime){
 const enroll=mountDevice(app,express,runtime,permitted);
 const waiting=new Map(),active=new Map();
 const prefix='/api/candidate/mobile/';
 const json=express.json({limit:'64kb',inflate:false});
 const fail=res=>res.status(403).json({ok:false,code:'PAIR_REQUIRED'});
 function clean(){
  for(const m of [waiting,active])for(const [k,v] of m)if(v.until<=Date.now())m.delete(k);
 }
 const timer=setInterval(clean,30000);timer.unref();
 app.get(prefix+'ready',(_req,res)=>res.json({ok:true,androidEntry:1}));
 app.post(prefix+'approve',json,async(req,res)=>{
  const challenge=req.body?.challenge;
  if(!ownerOrigins.includes(req.get('origin'))||req.get('sec-fetch-site')!=='same-origin'||typeof challenge!=='string'||!hex.test(challenge))return fail(res);
  try{
   const authorization=req.get('authorization');
   const a=await runtime.authorize({...runtime.scope,authorization});
   if(!a.ok||a.role!=='OWNER'||!googleSession(a))return fail(res);
   clean();
   if(waiting.size>=50||active.size>=100)return fail(res);
   const code=String(randomInt(10000000,100000000));
   waiting.set(challenge,{code,authorization,biometric:req.body.biometric===true,until:Date.now()+90000});
   res.json({ok:true,code});
  }catch{return fail(res)}
 });
 app.post(prefix+'redeem',json,async(req,res)=>{
  const {verifier,code}=req.body||{};
  if(req.get('origin')||typeof verifier!=='string'||!hex.test(verifier))return fail(res);
  const pub=req.body.publicKey;
  if(pub!==undefined&&(typeof pub!=='string'||pub.length!==124))return fail(res);
  const k=hash(pub?verifier+':'+pub:verifier),pending=waiting.get(k);
  waiting.delete(k);
  if(!pending||pending.until<=Date.now()||pending.code!==code)return fail(res);
  if(!!pub!==pending.biometric)return fail(res);
  if(pub){
   try{return res.json({ok:true,device:await enroll(pending.authorization,pub)})}catch{return fail(res)}
  }
  const secret=randomBytes(32).toString('hex');
  active.set(hash(secret),{authorization:pending.authorization,until:Date.now()+3600000});
  res.json({ok:true,secret});
 });
 app.use((req,res,next)=>{
  const auth=req.get('authorization')||'';
  if(!auth.startsWith('Mobile '))return next();
  const key=hash(auth.slice(7)),session=active.get(key);
  if(req.method!=='POST'||req.get('origin')||!session||session.until<=Date.now())return fail(res);
  if(req.path===prefix+'logout'){active.delete(key);return res.json({ok:true})}
  json(req,res,err=>{
   if(err||!permitted(req.path,req.body))return fail(res);
   // Existing command handlers independently reauthorize the Google session on every request.
   req.headers.authorization=session.authorization;
   if(req.body.op==='inventoryImport'&&!req.body.input){
    const send=res.json.bind(res);
    res.json=data=>data?.ok&&Array.isArray(data.result?.master)?
     send({ok:true,result:{master:data.result.master.map(({id,name,active,perishable,storageUnit,unit})=>({id,name,active,perishable,storageUnit,unit}))}}):send(data);
   }
   next();
  });
 });
}
