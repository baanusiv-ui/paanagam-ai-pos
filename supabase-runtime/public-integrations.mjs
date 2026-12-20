import {productImages} from '../desktop/product-images.mjs';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
const matches=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const table='pos.checkout_candidate_documents';
const scope="organization_id='paanagam' and outlet_id='branch_valayapatty'";
const path='/api/webhooks/whatsapp';

export function mountPublicIntegrations(app,pool,express,env=process.env){
 if(env.POS_PUBLIC_MENU_ENABLED==='1')app.get('/api/v1/web-handshake',(req,res)=>{
  const origin=req.get('origin');
  if(origin&&!['https://96degree.co.in','https://www.96degree.co.in','https://pos.96degree.co.in'].includes(origin))return res.sendStatus(403);
  if(origin)res.vary('Origin').set('Access-Control-Allow-Origin',origin);
  res.set('Cache-Control','no-store').json({status:'ok',service:'paanagam-ai-pos',webDomain:'96degree.co.in',posDomain:'pos.96degree.co.in',outletId:'valayapatty-namakkal',currency:'INR',timezone:'Asia/Kolkata',timestamp:new Date().toISOString()});
 });
 if(env.POS_PUBLIC_MENU_ENABLED==='1')app.get('/api/v1/public-menu',async(req,res)=>{
  const origin=req.get('origin');
  if(origin&&!['https://96degree.co.in','https://www.96degree.co.in','https://pos.96degree.co.in'].includes(origin))return res.sendStatus(403);
  if(origin)res.vary('Origin').set('Access-Control-Allow-Origin',origin);
  let client;
  try{
   client=await pool.connect();
   const result=await client.query("select document_id as id,body from "+table+" where "+scope+
    " and collection_path='products' and body->'available'='true'::jsonb and body->'isPublic'='true'::jsonb order by document_id");
   const outletId='valayapatty-namakkal';
   const menu=result.rows.map(({id,body:p},i)=>{
    const text=v=>typeof v==='string'?v:'';
    return {id,name:text(p.name),tamilName:text(p.tamilName)||text(p.name),hindiName:text(p.name),category:text(p.category),
     description:text(p.description),imageUrl:productImages(p.sku).imageUrl,available:true,availability:'in_stock',dietary:p.isVeg===true?'veg':'non_veg',
     displayOrder:i+1,isPublic:true,outletId};
   });
   res.set('Cache-Control','no-store').json({status:'ok',outletId,syncedAt:new Date().toISOString(),menu});
  }catch{res.sendStatus(503);}finally{client?.release();}
 });
 const secret=env.POS_META_APP_SECRET,verify=env.POS_META_VERIFY_TOKEN;
 if(!secret||!verify||env.POS_META_WABA_ID!=='1153607770460877'||env.POS_META_PHONE_ID!=='1538899789298059')return;
 app.get(path,(req,res)=>{
  const challenge=req.query['hub.challenge'];
  if(req.query['hub.mode']!=='subscribe'||!matches(req.query['hub.verify_token'],verify)||typeof challenge!=='string'||!/^\d{1,128}$/.test(challenge))return res.sendStatus(403);
  res.type('text').send(challenge);
 });
 app.post(path,express.raw({type:'application/json',limit:'256kb',inflate:false}),async(req,res)=>{
  if(!Buffer.isBuffer(req.body))return res.sendStatus(400);
  const signature='sha256='+createHmac('sha256',secret).update(req.body).digest('hex');
  if(!matches(req.get('x-hub-signature-256'),signature))return res.sendStatus(401);
  let payload,client;
  try{payload=JSON.parse(req.body.toString('utf8'));}catch{return res.sendStatus(400);}
  if(payload?.object!=='whatsapp_business_account'||!Array.isArray(payload.entry))return res.sendStatus(400);
  try{
   for(const e of payload.entry){
    if(e?.id!==env.POS_META_WABA_ID||!Array.isArray(e.changes))continue;
    for(const change of e.changes){
     const v=change?.value;
     if(change?.field!=='messages'||v?.metadata?.phone_number_id!==env.POS_META_PHONE_ID||!Array.isArray(v.statuses))continue;
     for(const s of v.statuses){
      if(typeof s?.id!=='string'||!/^wamid\.[^\s]{1,506}$/.test(s.id)||!['sent','delivered','read','failed'].includes(s.status)||!/^\d{10,11}$/.test(String(s.timestamp)))continue;
      client??=await pool.connect();
      const key=createHash('sha256').update(JSON.stringify([s.id,s.status])).digest('hex');
      // Immutable status events can arrive out of order. Never store the webhook body or contact.
      await client.query("insert into "+table+" (organization_id,outlet_id,collection_path,document_id,body) "+
       "select organization_id,outlet_id,'posInventory/branch_valayapatty/receiptDelivery',$1,jsonb_build_object('id',$1::text,'saleId',document_id,'state',$2::text,'timestamp',$3::bigint) "+
       "from "+table+" where "+scope+" and collection_path='posInventory/branch_valayapatty/receiptResults' and body->>'state'='ACCEPTED' and body->>'providerId'=$4 on conflict do nothing",
       [key,s.status,s.timestamp,s.id]);
     }
    }
   }
   res.sendStatus(200);
  }catch{res.sendStatus(503);}finally{client?.release();}
 });
}
