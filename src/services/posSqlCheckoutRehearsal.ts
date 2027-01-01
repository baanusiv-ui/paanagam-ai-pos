import {pendingUpi} from '../../supabase-runtime/gpay-delayed.mjs';
import {cashProduct} from './cashPreflight';
import {separateCashierRecord} from './posSqlCheckoutStore';
import {openingProducts} from './openingBook';
// Exact checkout/reconciliation business logic derived from posSharedCheckoutRepository.
// The original production and Firebase rehearsal routes are unchanged.
import {createHash} from 'node:crypto';
import type {Ingredient,Product,Recipe,PurchaseBatch,Shift,ProductionBatch,Supplier,JournalEntry,Sale} from '../types/domain';
import {assertInventoryBaseline,reconcileInventoryBaseline,finishedInventoryDigest,assertFinishedInventoryDigest} from './posInventoryBaseline';
import type {InventoryBaselineManifest} from './posInventoryBaseline';
import {planSharedCheckout,planSharedPreparedRefund} from '../engines/sharedCheckoutEngine';
import type {CheckoutActor,CheckoutInput} from '../engines/sharedCheckoutEngine';
import type {SharedAdjustmentReview} from '../engines/sharedAdjustmentApproval';
import type {ValuedFinishedLot} from '../engines/sharedFinishedStock';
import {istDateKey} from '../utils/navigation';
import {registerGst,operationalOpeningAt} from './zeroOpening';
import {validAcknowledgedBillNumber} from './sharedOfflineCheckout';
import {canExecuteProduction} from '../utils/rbac';
import {planSharedProduction} from '../engines/sharedProductionEngine';
import type {SharedProductionInput} from '../engines/sharedProductionEngine';
import {planSharedPacking} from '../engines/sharedPackingEngine';
import type {PackingPlanInput} from '../engines/packingEngine';
import {planSharedPartialRefund} from '../engines/sharedPartialRefund';
import type {PartialRefundInput} from '../engines/sharedPartialRefund';
import type {createPosSqlCheckoutStore} from './posSqlCheckoutStore';
type SqlStore=ReturnType<typeof createPosSqlCheckoutStore>;
type SqlTx=Parameters<Parameters<SqlStore['runTransaction']>[0]>[0];
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export class PosSqlCheckoutRehearsal{
 constructor(private db:SqlStore,private readonly terminalTime?:string,private readonly commercialAuthorized=false){}
 private async auth(tx:SqlTx,a:CheckoutActor){
  if(!id(a.uid)||!id(a.branchId)||a.branchId==='ALL')throw Error('Invalid actor scope.');
  const u=await tx.get(this.db.collection('users').doc(a.uid)),b=await tx.get(this.db.collection('branches').doc(a.branchId));
  const p=u.data();if(b.data()?.active!==true||(!(this.db.cash&&separateCashierRecord(this.db,a,p))&&(!p||p.uid!==a.uid||p.active!==true||p.role!==a.role||p.branchId!==a.branchId)))throw Error('Staff authorization changed.');
 }
 private gstSettings(branchId:string){
  return this.db.collection('posInventory').doc(branchId).collection('settings').doc('gst');
 }
 private async readGstPolicy(tx:SqlTx,branchId:string,day:string,manifest:unknown){
  return registerGst((await tx.get(this.gstSettings(branchId))).data(),this.db.opening?manifest:undefined,day);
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
 async checkout(a:CheckoutActor,input:CheckoutInput,phoneUpi=false){
  this.db.assertActor(a);
  if(!id(input.txId)||!id(input.shiftId))throw Error('Invalid transaction ID.');
  const hash=digest(input),now=this.terminalTime??new Date().toISOString(),day=istDateKey(now);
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
   const gstPolicy=await this.readGstPolicy(tx,a.branchId,day,m);
   if(this.db.opening && !gstPolicy)throw Error('Current unregistered GST policy required');
   const billNumber='PNG-'+day.replace(/-/g,'')+'-'+input.txId;
   const book=this.db.opening?(await tx.get(root.collection('settings').doc('opening_catalog'))).data():undefined;
   const approvedRecipes=recipes.docs.map(d=>({...d.data(),id:d.id} as Recipe));
   const catalogue=openingProducts(products.docs.map(d=>({...d.data(),id:d.id} as Product)),book,approvedRecipes);
   if(this.db.cash&&input.lines.some(line=>!catalogue.some(p=>p.id===line.productId&&cashProduct(p,approvedRecipes))))
    throw Error('Insufficient verified resale stock.');
   const plan=planSharedCheckout({openingPolicy:this.db.opening,actor:a,input,shift:{...shift.data(),id:shift.id} as Shift,ingredients,batches,products:catalogue,recipes:approvedRecipes,finishedStockPresent:!finished.empty,finishedLots,production:sourceDocs.filter(d=>d.exists).map(d=>({...d.data(),id:d.id} as ProductionBatch)),productionJournals:[...journalDocs,...packingJournals].filter(d=>d.exists).map(d=>({...d.data(),id:d.id} as JournalEntry)),suppliers,adjustmentReview,gstPolicy,billNumber,day,now});
   const pending=phoneUpi?pendingUpi(plan.sale):null;
   if(pending&&(!this.commercialAuthorized||!this.db.cash||a.role!=='CASHIER'||Date.parse(now)<Date.parse(operationalOpeningAt)))throw Error('Commercial UPI unavailable');
   const changes=plan.batches.filter(l=>{const old=batches.find(b=>b.id===l.id);return !old||old.remainingQty!==l.remainingQty||old.remainingInvoiceValuePaise!==l.remainingInvoiceValuePaise;});
   const finishedChanges=plan.finishedLots.filter(l=>finishedLots.find(x=>x.id===l.id)?.qtyAvailable!==l.qtyAvailable);
   if(finishedChanges.length+changes.length+plan.movements.length+plan.journals.length+4+(pending?2:0)>450)throw Error('Transaction exceeds safe write limit.');
   const next=reconcileInventoryBaseline(a.branchId,ingredients,plan.batches);
   // All reads above. All writes below commit together or none do.
   for(const l of changes)tx.set(root.collection('lots').doc(l.id),l);
   for(const l of finishedChanges)tx.set(root.collection('finishedGoods').doc(l.id),l);
   for(const m of plan.movements)tx.create(root.collection('movements').doc(m.id),m);
   for(const j of plan.journals)tx.create(root.collection('journals').doc(j.id),j);
   tx.create(root.collection('sales').doc(plan.sale.id),plan.sale);
   if(pending){
    tx.create(root.collection('upiPending').doc(plan.sale.id),pending);
    if(pending.reference)tx.create(root.collection('upiRefs').doc(pending.merchant+'_'+pending.reference),{bill:plan.sale.id});
   }
   if(adjustmentRef&&adjustmentReview)tx.set(adjustmentRef,{...adjustmentReview,status:'CONSUMED',consumedAt:now});
   tx.set(root,{...m,...next,finishedDigest:finishedInventoryDigest(plan.finishedLots)});
   if(this.db.opening && plan.sale.taxPaise!==0)throw Error('GST unavailable at opening');
   if(plan.sale.receiptConsent && plan.sale.customerPhone){
    tx.create(root.collection('receiptOutbox').doc(plan.sale.id),{
     id:plan.sale.id,saleId:plan.sale.id,status:'QUEUED',channel:'POS_META',createdAt:now,attempts:0
    });
   }
   tx.create(ackRef,{actorUid:a.uid,hash,saleId:plan.sale.id,createdAt:now,...(this.db.opening&&this.commercialAuthorized&&Date.parse(now)>=Date.parse(operationalOpeningAt)?{financeMode:'COMMERCIAL_V1'}:{})});
   return {ok:true,saleId:plan.sale.id,deduplicated:false};
  });
 }
 async produce(a:CheckoutActor,key:string,input:SharedProductionInput){
  this.db.assertActor(a);
  if(!id(key)||!id(input.recipeId)||!canExecuteProduction(a.role))throw Error('Invalid production command.');
  const hash=digest(input),now=this.terminalTime??new Date().toISOString(),day=istDateKey(now);
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ackRef=root.collection('productionCommands').doc(key),ack=await tx.get(ackRef);
   if(ack.exists){const d=ack.data()!;if(d.actorUid!==a.uid||d.hash!==hash)throw Error('Production command conflict.');return {ok:true,productionId:key,deduplicated:true};}
   const manifest=await tx.get(root),master=await tx.get(this.db.collection('ingredients').limit(501)),raw=await tx.get(root.collection('lots').limit(1001)),fg=await tx.get(root.collection('finishedGoods').limit(501)),recipes=await tx.get(this.db.collection('bomRecipes').limit(501)),products=await tx.get(this.db.collection('products').limit(501));
   if(master.size>500||raw.size>1000||fg.size>500||recipes.size>500||products.size>500)throw Error('Inventory exceeds rehearsal limits.');
   const ingredients=master.docs.map(d=>({...d.data(),id:d.id} as Ingredient)),batches=raw.docs.map(d=>({...d.data(),id:d.id} as PurchaseBatch)),finished=fg.docs.map(d=>({...d.data(),id:d.id} as ValuedFinishedLot)),m=manifest.data() as InventoryBaselineManifest|undefined;
   assertInventoryBaseline(m,a.branchId,ingredients,batches);assertFinishedInventoryDigest(m,finished);
   const plan=planSharedProduction({id:key,input,actor:a,ingredients,batches,products:products.docs.map(d=>({...d.data(),id:d.id} as Product)),recipes:recipes.docs.map(d=>({...d.data(),id:d.id} as Recipe)),day,now});
   const changes=plan.batches.filter(l=>{const old=batches.find(x=>x.id===l.id);return !old||old.remainingQty!==l.remainingQty||old.remainingInvoiceValuePaise!==l.remainingInvoiceValuePaise;});
   if(changes.length+plan.movements.length+5>450)throw Error('Production exceeds safe write limit.');
   const next=reconcileInventoryBaseline(a.branchId,ingredients,plan.batches),finishedNext=plan.finished?[...finished,plan.finished]:finished;
   for(const l of changes)if(batches.some(x=>x.id===l.id))tx.set(root.collection('lots').doc(l.id),l);else tx.create(root.collection('lots').doc(l.id),l);
   if(plan.finished)tx.create(root.collection('finishedGoods').doc(plan.finished.id),plan.finished);
   for(const move of plan.movements)tx.create(root.collection('movements').doc(move.id),move);
   tx.create(root.collection('journals').doc(plan.journal.id),plan.journal);
   tx.create(this.db.collection('productionBatches').doc(key),plan.record);
   tx.set(root,{...m,...next,finishedDigest:finishedInventoryDigest(finishedNext)});
   tx.create(ackRef,{actorUid:a.uid,hash,productionId:key,createdAt:now});
   return {ok:true,productionId:key,deduplicated:false};
  });
 }
 async pack(a:CheckoutActor,key:string,input:PackingPlanInput){
  this.db.assertActor(a);
  if(!id(key)||!canExecuteProduction(a.role)||!id(input.batchId)||typeof input.notes!=='string'||input.notes.length>500||!Array.isArray(input.materials)||!input.materials.length||input.materials.length>100)throw Error('Invalid packing command.');
  const hash=digest(input),now=this.terminalTime??new Date().toISOString(),day=istDateKey(now);
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ackRef=root.collection('packingCommands').doc(key),ack=await tx.get(ackRef);
   if(ack.exists){const d=ack.data()!;if(d.actorUid!==a.uid||d.hash!==hash)throw Error('Packing command conflict.');return {ok:true,packingId:key,deduplicated:true};}
   const manifest=await tx.get(root),master=await tx.get(this.db.collection('ingredients').limit(501)),raw=await tx.get(root.collection('lots').limit(1001)),fg=await tx.get(root.collection('finishedGoods').limit(501));
   if(master.size>500||raw.size>1000||fg.size>500)throw Error('Inventory exceeds rehearsal limits.');
   const ingredients=master.docs.map(d=>({...d.data(),id:d.id} as Ingredient)),batches=raw.docs.map(d=>({...d.data(),id:d.id} as PurchaseBatch)),finished=fg.docs.map(d=>({...d.data(),id:d.id} as ValuedFinishedLot)),m=manifest.data() as InventoryBaselineManifest|undefined;
   assertInventoryBaseline(m,a.branchId,ingredients,batches);assertFinishedInventoryDigest(m,finished);
   const target=finished.find(l=>l.id===input.batchId);
   if(!target||!id(target.productId)||!id(target.recipeId))throw Error('Finished batch not found.');
   const sources=[...new Set(finished.map(l=>l.productionBatchId))],packed=finished.flatMap(l=>l.packing?[l.packing.id]:[]);
   if(sources.some(i=>!id(i))||packed.some(i=>!id(i)))throw Error('Missing production or packing provenance.');
   const production=await tx.getAll(...sources.map(i=>this.db.collection('productionBatches').doc(i!)));
   const journalDocs=await tx.getAll(...sources.map(i=>root.collection('journals').doc('je_prod_'+i)),...packed.map(i=>root.collection('journals').doc('je_pack_'+i)));
   const product=await tx.get(this.db.collection('products').doc(target.productId)),recipe=await tx.get(this.db.collection('bomRecipes').doc(target.recipeId));
   const plan=planSharedPacking({id:key,input,actor:a,ingredients,batches,finished,production:production.filter(d=>d.exists).map(d=>({...d.data(),id:d.id} as ProductionBatch)),journals:journalDocs.filter(d=>d.exists).map(d=>({...d.data(),id:d.id} as JournalEntry)),products:product.exists?[{...product.data(),id:product.id} as Product]:[],recipes:recipe.exists?[{...recipe.data(),id:recipe.id} as Recipe]:[],day,now});
   const changes=plan.batches.filter(l=>{const old=batches.find(x=>x.id===l.id);return old?.remainingQty!==l.remainingQty||old?.remainingInvoiceValuePaise!==l.remainingInvoiceValuePaise;});
   if(changes.length+plan.movements.length+5>450)throw Error('Packing exceeds safe transaction write limit.');
   const next=reconcileInventoryBaseline(a.branchId,ingredients,plan.batches);
   for(const l of changes)tx.set(root.collection('lots').doc(l.id),l);
   tx.set(root.collection('finishedGoods').doc(target.id),plan.finishedLots.find(l=>l.id===target.id)!);
   for(const movement of plan.movements)tx.create(root.collection('movements').doc(movement.id),movement);
   tx.create(root.collection('journals').doc(plan.journal.id),plan.journal);
   tx.create(root.collection('packingRecords').doc(key),plan.record);
   tx.set(root,{...m,...next,finishedDigest:finishedInventoryDigest(plan.finishedLots)});
   tx.create(ackRef,{actorUid:a.uid,hash,packingId:key,createdAt:now});
   return {ok:true,packingId:key,deduplicated:false};
  });
 }
 async refundPartial(a:CheckoutActor,saleId:string,key:string,input:PartialRefundInput){
  return this.recordSettledRefund(a,saleId,key,input,false);
 }
 // For a clean SQL start, a full prepared refund must use the same immutable
 // record, line allocation and explicit settlement references as a partial refund.
 // No automatic restocking or payment-provider confirmation is implied.
 async refundFullSettled(a:CheckoutActor,saleId:string,key:string,input:PartialRefundInput){
  return this.recordSettledRefund(a,saleId,key,input,true);
 }
 private async recordSettledRefund(a:CheckoutActor,saleId:string,key:string,input:PartialRefundInput,requireFull:boolean){
  this.db.assertActor(a);
  if(!id(saleId)||!id(key)||!input||Buffer.byteLength(JSON.stringify(input),'utf8')>32000)throw Error('Invalid refund command.');
  const hash=digest(requireFull?['FULL_SETTLED',saleId,input]:[saleId,input]),now=this.terminalTime??new Date().toISOString();
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ackRef=root.collection('refundCommands').doc(key),ack=await tx.get(ackRef);
   if(ack.exists){const d=ack.data()!;if(d.actorUid!==a.uid||d.hash!==hash)throw Error('Refund command conflict.');return {ok:true,saleId,refundId:key,deduplicated:true};}
   const saleRef=root.collection('sales').doc(saleId),snap=await tx.get(saleRef);
   if(!snap.exists)throw Error('Sale not found.');
   const sale=snap.data() as Sale;
   if(this.db.opening&&key.startsWith('refund_')&&key!=='refund_'+sale.id+'_'+(sale.sharedRefundSummary?.count??0))throw Error('Stale refund revision');
   const firstManaged=(await tx.get(root.collection('firstShiftLifecycle').doc('first'))).data();
   const managed=firstManaged?.shiftId===sale.shiftId?firstManaged:(await tx.get(root.collection('nextShiftLifecycle').doc(sale.shiftId))).data();
   if((this.db.opening||managed?.shiftId===sale.shiftId)&&(await tx.get(root.collection('blindShiftCounts').doc(sale.shiftId))).exists)throw Error('Managed first shift count submitted; refund requires separate settlement.');
   const originals=await tx.getAll(root.collection('journals').doc('je_sale_'+saleId),root.collection('journals').doc('je_cogs_'+saleId));
   const plan=planSharedPartialRefund(key,sale,originals.filter(d=>d.exists).map(d=>d.data() as JournalEntry),a,input,now);
   if(requireFull&&plan.sale.paymentStatus!=='REFUNDED')throw Error('Full refund must cover every remaining original line.');
   tx.set(saleRef,plan.sale);
   for(const j of plan.journals)tx.create(root.collection('journals').doc(j.id),j);
   tx.create(root.collection('refundRecords').doc(key),plan.record);
   tx.create(ackRef,{actorUid:a.uid,hash,saleId,refundId:key,createdAt:now});
   return {ok:true,saleId,refundId:key,deduplicated:false};
  });
 }
 // Legacy-format rehearsal only. Not publishable by the strict SQL export.
 // Use refundFullSettled for the new clean-start refund workflow.
 async refundPrepared(a:CheckoutActor,saleId:string,key:string,reason:string){
  this.db.assertActor(a);
  if(!id(saleId)||!id(key))throw Error('Invalid refund command.');
  const now=this.terminalTime??new Date().toISOString(),hash=digest([saleId,reason]);
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ackRef=root.collection('refundCommands').doc(key),ack=await tx.get(ackRef);
   if(ack.exists){const d=ack.data()!;if(d.actorUid!==a.uid||d.hash!==hash)throw Error('Refund command conflict.');return {ok:true,saleId,deduplicated:true};}
   const saleRef=root.collection('sales').doc(saleId),snap=await tx.get(saleRef);
   if(!snap.exists)throw Error('Sale not found.');
   const sale=snap.data() as Sale;
   const firstManaged=(await tx.get(root.collection('firstShiftLifecycle').doc('first'))).data();
   const managed=firstManaged?.shiftId===sale.shiftId?firstManaged:(await tx.get(root.collection('nextShiftLifecycle').doc(sale.shiftId))).data();
   if((this.db.opening||managed?.shiftId===sale.shiftId)&&(await tx.get(root.collection('blindShiftCounts').doc(sale.shiftId))).exists)throw Error('Managed first shift count submitted; refund requires separate settlement.');
   const originals=await tx.getAll(root.collection('journals').doc('je_sale_'+saleId),root.collection('journals').doc('je_cogs_'+saleId));
   const plan=planSharedPreparedRefund(sale,originals.filter(d=>d.exists).map(d=>d.data() as JournalEntry),a,reason,now);
   tx.set(saleRef,plan.sale);
   for(const j of plan.journals)tx.create(root.collection('journals').doc(j.id),j);
   tx.create(ackRef,{actorUid:a.uid,hash,saleId,createdAt:now});
   return {ok:true,saleId,deduplicated:false};
  });
 }
}
