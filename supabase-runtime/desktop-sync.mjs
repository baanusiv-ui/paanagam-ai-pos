import {startDelivery} from './desktop-delivery.mjs';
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
  const changes=(await c.query(`select r.collection_path as path,r.document_id as id,d.body,r.removed,r.revision::text as cursor
   from pos.desktop_revision r left join pos.checkout_candidate_documents d using(organization_id,outlet_id,collection_path,document_id)
   where r.organization_id=$1 and r.outlet_id=$2 and r.revision>$3::bigint order by r.revision limit 250`,[org,outlet,req.cursor])).rows;
  return {cursor:changes.at(-1)?.cursor??req.cursor,more:changes.length===250,rows:changes.filter(r=>visible(r,a))};
 }
 const verified=async input=>{
  const p=input.payments.find(p=>p.method==='UPI');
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
 const kinds=e.command.op==='editCatalogue'?['menu','analytics']:
  ['checkout','recordRefund','receive','close'].includes(e.command.op)?['analytics']:[];
 for(const kind of kinds)await c.query('insert into pos.desktop_delivery(organization_id,outlet_id,event,kind) values($1,$2,$3,$4)',[org,outlet,id,kind]);
 return {id,proof};
}
export function mountDesktop(app,runtime,express){
 const mode=process.env.POS_DESKTOP_ISOLATED_ACCEPTANCE==='1'?'acceptance':'commercial';
 const device=mode==='acceptance'?process.env.POS_DESKTOP_ACCEPTANCE_DEVICE:process.env.POS_DESKTOP_DEVICE;
 if(mode==='commercial'&&(process.env.POS_DESKTOP_COMMERCIAL_APPROVED!=='1'||process.env.POS_DESKTOP_SINGLE_WRITER!=='1'))return;
 const pairing=process.env.POS_DESKTOP_PAIRING_DIGEST;
 if(!uuid(device)||!/^([0-9a-f]{64})$/.test(pairing||''))return;
 if(mode==='commercial'&&process.env.POS_DESKTOP_DELIVERY_ENABLED==='1')startDelivery(runtime.pool);
 app.post('/api/candidate/desktop',express.json({limit:'128kb'}),async(req,res)=>{
  res.set('Cache-Control','no-store');
  let c;
  try{
   const a=await runtime.authorize({authorization:req.get('authorization'),...runtime.scope});
   if(!a.ok||!timingSafeEqual(Buffer.from(digest(req.get('X-Terminal')||'')),Buffer.from(pairing)))return res.sendStatus(403);
   scope(a);
   const {op}=req.body;
   if(req.body.mode!==mode||(req.body.event?.device??req.body.device)!==device)return res.sendStatus(403);
   c=await runtime.pool.connect();
   const key=[org,outlet,device,mode];
   if(op==='enroll'){
    if(a.role!=='OWNER'||a.aal!=='aal2')return res.sendStatus(403);
    await c.query('insert into pos.desktop_terminal(organization_id,outlet_id,device,mode,approved_by) values($1,$2,$3,$4,$5) on conflict do nothing',[...key,a.userId]);
   }
   const enrolled=await c.query('select approved_by from pos.desktop_terminal where organization_id=$1 and outlet_id=$2 and device=$3 and mode=$4 and revoked_at is null',key);
   if(!enrolled.rows.length)return res.sendStatus(403);
   if(op==='enroll')return res.json({mode,device,enrolled:true});
   if(op==='session'){
    const issued=Date.now();
    return res.json({mode,device,ok:true,role:a.role,aal:a.aal,userId:a.userId,name:a.name,organizationId:org,outletId:outlet,issued,until:issued+(a.role==='CASHIER'?8*3600000:900000)});
   }
   return res.json(await exchange(c,a,req.body,device));
  }catch(e){
   if(e.code&&e.code!=='23505')return res.sendStatus(503);
   return res.status(409).json({conflict:true});
  }finally{c?.release()}
 });
}
