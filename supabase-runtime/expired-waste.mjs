import {timingSafeEqual} from 'node:crypto';
import {googleSession} from './google-owner-authorization.mjs';
import {productProof} from './product-create.mjs';
import {googleDashboardStore} from '../src/services/posSqlCheckoutStore.ts';
import {assertInventoryBaseline,reconcileInventoryBaseline} from '../src/services/posInventoryBaseline.ts';
import {confirmedExpired} from '../src/services/stockAvailability.ts';
const branch='branch_valayapatty';
const safeId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
export function validWasteRequest(op,input){
 if(op==='expiredWasteLots')return input==null;
 return !!input&&typeof input==='object'&&!Array.isArray(input)&&safeId(input.lotId)&&
  (op==='reviewExpiredWaste'?Object.keys(input).length===1:Object.keys(input).length===2&&typeof input.token==='string'&&/^\d{10}:[a-f0-9]{64}$/.test(input.token));
}
function wasteRows(ingredients,lots,asOf){
 return lots.filter(l=>l.branchId===branch&&l.remainingQty>0&&['PURCHASE','OPENING'].includes(l.sourceType)&&confirmedExpired(l,asOf))
  .flatMap(l=>{
   const i=ingredients.find(x=>x.id===l.ingredientId);
   if(!i||i.defaultClassification==='SEMI_FINISHED'||i.perishable!==true)return [];
   return [{lotId:l.id,ingredientId:i.id,name:i.name,unit:i.storageUnit||i.unit,quantity:l.remainingQty,lossPaise:l.remainingInvoiceValuePaise,expiryDate:l.expiryDate,expiresAt:l.expiresAt??null}];
  });
}
export function planExpiredWaste(ingredients,lots,manifest,lotId,asOf){
 assertInventoryBaseline(manifest,branch,ingredients,lots);
 const item=wasteRows(ingredients,lots,asOf).find(l=>l.lotId===lotId);
 if(!item)throw Error('Expired lot unavailable');
 const beforeLot=lots.find(l=>l.id===lotId);
 const afterLot={...beforeLot,remainingQty:0,remainingInvoiceValuePaise:0,status:'EXPIRED'};
 const next=reconcileInventoryBaseline(branch,ingredients,lots.map(l=>l.id===lotId?afterLot:l));
 if(next.valuePaise!==manifest.valuePaise-item.lossPaise||next.lotCount!==manifest.lotCount)throw Error('Expiry valuation mismatch');
 return {lotId,item,beforeLot,beforeManifest:manifest,afterLot,afterManifest:{...manifest,...next}};
}
export async function expiredWaste(runtime,owner,op,input){
 const sid=googleSession(owner),key=process.env.POS_OWNER_BROKER_KEY_HEX;
 if(!sid||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!==branch||!validWasteRequest(op,input))throw Error('Owner required');
 const enabled=process.env.POS_EXPIRED_WASTE_ENABLED==='1'&&/^[a-f0-9]{64}$/.test(key??'');
 if(op!=='expiredWasteLots'&&!enabled)return {status:'not_configured'};
 const db=googleDashboardStore(runtime.pool,owner),root=db.collection('posInventory').doc(branch);
 const data=await db.runTransaction(async tx=>{
  const b=(await tx.get(db.collection('branches').doc(branch))).data();
  if(b?.active!==true)throw Error('Inactive outlet');
  const list=async(collection)=>{
   const s=await tx.get(collection.limit(1001));
   if(s.size>1000)throw Error('Inventory limit');
   return s.docs.map(d=>({...d.data(),id:d.id}));
  };
  const ingredients=await list(db.collection('ingredients')),lots=await list(root.collection('lots'));
  const manifest=(await tx.get(root)).data(),asOf=new Date().toISOString();
  assertInventoryBaseline(manifest,branch,ingredients,lots);
  return op==='expiredWasteLots'?{status:'ready',enabled,lots:wasteRows(ingredients,lots,asOf)}:
   planExpiredWaste(ingredients,lots,manifest,input.lotId,asOf);
 });
 if(op==='expiredWasteLots')return data;
 const payload=JSON.stringify(data),stamp=Math.floor(Date.now()/1000);
 if(op==='reviewExpiredWaste'){
  const deadline=stamp+180;
  return {status:'review',...data.item,token:deadline+':'+productProof(key,'google-expired-waste-review-v1',owner.userId,sid,deadline,payload)};
 }
 const [expiryText,proof]=input.token.split(':'),expiry=Number(expiryText);
 const expected=productProof(key,'google-expired-waste-review-v1',owner.userId,sid,expiry,payload);
 if(expiry<=stamp||expiry>stamp+180||!timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(expected,'hex')))throw Error('Inventory changed or review expired');
 const deadline=stamp+20,signature=productProof(key,'google-expired-waste-v1',owner.userId,sid,deadline,payload);
 const r=await runtime.query("select pos_google.confirm_expired_waste_v1($1,$2,$3,$4,decode($5,'hex')) as result",[owner.userId,sid,deadline,payload,signature]);
 const result=r.rows[0]?.result;
 if(result?.status!=='saved'||result.lotId!==data.lotId||result.quantity!==data.item.quantity||result.lossPaise!==data.item.lossPaise)throw Error('Waste save unverified; check movements');
 return result;
}
