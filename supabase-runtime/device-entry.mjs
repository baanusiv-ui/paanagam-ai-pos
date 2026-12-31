import {createHash,createHmac,createPublicKey,randomBytes,randomUUID,verify} from 'node:crypto';
import {ownerOrigins} from './google-owner-http.mjs';
import {googleSession} from './google-owner-authorization.mjs';

const grants=new WeakMap();
export const deviceGrant=scope=>{
 const g=grants.get(scope);
 return g&&g.until>Date.now()?g.device:undefined;
};
const empty='00000000-0000-0000-0000-000000000000';
const hash=v=>createHash('sha256').update(v).digest('hex');
const nonce=()=>randomBytes(32).toString('hex');
function publicKey(encoded){
 if(typeof encoded!=='string'||!/^[A-Za-z0-9+/]{122}==$/.test(encoded))throw Error();
 const key=createPublicKey({key:Buffer.from(encoded,'base64'),format:'der',type:'spki'});
 if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails.namedCurve!=='prime256v1'||key.export({format:'der',type:'spki'}).toString('base64')!==encoded)throw Error();
 return key;
}
export function mountDevice(app,express,runtime,permitted){
 const json=express.json({limit:'64kb',inflate:false});
 const route='/api/candidate/mobile/';
 const once=new Map(),sessions=new Map();
 const clean=()=>{for(const map of [once,sessions])for(const [k,v] of map)if(v.until<=Date.now())map.delete(k)};
 setInterval(clean,30000).unref();
 const deny=res=>res.status(403).json({ok:false,code:'DEVICE_DENIED'});
 async function registry(op,device,uid=empty,sid=empty,pub=''){
  const deadline=Math.floor(Date.now()/1000)+20;
  const key=process.env.POS_OWNER_BROKER_KEY_HEX;
  if(!/^[a-f0-9]{64}$/.test(key??''))throw Error();
  const proof=createHmac('sha256',Buffer.from(key,'hex')).update(['entry-device-v1',op,device,uid,sid,pub,deadline].join(':')).digest('hex');
  const r=await runtime.query("select pos_google.entry_device_v1($1,$2,$3,$4,$5,$6,decode($7,'hex')) as result",[op,device,uid,sid,pub,deadline,proof]);
  return r.rows[0]?.result;
 }
 async function owner(action,authorization,pk=''){
  const a=await runtime.authorize({...runtime.scope,authorization});
  const sid=googleSession(a);
  if(!sid||!a?.ok||a.role!=='OWNER')throw Error();
  const device=randomUUID();
  if(!(await registry(action,device,a.userId,sid,pk))?.ok)throw Error();
  return device;
 }
 app.post(route+'revoke',json,async(req,res)=>{
  if(!ownerOrigins.includes(req.get('origin'))||req.get('sec-fetch-site')!=='same-origin')return deny(res);
  try{await owner('revoke',req.get('authorization'));res.json({ok:true})}catch{deny(res)}
 });
 app.post(route+'challenge',json,(req,res)=>{
  const device=req.body?.device;
  if(req.get('origin')||typeof device!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.test(device))return deny(res);
  clean();if(once.size>=512)return res.status(429).json({ok:false});
  const challenge=nonce();
  once.set(challenge,{device,until:Date.now()+60000});
  res.json({ok:true,challenge});
 });
 app.post(route+'unlock',json,async(req,res)=>{
  const {device,challenge,signature}=req.body??{};
  const ticket=once.get(challenge);once.delete(challenge);
  if(req.get('origin')||!ticket||ticket.device!==device||ticket.until<=Date.now()||typeof signature!=='string'||signature.length>128)return deny(res);
  try{
   const entry=await registry('lookup',device);
   if(!entry||!verify('sha256',Buffer.from('paanagam-entry-v1:'+device+':'+challenge),publicKey(entry.key),Buffer.from(signature,'base64')))return deny(res);
   clean();if(sessions.size>=500)return deny(res);
   const secret=nonce();
   sessions.set(hash(secret),{device,uid:entry.uid,until:Date.now()+15*60000});
   res.json({ok:true,secret});
  }catch{res.status(503).json({ok:false})}
 });
 app.use((req,res,next)=>{
  const auth=req.get('authorization')||'';
  if(!auth.startsWith('Device '))return next();
  const key=hash(auth.slice(7)),session=sessions.get(key);
  if(req.method!=='POST'||req.get('origin'))return deny(res);
  if(!session||session.until<=Date.now())return res.status(401).json({ok:false});
  if(req.path===route+'logout'){sessions.delete(key);return res.json({ok:true})}
  json(req,res,async err=>{
   if(err||!permitted(req.path,req.body))return deny(res);
   try{
    const entry=await registry('lookup',session.device);
    if(!entry||entry.uid!==session.uid)return deny(res);
    const scope=Object.freeze({ok:true,userId:entry.uid,organizationId:'paanagam',outletId:'branch_valayapatty',role:'OWNER',aal:'device'});
    grants.set(scope,session);
    let result;
    if(req.body.op==='finance'){
     const {financeCommand}=await import('../src/services/ownerFinance.ts');
     result=await financeCommand(runtime.query,scope,'create',req.body.input.input);
    }else{
     const input=req.body.input;
     if(input?.confirm&&process.env.POS_DESKTOP_COMMERCIAL_APPROVED==='1'&&process.env.POS_DESKTOP_SINGLE_WRITER==='1')return res.status(409).json({ok:false,code:'DESKTOP_AUTHORITY'});
     if(input!=null&&(!input.draft||Object.keys(input).some(k=>!['draft','confirm'].includes(k))||input.confirm!==undefined&&!/^[a-f0-9]{64}$/.test(input.confirm)))return deny(res);
     const {devicePurchaseStore}=await import('../src/services/posSqlCheckoutStore.ts');
     const {inventoryImport}=await import('../src/services/inventoryImport.ts');
     const db=devicePurchaseStore(runtime.pool,scope,!!input?.confirm);
     result=await inventoryImport(db,{uid:scope.userId,role:scope.role,branchId:scope.outletId},input,session.device,true);
     if(input==null)result={master:result.master.map(({id,name,active,perishable,storageUnit,unit})=>({id,name,active,perishable,storageUnit,unit}))};
    }
    res.json({ok:true,result});
   }catch(e){res.status(409).json({ok:false,code:['DUPLICATE_ENTRY','DUPLICATE_INVOICE','INVALID_AMOUNT','INVALID_DATE','INVALID_PHONE'].includes(e?.code)?e.code:'CHECK_ENTRY_OR_HISTORY'})}
  });
 });
 return async (authorization,pk)=>{publicKey(pk);return owner('enroll',authorization,pk)};
}
