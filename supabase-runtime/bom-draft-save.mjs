import {createHash,timingSafeEqual} from 'node:crypto';
import {googleSession} from './google-owner-authorization.mjs';
import {productProof} from './product-create.mjs';
import {googleDashboardStore} from '../src/services/posSqlCheckoutStore.ts';
import {openingProducts} from '../src/services/openingBook.ts';
import {convertUnitQty} from '../src/engines/unitConversionEngine.ts';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const exact=(x,ks)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const units=['g','kg','ml','l','nos'];
export function validateBomDrafts(input){
 if(!Array.isArray(input)||!input.length||input.length>100)throw Error('Invalid recipe batch');
 const products=new Set();let count=0;
 return input.map(d=>{
  if(!exact(d,['productId','version','yieldPortions','lines'])||!id(d.productId)||products.has(d.productId)||!Number.isSafeInteger(d.version)||d.version<1||d.version>1000000||
   !Number.isSafeInteger(d.yieldPortions)||d.yieldPortions<1||d.yieldPortions>100000||!Array.isArray(d.lines)||!d.lines.length)throw Error('Invalid recipe version');
  products.add(d.productId);const ingredients=new Set();
  const lines=d.lines.map(l=>{
   if(++count>500||!exact(l,['ingredientId','quantity','unit'])||!id(l.ingredientId)||ingredients.has(l.ingredientId)||!units.includes(l.unit)||!Number.isFinite(l.quantity)||l.quantity<=0||l.quantity>1e8||Number(l.quantity.toFixed(6))!==l.quantity)throw Error('Invalid ingredient line');
   ingredients.add(l.ingredientId);return {ingredientId:l.ingredientId,quantity:l.quantity,unit:l.unit};
  });
  return {productId:d.productId,version:d.version,yieldPortions:d.yieldPortions,lines};
 });
}
// Owner confirmed 90 ml serving on 29 Dec 2026; use existing POS identities only.
export function validateFilterCoffee(recipe,ingredients){
 if(recipe.productId!=='prod_filter_kaapi')return;
 const lines=recipe.lines??recipe.ingredients;
 const portions=recipe.yieldPortions;
 if(!Number.isSafeInteger(portions)||portions<1||lines?.length!==3||
    (recipe.sizeVariantMultipliers?.REGULAR??1)!==1)throw Error('Incomplete Filter Coffee serving');
 const normalize=name=>name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
 for(const [name,qty,unit] of [['coffee decoction',20,'ml'],['milk',70,'ml'],['sugar',5,'g']]){
  const matches=ingredients.filter(m=>normalize(m.name)===name);
  if(matches.length!==1||matches[0].active!==true)throw Error('Reconcile Filter Coffee master: '+name);
  const master=matches[0],storage=master.storageUnit||master.unit;
  if(name==='coffee decoction'?
   (storage!=='ml'||master.defaultClassification!=='SEMI_FINISHED'||!master.semiFinishedRecipeId):
   (master.semiFinishedRecipeId||!['RAW_MATERIAL',undefined].includes(master.defaultClassification)))
   throw Error('Unexpected Filter Coffee ingredient type: '+name);
  const line=lines.find(l=>l.ingredientId===master.id);
  if(!line||line.isOptional||line.lineType==='PACKAGING'||['PACKAGING','CONSUMABLE'].includes(line.roleInRecipe)||
     [line.prepLossPercent,line.cookLossPercent,line.wastagePercent].some(n=>(n??0)!==0)||
     convertUnitQty({qty:line.quantity??line.qtyPerBatch,fromUnit:line.unit,toUnit:unit})!==qty*portions)
   throw Error('Check approved Filter Coffee quantity: '+name);
 }
}
export function validateBomReferences(drafts,products,ingredients,recipes){
 for(const draft of drafts){
  validateFilterCoffee(draft,ingredients);
  if(products.filter(p=>p.id===draft.productId).length!==1)throw Error('Unknown or conflicting product '+draft.productId);
  if(recipes.some(r=>r.productId===draft.productId&&(!Number.isSafeInteger(r.version)||r.version>=draft.version)))throw Error('Recipe version must exceed every existing version for '+draft.productId);
  for(const line of draft.lines){
   const matches=ingredients.filter(i=>i.id===line.ingredientId),i=matches[0],storage=i?.storageUnit||i?.unit;
   if(matches.length!==1||i.active!==true||!units.includes(storage))throw Error('Active ingredient required: '+line.ingredientId);
   const producers=recipes.filter(r=>r.targetType==='SEMI_FINISHED'&&r.semiFinishedIngredientId===i.id&&r.approved===true);
   if(i.id===draft.productId||products.some(p=>p.available===true&&(p.resaleIngredientId===i.id||p.id===i.id||i.semiFinishedRecipeId&&p.recipeId===i.semiFinishedRecipeId))&&i.defaultClassification==='SEMI_FINISHED')throw Error('Circular BOM');
   if(i.semiFinishedRecipeId||i.defaultClassification==='SEMI_FINISHED'||producers.length){
    const r=producers[0];
    if(producers.length!==1||i.defaultClassification!=='SEMI_FINISHED'||!i.semiFinishedRecipeId||r.id!==i.semiFinishedRecipeId||
       !Number.isSafeInteger(r.version)||r.version<1||r.batchSizeUnit!==storage||!r.ingredients?.length)throw Error('Approved semi-finished mapping required');
    const seen=new Set();
    for(const child of r.ingredients){
     const raw=ingredients.filter(m=>m.id===child.ingredientId);
     if(child.ingredientId===draft.productId||seen.has(child.ingredientId)||child.semiFinishedRecipeId||
        raw.length!==1||raw[0].active!==true||raw[0].semiFinishedRecipeId||!['RAW_MATERIAL',undefined].includes(raw[0].defaultClassification)||
        recipes.some(x=>x.targetType==='SEMI_FINISHED'&&x.semiFinishedIngredientId===child.ingredientId))
       throw Error('Circular or nested semi-finished BOM');
     seen.add(child.ingredientId);
    }
   }
   const qty=convertUnitQty({qty:line.quantity,fromUnit:line.unit,toUnit:storage});
   if(!Number.isFinite(qty)||qty<=0||qty>1e8||(storage==='nos'&&!Number.isInteger(qty)))throw Error('Invalid storage quantity for '+line.ingredientId);
  }
 }
}
export function validBomRequest(input,commit){
 return exact(input,commit?['drafts','requestId','token']:['drafts'])&&Array.isArray(input.drafts)&&(!commit||typeof input.requestId==='string'&&/^[a-f0-9]{64}$/.test(input.requestId)&&typeof input.token==='string'&&/^\d{10}:[a-f0-9]{64}$/.test(input.token));
}
export async function bomDraftSave(runtime,owner,input,commit){
 const sid=googleSession(owner),key=process.env.POS_OWNER_BROKER_KEY_HEX;
 if(!sid||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')throw Error('Owner required');
 if(process.env.POS_MASTER_BOM_DRAFT_APPROVED!=='1'||!/^[a-f0-9]{64}$/.test(key??''))return {status:'not_configured'};
 const drafts=validateBomDrafts(input.drafts),requestId=hash([owner.userId,drafts]),payload=JSON.stringify({requestId,drafts});
 const now=Math.floor(Date.now()/1000);
 if(!commit){
  const db=googleDashboardStore(runtime.pool,owner);
  await db.runTransaction(async tx=>{
   const branch=(await tx.get(db.collection('branches').doc(owner.outletId))).data();
   if(branch?.active!==true)throw Error('Inactive outlet');
   const list=async path=>{const s=await tx.get(db.collection(path).limit(1001));if(s.size>1000)throw Error('Master limit');return s.docs.map(d=>({...d.data(),id:d.id}));};
   const [products,ingredients,recipes]=await Promise.all([list('products'),list('ingredients'),list('bomRecipes')]);
   const book=(await tx.get(db.collection('posInventory').doc(owner.outletId).collection('settings').doc('opening_catalog'))).data();
   validateBomReferences(drafts,openingProducts(products,book,recipes),ingredients,recipes);
  });
  const expiry=now+180;
  return {status:'review',requestId,drafts,token:expiry+':'+productProof(key,'google-bom-draft-review-v1',owner.userId,sid,expiry,payload)};
 }
 if(requestId!==input.requestId)throw Error('Review changed');
 const [expiryText,proof]=input.token.split(':'),expiry=Number(expiryText);
 const expected=productProof(key,'google-bom-draft-review-v1',owner.userId,sid,expiry,payload);
 if(expiry<=now||expiry>now+180||!timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(expected,'hex')))throw Error('Review expired or changed');
 const deadline=now+20,signature=productProof(key,'google-bom-draft-save-v1',owner.userId,sid,deadline,payload);
 const r=await runtime.query("select pos_google.save_bom_drafts_v1($1,$2,$3,$4,decode($5,'hex')) as result",[owner.userId,sid,deadline,payload,signature]);
 const result=r.rows[0]?.result;
 if(!result||result.requestId!==requestId||!['saved','already_saved'].includes(result.status)||result.count!==drafts.length)throw Error('Draft save unconfirmed.');
 return result;
}
