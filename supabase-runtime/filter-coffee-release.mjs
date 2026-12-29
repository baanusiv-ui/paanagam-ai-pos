import {timingSafeEqual} from 'node:crypto';
import {googleSession} from './google-owner-authorization.mjs';
import {productProof} from './product-create.mjs';
import {googleDashboardStore} from '../src/services/posSqlCheckoutStore.ts';
import {planInitialFilterCoffeeRelease,validateFilterCoffeeReleaseInput,coffeeReleaseIds} from '../src/services/filterCoffeeRelease.ts';
const branch='branch_valayapatty';
export function validFilterCoffeeReleaseRequest(op,input){
 if(op==='filterCoffeeReleaseStatus')return input==null;
 if(op==='reviewFilterCoffeeRelease')return validateFilterCoffeeReleaseInput(input);
 return op==='confirmFilterCoffeeRelease'&&!!input&&typeof input==='object'&&!Array.isArray(input)&&
  Object.keys(input).sort().join(',')==='input,token'&&validateFilterCoffeeReleaseInput(input.input)&&typeof input.token==='string'&&/^\d{10}:[a-f0-9]{64}$/.test(input.token);
}
export async function filterCoffeeRelease(runtime,owner,op,input){
 const sid=googleSession(owner),key=process.env.POS_OWNER_BROKER_KEY_HEX;
 if(!sid||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!==branch||!validFilterCoffeeReleaseRequest(op,input))throw Error('Owner required');
 const enabled=process.env.POS_FILTER_COFFEE_RELEASE_APPROVED==='1'&&/^[a-f0-9]{64}$/.test(key??'');
 if(!enabled)return {status:'not_configured'};
 const db=googleDashboardStore(runtime.pool,owner),root=db.collection('posInventory').doc(branch);
 const req=op==='confirmFilterCoffeeRelease'?input.input:input;
 if(req&&'preparedUnbilledCups' in req&&process.env.POS_FILTER_COFFEE_PREPARED_ORDER_APPROVED!=='1')return {status:'not_configured'};
 const data=await db.runTransaction(async tx=>{
  if((await tx.get(db.collection('branches').doc(branch))).data()?.active!==true)throw Error('Inactive outlet');
  const actual=(await tx.get(db.collection('products').doc(coffeeReleaseIds.product))).data();
  if(op==='filterCoffeeReleaseStatus')return {status:actual?.available===true&&actual.recipeId===coffeeReleaseIds.drinkRecipe?'released':'not_released'};
  const display=(await tx.get(root.collection('settings').doc('display_menu'))).data();
  if(display?.hiddenProductIds?.includes(coffeeReleaseIds.product))throw Error('Product hidden by owner; review display selection');
  const read=async(ref,limit=501)=>{
   const s=await tx.get(ref.limit(limit));if(s.size>=limit)throw Error('Release inventory limit');
   return s.docs.map(d=>({...d.data(),id:d.id}));
  };
  const [ingredients,products,recipes,lots,finished]=await Promise.all([
    read(db.collection('ingredients')),read(db.collection('products')),read(db.collection('bomRecipes')),read(root.collection('lots'),1001),read(root.collection('finishedGoods'))]);
  const sourceIds=[...new Set(lots.filter(l=>l.sourceType==='PRODUCTION').map(l=>l.productionBatchId))];
  if(sourceIds.some(id=>typeof id!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(id)))throw Error('Unverified production source');
  const sources=sourceIds.length?await tx.getAll(...sourceIds.map(id=>db.collection('productionBatches').doc(id))):[];
  const journals=sourceIds.length?await tx.getAll(...sourceIds.map(id=>root.collection('journals').doc('je_prod_'+id))):[];
  return planInitialFilterCoffeeRelease({ingredients,products,recipes,lots,finished,production:sources.filter(d=>d.exists).map(d=>({...d.data(),id:d.id})),
   productionJournals:journals.filter(d=>d.exists).map(d=>({...d.data(),id:d.id})),manifest:(await tx.get(root)).data()},
   req,{uid:owner.userId,role:'OWNER',branchId:branch,name:owner.name||'Owner'},new Date().toISOString());
 });
 if(op==='filterCoffeeReleaseStatus')return data;
 const payload=JSON.stringify(data),stamp=Math.floor(Date.now()/1000);
 if(op==='reviewFilterCoffeeRelease'){
  const until=stamp+180;
  return {status:'review',requestId:data.requestId,input:req,portions:data.portions,pricePaise:data.afterProduct.pricePaise,
   batchCostPaise:data.production.rawMaterialCostPaise,outputValuePaise:data.outputLot.originalInvoiceTotalPaise,expiry:data.outputLot.expiresAt,
   token:until+':'+productProof(key,'google-filter-coffee-release-review-v1',owner.userId,sid,until,payload)};
 }
 const [untilText,proof]=input.token.split(':'),until=Number(untilText);
 const expected=productProof(key,'google-filter-coffee-release-review-v1',owner.userId,sid,until,payload);
 if(until<=stamp||until>stamp+180||!timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(expected,'hex')))throw Error('Review expired or stock changed');
 const prepared='preparedUnbilledCups' in req;
 const deadline=stamp+20,signature=productProof(key,prepared?'google-filter-coffee-release-v2':'google-filter-coffee-release-v1',owner.userId,sid,deadline,payload);
 const reply=await runtime.query(prepared?"select pos_google.confirm_filter_coffee_release_v2($1,$2,$3,$4,decode($5,'hex')) as result":"select pos_google.confirm_filter_coffee_release_v1($1,$2,$3,$4,decode($5,'hex')) as result",[owner.userId,sid,deadline,payload,signature]);
 const result=reply.rows[0]?.result;
 if(result?.status!=='saved'||result.requestId!==data.requestId||result.productionId!==data.production.id)throw Error('Release unconfirmed; reload before retry');
 return result;
}
