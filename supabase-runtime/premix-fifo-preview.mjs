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
  return previewPremixFifo(snapshot,input,masters,lots,owner.outletId,new Date().toISOString());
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
