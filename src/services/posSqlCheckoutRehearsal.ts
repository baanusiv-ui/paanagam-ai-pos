// Exact checkout/reconciliation business logic derived from posSharedCheckoutRepository.
// The original production and Firebase rehearsal routes are unchanged.
import {createHash} from 'node:crypto';
import type {Ingredient,Product,Recipe,PurchaseBatch,Shift,ProductionBatch,Supplier,JournalEntry} from '../types/domain';
import {assertInventoryBaseline,reconcileInventoryBaseline,finishedInventoryDigest,assertFinishedInventoryDigest} from './posInventoryBaseline';
import type {InventoryBaselineManifest} from './posInventoryBaseline';
import {planSharedCheckout} from '../engines/sharedCheckoutEngine';
import type {CheckoutActor,CheckoutInput} from '../engines/sharedCheckoutEngine';
import type {SharedAdjustmentReview} from '../engines/sharedAdjustmentApproval';
import type {ValuedFinishedLot} from '../engines/sharedFinishedStock';
import {istDateKey} from '../utils/navigation';
import {resolveDormantGstPolicy} from '../engines/checkoutGstPolicy';
import {validAcknowledgedBillNumber} from './sharedOfflineCheckout';
import type {createPosSqlCheckoutStore} from './posSqlCheckoutStore';
type SqlStore=ReturnType<typeof createPosSqlCheckoutStore>;
type SqlTx=Parameters<Parameters<SqlStore['runTransaction']>[0]>[0];
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export class PosSqlCheckoutRehearsal{
 constructor(private db:SqlStore){}
 private async auth(tx:SqlTx,a:CheckoutActor){
  if(!id(a.uid)||!id(a.branchId)||a.branchId==='ALL')throw Error('Invalid actor scope.');
  const u=await tx.get(this.db.collection('users').doc(a.uid)),b=await tx.get(this.db.collection('branches').doc(a.branchId));
  const p=u.data();if(!p||p.uid!==a.uid||p.active!==true||p.role!==a.role||p.branchId!==a.branchId||b.data()?.active!==true)throw Error('Staff authorization changed.');
 }
 private gstSettings(branchId:string){
  return this.db.collection('posInventory').doc(branchId).collection('settings').doc('gst');
 }
 private async readGstPolicy(tx:Transaction,branchId:string,day:string){
  return resolveDormantGstPolicy((await tx.get(this.gstSettings(branchId))).data(),day);
 }
 async reconcileCheckout(a:CheckoutActor,input:CheckoutInput){
  this.db.assertActor(a);
  if(!id(input.txId)||!id(input.shiftId))throw Error('Invalid checkout recovery command.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ack=await tx.get(root.collection('checkoutCommands').doc(input.txId)),sale=await tx.get(root.collection('sales').doc(input.txId));
   if(!ack.exists&&!sale.exists)return {status:'UNACKNOWLEDGED' as const};
   if(!ack.exists||!sale.exists||ack.data()?.actorUid!==a.uid||ack.data()?.hash!==digest(input)||sale.data()?.cashierUid!==a.uid||sale.data()?.shiftId!==input.shiftId||sale.data()?.branchId!==a.branchId)throw Error('Checkout recovery conflict.');
   const billNumber=sale.data()?.billNumber;
   if(ack.data()?.saleId!==input.txId||!validAcknowledgedBillNumber(billNumber))throw Error('Checkout acknowledgement integrity mismatch.');
   return {status:'ACKNOWLEDGED' as const,saleId:input.txId,billNumber};
  });
 }
 async checkout(a:CheckoutActor,input:CheckoutInput){
  this.db.assertActor(a);
  if(!id(input.txId)||!id(input.shiftId))throw Error('Invalid transaction ID.');
  const hash=digest(input),now=new Date().toISOString(),day=istDateKey(now);
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ackRef=root.collection('checkoutCommands').doc(input.txId),ack=await tx.get(ackRef);
   if(ack.exists){const d=ack.data()!;if(d.actorUid!==a.uid||d.hash!==hash)throw Error('Transaction ID conflict.');return {ok:true,saleId:input.txId,deduplicated:true};}
   // Existing exact acknowledgements above remain recoverable. A new checkout must
   // transactionally observe the absence of a submitted blind cash count.
   const count=await tx.get(root.collection('blindShiftCounts').doc(input.shiftId));
   if(count.exists)throw Error('Shift cash count submitted; new checkout is held for review.');
   const manifest=await tx.get(root),master=await tx.get(this.db.collection('ingredients').limit(501)),lots=await tx.get(root.collection('lots').limit(1001)),recipes=await tx.get(this.db.collection('bomRecipes').limit(501)),products=await tx.get(this.db.collection('products').limit(501)),finished=await tx.get(root.collection('finishedGoods').limit(501)),shift=await tx.get(this.db.collection('shifts').doc(input.shiftId));
   if(finished.size>500||master.size>500||lots.size>1000||recipes.size>500||products.size>500||!shift.exists)throw Error('Reconciled master or shift unavailable.');
   const ingredients=master.docs.map(d=>({...d.data(),id:d.id} as Ingredient)),batches=lots.docs.map(d=>({...d.data(),id:d.id} as PurchaseBatch));
   const m=manifest.data() as InventoryBaselineManifest|undefined;
   assertInventoryBaseline(m,a.branchId,ingredients,batches);
   const finishedLots=finished.docs.map(d=>({...d.data(),id:d.id} as ValuedFinishedLot));
   assertFinishedInventoryDigest(m,finishedLots);
   // Rehearsal-only exact provenance. Legacy finished inventory is not imported automatically.
   const sourceIds=[...new Set([...finishedLots.map(l=>l.productionBatchId),...batches.filter(l=>l.sourceType==='PRODUCTION').map(l=>l.productionBatchId)])];
   if(sourceIds.some(i=>!id(i)))throw Error('Finished production source missing.');
   const sourceDocs=sourceIds.length?await tx.getAll(...sourceIds.map(i=>this.db.collection('productionBatches').doc(i!))):[];
   const journalDocs=sourceIds.length?await tx.getAll(...sourceIds.map(i=>root.collection('journals').doc('je_prod_'+i))):[];
   const packingIds=finishedLots.flatMap(l=>l.packing?[l.packing.id]:[]);
   if(packingIds.some(i=>!id(i)))throw Error('Invalid packing provenance.');
   const packingJournals=packingIds.length?await tx.getAll(...packingIds.map(i=>root.collection('journals').doc('je_pack_'+i))):[];
   const supplierState=await tx.get(this.db.collection('posProcurement').doc(a.branchId));
   const suppliers=(supplierState.data()?.suppliers??[]) as Supplier[];
   if(input.adjustmentApprovalId&&!id(input.adjustmentApprovalId))throw Error('Invalid approval ID.');
   const adjustmentRef=input.adjustmentApprovalId?root.collection('adjustmentReviews').doc(input.adjustmentApprovalId):null;
   const adjustmentReview=adjustmentRef?(await tx.get(adjustmentRef)).data() as SharedAdjustmentReview|undefined:undefined;
   if(adjustmentReview?.reviewer)await this.auth(tx,adjustmentReview.reviewer);
   const gstPolicy=await this.readGstPolicy(tx,a.branchId,day);
   const billNumber='PNG-'+day.replace(/-/g,'')+'-'+input.txId;
   const plan=planSharedCheckout({actor:a,input,shift:{...shift.data(),id:shift.id} as Shift,ingredients,batches,products:products.docs.map(d=>({...d.data(),id:d.id} as Product)),recipes:recipes.docs.map(d=>({...d.data(),id:d.id} as Recipe)),finishedStockPresent:!finished.empty,finishedLots,production:sourceDocs.filter(d=>d.exists).map(d=>({...d.data(),id:d.id} as ProductionBatch)),productionJournals:[...journalDocs,...packingJournals].filter(d=>d.exists).map(d=>({...d.data(),id:d.id} as JournalEntry)),suppliers,adjustmentReview,gstPolicy,billNumber,day,now});
   const changes=plan.batches.filter(l=>{const old=batches.find(b=>b.id===l.id);return !old||old.remainingQty!==l.remainingQty||old.remainingInvoiceValuePaise!==l.remainingInvoiceValuePaise;});
   const finishedChanges=plan.finishedLots.filter(l=>finishedLots.find(x=>x.id===l.id)?.qtyAvailable!==l.qtyAvailable);
   if(finishedChanges.length+changes.length+plan.movements.length+plan.journals.length+4>450)throw Error('Transaction exceeds safe write limit.');
   const next=reconcileInventoryBaseline(a.branchId,ingredients,plan.batches);
   // All reads above. All writes below commit together or none do.
   for(const l of changes)tx.set(root.collection('lots').doc(l.id),l);
   for(const l of finishedChanges)tx.set(root.collection('finishedGoods').doc(l.id),l);
   for(const m of plan.movements)tx.create(root.collection('movements').doc(m.id),m);
   for(const j of plan.journals)tx.create(root.collection('journals').doc(j.id),j);
   tx.create(root.collection('sales').doc(plan.sale.id),plan.sale);
   if(adjustmentRef&&adjustmentReview)tx.set(adjustmentRef,{...adjustmentReview,status:'CONSUMED',consumedAt:now});
   tx.set(root,{...m,...next,finishedDigest:finishedInventoryDigest(plan.finishedLots)});
   tx.create(ackRef,{actorUid:a.uid,hash,saleId:plan.sale.id,createdAt:now});
   return {ok:true,saleId:plan.sale.id,deduplicated:false};
  });
 }
}
