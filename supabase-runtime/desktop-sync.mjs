import {initiatePaytm,paytmStatus} from './paytm.mjs';
import {lookup,order} from './paytm-orders.mjs';
import {authority} from './desktop-authority.mjs';
import {registerGst} from '../src/services/zeroOpening.ts';
import {istDateKey} from '../src/utils/navigation.ts';
import {startDelivery} from './desktop-delivery.mjs';
import {timingSafeEqual} from 'node:crypto';
import {terminalBaseline,scope,check,uuid,org,outlet,root,digest,execute,changeHash,reads} from '../desktop/protocol.mjs';
import {financeCommand} from '../src/services/ownerFinance.ts';

const allowed=new Set(['branches','users','products','ingredients','bomRecipes','posInventory','shifts','productionBatches','posProcurement',
 ...['settings','sales','journals','checkoutCommands','blindShiftCounts','purchaseReceipts','lots','finishedGoods','heldBills','refundRecords','refundCommands','movements','receiptOutbox','firstShiftLifecycle','nextShiftLifecycle'].map(p=>root+'/'+p)]);
function visible(row,a){
 if(!allowed.has(row.path))return false;
 if(row.path==='users')return row.id===a.userId;
 if(row.path===root+'/settings')return ['opening_catalog','display_menu','gst','printer_pbx1'].includes(row.id);
 return true;
}
export async function exchange(c,a,req,device,now=Date.now(),mode='acceptance',enabled=true,receipt=undefined){
 scope(a);
 if(mode==='commercial')check(a.userId!=='training');
 check(uuid(device)&&(req.event?.device??req.device)===device);
 const key=[org,outlet,device];
 await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
 try{
  await c.query("set local lock_timeout='3s'; set local statement_timeout='10s'");
  await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['desktop:'+outlet]);
  const lifecycle=await authority(c,a,req,device,mode,now,enabled);
  const result=lifecycle??await processRequest(c,a,req,key,now,mode,receipt);
  await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK');throw e}
}
async function processRequest(c,a,req,key,now,mode,receipt){
 if(req.op==='pull'){
  check(/^\d{1,18}$/.test(req.cursor));
  const changes=(await c.query(`select r.collection_path as path,r.document_id as id,d.body,r.removed,r.revision::text as cursor
   from pos.desktop_revision r left join pos.checkout_candidate_documents d using(organization_id,outlet_id,collection_path,document_id)
   where r.organization_id=$1 and r.outlet_id=$2 and r.revision>$3::bigint order by r.revision limit 250`,[org,outlet,req.cursor])).rows;
  for(const row of changes){
   if(row.path==='posInventory'&&!row.removed){
    const gst=(await c.query("select body from pos.checkout_candidate_documents where organization_id=$1 and outlet_id=$2 and collection_path=$3 and document_id='gst'",[org,outlet,root+'/settings'])).rows[0]?.body;
    check(gst&&registerGst(gst,row.body,istDateKey(new Date(now).toISOString())));
    row.body=terminalBaseline(row.body);
   }
  }
  return {cursor:changes.at(-1)?.cursor??req.cursor,more:changes.length===250,rows:changes.filter(r=>visible(r,a))};
 }
 const verified=async input=>{
  if(mode==='commercial'||receipt!==undefined){
   const payment=input.payments.find(p=>p.method==='UPI');
   return !!receipt&&receipt.orderId===input.txId&&receipt.reference===payment?.reference&&receipt.amount===payment.amountPaise;
  }
  const p=input.payments.find(p=>p.method==='UPI');
  if(!p?.reference||!Number.isSafeInteger(p.amountPaise))return false;
  const r=await c.query('select 1 from pos.desktop_verified_upi where organization_id=$1 and outlet_id=$2 and tx=$3 and amount=$4 and reference=$5',[org,outlet,input.txId,p.amountPaise,p.reference]);
  return r.rows.length===1;
 };
 if(['paytmOrder','verify'].includes(req.op))return order(c,key,a,req.input,req.op,now,receipt);
 check(req.op==='push');
 const e=req.event;
 check(uuid(e.eventId)&&e.actor===a.userId&&e.role===a.role&&!reads.has(e.command.op));
 const proof=digest(e),id=e.eventId;
 const prior=(await c.query('select proof from pos.desktop_ack where organization_id=$1 and outlet_id=$2 and device=$3 and id=$4',[...key,id])).rows[0];
 if(prior){check(prior.proof===proof);return {id,proof}}
 check(Date.parse(e.at)<=now&&now-Date.parse(e.at)<=7*86400000);
 if(e.command.op==='checkout'){
  const input=e.command.input;
  if(input.payments.some(p=>p.method==='UPI')){
   const status=await order(c,key,a,input,'push',now,receipt);
   if(status===lookup)return lookup;
   if(status.state==='PENDING')throw Object.assign(Error('Pending'),{code:'PENDING'});
   check(status.verified);
  }else check(!(await c.query('select 1 from pos.desktop_orders where organization_id=$1 and outlet_id=$2 and order_id::text=$3',[org,outlet,input.txId])).rowCount);
 }
 const value=await execute(c,a,e,verified);
 if(e.command.op==='finance'){
  check(digest(value)===e.hash);
  await financeCommand(c.query.bind(c),a,'create',e.command.input);
 }else check(value.changes.length&&changeHash(value.changes)===e.hash,'Ledger changed');
 await c.query('insert into pos.desktop_ack(organization_id,outlet_id,device,id,proof,paytm_tx,bank_ref,upi_paise,order_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[...key,id,proof,receipt?.txn,receipt?.reference,receipt?.amount,receipt?.orderId]);
 const kinds=e.command.op==='editCatalogue'?['menu','analytics']:
  ['checkout','recordRefund','receive','close'].includes(e.command.op)?['analytics']:[];
 for(const kind of kinds)await c.query('insert into pos.desktop_delivery(organization_id,outlet_id,event,kind,business_day) values($1,$2,$3,$4,$5)',[org,outlet,id,kind,istDateKey(e.at)]);
 return {id,proof};
}
export function mountDesktop(app,runtime,express){
 const mode=process.env.POS_DESKTOP_ISOLATED_ACCEPTANCE==='1'?'acceptance':'commercial';
 if(mode==='acceptance'&&(process.env.NODE_ENV!=='test'||process.env.GITHUB_ACTIONS!=='true'||process.env.POS_EXCHANGE_PG_TEST!=='1'))return;
 // Fixture dependencies can only be supplied by the isolated CI process.
 const fixture=mode==='acceptance'?runtime.paytmFixture:undefined;
 if(fixture)check(fixture.env.POS_PAYTM_ENV==='sandbox'&&typeof fixture.request==='function');
 const now=fixture?.clock??Date.now;
 const device=mode==='acceptance'?process.env.POS_DESKTOP_ACCEPTANCE_DEVICE:process.env.POS_DESKTOP_DEVICE;
 const enabled=mode==='acceptance'||process.env.POS_DESKTOP_COMMERCIAL_APPROVED==='1'&&process.env.POS_DESKTOP_SINGLE_WRITER==='1';
 if(mode==='commercial'&&process.env.POS_DESKTOP_MANAGEMENT_ENABLED!=='1'&&!enabled)return;
 const pairing=process.env.POS_DESKTOP_PAIRING_DIGEST;
 if(!uuid(device)||!/^([0-9a-f]{64})$/.test(pairing||''))return;
 if(enabled&&mode==='commercial'&&process.env.POS_DESKTOP_DELIVERY_ENABLED==='1')startDelivery(runtime.pool);
 app.post('/api/candidate/desktop',express.json({limit:'128kb'}),async(req,res)=>{
  res.set('Cache-Control','no-store');
  let c;
  try{
   const a=await runtime.authorize({authorization:req.get('authorization'),...runtime.scope});
   if(!a.ok||!timingSafeEqual(Buffer.from(digest(req.get('X-Terminal')||'')),Buffer.from(pairing)))return res.sendStatus(403);
   scope(a);
   const {op}=req.body;
   // v0.2.3 omits the device only on read-only verification. The pairing
   // digest pins the terminal and authority still requires its staff lease.
   if(op==='verify'&&!Object.hasOwn(req.body,'device')&&!Object.hasOwn(req.body,'event'))req.body.device=device;
   if(!req.get('X-Terminal')||req.body.mode!==mode||(req.body.event?.device??req.body.device)!==device)return res.sendStatus(403);
   c=await runtime.pool.connect();
   if(['enroll','replace','revoke','status'].includes(op)&&(mode==='commercial'&&['enroll','replace'].includes(op)&&process.env.POS_DESKTOP_MANAGEMENT_ENABLED!=='1'||a.role!=='OWNER'||a.aal!=='aal2'))return res.sendStatus(403);
   const paytmReady=Boolean(fixture)||(enabled&&mode==='commercial'&&process.env.POS_PAYTM_ENV==='production'&&
    process.env.POS_PAYTM_ORDERS_ENABLED==='1'&&process.env.POS_PAYTM_STATUS_ENABLED==='1'&&
    /^[a-zA-Z0-9]{8,32}$/.test(process.env.POS_PAYTM_MID??'')&&Buffer.byteLength(process.env.POS_PAYTM_MERCHANT_KEY??'')===16);
   if(op==='paytmOrder'&&!paytmReady)return res.sendStatus(403);
   const result=await exchange(c,a,req.body,device,now(),mode,enabled);
   if(op==='session'&&result?.ok)return res.json({...result,paytmReady});
   if(result!==lookup)return res.json(result);
   // Release the lock and connection during Paytm I/O. Repeat lease, ACK
   // and identity checks before committing any ledger changes.
   c.release();c=null;
   let receipt;
   if(mode!=='commercial'&&!fixture)return res.sendStatus(403);
   try{receipt=op==='paytmOrder'?await initiatePaytm(req.body.input,fixture?.env,fixture?.request):await paytmStatus(op==='verify'?req.body.input:req.body.event.command.input,fixture?.env,fixture?.request)}
   catch{return res.sendStatus(503)}
   if(op==='paytmOrder'&&!fixture)receipt.mid=process.env.POS_PAYTM_MID;
   const fresh=await runtime.authorize({authorization:req.get('authorization'),...runtime.scope});
   if(!fresh.ok||a.userId!==fresh.userId||a.role!==fresh.role)return res.sendStatus(403);
   c=await runtime.pool.connect();
   return res.json(await exchange(c,fresh,req.body,device,now(),mode,enabled,receipt));
  }catch(e){
   if(e.denied)return res.sendStatus(403);
   if(e.code&&e.code!=='23505')return res.sendStatus(503);
   return res.status(409).json({conflict:true});
  }finally{c?.release()}
 });
}
