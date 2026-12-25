import { randomUUID } from 'node:crypto';
import type { Ingredient, PurchaseBatch } from '../types/domain';
import { googleDashboardStore, separateCashierRecord } from './posSqlCheckoutStore';
import { assertInventoryBaseline } from './posInventoryBaseline';
import { planPurchaseAmendment } from '../engines/purchaseAmendmentEngine';

type Request = { receiptId:string; expectedTotalPaise:number; correctedTotalPaise:number; reason:string };
export function validPurchaseAmendmentRequest(input:unknown):input is Request {
 if(!input||typeof input!=='object'||Array.isArray(input))return false;
 const v=input as Record<string,unknown>;
 return Object.keys(v).length===4&&Object.keys(v).every(k=>['receiptId','expectedTotalPaise','correctedTotalPaise','reason'].includes(k))&&
  typeof v.receiptId==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(v.receiptId)&&
  typeof v.expectedTotalPaise==='number'&&Number.isSafeInteger(v.expectedTotalPaise)&&v.expectedTotalPaise>0&&
  typeof v.correctedTotalPaise==='number'&&Number.isSafeInteger(v.correctedTotalPaise)&&v.correctedTotalPaise>0&&
  v.correctedTotalPaise<v.expectedTotalPaise&&typeof v.reason==='string'&&v.reason.trim().length>=3&&v.reason.length<=500;
}
type Args=Parameters<typeof googleDashboardStore>;
export async function reviewPurchaseHistoryAmendment(pool:Args[0],scope:Args[1],input:unknown){
 if(!validPurchaseAmendmentRequest(input)||scope.role!=='OWNER')throw Error('Invalid owner amendment review');
 const db=googleDashboardStore(pool,scope); // always read-only, never direct purchase mode
 const actor={uid:scope.userId,branchId:scope.outletId,role:'OWNER' as const};
 db.assertActor(actor);
 const root=db.collection('posInventory').doc(actor.branchId);
 return db.runTransaction(async tx=>{
  const branch=(await tx.get(db.collection('branches').doc(actor.branchId))).data();
  const user=(await tx.get(db.collection('users').doc(actor.uid))).data();
  if(branch?.active!==true||(!separateCashierRecord(db,actor,user)&&
     (user?.uid!==actor.uid||user.role!=='OWNER'||user.active!==true||user.branchId!==actor.branchId)))throw Error('Inactive owner or outlet');
  const list=async<T>(ref:ReturnType<typeof db.collection>,limit:number):Promise<T[]>=>{
   const snap=await tx.get(ref.limit(limit+1));
   if(snap.size>limit)throw Error('Inventory review capacity exceeded');
   return snap.docs.map(d=>({...d.data(),id:d.id} as T));
  };
  const master=await list<Ingredient>(db.collection('ingredients'),500);
  const lots=await list<PurchaseBatch>(root.collection('lots'),1000);
  const baseline=(await tx.get(root)).data();
  assertInventoryBaseline(baseline,actor.branchId,master,lots);
  const receipt=(await tx.get(root.collection('purchaseReceipts').doc(input.receiptId))).data();
  if(!receipt||receipt.id!==input.receiptId||receipt.branchId!==actor.branchId||
     receipt.totalPaise!==input.expectedTotalPaise)throw Error('Purchase history changed; reload before review');
  if(receipt.taxPaise!==0||receipt.netPaise!==receipt.totalPaise||
     receipt.lines?.length!==1||receipt.batches?.length!==1) return {status:'manual_review',message:'Taxed or multi-line invoices require line-level reconciliation. No change made.'};
  const lot=lots.find(b=>b.id===receipt.batches[0].id);
  if(!lot||lot.sourceType!=='PURCHASE'||lot.status!=='ACTIVE'||lot.supplierId!==receipt.supplierId||
    lot.ingredientId!==receipt.lines[0].ingredientId||lot.initialQty!==receipt.lines[0].qty||
    receipt.lines[0].netPaise!==receipt.totalPaise) return {status:'manual_review',message:'Receipt and current stock need independent reconciliation. No change made.'};
  const plan=planPurchaseAmendment({id:randomUUID(),batch:lot,actor,now:new Date().toISOString(),
   input:{receiptId:receipt.id,ingredientId:lot.ingredientId,originalQty:lot.initialQty,
    remainingQty:lot.remainingQty,originalTotalPaise:input.expectedTotalPaise,
    correctedTotalPaise:input.correctedTotalPaise,reason:input.reason}});
  return {status:'preview_only',receiptId:receipt.id,payment:receipt.payment??'REVIEW',
    ingredientId:lot.ingredientId,originalQty:plan.originalQty,remainingQty:plan.remainingQty,
    unit:master.find(i=>i.id===lot.ingredientId)?.storageUnit??master.find(i=>i.id===lot.ingredientId)?.unit??'',
    originalTotalPaise:plan.originalTotalPaise,correctedTotalPaise:plan.correctedTotalPaise,
    inventoryReductionPaise:plan.inventoryReductionPaise,consumedCostReductionPaise:plan.consumedCostReductionPaise,
    totalAdjustmentPaise:plan.totalAdjustmentPaise,canPost:false,
    message:'Review only. Payment evidence, consumed stock disposition and atomic posting must be verified before any correction is saved.'};
 });
}
