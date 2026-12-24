import {googleDashboardStore} from '../src/services/posSqlCheckoutStore.ts';
import {previewPremixFifo} from '../src/services/premixFifoPreview.ts';
export function validPremixPreview(input){
 return !!input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===3&&
 typeof input.batchId==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(input.batchId)&&
 typeof input.revision==='string'&&/^[a-f0-9]{64}$/.test(input.revision)&&
 Number.isFinite(input.actualYieldGrams)&&input.actualYieldGrams>0&&input.actualYieldGrams<=1e8;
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
