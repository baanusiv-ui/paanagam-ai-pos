import {googleSession} from './google-owner-authorization.mjs';
import {googleDashboardStore} from '../src/services/posSqlCheckoutStore.ts';
import {waBatchDrafts} from '../src/services/waBatchDrafts.ts';
import {reviewWaBatch,signWaBatchReview} from '../src/services/waBatchReview.ts';
const branch='branch_valayapatty';
export const validWaBatchReview=input=>!!input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===1&&/^wa-batch-[a-f0-9]{32}$/.test(input.key??'');
export async function waBatchReview(runtime,owner,input){
 const sid=googleSession(owner);
 if(!sid||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!==branch||!validWaBatchReview(input))throw Error('Owner batch scope required');
 const key=process.env.POS_OWNER_BROKER_KEY_HEX;
 if(process.env.POS_WA_BATCH_REVIEW_ENABLED!=='1'||!/^[a-f0-9]{64}$/.test(key??''))return {status:'disabled',postingEnabled:false};
 const inbox=await waBatchDrafts(runtime,owner);
 if(inbox.status!=='ready')return {status:inbox.status,postingEnabled:false};
 const draft=inbox.drafts.find(d=>d.key===input.key);
 if(!draft)return {status:'not_found_or_already_posted',postingEnabled:false};
 const db=googleDashboardStore(runtime.pool,owner),root=db.collection('posInventory').doc(branch);
 const snapshot=await db.runTransaction(async tx=>{
  if((await tx.get(db.collection('branches').doc(branch))).data()?.active!==true)throw Error('Inactive outlet');
  if((await tx.get(root.collection('productionCommands').doc(draft.key))).exists||(await tx.get(db.collection('productionBatches').doc(draft.key))).exists)throw Error('Batch already recorded');
  const read=async(c,limit)=>{
   const s=await tx.get(c.limit(limit+1));
   if(s.size>limit)throw Error('Batch snapshot exceeds safe review limits');
   return s.docs.map(d=>({...d.data(),id:d.id}));
  };
  return {manifest:(await tx.get(root)).data(),ingredients:await read(db.collection('ingredients'),500),lots:await read(root.collection('lots'),1000),recipes:await read(db.collection('bomRecipes'),500),products:await read(db.collection('products'),500),finished:await read(root.collection('finishedGoods'),500),movements:await read(root.collection('movements'),1000)};
 });
 try{
  const review=reviewWaBatch(draft,{uid:owner.userId,role:'OWNER',branchId:branch,name:'Owner'},snapshot,new Date().toISOString());
  // No confirm operation exists. The signed review is evidence, not authority to change stock.
  return {...review,reviewToken:signWaBatchReview(key,owner.userId,sid,review,Math.floor(Date.now()/1000))};
 }catch{return {status:'manual_review_required',postingEnabled:false};}
}
