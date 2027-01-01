import {googleSession} from './google-owner-authorization.mjs';
import {googleDashboardStore} from '../src/services/posSqlCheckoutStore.ts';
import {waBatchDrafts} from '../src/services/waBatchDrafts.ts';
import {buildWaBatchPlan,signWaBatchReview,verifyWaBatchReview} from '../src/services/waBatchReview.ts';
import {productProof} from './product-create.mjs';
const branch='branch_valayapatty';
export const validWaBatchReview=(input,commit=false)=>!!input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===(commit?2:1)&&typeof input.key==='string'&&/^wa-batch-[a-f0-9]{32}$/.test(input.key)&&(!commit||typeof input.token==='string'&&/^\d{10}:[a-f0-9]{64}$/.test(input.token));
export async function waBatchReview(runtime,owner,input,commit=false){
 const sid=googleSession(owner);
 if(!sid||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!==branch||!validWaBatchReview(input,commit))throw Error('Owner batch scope required');
 const key=process.env.POS_OWNER_BROKER_KEY_HEX,confirmationAvailable=process.env.POS_WA_BATCH_CONFIRM_ENABLED==='1';
 if(process.env.POS_WA_BATCH_REVIEW_ENABLED!=='1'||!/^[a-f0-9]{64}$/.test(key??'')||(commit&&!confirmationAvailable))return {status:'disabled',postingEnabled:false};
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
 let plan;
 try{plan=buildWaBatchPlan(draft,{uid:owner.userId,role:'OWNER',branchId:branch,name:'Owner'},snapshot,new Date().toISOString());}
 catch{return {status:'manual_review_required',postingEnabled:false};}
 const {review,command}=plan,now=Math.floor(Date.now()/1000);
 if(!commit)return {...review,confirmationAvailable,reviewToken:signWaBatchReview(key,owner.userId,sid,review,now)};
 if(!verifyWaBatchReview(key,owner.userId,sid,review,input.token,now))return {status:'review_changed_or_expired',postingEnabled:false};
 const deadline=now+20,payload=JSON.stringify({...command,binding:{phoneNumberId:process.env.POS_WA_BATCH_PHONE_NUMBER_ID,wabaId:process.env.POS_WA_BATCH_WABA_ID,staffHash:process.env.POS_WA_BATCH_STAFF_SHA256}});
 const proof=productProof(key,'google-wa-batch-confirm-v1',owner.userId,sid,deadline,payload);
 const c=await runtime.pool.connect();let poisoned=false;
 try{
  await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
  const r=await c.query("select pos_google.confirm_wa_batch_v1($1,$2,$3,$4,decode($5,'hex')) result",[owner.userId,sid,deadline,payload,proof]);
  const result=r.rows[0]?.result;
  if(result?.status!=='saved'||result.key!==draft.key||result.snapshotHash!==review.snapshotHash)throw Error('Production confirmation unverified');
  await c.query('COMMIT');return result;
 }catch{try{await c.query('ROLLBACK');}catch{poisoned=true;}return {status:'confirmation_unverified_refresh',postingEnabled:false};}
 finally{c.release(poisoned);}
}
