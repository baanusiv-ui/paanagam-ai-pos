import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {googleSession} from './google-owner-authorization.mjs';
import {cashierCommand} from '../src/services/expressCandidate.ts';
const keys=['id','name','tamilName','category','pricePaise','department','taxRatePercent','taxInclusive','allergens','isVeg','packagingCostPaise'];
const text=(s,max,min=0)=>typeof s==='string'&&s===s.trim()&&s.length>=min&&s.length<=max&&!/[\r\n\t\u0000]/.test(s);
const money=(v,min=0)=>Number.isSafeInteger(v)&&v>=min&&v<=100000000;
const normalized=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,'');
export function validateProductItems(input){
 if(!Array.isArray(input)||input.length<1||input.length>100)throw Error('Invalid batch');
 const ids=new Set(),names=new Set();
 return input.map(x=>{
  if(!x||typeof x!=='object'||Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k))||
   typeof x.id!=='string'||!/^prod_[a-z0-9_]{1,80}$/.test(x.id)||!text(x.name,120,1)||!normalized(x.name)||
   !text(x.tamilName,120)||!text(x.category,100,1)||!money(x.pricePaise,1)||!money(x.packagingCostPaise)||
   !['BEVERAGE','KITCHEN','BAKERY'].includes(x.department)||typeof x.taxRatePercent!=='number'||!Number.isFinite(x.taxRatePercent)||x.taxRatePercent<0||x.taxRatePercent>100||
   typeof x.taxInclusive!=='boolean'||typeof x.isVeg!=='boolean'||!Array.isArray(x.allergens)||x.allergens.length>30||x.allergens.some(a=>!text(a,80,1))||
   ids.has(x.id)||names.has(normalized(x.name)))throw Error('Invalid or duplicate product');
  ids.add(x.id);names.add(normalized(x.name));return Object.fromEntries(keys.map(k=>[k,x[k]]));
 });
}
export function validProductRequest(input,commit){
 return !!input&&typeof input==='object'&&Object.keys(input).length===(commit?3:1)&&Array.isArray(input.items)&&
 (!commit||typeof input.token==='string'&&/^\d{10}:[a-f0-9]{64}$/.test(input.token)&&typeof input.requestId==='string'&&/^[a-f0-9]{64}$/.test(input.requestId));
}
export function productProof(key,domain,uid,sid,expiry,payload){
 return createHmac('sha256',Buffer.from(key,'hex')).update([domain,'pos','paanagam','branch_valayapatty',uid,sid,expiry,payload].join(':')).digest('hex');
}
export async function productCreate(runtime,owner,input,commit){
 const sid=googleSession(owner);
 if(!sid||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')throw Error('Owner required');
 const key=process.env.POS_OWNER_BROKER_KEY_HEX;
 if(process.env.POS_MASTER_PRODUCT_CREATE_APPROVED!=='1'||!/^[a-f0-9]{64}$/.test(key??''))return {status:'not_configured'};
 const items=validateProductItems(input.items);
 const requestId=createHash('sha256').update(JSON.stringify([owner.userId,items])).digest('hex');
 const payload=JSON.stringify({requestId,items});
 const now=Math.floor(Date.now()/1000);
 if(!commit){
  const menu=await cashierCommand(runtime.pool,owner,{op:'billingMenu'});
  if(!Array.isArray(menu?.products)||items.some(i=>menu.products.some(p=>p.id===i.id||normalized(p.name)===normalized(i.name))))throw Error('Existing product collision');
  const expiry=now+180;
  return {status:'review',requestId,items,token:expiry+':'+productProof(key,'google-product-review-v1',owner.userId,sid,expiry,payload)};
 }
 if(input.requestId!==requestId)throw Error('Review changed');
 const [expiryText,proof]=input.token.split(':'),expiry=Number(expiryText);
 const expected=productProof(key,'google-product-review-v1',owner.userId,sid,expiry,payload);
 if(expiry<=now||expiry>now+180||!timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(expected,'hex')))throw Error('Review expired or changed');
 const deadline=now+20;
 const signature=productProof(key,'google-product-create-v1',owner.userId,sid,deadline,payload);
 const r=await runtime.query("select pos_google.create_disabled_products_v1($1,$2,$3,$4,decode($5,'hex')) as result",[owner.userId,sid,deadline,payload,signature]);
 const result=r.rows[0]?.result;
 if(!result||result.requestId!==requestId||!['saved','already_saved'].includes(result.status)||result.count!==items.length)throw Error('Product save unconfirmed');
 return result;
}
