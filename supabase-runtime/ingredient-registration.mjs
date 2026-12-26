import {createHash,timingSafeEqual} from 'node:crypto';
import {googleSession} from './google-owner-authorization.mjs';
import {productProof} from './product-create.mjs';
import {googleDashboardStore} from '../src/services/posSqlCheckoutStore.ts';
import {planImport} from '../src/services/inventoryImport.ts';
import {assertInventoryBaseline,reconcileInventoryBaseline} from '../src/services/posInventoryBaseline.ts';

const keys=['id','name','unit','category','reorderLevel','perishable','shelfLifeDays'];
const classificationFor=category=>category==='Packaging'?'PACKAGING':category==='Premix'?'SEMI_FINISHED':'RAW_MATERIAL';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const canonical=s=>s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const clean=(s,max)=>typeof s==='string'&&s.length>0&&s.length<=max&&s===s.trim()&&!/[\u0000-\u001f]/.test(s);
export function validateIngredientItems(input){
 if(!Array.isArray(input)||input.length<1||input.length>100)throw Error('Invalid ingredient batch');
 const seen=new Set(),names=new Set();
 return input.map(x=>{
  if(!x||typeof x!=='object'||Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k))||
   typeof x.id!=='string'||!/^ing_[a-z0-9_]{1,80}$/.test(x.id)||seen.has(x.id)||!clean(x.name,120)||!clean(x.category,100)||
   !['g','kg','ml','l','nos'].includes(x.unit)||!Number.isFinite(x.reorderLevel)||x.reorderLevel<0||x.reorderLevel>1e8||Number(x.reorderLevel.toFixed(6))!==x.reorderLevel||
   typeof x.perishable!=='boolean'||(x.perishable?(!Number.isSafeInteger(x.shelfLifeDays)||x.shelfLifeDays<1||x.shelfLifeDays>3650):x.shelfLifeDays!==null))
   throw Error('Invalid ingredient metadata');
  const classification=classificationFor(x.category);
  if(canonical(x.name)==='coffee decoction'&&(classification!=='SEMI_FINISHED'||x.unit!=='ml'||!x.perishable||x.shelfLifeDays!==2))throw Error('Coffee Decoction requires perishable ml storage and 48 hours');
  if(classification==='PACKAGING'&&(x.unit!=='nos'||x.perishable)||x.unit==='nos'&&!Number.isSafeInteger(x.reorderLevel))throw Error('Invalid classified ingredient unit or storage metadata');
  const name=canonical(x.name);
  if(names.has(name))throw Error('Duplicate ingredient name');
  names.add(name);seen.add(x.id);return Object.fromEntries(keys.map(k=>[k,x[k]]));
 });
}
export function prepareIngredientRegistration(items,master,lots,manifest,revision,uid,now){
 const branch='branch_valayapatty';
 assertInventoryBaseline(manifest,branch,master,lots);
 if(items.some(x=>master.some(m=>canonical(m.name)===canonical(x.name))))throw Error('Existing ingredient name');
 const mapped=planImport({ingredients:items.map(x=>[x.id,x.name,x.unit,'NEW','','']),purchases:[]},master,[],[],branch,uid,now);
 if(mapped.added.length!==items.length||mapped.receipts.length||mapped.suppliers.length)throw Error('Existing ingredient or invalid registration');
 const added=mapped.added.map((i,index)=>{
  const x=items[index];
  if(i.id!==x.id)throw Error('Ingredient identity changed');
  const classification=classificationFor(x.category);
  return {...i,defaultClassification:classification,active:classification!=='SEMI_FINISHED',category:x.category,reorderLevel:x.reorderLevel,perishable:x.perishable,...(x.perishable?{shelfLifeDays:x.shelfLifeDays}:{})};
 });
 const next=reconcileInventoryBaseline(branch,[...master,...added],lots);
 if(next.lotCount!==manifest.lotCount||next.valuePaise!==manifest.valuePaise)throw Error('Registration cannot change stock or valuation');
 const audit={id:digest([added,[]]),branchId:branch,uid,before:manifest.digest,after:next.digest,added,suppliers:[],review:[],invoices:[],totalPaise:0,method:'google_session'};
 return {added,suppliers:[],revision,audit};
}
export function validIngredientRequest(input,commit){
 return !!input&&typeof input==='object'&&Object.keys(input).length===(commit?2:1)&&Array.isArray(input.items)&&
 (!commit||typeof input.token==='string'&&/^\d{10}:[a-f0-9]{64}$/.test(input.token));
}
export async function ingredientRegistration(runtime,owner,input,commit){
 const sid=googleSession(owner),key=process.env.POS_OWNER_BROKER_KEY_HEX;
 if(!sid||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')throw Error('Owner required');
 if(process.env.POS_MASTER_INGREDIENT_CREATE_APPROVED!=='1'||!/^[a-f0-9]{64}$/.test(key??''))return {status:'not_configured'};
 const items=validateIngredientItems(input.items);
 const metric=items.some(i=>classificationFor(i.category)==='SEMI_FINISHED'&&['kg','ml','l'].includes(i.unit));
 if(metric&&process.env.POS_MASTER_METRIC_SEMI_FINISHED_APPROVED!=='1')return {status:'not_configured'};
 const counted=items.some(i=>classificationFor(i.category)==='SEMI_FINISHED'&&i.unit==='nos');
 if(counted&&process.env.POS_MASTER_COUNTED_SEMI_FINISHED_APPROVED!=='1')return {status:'not_configured'};
 const classified=items.some(i=>classificationFor(i.category)!=='RAW_MATERIAL');
 if(classified&&process.env.POS_MASTER_CLASSIFIED_INGREDIENT_APPROVED!=='1')return {status:'not_configured'};
 const db=googleDashboardStore(runtime.pool,owner);
 const root=db.collection('posInventory').doc(owner.outletId);
 const plan=await db.runTransaction(async tx=>{
  const branch=(await tx.get(db.collection('branches').doc(owner.outletId))).data();
  if(branch?.active!==true)throw Error('Inactive outlet');
  async function list(collection){
   const snap=await tx.get(collection.limit(1001));
   if(snap.size>1000)throw Error('Inventory limit');
   return snap.docs.map(d=>({...d.data(),id:d.id}));
  }
  const master=await list(db.collection('ingredients')),lots=await list(root.collection('lots'));
  const manifest=(await tx.get(root)).data();
  const procurement=(await tx.get(db.collection('posProcurement').doc(owner.outletId))).data();
  return prepareIngredientRegistration(items,master,lots,manifest,procurement?.revision??0,owner.userId,new Date().toISOString());
 });
 const canonical=JSON.stringify(plan),now=Math.floor(Date.now()/1000);
 if(!commit){
  const expiry=now+180;
  return {status:'review',items,added:plan.added,token:expiry+':'+productProof(key,'google-ingredient-review-v1',owner.userId,sid,expiry,canonical)};
 }
 const [expiryText,proof]=input.token.split(':'),expiry=Number(expiryText);
 const expected=productProof(key,'google-ingredient-review-v1',owner.userId,sid,expiry,canonical);
 if(expiry<=now||expiry>now+180||!timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(expected,'hex')))throw Error('Inventory changed or review expired');
 const payload=JSON.stringify({...plan,audit:{...plan.audit,at:new Date().toISOString(),previewDigest:digest(input.token)}});
 const deadline=now+20,signature=productProof(key,'google-ingredient-create-v1',owner.userId,sid,deadline,payload);
 const fn=metric?'register_classified_ingredients_v4':counted?'register_classified_ingredients_v3':classified?'register_classified_ingredients_v2':'register_ingredients_v1';
 const r=await runtime.query("select pos_google."+fn+"($1,$2,$3,$4,decode($5,'hex')) as result",[owner.userId,sid,deadline,payload,signature]);
 const result=r.rows[0]?.result;
 if(result?.status!=='saved'||result.id!==plan.audit.id||result.count!==items.length)throw Error('Registration unconfirmed. Check Import History before retrying.');
 return result;
}
