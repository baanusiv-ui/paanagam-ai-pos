import {productImages} from '../desktop/product-images.mjs';
import {openingProducts} from '../src/services/openingBook.ts';
import {readMenuDisplay} from '../src/services/menuDisplay.ts';
import {filterCoffeeHasStock} from '../src/services/filterCoffeeRelease.ts';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
const matches=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const table='pos.checkout_candidate_documents';
const scope="organization_id='paanagam' and outlet_id='branch_valayapatty'";
const path='/api/webhooks/whatsapp';

// Approval to bill is not approval to advertise. Only explicitly listed,
// owner-confirmed available items from the validated book may supplement
// the legacy public rows. Nothing from the recipe or price is serialized.
export async function publicOpeningRows(client,configured){
 if(!configured)return [];
 const ids=configured.split(',').map(id=>id.trim());
 if(ids.length>100||new Set(ids).size!==ids.length||ids.some(id=>!/^hot_[a-z0-9_]+$/.test(id)))throw Error('Invalid public menu selection');
 const {rows}=await client.query("select collection_path,document_id,body from "+table+" where "+scope+
  " and (collection_path='bomRecipes' or (collection_path='posInventory/branch_valayapatty/settings' and document_id in ('opening_catalog','display_menu')))");
 const setting=id=>rows.find(r=>r.collection_path.endsWith('/settings')&&r.document_id===id)?.body;
 const hidden=readMenuDisplay(setting('display_menu')).hiddenProductIds;
 const recipes=rows.filter(r=>r.collection_path==='bomRecipes').map(r=>({...r.body,id:r.document_id}));
 const items=openingProducts([],setting('opening_catalog'),recipes);
 return ids.flatMap(id=>{
  const p=items.find(item=>item.id===id);
  if(!p||!p.available||hidden.includes(id))return [];
  return [{id,body:{name:p.name,category:p.category,sku:p.sku,isVeg:p.isVeg}}];
 });
}

// One scoped read takes a consistent snapshot of the ingredients, recipes,
// lots and their provenance. Never serialize these private rows to the web.
async function publicFilterCoffeeAvailable(client,product){
 try{
  const {rows}=await client.query("with docs as (select collection_path,document_id,body from "+table+" where "+scope+"), coffee_lots as (select * from docs where collection_path='posInventory/branch_valayapatty/lots' and body->>'ingredientId' in ('ing_coffee_decoction','ing_milk','ing_sugar')) select * from coffee_lots union all select * from docs where (collection_path='ingredients' and document_id in ('ing_coffee_decoction','ing_milk','ing_sugar')) or (collection_path='bomRecipes' and (document_id in ('rec_filter_kaapi_v1','rec_sf_coffee_decoction_v1') or body->>'semiFinishedIngredientId'='ing_coffee_decoction')) or (collection_path='productionBatches' and document_id in (select body->>'productionBatchId' from coffee_lots)) or (collection_path='posInventory/branch_valayapatty/journals' and document_id in (select 'je_prod_'||(body->>'productionBatchId') from coffee_lots)) or (collection_path='posInventory/branch_valayapatty/settings' and document_id='display_menu')");
  const pick=path=>rows.filter(r=>r.collection_path===path).map(r=>({...r.body,id:r.document_id}));
  const hidden=readMenuDisplay(pick('posInventory/branch_valayapatty/settings')[0]).hiddenProductIds;
  return !hidden.includes('prod_filter_kaapi')&&filterCoffeeHasStock({...product,id:'prod_filter_kaapi'},pick('ingredients'),pick('bomRecipes'),pick('posInventory/branch_valayapatty/lots'),pick('productionBatches'),pick('posInventory/branch_valayapatty/journals'),new Date().toISOString());
 }catch{return false;}
}

async function saveReceiptStatus(client,s){
      const key=createHash('sha256').update(JSON.stringify([s.id,s.status])).digest('hex');
      // Immutable status events can arrive out of order. Never store the webhook body or contact.
      // Shared sender statuses may belong to another application. Require exactly
      // one accepted POS receipt correlation; ambiguous or unknown IDs write nothing.
      await client.query("with matching as (select organization_id,outlet_id,document_id from "+table+" where "+scope+
       " and collection_path='posInventory/branch_valayapatty/receiptResults' and body->>'state'='ACCEPTED' and body->>'providerId'=$4) "+
       "insert into "+table+" (organization_id,outlet_id,collection_path,document_id,body) "+
       "select organization_id,outlet_id,'posInventory/branch_valayapatty/receiptDelivery',$1,jsonb_build_object('id',$1::text,'saleId',document_id,'state',$2::text,'timestamp',$3::bigint) "+
       "from matching where (select count(*) from matching)=1 on conflict do nothing",
       [key,s.status,s.timestamp,s.id]);
}

// Optional delivery-only relay. The shared Meta webhook is never subscribed or modified here.
// Signed, minimized events cannot inject sales, create receipts or trigger replies.
export function mountReceiptRelay(app,pool,express,env,clock=Date.now){
 const key=env.POS_WHATSAPP_RELAY_KEY_HEX;
 if(!/^[a-f0-9]{64}$/i.test(key??'')||env.POS_META_WABA_ID!=='1153607770460877'||env.POS_META_PHONE_ID!=='1538899789298059')return;
 const route='/api/pos/whatsapp/status';
 app.post(route,express.raw({type:'application/json',limit:'2kb',inflate:false}),async(req,res)=>{
  const at=req.get('x-pos-timestamp');
  if(!Buffer.isBuffer(req.body)||!/^\d{10,11}$/.test(at??'')||Math.abs(clock()/1000-Number(at))>300)return res.sendStatus(401);
  const signature=createHmac('sha256',Buffer.from(key,'hex')).update('pos-status-v1.'+at+'.').update(req.body).digest('hex');
  if(!matches(req.get('x-pos-signature'),signature))return res.sendStatus(401);
  let event;
  try{event=JSON.parse(req.body.toString('utf8'));}catch{return res.sendStatus(400);}
  if(!event||Object.keys(event).sort().join(',')!=='id,phoneId,status,timestamp,wabaId'||
   event.wabaId!==env.POS_META_WABA_ID||event.phoneId!==env.POS_META_PHONE_ID||
   typeof event.id!=='string'||!/^wamid\.[^\s]{1,506}$/.test(event.id)||
   !['sent','delivered','read','failed'].includes(event.status)||typeof event.timestamp!=='string'||
   !/^\d{10,11}$/.test(event.timestamp))return res.sendStatus(400);
  let client;
  try{
   client=await pool.connect();
   await saveReceiptStatus(client,event);
   res.sendStatus(204);
  }catch{res.sendStatus(503);}finally{client?.release();}
 });
}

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
   const extra=await publicOpeningRows(client,env.POS_PUBLIC_OPENING_AVAILABLE_IDS);
   if(extra.some(item=>result.rows.some(row=>row.id===item.id)))throw Error('Duplicate catalogue ID');
   const coffee=result.rows.find(r=>r.id==='prod_filter_kaapi');
   const visibleCoffee=coffee?await publicFilterCoffeeAvailable(client,coffee.body):false;
   const menu=[...result.rows.filter(r=>r.id!=='prod_filter_kaapi'||visibleCoffee),...extra].map(({id,body:p},i)=>{
    const text=v=>typeof v==='string'?v:'';
    return {id,name:text(p.name),tamilName:text(p.tamilName)||text(p.name),hindiName:text(p.name),category:text(p.category),
     description:text(p.description),imageUrl:productImages(p.sku,id).imageUrl,available:true,availability:'in_stock',dietary:p.isVeg===true?'veg':'non_veg',
     displayOrder:i+1,isPublic:true,outletId};
   });
   res.set('Cache-Control','no-store').json({status:'ok',outletId,syncedAt:new Date().toISOString(),menu});
  }catch{res.sendStatus(503);}finally{client?.release();}
 });
 mountReceiptRelay(app,pool,express,env);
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
      await saveReceiptStatus(client,s);
     }
    }
   }
   res.sendStatus(200);
  }catch{res.sendStatus(503);}finally{client?.release();}
 });
}
