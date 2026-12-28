import {googleSession} from './google-owner-authorization.mjs';
import {productProof} from './product-create.mjs';
import {validateBomDrafts} from './bom-draft-save.mjs';
import {convertUnitQty} from '../src/engines/unitConversionEngine.ts';
import {verifySemiFinishedStock} from '../src/engines/sharedSemiFinishedStock.ts';
import {isCoffeeDecoction,isBatchEligibleForConsumption} from '../src/engines/fifoEngine.ts';
import {rehearsePremixProduction} from '../src/services/premixProductionAcceptance.ts';
import {assertInventoryBaseline,assertFinishedInventoryDigest} from '../src/services/posInventoryBaseline.ts';
import {googleDashboardStore} from '../src/services/posSqlCheckoutStore.ts';
import {previewPremixFifo} from '../src/services/premixFifoPreview.ts';
export function validPremixPreview(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||
 typeof input.batchId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(input.batchId)||
 typeof input.revision!=='string'||!/^[a-f0-9]{64}$/.test(input.revision))return false;
 const keys=Object.keys(input);
 const legacy=keys.length===3&&keys.includes('actualYieldGrams');
 const measured=keys.length===4&&keys.includes('actualYieldQty')&&keys.includes('yieldUnit')&&['g','kg','ml','l','nos'].includes(input.yieldUnit);
 if(!legacy&&!measured)return false;
 const qty=legacy?input.actualYieldGrams:input.actualYieldQty;
 return (input.yieldUnit!=='nos'||Number.isSafeInteger(qty))&&Number.isFinite(qty)&&qty>0&&qty<=1e8&&Number(qty.toFixed(6))===qty;
}
export async function premixPreview(runtime,owner,input,cache){
 if(!validPremixPreview(input))throw Error('Invalid premix preview');
 const snapshot=cache?.get();
 if(snapshot?.status!=='ok'||snapshot.revision!==input.revision)throw Error('Refresh draft snapshot');
 const db=googleDashboardStore(runtime.pool,owner);
 return db.runTransaction(async tx=>{
  const branch=(await tx.get(db.collection('branches').doc(owner.outletId))).data();
  if(branch?.active!==true)throw Error('Inactive outlet');
  const read=async ref=>{const s=await tx.get(ref.limit(1001));if(s.size>1000)throw Error('Master limit');return s.docs.map(d=>({...d.data(),id:d.id}));};
  const [masters,lots]=await Promise.all([read(db.collection('ingredients')),read(db.collection('posInventory').doc(owner.outletId).collection('lots'))]);
  assertInventoryBaseline((await tx.get(db.collection('posInventory').doc(owner.outletId))).data(),owner.outletId,masters,lots);
  return previewPremixFifo(snapshot,input,masters,lots.filter(l=>l.sourceType==='PURCHASE'),owner.outletId,new Date().toISOString());
 });
}

export function validPremixAcceptance(input){
 if(!input||typeof input!=='object'||Array.isArray(input))return false;
 const {expiryDate,...preview}=input;
 return validPremixPreview(preview)&&typeof expiryDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)&&Number.isFinite(Date.parse(expiryDate))&&new Date(expiryDate+'T00:00:00Z').toISOString().slice(0,10)===expiryDate;
}
export async function premixAcceptance(runtime,owner,input,cache){
 if(!validPremixAcceptance(input))throw Error('Invalid premix acceptance');
 const snapshot=cache?.get();
 if(snapshot?.status!=='ok'||snapshot.revision!==input.revision)throw Error('Refresh draft snapshot');
 const db=googleDashboardStore(runtime.pool,owner);
 return db.runTransaction(async tx=>{
  const root=db.collection('posInventory').doc(owner.outletId);
  if((await tx.get(db.collection('branches').doc(owner.outletId))).data()?.active!==true)throw Error('Inactive outlet');
  const read=async ref=>{const s=await tx.get(ref.limit(501));if(s.size>500)throw Error('Master limit');return s.docs.map(d=>({...d.data(),id:d.id}));};
  const lotRows=await tx.get(root.collection('lots').limit(1001));
  if(lotRows.size>1000)throw Error('Stock limit');
  const batches=lotRows.docs.map(d=>({...d.data(),id:d.id}));
  const [ingredients,products,recipes,finished,manifest]=await Promise.all([read(db.collection('ingredients')),read(db.collection('products')),read(db.collection('bomRecipes')),read(root.collection('finishedGoods')),tx.get(root)]);
  assertInventoryBaseline(manifest.data(),owner.outletId,ingredients,batches);
  assertFinishedInventoryDigest(manifest.data(),finished);
  return rehearsePremixProduction({snapshot,input,actor:{uid:owner.userId,role:'OWNER',branchId:owner.outletId,name:'Owner'},ingredients,batches,products,recipes,at:new Date().toISOString()});
 });
}

const units=['g','kg','ml','l','nos'];
const norm=s=>s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
export function validatePremixConfig(input,masters,recipes){
 if(!input||Object.keys(input).sort().join()!=='batchSizeQty,expectedYieldQty,lines,outputId,shelfLifeDays,unit,version')throw Error('Invalid recipe fields');
 const {outputId,version,unit,batchSizeQty,expectedYieldQty,shelfLifeDays}=input;
 const [{lines}]=validateBomDrafts([{productId:outputId,version,yieldPortions:1,lines:input.lines}]);
 const output=masters.find(m=>m.id===outputId);
 if(!output||output.defaultClassification!=='SEMI_FINISHED'||masters.filter(m=>norm(m.name)===norm(output.name)).length!==1||
   !units.includes(unit)||unit!==(output.storageUnit||output.unit))throw Error('Choose a unique semi-finished master and its storage unit');
 if(isCoffeeDecoction(output.name)&&(unit!=='ml'||shelfLifeDays!==2))throw Error('Coffee Decoction requires ml and a 48-hour shelf life');
 if(![batchSizeQty,expectedYieldQty].every(q=>Number.isFinite(q)&&q>0&&q<=1e8&&Number(q.toFixed(6))===q&&(unit!=='nos'||Number.isInteger(q)))||
   !Number.isSafeInteger(shelfLifeDays)||shelfLifeDays<1||shelfLifeDays>3650||lines.length>100)throw Error('Check batch size, yield and shelf life');
 if(recipes.some(r=>r.semiFinishedIngredientId===outputId&&(!Number.isSafeInteger(r.version)||r.version>=version)))throw Error('Refresh the recipe version');
 for(const line of lines){
  const raw=masters.find(m=>m.id===line.ingredientId);
  if(!raw||raw.active!==true||raw.id===outputId||raw.semiFinishedRecipeId||!['RAW_MATERIAL',undefined].includes(raw.defaultClassification)||
     recipes.some(r=>r.semiFinishedIngredientId===raw.id)||masters.filter(m=>norm(m.name)===norm(raw.name)).length!==1)throw Error('Choose unique active raw ingredients only');
  const toUnit=raw.storageUnit||raw.unit;
  if(!units.includes(toUnit))throw Error('Unsupported raw storage unit');
  const q=convertUnitQty({qty:line.quantity,fromUnit:line.unit,toUnit});
  if(!Number.isFinite(q)||q<=0||q>1e8||Number(q.toFixed(6))!==q||(toUnit==='nos'&&!Number.isInteger(q)))throw Error('Check raw ingredient units');
 }
 return {outputId,version,unit,batchSizeQty,expectedYieldQty,shelfLifeDays,lines};
}
export async function premixRegister(runtime,owner,input){
 const sid=googleSession(owner),key=process.env.POS_OWNER_BROKER_KEY_HEX;
 if(!sid||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')throw Error('Owner required');
 const db=googleDashboardStore(runtime.pool,owner),branch=owner.outletId;
 const enabled=process.env.POS_PREMIX_CONFIG_APPROVED==='1'&&/^[a-f0-9]{64}$/.test(key??'');
 if(input&&!enabled)return {status:'disabled'};
 const data=await db.runTransaction(async tx=>{
  if((await tx.get(db.collection('branches').doc(branch))).data()?.active!==true)throw Error('Inactive outlet');
  const read=async ref=>{const s=await tx.get(ref.limit(1001));if(s.size>1000)throw Error('Register capacity exceeded');return s.docs.map(d=>({...d.data(),id:d.id}));};
  const root=db.collection('posInventory').doc(branch);
  const [masters,recipes,settings]=await Promise.all([read(db.collection('ingredients')),read(db.collection('bomRecipes')),read(root.collection('settings'))]);
  const drafts=settings.filter(s=>s.id.startsWith('premix_draft_')&&s.config).map(s=>s.config);
  if(input)return validatePremixConfig(input,masters,[...recipes,...drafts.map(d=>({semiFinishedIngredientId:d.outputId,version:d.version}))]);
  const [lots,history,journals]=await Promise.all([read(root.collection('lots')),read(db.collection('productionBatches')),read(root.collection('journals'))]);
  assertInventoryBaseline((await tx.get(root)).data(),branch,masters,lots);
  verifySemiFinishedStock(lots,masters,recipes,history,journals,branch);
  const now=new Date().toISOString();
  return {status:'ok',enabled,postingEnabled:false,drafts,
   masters:masters.map(m=>({id:m.id,name:m.name,unit:m.storageUnit||m.unit,active:m.active,classification:m.defaultClassification,shelfLifeDays:m.shelfLifeDays,
    version:Math.max(0,...recipes.filter(r=>r.semiFinishedIngredientId===m.id).map(r=>r.version))})),
   history:history.filter(h=>h.targetType==='SEMI_FINISHED'&&h.branchId===branch).map(h=>({id:h.id,batch:h.batchNumber,outputId:h.semiFinishedIngredientId,qty:h.actualYieldQtyBase,unit:h.unit,waste:h.wastageQtyBase,cost:h.actualTotalCostPaise,expiry:h.expiryDate,expiresAt:h.expiresAt})),
   lots:lots.filter(l=>l.sourceType==='PRODUCTION').map(l=>({id:l.id,outputId:l.ingredientId,qty:l.remainingQty,expiry:l.expiryDate,expiresAt:l.expiresAt,available:isBatchEligibleForConsumption(l,branch,now)}))};
 });
 if(!input)return data;
 const payload=JSON.stringify(data),deadline=Math.floor(Date.now()/1000)+20;
 const proof=productProof(key,'google-premix-config-v1',owner.userId,sid,deadline,payload);
 const result=await runtime.query("select pos_google.save_premix_config_v1($1,$2,$3,$4,decode($5,'hex')) as result",[owner.userId,sid,deadline,payload,proof]);
 if(result.rows[0]?.result?.status!=='saved')throw Error('Save unconfirmed');
 return result.rows[0].result;
}

export function validSavedPremix(input){
 return !!input&&Object.keys(input).sort().join()==='actualYieldQty,outputId,version,yieldUnit'&&
  typeof input.outputId==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(input.outputId)&&Number.isSafeInteger(input.version)&&input.version>0&&
  validPremixPreview({batchId:input.outputId,revision:'0'.repeat(64),actualYieldQty:input.actualYieldQty,yieldUnit:input.yieldUnit});
}
// Load the immutable server version, never trust draft ingredient lines from a browser.
export async function savedPremixPreview(runtime,owner,input){
 if(!validSavedPremix(input))throw Error('Invalid saved recipe');
 const db=googleDashboardStore(runtime.pool,owner),branch=owner.outletId;
 return db.runTransaction(async tx=>{
  const root=db.collection('posInventory').doc(branch);
  if((await tx.get(db.collection('branches').doc(branch))).data()?.active!==true)throw Error('Inactive outlet');
  const config=(await tx.get(root.collection('settings').doc('premix_draft_'+input.outputId+'_'+input.version))).data()?.config;
  if(!config||config.unit!==input.yieldUnit||config.version!==input.version||config.outputId!==input.outputId)throw Error('Refresh recipe version');
  const read=async ref=>{const s=await tx.get(ref.limit(1001));if(s.size>1000)throw Error('Preview capacity exceeded');return s.docs.map(d=>({...d.data(),id:d.id}));};
  const [masters,lots,recipes]=await Promise.all([read(db.collection('ingredients')),read(root.collection('lots')),read(db.collection('bomRecipes'))]);
  validatePremixConfig(config,masters,recipes.filter(r=>r.semiFinishedIngredientId!==config.outputId));
  assertInventoryBaseline((await tx.get(root)).data(),branch,masters,lots);
  const id=config.outputId,revision=String(config.version);
  const rows=config.lines.map(l=>[id,l.ingredientId,masters.find(m=>m.id===l.ingredientId).name,l.unit,String(l.quantity)]);
  rows.push([id,id,'Theoretical output',config.unit,String(config.expectedYieldQty)]);
  const tabs={'Premix BOM':rows,Ingredients:masters.map(m=>[m.id,m.name,m.storageUnit||m.unit,m.defaultClassification==='SEMI_FINISHED'?'Premix':'Raw materials'])};
  return previewPremixFifo({status:'ok',revision,tabs},{batchId:id,revision,actualYieldQty:input.actualYieldQty,yieldUnit:input.yieldUnit},masters,lots,branch,new Date().toISOString());
 });
}
