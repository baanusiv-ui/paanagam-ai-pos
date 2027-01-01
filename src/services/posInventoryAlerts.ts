import {createHash,randomUUID} from 'node:crypto';
import {isBatchEligibleForConsumption,isBatchExpired,getReferenceDateDay} from '../engines/fifoEngine';
import {cashProduct} from './cashPreflight';
import {openingProducts} from './openingBook';
import {directCall,sendReceipt} from './expressReceipts';

const branch='branch_valayapatty', root='posInventory/'+branch+'/';
const table='pos.checkout_candidate_documents', scope="organization_id='paanagam' and outlet_id='branch_valayapatty'";
const sender='1538899789298059', waba='1153607770460877';
const template='paanagam_pos_inventory_alert_v1', templateId='1892154785432013';
const body='Your requested POS inventory alert for Valayapatty. Ingredient: {{1}}. Alert: {{2}}. Available quantity: {{3}}. Expiry or reorder threshold: {{4}}. Please review the stock in Paanagam POS before use or replenishment. This is an operational alert, not a promotion.';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
type Doc={id:string;[key:string]:any};
type Alert={id:string;ingredientId:string;fields:[string,string,string,string]};
type State={status:string;episode:string};
type Pool={connect():Promise<{query(sql:string,args?:unknown[]):Promise<{rows:any[]}>;release():void}>};
const quantity=(n:number,unit:string)=>Number(n.toFixed(6))+' '+unit;
const positive=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>0;
const formatExpiry=(n:number)=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}).format(n)+' IST';
export function expiryCutoff(lot:Doc):number|null{
 try{
  if(lot.expiresAt!==undefined){
   if(typeof lot.expiresAt!=='string'||!lot.expiresAt.includes('T')||!lot.expiryDate)return null;
   getReferenceDateDay(lot.expiresAt);return Date.parse(lot.expiresAt);
  }
  if(typeof lot.expiryDate!=='string'||!lot.expiryDate.trim())return null;
  const day=lot.expiryDate.trim().slice(0,10);
  if(getReferenceDateDay(day)!==day)return null;
  // Existing FIFO date-only expiry remains eligible until the end of its IST day.
  return Date.parse(day+'T00:00:00+05:30')+86400000;
 }catch{return null}
}
export function stockAlerts(ingredients:Doc[],lots:Doc[],required:Set<string>,prior:Map<string,State>,now:number,newEpisode:()=>string=()=>randomUUID()){
 const asOf=new Date(now).toISOString(), alerts:Alert[]=[], states=new Map<string,State>();
 let missingThresholds=0;
 for(const i of ingredients){
  if(i.active===false||typeof i.name!=='string'||!i.name||typeof i.unit!=='string')continue;
  const unit=typeof i.storageUnit==='string'&&i.storageUnit.trim()?i.storageUnit:i.unit;
  const own=lots.filter(l=>l.branchId===branch&&l.ingredientId===i.id&&positive(l.remainingQty));
  let usable=0;
  for(const l of own){
   const eligible=isBatchEligibleForConsumption(l as any,branch,asOf);
   if(l.status&&l.status!=='ACTIVE'&&l.status!=='EXPIRED')continue;
   const cutoff=expiryCutoff(l);
   const unknownExpiry=cutoff===null&&(i.perishable===true||l.expiresAt!==undefined||!!l.expiryDate||l.sourceType==='PRODUCTION');
   const expired=l.status==='EXPIRED'||!unknownExpiry&&isBatchExpired(l as any,asOf);
   if(eligible&&!unknownExpiry)usable+=l.remainingQty;
   const lead=(l.expiresAt!==undefined||l.sourceType==='PRODUCTION'||i.semiFinishedRecipeId)?7200000:86400000;
   const stage=expired?'EXPIRED':unknownExpiry?'EXPIRY_REVIEW':eligible&&cutoff!==null&&cutoff-now<=lead?'EXPIRING':null;
   if(!stage)continue;
   alerts.push({id:hash('expiry:'+l.id+':'+stage+':'+String(l.expiresAt??l.expiryDate??'invalid')),ingredientId:i.id,
    fields:[i.name,stage==='EXPIRED'?'Expired stock – do not use':stage==='EXPIRY_REVIEW'?'Expiry unverified – review before use':'Expiring soon',quantity(l.remainingQty,unit),cutoff===null?'Review invalid or missing expiry':formatExpiry(cutoff)]});
  }
  const threshold=Math.max(positive(i.reorderLevel)?i.reorderLevel:0,positive(i.safetyStock)?i.safetyStock:0);
  if(required.has(i.id)&&!threshold)missingThresholds++;
  const relevant=required.has(i.id)||threshold>0;
  const status=relevant&&usable===0?'OUT_OF_STOCK':threshold>0&&usable<=threshold?'LOW_STOCK':'OK';
  const old=prior.get(i.id);
  const episode=old?.status===status?old.episode:newEpisode();
  states.set(i.id,{status,episode});
  if(status!=='OK')alerts.push({id:hash('stock:'+i.id+':'+episode),ingredientId:i.id,
   fields:[i.name,status==='OUT_OF_STOCK'?'No usable stock':'Low stock',quantity(usable,unit),threshold?quantity(threshold,unit):'Reorder level not configured']});
 }
 // Expired stock first, then zero stock, upcoming expiry and low stock.
 const rank=(a:Alert)=>(a.fields[1].startsWith('Expired')||a.fields[1].startsWith('Expiry unverified'))?0:a.fields[1]==='No usable stock'?1:a.fields[1]==='Expiring soon'?2:3;
 alerts.sort((a,b)=>rank(a)-rank(b)||a.id.localeCompare(b.id));
 return {alerts,states,missingThresholds};
}
export function inventoryAlertSettings(env:NodeJS.ProcessEnv){
 const recipient=env.POS_INVENTORY_ALERT_RECIPIENT?.trim();
 const version=(env.POS_META_GRAPH_VERSION||env.META_GRAPH_API_VERSION)?.trim();
 const token=(env.POS_META_ACCESS_TOKEN||env.WHATSAPP_ACCESS_TOKEN)?.trim();
 if(env.POS_INVENTORY_ALERTS_ENABLED!=='1'||env.POS_INVENTORY_ALERT_OPT_IN!=='1'||!recipient||!/^91[6-9][0-9]{9}$/.test(recipient)||
    env.POS_META_PHONE_ID!==sender||env.POS_META_WABA_ID!==waba||!token||!version||!/^v[1-9][0-9]\.0$/.test(version))return null;
 return {recipient,version,token};
}
// A durable claim precedes the external POST. Claims are never replayed on timeout or restart.
export async function dispatchInventoryAlert(pool:Pool,env:NodeJS.ProcessEnv,request:typeof fetch=fetch,now=Date.now()){
 const settings=inventoryAlertSettings(env);
 if(!settings)return 'DISABLED';
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'}).format(now));
 if(hour<5||hour>=20)return 'OUTSIDE_HOURS';
 const call=directCall(settings.token,settings.version,request);
 try{
  const t=await call(waba+'/message_templates?fields=id,name,language,category,status,components&name='+template);
  if(!t.ok||!Array.isArray(t.data?.data)||!t.data.data.some((x:any)=>x.id===templateId&&x.name===template&&x.language==='en_US'&&x.category==='UTILITY'&&x.status==='APPROVED'&&Array.isArray(x.components)&&x.components.some((c:any)=>c.type==='BODY'&&c.text===body)))return 'TEMPLATE_NOT_READY';
  const p=await call(waba+'/phone_numbers?fields=id,display_phone_number');
  if(!p.ok||!Array.isArray(p.data?.data)||!p.data.data.some((x:any)=>x.id===sender&&String(x.display_phone_number).replace(/\D/g,'')==='919488713616'))return 'SENDER_NOT_READY';
 }catch{return 'PROVIDER_UNAVAILABLE'}
 const db=await pool.connect();
 let chosen:Alert|undefined,claimId:string|undefined;
 try{
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  if(!(await db.query("select pg_try_advisory_xact_lock(hashtext('paanagam_inventory_alert_v1')) as locked")).rows[0]?.locked){await db.query('ROLLBACK');return 'BUSY'}
  const {rows}=await db.query('select collection_path,document_id,body from '+table+' where '+scope+' and collection_path=any($1::text[]) limit 4001',
   [['branches','ingredients','products','bomRecipes',root+'settings',root+'lots',root+'inventoryAlertState']]);
  if(rows.length>4000)throw Error('Inventory alert snapshot too large');
  const list=(path:string):Doc[]=>rows.filter(r=>r.collection_path===path).map(r=>({...r.body,id:r.document_id}));
  if(list('branches').find(x=>x.id===branch)?.active!==true){await db.query('ROLLBACK');return 'OUTLET_INACTIVE'}
  const recipes=list('bomRecipes'),products=openingProducts(list('products') as any,list(root+'settings').find(x=>x.id==='opening_catalog') as any,recipes as any);
  const required=new Set<string>();
  for(const p of products)if(cashProduct(p,recipes as any)){
   if(p.productType==='RESALE'&&typeof p.resaleIngredientId==='string')required.add(p.resaleIngredientId);
   const recipe=recipes.find(r=>r.id===p.recipeId);
   for(const line of recipe?.ingredients??[])if(!line.isOptional&&typeof line.ingredientId==='string')required.add(line.ingredientId);
  }
  const prior=new Map<string,State>(list(root+'inventoryAlertState').map(x=>[x.id,{status:x.status,episode:x.episode}]));
  const plan=stockAlerts(list('ingredients'),list(root+'lots'),required,prior,now);
  const write=async(path:string,id:string,value:object,replace:boolean)=>db.query('insert into '+table+" (organization_id,outlet_id,collection_path,document_id,body) values ('paanagam',$1,$2,$3,$4::jsonb)"+(replace?' on conflict (organization_id,outlet_id,collection_path,document_id) do update set body=excluded.body,updated_at=now()':' on conflict do nothing')+' returning document_id',[branch,root+path,id,JSON.stringify(value)]);
  for(const [id,state] of plan.states)if(prior.get(id)?.episode!==state.episode)await write('inventoryAlertState',id,state,true);
  for(const alert of plan.alerts){
   const id=hash(settings.recipient+':'+alert.id);
   const r=await write('inventoryAlertClaims',id,{state:'CLAIMED',ingredientId:alert.ingredientId,alert:alert.fields[1],at:asIso(now)},false);
   if(r.rows.length){chosen=alert;claimId=id;break}
  }
  await db.query('COMMIT');
  if(!chosen||!claimId)return plan.missingThresholds?'THRESHOLDS_MISSING':'EMPTY';
  const result=await sendReceipt(call,{messaging_product:'whatsapp',to:settings.recipient,type:'template',template:{name:template,language:{code:'en_US'},components:[{type:'body',parameters:chosen.fields.map(text=>({type:'text',text}))}]}});
  try{await write('inventoryAlertResults',claimId,{state:result.state,providerId:result.providerId??null,at:asIso(Date.now())},false)}
  catch{return result.state+'_RECORDING_PENDING'}
  return result.state;
 }catch(e){try{await db.query('ROLLBACK')}catch{/* connection closed */}throw e}
 finally{db.release()}
}
const asIso=(n:number)=>new Date(n).toISOString();
