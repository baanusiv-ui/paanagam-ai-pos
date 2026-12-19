import {timingSafeEqual} from 'node:crypto';
import {scope,check,uuid,org,outlet,root,digest,execute,changeHash,reads} from '../desktop/protocol.mjs';
import {financeCommand} from '../src/services/ownerFinance.ts';

const allowed=new Set(['branches','users','products','ingredients','bomRecipes','posInventory','shifts','productionBatches','posProcurement',
 ...['settings','sales','journals','checkoutCommands','blindShiftCounts','purchaseReceipts','lots','finishedGoods','heldBills','refundRecords','refundCommands','movements','receiptOutbox','firstShiftLifecycle','nextShiftLifecycle'].map(p=>root+'/'+p)]);
function visible(row,a){
 if(!allowed.has(row.path))return false;
 if(row.path==='users')return row.id===a.userId;
 if(row.path===root+'/settings')return ['opening_catalog','display_menu','gst','printer_pbx1'].includes(row.id);
 return true;
}
export async function exchange(c,a,req,device,now=Date.now()){
 scope(a);
 check(uuid(device)&&(req.event?.device??req.device)===device);
 const key=[org,outlet,device];
 await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
 try{
  await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['desktop:'+outlet]);
  const result=await processRequest(c,a,req,key,now);
  await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK');throw e}
}
async function processRequest(c,a,req,key,now){
 if(req.op==='pull'){
  check(/^\d{1,18}$/.test(req.cursor));
  const changes=(await c.query(`select d.collection_path as path,d.document_id as id,d.body,r.revision::text as cursor
   from pos.desktop_revision r join pos.checkout_candidate_documents d using(organization_id,outlet_id,collection_path,document_id)
   where r.organization_id=$1 and r.outlet_id=$2 and r.revision>$3::bigint order by r.revision limit 250`,[org,outlet,req.cursor])).rows;
  return {cursor:changes.at(-1)?.cursor??req.cursor,more:changes.length===250,rows:changes.filter(r=>visible(r,a))};
 }
 const verified=async input=>{
  const p=input.payments[0];
  if(!p.reference||!Number.isSafeInteger(p.amountPaise))return false;
  const r=await c.query('select 1 from pos.desktop_verified_upi where organization_id=$1 and outlet_id=$2 and tx=$3 and amount=$4 and reference=$5',[org,outlet,input.txId,p.amountPaise,p.reference]);
  return r.rows.length===1;
 };
 if(req.op==='verify')return {verified:await verified(req.input)};
 check(req.op==='push');
 const e=req.event;
 check(uuid(e.eventId)&&e.actor===a.userId&&e.role===a.role&&!reads.has(e.command.op));
 const proof=digest(e),id=e.eventId;
 const prior=(await c.query('select proof from pos.desktop_ack where organization_id=$1 and outlet_id=$2 and device=$3 and id=$4',[...key,id])).rows[0];
 if(prior){check(prior.proof===proof);return {id,proof}}
 check(Date.parse(e.at)<=now&&now-Date.parse(e.at)<=7*86400000);
 const value=await execute(c,a,e,verified);
 if(e.command.op==='finance'){
  check(digest(value)===e.hash);
  await financeCommand(c.query.bind(c),a,'create',e.command.input);
 }else check(value.changes.length&&changeHash(value.changes)===e.hash,'Ledger changed');
 await c.query('insert into pos.desktop_ack(organization_id,outlet_id,device,id,proof) values($1,$2,$3,$4,$5)',[...key,id,proof]);
 return {id,proof};
}
export function mountDesktop(app,runtime,express){
 const device=process.env.POS_DESKTOP_ACCEPTANCE_DEVICE;
 const pairing=process.env.POS_DESKTOP_PAIRING_DIGEST;
 if(!uuid(device)||!/^([0-9a-f]{64})$/.test(pairing||'')||process.env.POS_DESKTOP_ISOLATED_ACCEPTANCE!=='1')return;
 app.post('/api/candidate/desktop',express.json({limit:'128kb'}),async(req,res)=>{
  res.set('Cache-Control','no-store');
  let c;
  try{
   const a=await runtime.authorize({authorization:req.get('authorization'),...runtime.scope});
   if(!a.ok||!timingSafeEqual(Buffer.from(digest(req.get('X-Terminal')||'')),Buffer.from(pairing)))return res.sendStatus(403);
   scope(a);
   if(req.body.op==='session'){
    if(req.body.device!==device)return res.sendStatus(403);
    const issued=Date.now();
    return res.json({ok:true,role:a.role,aal:a.aal,userId:a.userId,organizationId:org,outletId:outlet,issued,until:issued+(a.role==='CASHIER'?8*3600000:900000)});
   }
   c=await runtime.pool.connect();
   return res.json(await exchange(c,a,req.body,device));
  }catch(e){
   if(e.code&&e.code!=='23505')return res.sendStatus(503);
   return res.status(409).json({conflict:true});
  }finally{c?.release()}
 });
}

