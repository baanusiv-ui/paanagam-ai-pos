import {createHash} from 'node:crypto';
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import type {Ingredient,Product,Recipe,PurchaseBatch,Shift,Sale,JournalEntry,ProductionBatch,Supplier} from '../types/domain';
import {assertInventoryBaseline,reconcileInventoryBaseline} from './posInventoryBaseline';
import type {InventoryBaselineManifest} from './posInventoryBaseline';
import {planSharedCheckout,planSharedPreparedRefund} from '../engines/sharedCheckoutEngine';
import type {CheckoutActor,CheckoutInput} from '../engines/sharedCheckoutEngine';
import type {ValuedFinishedLot} from '../engines/sharedFinishedStock';
import {istDateKey} from '../utils/navigation';
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
// Not wired to a public or private HTTP route. Only emulator rehearsal may mutate this ledger.
// The read-only cutover manifest is never promoted or changed in a real project.
export class PosSharedCheckoutRepository{
 constructor(private db:Firestore){}
 private assertRehearsal(){
  if(!process.env.FIRESTORE_EMULATOR_HOST||process.env.NODE_ENV==='production')throw Error('Shared checkout is restricted to emulator rehearsal until legacy stock writers are retired.');
 }
 private async auth(tx:Transaction,a:CheckoutActor){
  if(!id(a.uid)||!id(a.branchId)||a.branchId==='ALL')throw Error('Invalid actor scope.');
  const u=await tx.get(this.db.collection('users').doc(a.uid)),b=await tx.get(this.db.collection('branches').doc(a.branchId));
  const p=u.data();if(!p||p.uid!==a.uid||p.active!==true||p.role!==a.role||p.branchId!==a.branchId||b.data()?.active!==true)throw Error('Staff authorization changed.');
 }
 async checkout(a:CheckoutActor,input:CheckoutInput){
  this.assertRehearsal();
  if(!id(input.txId)||!id(input.shiftId))throw Error('Invalid transaction ID.');
  const hash=digest(input),now=new Date().toISOString(),day=istDateKey(now);
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ackRef=root.collection('checkoutCommands').doc(input.txId),ack=await tx.get(ackRef);
   if(ack.exists){const d=ack.data()!;if(d.actorUid!==a.uid||d.hash!==hash)throw Error('Transaction ID conflict.');return {ok:true,saleId:input.txId,deduplicated:true};}
   const manifest=await tx.get(root),master=await tx.get(this.db.collection('ingredients').limit(501)),lots=await tx.get(root.collection('lots').limit(1001)),recipes=await tx.get(this.db.collection('bomRecipes').limit(501)),products=await tx.get(this.db.collection('products').limit(501)),finished=await tx.get(root.collection('finishedGoods').limit(501)),shift=await tx.get(this.db.collection('shifts').doc(input.shiftId));
   if(finished.size>500||master.size>500||lots.size>1000||recipes.size>500||products.size>500||!shift.exists)throw Error('Reconciled master or shift unavailable.');
   const ingredients=master.docs.map(d=>({...d.data(),id:d.id} as Ingredient)),batches=lots.docs.map(d=>({...d.data(),id:d.id} as PurchaseBatch));
   const m=manifest.data() as InventoryBaselineManifest|undefined;
   assertInventoryBaseline(m,a.branchId,ingredients,batches);
   const finishedLots=finished.docs.map(d=>({...d.data(),id:d.id} as ValuedFinishedLot));
   // Rehearsal-only exact provenance. Legacy finished inventory is not imported automatically.
   const sourceIds=[...new Set(finishedLots.map(l=>l.productionBatchId))];
   if(sourceIds.some(i=>!id(i)))throw Error('Finished production source missing.');
   const sourceDocs=sourceIds.length?await tx.getAll(...sourceIds.map(i=>this.db.collection('productionBatches').doc(i!))):[];
   const journalDocs=sourceIds.length?await tx.getAll(...sourceIds.map(i=>root.collection('journals').doc('je_prod_'+i))):[];
   const supplierState=await tx.get(this.db.collection('posProcurement').doc(a.branchId));
   const suppliers=(supplierState.data()?.suppliers??[]) as Supplier[];
   const billNumber='PNG-'+day.replace(/-/g,'')+'-'+input.txId;
   const plan=planSharedCheckout({actor:a,input,shift:{...shift.data(),id:shift.id} as Shift,ingredients,batches,products:products.docs.map(d=>({...d.data(),id:d.id} as Product)),recipes:recipes.docs.map(d=>({...d.data(),id:d.id} as Recipe)),finishedStockPresent:!finished.empty,finishedLots,production:sourceDocs.filter(d=>d.exists).map(d=>({...d.data(),id:d.id} as ProductionBatch)),productionJournals:journalDocs.filter(d=>d.exists).map(d=>({...d.data(),id:d.id} as JournalEntry)),suppliers,billNumber,day,now});
   const changes=plan.batches.filter(l=>{const old=batches.find(b=>b.id===l.id);return !old||old.remainingQty!==l.remainingQty||old.remainingInvoiceValuePaise!==l.remainingInvoiceValuePaise;});
   const finishedChanges=plan.finishedLots.filter(l=>finishedLots.find(x=>x.id===l.id)?.qtyAvailable!==l.qtyAvailable);
   if(finishedChanges.length+changes.length+plan.movements.length+plan.journals.length+3>450)throw Error('Transaction exceeds safe write limit.');
   const next=reconcileInventoryBaseline(a.branchId,ingredients,plan.batches);
   // All reads above. All writes below commit together or none do.
   for(const l of changes)tx.set(root.collection('lots').doc(l.id),l);
   for(const l of finishedChanges)tx.set(root.collection('finishedGoods').doc(l.id),l);
   for(const m of plan.movements)tx.create(root.collection('movements').doc(m.id),m);
   for(const j of plan.journals)tx.create(root.collection('journals').doc(j.id),j);
   tx.create(root.collection('sales').doc(plan.sale.id),plan.sale);
   tx.set(root,{...m,...next});
   tx.create(ackRef,{actorUid:a.uid,hash,saleId:plan.sale.id,createdAt:now});
   return {ok:true,saleId:plan.sale.id,deduplicated:false};
  });
 }
 async refundPrepared(a:CheckoutActor,saleId:string,key:string,reason:string){
  this.assertRehearsal();
  if(!id(saleId)||!id(key))throw Error('Invalid refund command.');
  const now=new Date().toISOString(),hash=digest([saleId,reason]);
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ackRef=root.collection('refundCommands').doc(key),ack=await tx.get(ackRef);
   if(ack.exists){const d=ack.data()!;if(d.actorUid!==a.uid||d.hash!==hash)throw Error('Refund command conflict.');return {ok:true,saleId,deduplicated:true};}
   const saleRef=root.collection('sales').doc(saleId),snap=await tx.get(saleRef);
   if(!snap.exists)throw Error('Sale not found.');
   const sale=snap.data() as Sale;
   const originals=await tx.getAll(root.collection('journals').doc('je_sale_'+saleId),root.collection('journals').doc('je_cogs_'+saleId));
   const plan=planSharedPreparedRefund(sale,originals.filter(d=>d.exists).map(d=>d.data() as JournalEntry),a,reason,now);
   tx.set(saleRef,plan.sale);
   for(const j of plan.journals)tx.create(root.collection('journals').doc(j.id),j);
   tx.create(ackRef,{actorUid:a.uid,hash,saleId,createdAt:now});
   return {ok:true,saleId,deduplicated:false};
  });
 }
}
