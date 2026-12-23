import {isBatchEligibleForConsumption} from '../engines/fifoEngine';
import {projectPurchaseFinance} from './purchaseFinanceModel';
import {projectCommercialFinance} from './unifiedCashFlow';
import {createHash} from 'node:crypto';
import type {PurchaseOrder,Ingredient,PurchaseBatch,Supplier} from '../types/domain';
import {planPurchaseReceipt,type ReceiptInput,type PurchaseReceiptPlan} from '../engines/purchaseReceiptEngine';
import {assertInventoryBaseline,reconcileInventoryBaseline} from './posInventoryBaseline';
import {istDateKey} from '../utils/navigation';
import { separateCashierRecord, type createOpeningStore } from './posSqlCheckoutStore';

type Store=ReturnType<typeof createOpeningStore>;
type Actor={uid:string;branchId:string;role:'OWNER'|'BRANCH_MANAGER'|'INVENTORY_MANAGER'|'CASHIER'};
type Receipt=PurchaseReceiptPlan & {requestDigest:string;sequence:number};
type Procurement={revision?:number;suppliers:Supplier[];purchaseOrders:PurchaseOrder[]};
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export async function receiveStock(db:Store,actor:Actor,request?:{key:string;poId:string;receipt:ReceiptInput},terminalTime?:string){
 db.assertActor(actor);
 if(!db.opening)throw Error('Candidate required');
 const branch=actor.branchId;
 const root=db.collection('posInventory').doc(branch);
 return db.runTransaction(async tx=>{
  const user=(await tx.get(db.collection('users').doc(actor.uid))).data();
  const outlet=(await tx.get(db.collection('branches').doc(branch))).data();
  if((db.googleOwner&&request)||actor.role==='CASHIER'||outlet?.active!==true||
     (!separateCashierRecord(db,actor,user)&&(user?.uid!==actor.uid||user.role!==actor.role||user.active!==true||user.branchId!==branch)))throw Error('Inactive owner or outlet');
  const source=(await tx.get(db.collection('posProcurement').doc(branch))).data() as Procurement|undefined;
  const receipts=root.collection('purchaseReceipts');
  const list=async<T>(ref:ReturnType<Store['collection']>,limit:number):Promise<T[]>=>{
   const snap=await tx.get(ref.limit(limit+1));
   if(snap.size>limit)throw Error('Register capacity reached');
   return snap.docs.map(d=>({...d.data(),id:d.id} as T));
  };
  const prior=await list<Receipt>(receipts,1000);
  const ingredients=await list<Ingredient>(db.collection('ingredients'),500);
  const lots=await list<PurchaseBatch>(root.collection('lots'),1000);
  const manifest=(await tx.get(root)).data();
  assertInventoryBaseline(manifest,branch,ingredients,lots);
  const orders=(source?.purchaseOrders??[]).filter(po=>po.branchId===branch&&po.createdByUid&&po.approvedByUid&&po.createdByUid!==po.approvedByUid&&po.status==='ORDERED').map(po=>{
   const history=prior.filter(r=>r.poId===po.id).sort((a,b)=>a.sequence-b.sequence);
   const latest=history.at(-1);
   if(latest&&latest.sequence!==history.length)throw Error('Receipt history incomplete');
   return latest?.updatedOrder??po;
  }).filter(po=>po.status!=='RECEIVED');
  const commercialFinance=!request&&actor.role==='OWNER'?projectCommercialFinance(await list<Record<string,any>>(root.collection('sales'),1000),await list<Record<string,any>>(root.collection('checkoutCommands'),1000),await list<Record<string,any>>(root.collection('refundRecords'),1000),await list<Record<string,any>>(root.collection('journals'),1000)):undefined;
  if(!request)return {orders,
   ...(actor.role==='OWNER'?{commercialFinance,purchaseFinance:prior.filter(r=>r.branchId===branch).map(r=>
     projectPurchaseFinance(r,source?.suppliers.find(s=>s.id===r.supplierId)?.name??r.supplierId))
     .sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id))}:{}),
   receipts:actor.role==='INVENTORY_MANAGER'?undefined:prior.filter(r=>r.branchId===branch).map(r=>({
    id:r.id,date:r.invoiceDate,invoice:r.invoiceNumber,supplier:source?.suppliers.find(s=>s.id===r.supplierId)?.name??r.supplierId,
    total:r.totalPaise,lines:r.batches.length
   })).sort((a,b)=>b.date.localeCompare(a.date)),revision:source?.revision??0,
   suppliers:(source?.suppliers??[]).filter(s=>s.active!==false).map(s=>({id:s.id,name:s.name})),
   pending:(source?.purchaseOrders??[]).filter(o=>o.branchId===branch&&['SUBMITTED','APPROVED'].includes(o.status)),stock:ingredients.map(i=>({id:i.id,name:i.name,unit:i.storageUnit||i.unit,
   quantity:lots.filter(l=>l.ingredientId===i.id&&isBatchEligibleForConsumption(l,branch,istDateKey(terminalTime??new Date().toISOString()))).reduce((sum,l)=>sum+l.remainingQty,0)}))};
  const {key,poId,receipt}=request;
  if(typeof key!=='string'||typeof poId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(key)||!receipt||receipt.taxTreatment!=='NON_RECOVERABLE')throw Error('Invalid receipt request');
  const requestDigest=digest([actor.uid,poId,receipt]);
  const duplicate=prior.find(r=>r.id===key);
  if(duplicate){
   if(duplicate.requestDigest!==requestDigest)throw Error('Conflicting receipt');
   return {id:key,deduplicated:true};
  }
  const po=orders.find(o=>o.id===poId);
  if(!po||!source||prior.length>=1000)throw Error('Approved order unavailable');
  const now=terminalTime??new Date().toISOString();
  const plan=planPurchaseReceipt({id:key,actor,po,input:receipt,ingredients,suppliers:source.suppliers,prior,now,day:istDateKey(now)});
  // Only persistence identifiers change. All monetary values come from the receipt engine.
  const ids=new Map(plan.batches.map(b=>[b.id,'lot_'+digest(b.id)]));
  for(const b of plan.batches){
   b.id=ids.get(b.id)!;
   tx.create(root.collection('lots').doc(b.id),b);
  }
  for(const m of plan.movements){
   m.id='grn_'+digest(m.id);m.batchId=ids.get(m.batchId!)!;
   tx.create(root.collection('movements').doc(m.id),m);
  }
  plan.journal.id='je_grn_'+key;
  const next=reconcileInventoryBaseline(branch,ingredients,[...lots,...plan.batches]);
  tx.create(root.collection('journals').doc(plan.journal.id),plan.journal);
  tx.create(receipts.doc(key),{...plan,requestDigest,sequence:1+prior.filter(r=>r.poId===poId).length});
  tx.set(root,{...manifest,...next});
  return {id:key,deduplicated:false};
 });
}
