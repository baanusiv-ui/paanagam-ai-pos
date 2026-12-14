import {validAcknowledgedBillNumber} from './sharedOfflineCheckout';
import {createHash,randomUUID} from 'node:crypto';
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import type {Ingredient,Product,Recipe,PurchaseBatch,Shift,Sale,JournalEntry,ProductionBatch,Supplier} from '../types/domain';
import {assertInventoryBaseline,reconcileInventoryBaseline,finishedInventoryDigest,assertFinishedInventoryDigest} from './posInventoryBaseline';
import type {InventoryBaselineManifest} from './posInventoryBaseline';
import {planSharedCheckout,planSharedPreparedRefund} from '../engines/sharedCheckoutEngine';
import type {CheckoutActor,CheckoutInput} from '../engines/sharedCheckoutEngine';
import {canApproveAdjustment} from '../engines/billAdjustmentEngine';
import {canApprovePurchase} from '../engines/procurementEngine';
import {submitSharedAdjustment,reviewSharedAdjustment} from '../engines/sharedAdjustmentApproval';
import type {AdjustmentCart,SharedAdjustmentReview} from '../engines/sharedAdjustmentApproval';
import type {BillAdjustment} from '../engines/billAdjustmentEngine';
import {planSharedPartialRefund} from '../engines/sharedPartialRefund';
import type {PartialRefundInput} from '../engines/sharedPartialRefund';
import {planSharedProduction} from '../engines/sharedProductionEngine';
import type {SharedProductionInput} from '../engines/sharedProductionEngine';
import {planSharedPacking} from '../engines/sharedPackingEngine';
import type {PackingPlanInput} from '../engines/packingEngine';
import {isBatchEligibleForConsumption} from '../engines/fifoEngine';
import {normalizeUnit} from '../engines/unitConversionEngine';
import {cashRefundAmount,refundWithinDrawer,planDrawerAttribution,validateDrawerAttributions,drawerReview} from '../engines/sharedSettlementReview';
import type {DrawerAttribution} from '../engines/sharedSettlementReview';
import {reviewCashBankEvidence} from '../engines/sharedCashBankEvidence';
import type {PettyBaseline,PettyEvidence,BankEvidence} from '../engines/sharedCashBankEvidence';
import {dailySharedReport,reconcileSharedLedger,shiftSharedReview} from '../engines/sharedLedgerReport';
import type {LedgerRefund} from '../engines/sharedLedgerReport';
import {canViewFinancialSecrets,canAccessModule,canExecuteProduction} from '../utils/rbac';
import type {ValuedFinishedLot} from '../engines/sharedFinishedStock';
import {istDateKey} from '../utils/navigation';
import {resolveDormantGstPolicy} from '../engines/checkoutGstPolicy';
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
// Exposed only by explicitly gated authenticated emulator rehearsal routes.
// The read-only cutover manifest is never promoted or changed in a real project.
export class PosSharedCheckoutRepository{
 constructor(private db:Firestore){}
 private assertRehearsal(){
  if(!/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(process.env.FIRESTORE_EMULATOR_HOST??'')||process.env.NODE_ENV==='production')throw Error('Shared checkout is restricted to local emulator rehearsal until legacy stock writers are retired.');
 }
 private async auth(tx:Transaction,a:CheckoutActor){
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
 async setGstMode(a:CheckoutActor,input:unknown){
  this.assertRehearsal();
  if(a.role!=='OWNER'||a.branchId!=='branch_valayapatty')throw Error('Valayapatty owner required.');
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('GST mode required.');
  const data=input as Record<string,unknown>;
  const timestamp=new Date().toISOString(),revision=randomUUID();
  const next=data.mode==='STANDARD'
   ? {mode:'STANDARD' as const,revision}
   : resolveDormantGstPolicy({mode:data.mode,registration:data.registration,
      reviewReference:data.reviewReference,validThrough:data.validThrough,revision},istDateKey(timestamp));
  if(!next)throw Error('GST mode required.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   if(!(await tx.get(this.db.collection('admins').doc(a.uid))).exists)throw Error('Owner authorization changed.');
   const ref=this.gstSettings(a.branchId);
   const entry={...next,changedAt:timestamp,changedByUid:a.uid};
   tx.set(ref,entry);
   tx.create(ref.collection('history').doc(revision),entry);
   return {ok:true,mode:next.mode,revision};
  });
 }
 async checkoutContext(a:CheckoutActor){
  this.assertRehearsal();
  if(!canAccessModule(a.role,'pos_billing'))throw Error('Billing permission required.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const master=await tx.get(this.db.collection('products').limit(501));
   const shifts=await tx.get(this.db.collection('shifts').where('cashierUid','==',a.uid).limit(201));
   const gstPolicy=await this.readGstPolicy(tx,a.branchId,istDateKey(new Date().toISOString()));
   if(master.size>500||shifts.size>200)throw Error('Checkout context exceeds rehearsal bounds.');
   const open=shifts.docs.map(d=>({...d.data(),id:d.id} as Shift)).filter(s=>s.branchId===a.branchId&&s.cashierUid===a.uid&&s.status==='OPEN');
   if(open.length!==1)throw Error('Exactly one server-side open cashier shift is required.');
    const count=await tx.get(this.db.collection('posInventory').doc(a.branchId).collection('blindShiftCounts').doc(open[0].id));
    if(count.exists)throw Error('Shift cash count submitted; new checkout is held for review.');
   const products=master.docs.map(d=>({...d.data(),id:d.id} as Product)).filter(p=>p.available&&!p.modifierBomRules?.length).map(p=>({
    id:p.id,sku:p.sku,barcode:p.barcode,name:p.name,tamilName:p.tamilName,category:p.category,pricePaise:p.pricePaise,taxRatePercent:p.taxRatePercent,taxInclusive:p.taxInclusive,available:p.available,department:p.department,packagingCostPaise:0,description:'',allergens:[],isVeg:p.isVeg,modifiers:[],
    ...(p.sizeOptions?{sizeOptions:p.sizeOptions.map(s=>({variant:s.variant,label:s.label,pricePaise:s.pricePaise}))}:{}),
    ...(p.recipeId?{recipeId:p.recipeId}:{}),...(p.productType?{productType:p.productType}:{}),...(p.resaleIngredientId?{resaleIngredientId:p.resaleIngredientId}:{}),...(p.resaleSupplierId?{resaleSupplierId:p.resaleSupplierId}:{}),...(p.resaleStorageQtyPerSale!==undefined?{resaleStorageQtyPerSale:p.resaleStorageQtyPerSale}:{})
   }));
   return {scope:{uid:a.uid,branchId:a.branchId,shiftId:open[0].id},products,...(gstPolicy?{gstRevision:gstPolicy.revision}:{})};
  });
 }
 // Read-only recovery for an exact previously submitted checkout. Unknown is never marked synced.
 async reconcileCheckout(a:CheckoutActor,input:CheckoutInput){
  this.assertRehearsal();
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
 // Explicit retry of the same unacknowledged command, never a repriced or newly identified sale.
 async replayCheckout(a:CheckoutActor,input:CheckoutInput){
  this.assertRehearsal();
  const existing=await this.reconcileCheckout(a,input);
  if(existing.status==='ACKNOWLEDGED')return existing;
  if(typeof input.expectedQuoteFingerprint!=='string'||!input.expectedQuoteFingerprint||input.expectedQuoteFingerprint.length>32000)throw Error('Original checkout price snapshot required for replay.');
  await this.checkout(a,input);
  const ack=await this.reconcileCheckout(a,input);
  if(ack.status!=='ACKNOWLEDGED')throw Error('Replay has no durable acknowledgement.');
  return ack;
 }
 async productionContext(a:CheckoutActor){
  this.assertRehearsal();
  if(!canExecuteProduction(a.role)||!canAccessModule(a.role,'recipes_production'))throw Error('Production permission required.');
  const day=istDateKey(new Date().toISOString());
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),manifest=await tx.get(root),master=await tx.get(this.db.collection('ingredients').limit(501)),raw=await tx.get(root.collection('lots').limit(1001)),fg=await tx.get(root.collection('finishedGoods').limit(501)),rs=await tx.get(this.db.collection('bomRecipes').limit(501)),ps=await tx.get(this.db.collection('products').limit(501)),history=await tx.get(this.db.collection('productionBatches').where('branchId','==',a.branchId).limit(501));
   if(master.size>500||raw.size>1000||fg.size>500||rs.size>500||ps.size>500||history.size>500)throw Error('Production context exceeds rehearsal limits.');
   const ingredients=master.docs.map(d=>({...d.data(),id:d.id} as Ingredient)),batches=raw.docs.map(d=>({...d.data(),id:d.id} as PurchaseBatch)),finished=fg.docs.map(d=>({...d.data(),id:d.id} as ValuedFinishedLot)),m=manifest.data() as InventoryBaselineManifest|undefined,recipes=rs.docs.map(d=>({...d.data(),id:d.id} as Recipe)),products=ps.docs.map(d=>({...d.data(),id:d.id} as Product)),production=history.docs.map(d=>({...d.data(),id:d.id} as ProductionBatch));
   assertInventoryBaseline(m,a.branchId,ingredients,batches);assertFinishedInventoryDigest(m,finished);
   const choices=recipes.filter(r=>r.approved&&Number.isSafeInteger(r.version)&&r.version>0).flatMap(r=>{
    const semi=r.targetType==='SEMI_FINISHED',ing=ingredients.find(i=>i.id===r.semiFinishedIngredientId&&i.active!==false&&i.semiFinishedRecipeId===r.id&&i.defaultClassification==='SEMI_FINISHED'),product=products.find(p=>p.id===r.productId&&p.recipeId===r.id&&p.productType!=='RESALE');
    if(semi?!ing:!product)return [];
    return [{id:r.id,name:r.name||(semi?ing!.name:product!.name),version:r.version,semi,unit:semi?normalizeUnit(ing!.storageUnit||ing!.unit):'nos'}];
   });
   const lots=finished.map(l=>{
    const product=products.find(p=>p.id===l.productId),recipe=recipes.find(r=>r.id===l.recipeId&&r.approved),source=production.find(p=>p.id===l.productionBatchId&&p.status==='COMPLETED'),policy=product?.sharedPackingPolicy;
    const eligible=!!(product&&recipe&&source&&policy&&policy.recipeVersion===recipe.version&&source.recipeVersion===recipe.version&&policy.materials.length&&!l.packing&&l.qtyAvailable===l.initialQty&&isBatchEligibleForConsumption(l,a.branchId,day));
    return {id:l.id,name:product?.name??l.productId,batchNumber:l.batchNumber,qtyAvailable:l.qtyAvailable,initialQty:l.initialQty,expiryDate:l.expiryDate,packed:!!l.packing,eligible,materials:eligible?policy!.materials.map(x=>({ingredientId:x.ingredientId,qtyPerPack:x.qtyPerPack,name:ingredients.find(i=>i.id===x.ingredientId)?.name??x.ingredientId})):[]};
   });
   return {uid:a.uid,branchId:a.branchId,day,recipes:choices,lots,history:production.sort((x,y)=>y.createdAt.localeCompare(x.createdAt)).slice(0,100).map(x=>({id:x.id,batchNumber:x.batchNumber,recipeId:x.semiFinishedRecipeId,actualQty:x.actualYieldQtyBase,plannedQty:x.plannedQtyBase,unit:x.unit,expiryDate:x.expiryDate,status:x.status,createdAt:x.createdAt}))};
  });
 }
 async produce(a:CheckoutActor,key:string,input:SharedProductionInput){
  this.assertRehearsal();
  if(!id(key)||!id(input.recipeId)||!canExecuteProduction(a.role))throw Error('Invalid production command.');
  const hash=digest(input),now=new Date().toISOString(),day=istDateKey(now);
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
 async checkout(a:CheckoutActor,input:CheckoutInput){
  this.assertRehearsal();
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
 private async reportingLedger(tx:Transaction,branchId:string){
  const root=this.db.collection('posInventory').doc(branchId),sales=await tx.get(root.collection('sales').limit(1001)),refunds=await tx.get(root.collection('refundRecords').limit(1001)),journals=await tx.get(root.collection('journals').limit(5001));
  if(sales.size>1000||refunds.size>1000||journals.size>5000)throw Error('Report capacity exceeded; paginated reconciliation required.');
  const s=sales.docs.map(d=>({...d.data(),id:d.id} as Sale)),r=refunds.docs.map(d=>({...d.data(),id:d.id} as LedgerRefund)),j=journals.docs.map(d=>({...d.data(),id:d.id} as JournalEntry));
  return {sales:s,refunds:r,journals:j};
 }
 async dailyReport(a:CheckoutActor,day:string){
  this.assertRehearsal();
  if(!canViewFinancialSecrets(a.role)||!canAccessModule(a.role,'reports'))throw Error('Financial report permission required.');
  return this.db.runTransaction(async tx=>{await this.auth(tx,a);const l=await this.reportingLedger(tx,a.branchId);return dailySharedReport(a.branchId,day,l.sales,l.refunds,l.journals);});
 }
 async settlementContext(a:CheckoutActor){
  this.assertRehearsal();
  if(!canViewFinancialSecrets(a.role)||!canAccessModule(a.role,'shift_cash'))throw Error('Settlement review permission required.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const ledger=await this.reportingLedger(tx,a.branchId);
   reconcileSharedLedger(a.branchId,ledger.sales,ledger.refunds,ledger.journals);
   const root=this.db.collection('posInventory').doc(a.branchId),snap=await tx.get(root.collection('drawerAttributions').limit(1001)),sd=await tx.get(this.db.collection('shifts').where('branchId','==',a.branchId).limit(201));
   if(snap.size>1000||sd.size>200)throw Error('Settlement review capacity exceeded.');
   const rows=snap.docs.map(d=>d.data() as DrawerAttribution),shifts=sd.docs.map(d=>({...d.data(),id:d.id} as Shift));
   validateDrawerAttributions(a.branchId,ledger.refunds,shifts,rows);
   const pb=await tx.get(root.collection('pettyOpeningEvidence').limit(201)),pe=await tx.get(root.collection('pettyMovementEvidence').limit(1001)),be=await tx.get(root.collection('bankSettlementEvidence').limit(1001));
   if(pb.size>200||pe.size>1000||be.size>1000)throw Error('Evidence review capacity exceeded.');
   const cashBank=reviewCashBankEvidence(a.branchId,shifts,ledger.sales,ledger.refunds,ledger.journals,pb.docs.map(d=>d.data() as PettyBaseline),pe.docs.map(d=>({...d.data(),id:d.id} as PettyEvidence)),be.docs.map(d=>({...d.data(),id:d.id} as BankEvidence)));
   return {cashBank,pendingRefunds:ledger.refunds.filter(r=>cashRefundAmount(r)>0&&!rows.some(x=>x.refundId===r.id)).map(r=>({id:r.id,saleId:r.saleId,createdAt:r.createdAt,cashPaise:cashRefundAmount(r),eligibleShifts:shifts.filter(s=>refundWithinDrawer(r,s)).map(s=>({id:s.id,cashierUid:s.cashierUid,canReview:canApproveAdjustment(a.role)&&r.actorUid!==a.uid&&s.cashierUid!==a.uid}))})),attributions:rows,drawers:shifts.map(s=>({shiftId:s.id,...drawerReview(s,ledger.sales,ledger.refunds,rows)})),pettyCashStatus:'SOURCE_RECONCILIATION_REQUIRED',bankStatus:'STATEMENT_AND_PROVIDER_EVIDENCE_REQUIRED',finalSettlementAllowed:false};
  });
 }
 async attributeDrawer(a:CheckoutActor,refundId:string,shiftId:string,evidenceRef:string){
  this.assertRehearsal();
  if(!id(refundId)||!id(shiftId)||!canApproveAdjustment(a.role)||typeof evidenceRef!=='string')throw Error('Invalid drawer review.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ref=root.collection('drawerAttributions').doc(refundId),prior=await tx.get(ref);
   if(prior.exists){const r=prior.data()!;if(r.reviewerUid!==a.uid||r.shiftId!==shiftId||r.evidenceRef!==evidenceRef.trim())throw Error('Refund drawer already attributed; independent correction required.');return {ok:true,refundId,deduplicated:true};}
   const ledger=await this.reportingLedger(tx,a.branchId);reconcileSharedLedger(a.branchId,ledger.sales,ledger.refunds,ledger.journals);
   const r=ledger.refunds.find(x=>x.id===refundId),sd=await tx.get(this.db.collection('shifts').doc(shiftId));
   if(!r||!sd.exists)throw Error('Refund or paying shift not found.');
   const row=planDrawerAttribution(a,r,{...sd.data(),id:sd.id} as Shift,evidenceRef,new Date().toISOString());
   // Attribution links an existing cash reversal; it must never post a second financial journal.
   tx.create(ref,row);
   return {ok:true,refundId,deduplicated:false};
  });
 }
 // Restricted first shift: zero opening floats only, no inferred capital or cash transfer.
 private firstShiftEvidence(a:CheckoutActor,shiftId:unknown,reference:unknown){
  this.assertRehearsal();
  if(a.branchId!=='branch_valayapatty'||!id(shiftId)||typeof reference!=='string'||!/^[A-Za-z0-9_.\/-]{1,100}$/.test(reference))throw Error('Explicit scoped first-shift evidence required.');
 }
 async submitFirstShiftOpening(a:CheckoutActor,input:{shiftId:string;deviceId:string;openingCashPaise:number;openingPettyCashPaise:number;evidenceRef:string}){
  this.firstShiftEvidence(a,input?.shiftId,input?.evidenceRef);
  if(a.role!=='CASHIER'||!id(input.deviceId)||input.openingCashPaise!==0||input.openingPettyCashPaise!==0)throw Error('Cashier must explicitly confirm zero opening floats; nonzero float transfer requires separate accounting.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ref=root.collection('firstShiftLifecycle').doc('first'),prior=await tx.get(ref);
   const request={shiftId:input.shiftId,deviceId:input.deviceId,openingCashPaise:0,openingPettyCashPaise:0,evidenceRef:input.evidenceRef,cashierUid:a.uid};
   const hash=digest(request);
   if(prior.exists){if(prior.data()?.hash!==hash)throw Error('First shift request conflict.');return {ok:true,shiftId:input.shiftId,status:prior.data()?.state,deduplicated:true};}
   const baseline=await tx.get(root),shifts=await tx.get(this.db.collection('shifts').where('branchId','==',a.branchId).limit(1)),sales=await tx.get(root.collection('sales').limit(1));
   if(baseline.data()?.state!=='RECONCILED_READ_ONLY'||baseline.data()?.legacyWritesFrozen!==true||!shifts.empty||!sales.empty)throw Error('Reconciled first opening only; existing shifts require migration.');
   tx.create(ref,{...request,hash,state:'SUBMITTED',submittedAt:new Date().toISOString()});
   return {ok:true,shiftId:input.shiftId,status:'SUBMITTED',deduplicated:false};
  });
 }
 async approveFirstShiftOpening(a:CheckoutActor,shiftId:string,approvalRef:string){
  this.firstShiftEvidence(a,shiftId,approvalRef);
  if(a.role!=='OWNER')throw Error('Independent outlet owner required.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   if(!(await tx.get(this.db.collection('admins').doc(a.uid))).exists)throw Error('Owner authorization changed.');
   const root=this.db.collection('posInventory').doc(a.branchId),ref=root.collection('firstShiftLifecycle').doc('first'),prior=await tx.get(ref),r=prior.data(),shiftRef=this.db.collection('shifts').doc(shiftId),shift=await tx.get(shiftRef);
   if(!r||r.shiftId!==shiftId||r.cashierUid===a.uid||!id(r.cashierUid))throw Error('Independent first shift approval required.');
   if(r.state==='OPEN'||r.state==='CLOSED'){if(r.openedBy!==a.uid||r.approvalRef!==approvalRef||!shift.exists||shift.data()?.cashierUid!==r.cashierUid||shift.data()?.branchId!==a.branchId)throw Error('Opening acknowledgement conflict.');return {ok:true,shiftId,deduplicated:true};}
   const cashier=await tx.get(this.db.collection('users').doc(r.cashierUid)),baseline=await tx.get(root),shifts=await tx.get(this.db.collection('shifts').where('branchId','==',a.branchId).limit(1)),sales=await tx.get(root.collection('sales').limit(1));
   const request={shiftId:r.shiftId,deviceId:r.deviceId,openingCashPaise:r.openingCashPaise,openingPettyCashPaise:r.openingPettyCashPaise,evidenceRef:r.evidenceRef,cashierUid:r.cashierUid};
   if(r.state!=='SUBMITTED'||r.hash!==digest(request)||r.openingCashPaise!==0||r.openingPettyCashPaise!==0||!id(r.deviceId)||cashier.data()?.uid!==r.cashierUid||cashier.data()?.active!==true||cashier.data()?.role!=='CASHIER'||cashier.data()?.branchId!==a.branchId||baseline.data()?.state!=='RECONCILED_READ_ONLY'||baseline.data()?.legacyWritesFrozen!==true||shift.exists||!shifts.empty||!sales.empty)throw Error('First shift opening evidence or staff changed.');
   const openedAt=new Date().toISOString();
   const record:Shift={id:shiftId,branchId:a.branchId,cashierUid:r.cashierUid,cashierName:typeof cashier.data()?.displayName==='string'?cashier.data()!.displayName:'Verified cashier',deviceId:r.deviceId,status:'OPEN',openingCashPaise:0,openingPettyCashPaise:0,openedAt};
   tx.create(shiftRef,record);
   tx.create(root.collection('pettyOpeningEvidence').doc(shiftId),{shiftId,branchId:a.branchId,openingPaise:0,sourceRef:r.evidenceRef,preparedBy:r.cashierUid,reviewedBy:a.uid});
   tx.update(ref,{state:'OPEN',openedAt,openedBy:a.uid,approvalRef});
   return {ok:true,shiftId,deduplicated:false};
  });
 }
 // Full drawer carry-forward only. No new cash, partial withdrawals or petty transfers.
 async submitNextShiftHandover(a:CheckoutActor,input:{shiftId:string;previousShiftId:string;deviceId:string;openingCashPaise:number;evidenceRef:string}){
  this.firstShiftEvidence(a,input?.shiftId,input?.evidenceRef);
  if(a.role!=='CASHIER'||!id(input.previousShiftId)||!id(input.deviceId)||input.shiftId===input.previousShiftId||!Number.isSafeInteger(input.openingCashPaise)||input.openingCashPaise<0)throw Error('Cashier drawer count required.');
  const request={shiftId:input.shiftId,previousShiftId:input.previousShiftId,cashierUid:a.uid,deviceId:input.deviceId,openingCashPaise:input.openingCashPaise,evidenceRef:input.evidenceRef},hash=digest(request);
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ref=root.collection('shiftHandoverRequests').doc(input.shiftId),prior=await tx.get(ref);
   if(prior.exists){if(prior.data()?.hash!==hash)throw Error('Handover request conflict.');return {ok:true,shiftId:input.shiftId,deduplicated:true};}
   const previous=(await tx.get(this.db.collection('shifts').doc(input.previousShiftId))).data(),claim=await tx.get(root.collection('shiftHandoverClaims').doc(input.previousShiftId)),next=await tx.get(this.db.collection('shifts').doc(input.shiftId));
   if(!previous||previous.branchId!==a.branchId||previous.status!=='CLOSED'||previous.countedSalesCashPaise!==input.openingCashPaise||claim.exists||next.exists)throw Error('Count must match an unclaimed closed drawer.');
   tx.create(ref,{...request,hash,submittedAt:new Date().toISOString()});
   return {ok:true,shiftId:input.shiftId,deduplicated:false};
  });
 }
 async openNextShift(a:CheckoutActor,input:{shiftId:string;previousShiftId:string;cashierUid:string;deviceId:string;openingCashPaise:number;evidenceRef:string}){
  this.firstShiftEvidence(a,input?.shiftId,input?.evidenceRef);
  if(a.role!=='OWNER'||!id(input.previousShiftId)||!id(input.cashierUid)||a.uid===input.cashierUid||!id(input.deviceId)||input.shiftId===input.previousShiftId||!Number.isSafeInteger(input.openingCashPaise)||input.openingCashPaise<0)throw Error('Independent owner and exact drawer handover required.');
  const request={shiftId:input.shiftId,previousShiftId:input.previousShiftId,cashierUid:input.cashierUid,deviceId:input.deviceId,openingCashPaise:input.openingCashPaise,evidenceRef:input.evidenceRef};
  const hash=digest(request);
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   if(!(await tx.get(this.db.collection('admins').doc(a.uid))).exists)throw Error('Owner authorization changed.');
   const root=this.db.collection('posInventory').doc(a.branchId),ref=root.collection('nextShiftLifecycle').doc(input.shiftId),claim=root.collection('shiftHandoverClaims').doc(input.previousShiftId),prior=await tx.get(ref),claimed=await tx.get(claim);
   const shiftRef=this.db.collection('shifts').doc(input.shiftId),shift=await tx.get(shiftRef);
   if(prior.exists||claimed.exists){
    if(!prior.exists||!claimed.exists||prior.data()?.hash!==hash||prior.data()?.openedBy!==a.uid||claimed.data()?.nextShiftId!==input.shiftId||!shift.exists||shift.data()?.branchId!==a.branchId||shift.data()?.cashierUid!==input.cashierUid||shift.data()?.openingCashPaise!==input.openingCashPaise)throw Error('Handover command conflict.');
    return {ok:true,shiftId:input.shiftId,deduplicated:true};
   }
   const submitted=(await tx.get(root.collection('shiftHandoverRequests').doc(input.shiftId))).data();
   if(!submitted||submitted.hash!==hash||submitted.cashierUid!==input.cashierUid||submitted.shiftId!==input.shiftId)throw Error('Matching independent cashier handover submission required.');
   const previous=(await tx.get(this.db.collection('shifts').doc(input.previousShiftId))).data() as Shift|undefined;
   const first=(await tx.get(root.collection('firstShiftLifecycle').doc('first'))).data();
   const audit=first?.shiftId===input.previousShiftId?first:(await tx.get(root.collection('nextShiftLifecycle').doc(input.previousShiftId))).data();
   const cashier=(await tx.get(this.db.collection('users').doc(input.cashierUid))).data(),baseline=(await tx.get(root)).data(),all=await tx.get(this.db.collection('shifts').where('branchId','==',a.branchId).limit(201));
   if(!previous||previous.id!==input.previousShiftId||previous.branchId!==a.branchId||previous.status!=='CLOSED'||previous.cashVariancePaise!==0||previous.openingPettyCashPaise!==0||!audit||audit.shiftId!==previous.id||audit.state!=='CLOSED'||audit.closedAt!==previous.closedAt||audit.expectedCashPaise!==input.openingCashPaise||previous.countedSalesCashPaise!==input.openingCashPaise||!Number.isFinite(Date.parse(previous.closedAt??''))||!cashier||cashier.uid!==input.cashierUid||cashier.active!==true||cashier.role!=='CASHIER'||cashier.branchId!==a.branchId||baseline?.state!=='RECONCILED_READ_ONLY'||baseline.legacyWritesFrozen!==true||shift.exists||all.size>200||all.docs.some(d=>d.data().status!=='CLOSED'))throw Error('Exact reviewed predecessor and no open shift required.');
   // No external cash movement is represented: the same counted drawer remains in the outlet.
   const openedAt=new Date().toISOString();
   if(Date.parse(openedAt)<Date.parse(previous.closedAt!))throw Error('Invalid handover time.');
   const record:Shift={id:input.shiftId,branchId:a.branchId,cashierUid:input.cashierUid,cashierName:typeof cashier.displayName==='string'?cashier.displayName:'Verified cashier',deviceId:input.deviceId,status:'OPEN',openingCashPaise:input.openingCashPaise,openingPettyCashPaise:0,openedAt};
   tx.create(shiftRef,record);
   tx.create(ref,{...request,hash,state:'OPEN',openedAt,openedBy:a.uid,approvalRef:input.evidenceRef});
   tx.create(claim,{previousShiftId:input.previousShiftId,nextShiftId:input.shiftId,amountPaise:input.openingCashPaise,reviewedBy:a.uid,evidenceRef:input.evidenceRef});
   tx.create(root.collection('pettyOpeningEvidence').doc(input.shiftId),{shiftId:input.shiftId,branchId:a.branchId,openingPaise:0,sourceRef:input.evidenceRef,preparedBy:input.cashierUid,reviewedBy:a.uid});
   return {ok:true,shiftId:input.shiftId,deduplicated:false};
  });
 }
 async closeNextShift(a:CheckoutActor,shiftId:string,reviewRef:string,offlineQueueRef:string){
  return this.closeManagedShift(a,shiftId,reviewRef,offlineQueueRef,false);
 }
 async closeFirstShift(a:CheckoutActor,shiftId:string,reviewRef:string,offlineQueueRef:string){
  return this.closeManagedShift(a,shiftId,reviewRef,offlineQueueRef,true);
 }
 private async closeManagedShift(a:CheckoutActor,shiftId:string,reviewRef:string,offlineQueueRef:string,first:boolean){
  this.firstShiftEvidence(a,shiftId,reviewRef);this.firstShiftEvidence(a,shiftId,offlineQueueRef);
  if(a.role!=='OWNER')throw Error('Independent owner close review required.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   if(!(await tx.get(this.db.collection('admins').doc(a.uid))).exists)throw Error('Owner authorization changed.');
   const root=this.db.collection('posInventory').doc(a.branchId),ref=first?root.collection('firstShiftLifecycle').doc('first'):root.collection('nextShiftLifecycle').doc(shiftId),prior=await tx.get(ref),r=prior.data(),shiftRef=this.db.collection('shifts').doc(shiftId),snap=await tx.get(shiftRef),s=snap.data() as Shift|undefined;
   if(!r||r.shiftId!==shiftId||!s||s.branchId!==a.branchId||s.cashierUid!==r.cashierUid||s.cashierUid===a.uid)throw Error('Independent managed shift close required.');
   if(r.state==='CLOSED'){if(r.closedBy!==a.uid||r.reviewRef!==reviewRef||r.offlineQueueRef!==offlineQueueRef||s.status!=='CLOSED'||s.closedAt!==r.closedAt)throw Error('Close acknowledgement conflict.');return {ok:true,shiftId,deduplicated:true,finalSettlementAllowed:false};}
   const count=(await tx.get(root.collection('blindShiftCounts').doc(shiftId))).data(),ledger=await this.reportingLedger(tx,a.branchId),petty=await tx.get(root.collection('pettyMovementEvidence').limit(1)),legacyPetty=await tx.get(this.db.collection('pettyCashExpenses').where('branchId','==',a.branchId).limit(1)),baseline=(await tx.get(root.collection('pettyOpeningEvidence').doc(shiftId))).data();
   if(r.state!=='OPEN'||s.status!=='OPEN'||s.openingCashPaise!==r.openingCashPaise||!Number.isSafeInteger(s.openingCashPaise)||s.openingCashPaise<0||s.openingPettyCashPaise!==0||!count||count.actorUid!==s.cashierUid||count.branchId!==a.branchId||count.shiftId!==shiftId||count.status!=='REVIEW_REQUIRED'||!Number.isSafeInteger(count.countedSalesCashPaise)||count.countedSalesCashPaise<0||!baseline||baseline.openingPaise!==0||baseline.preparedBy!==s.cashierUid||baseline.reviewedBy!==r.openedBy||!petty.empty||!legacyPetty.empty)throw Error('Complete blind count and zero petty movement evidence required.');
   reconcileSharedLedger(a.branchId,ledger.sales,ledger.refunds,ledger.journals);
   const countedAt=Date.parse(count.createdAt),openedAt=Date.parse(s.openedAt),now=new Date().toISOString();
   if(!Number.isFinite(countedAt)||!Number.isFinite(openedAt)||countedAt<openedAt||countedAt>Date.parse(now)||ledger.refunds.length||ledger.sales.some(x=>x.shiftId===shiftId?(x.cashierUid!==s.cashierUid||Date.parse(x.createdAt)<openedAt||Date.parse(x.createdAt)>countedAt):(first||Date.parse(x.createdAt)>openedAt))||ledger.journals.some(j=>j.lines.some(l=>l.accountCode==='1020'||l.accountCode==='1010'&&!j.id.startsWith('je_sale_'))))throw Error('Refunds, cash movements or out-of-window sales require separate settlement.');
   const expected=drawerReview(s,ledger.sales,[],[]).drawerSubtotalPaise;
   if(expected!==count.countedSalesCashPaise)throw Error('Cash variance requires separate review; no automatic adjustment.');
   tx.update(shiftRef,{status:'CLOSED',closedAt:now,countedSalesCashPaise:count.countedSalesCashPaise,cashVariancePaise:0});
   tx.update(ref,{state:'CLOSED',closedBy:a.uid,closedAt:now,reviewRef,offlineQueueRef,expectedCashPaise:expected,finalSettlementAllowed:false});
   return {ok:true,shiftId,deduplicated:false,finalSettlementAllowed:false};
  });
 }
 async shiftReviewContext(a:CheckoutActor){
  this.assertRehearsal();
  if(!canAccessModule(a.role,'shift_cash'))throw Error('Shift review permission required.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const manager=canViewFinancialSecrets(a.role),q=this.db.collection('shifts').where('branchId','==',a.branchId),docs=await tx.get((manager?q:q.where('cashierUid','==',a.uid)).limit(201));
   if(docs.size>200)throw Error('Shift context capacity exceeded.');
   const root=this.db.collection('posInventory').doc(a.branchId),counts=await tx.get(root.collection('blindShiftCounts').limit(201));if(counts.size>200)throw Error('Count history capacity exceeded.');
   const ledger=manager?await this.reportingLedger(tx,a.branchId):null;
   if(ledger)reconcileSharedLedger(a.branchId,ledger.sales,ledger.refunds,ledger.journals);
   return docs.docs.map(d=>({...d.data(),id:d.id} as Shift)).filter(s=>manager||s.cashierUid===a.uid).map(s=>{
    const c=counts.docs.find(d=>d.id===s.id)?.data();
    return {id:s.id,status:s.status,openedAt:s.openedAt,cashierUid:s.cashierUid,submitted:!!c,...(manager&&ledger?{review:shiftSharedReview(s,ledger.sales,ledger.refunds),countedSalesCashPaise:c?.countedSalesCashPaise??null,countedAt:c?.createdAt??null}:{})};
   });
  });
 }
 async submitBlindShiftCount(a:CheckoutActor,shiftId:string,countedSalesCashPaise:number){
  this.assertRehearsal();
  if(!id(shiftId)||!canAccessModule(a.role,'shift_cash')||!Number.isSafeInteger(countedSalesCashPaise)||countedSalesCashPaise<0)throw Error('Valid blind count required.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ref=root.collection('blindShiftCounts').doc(shiftId),prior=await tx.get(ref),shift=await tx.get(this.db.collection('shifts').doc(shiftId)),s=shift.data() as Shift|undefined;
   if(!s||s.branchId!==a.branchId||s.cashierUid!==a.uid)throw Error('Assigned cashier shift required.');
   if(prior.exists){if(prior.data()?.actorUid!==a.uid||prior.data()?.countedSalesCashPaise!==countedSalesCashPaise)throw Error('Count already submitted; independent review required.');return {ok:true,shiftId,deduplicated:true};}
   if(s.status!=='OPEN')throw Error('Open shift required.');
   tx.create(ref,{shiftId,branchId:a.branchId,actorUid:a.uid,countedSalesCashPaise,createdAt:new Date().toISOString(),status:'REVIEW_REQUIRED'});
   return {ok:true,shiftId,deduplicated:false};
  });
 }
 async adjustmentContext(a:CheckoutActor){
  this.assertRehearsal();
  if(!canAccessModule(a.role,'pos_billing')&&!canApproveAdjustment(a.role))throw Error('Bill adjustment permission required.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),docs=await tx.get(root.collection('adjustmentReviews').limit(501));
   if(docs.size>500)throw Error('Adjustment review capacity exceeded.');
   const reviews=docs.docs.map(d=>d.data() as SharedAdjustmentReview).filter(r=>r.requester.branchId===a.branchId&&(r.requester.uid===a.uid||canApproveAdjustment(a.role))).sort((x,y)=>y.createdAt.localeCompare(x.createdAt));
   return reviews.map(r=>({id:r.id,requesterUid:r.requester.uid,cart:r.cart,adjustment:r.adjustment,status:r.status,createdAt:r.createdAt,reviewedAt:r.reviewedAt??null,quote:r.quote}));
  });
 }
 async refundContext(a:CheckoutActor){
  this.assertRehearsal();
  if(!canApprovePurchase(a.role))throw Error('Manager refund permission required.');
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),docs=await tx.get(root.collection('sales').orderBy('createdAt','desc').limit(100));
   return docs.docs.map(d=>d.data() as Sale).filter(s=>s.branchId===a.branchId).map(s=>({id:s.id,billNumber:s.billNumber,createdAt:s.createdAt,paymentStatus:s.paymentStatus,totalPaise:s.totalPaise,items:s.items.map((l,i)=>({index:i,name:l.name,qty:l.qty,netPaise:l.lineTotalPaise-l.taxPaise,taxPaise:l.taxPaise,refundedQty:s.sharedRefundSummary?.quantities[i]??0})),tenders:s.paymentSplits.filter(t=>['CASH','UPI','CARD'].includes(t.method)).map(t=>({method:t.method,remainingPaise:t.amountPaise-(s.sharedRefundSummary?.tenders[t.method as 'CASH'|'UPI'|'CARD']??0)}))}));
  });
 }
 async submitAdjustment(a:CheckoutActor,key:string,cart:AdjustmentCart,adjustment:BillAdjustment){
  this.assertRehearsal();
  if(!id(key)||!id(cart.shiftId)||!id(cart.txId)||!Array.isArray(cart.lines)||cart.lines.length>50||!adjustment||typeof adjustment.reason!=='string'||adjustment.reason.length>500||!['FIXED','COMPLIMENTARY'].includes(adjustment.kind)||Buffer.byteLength(JSON.stringify([cart,adjustment]),'utf8')>32000)throw Error('Invalid adjustment request.');
  const hash=digest([cart,adjustment]),now=new Date().toISOString();
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ref=root.collection('adjustmentReviews').doc(key),prior=await tx.get(ref);
   if(prior.exists){const d=prior.data()!;if(d.requester?.uid!==a.uid||d.requestHash!==hash)throw Error('Adjustment request conflict.');return {ok:true,reviewId:key,deduplicated:true};}
   if(await this.readGstPolicy(tx,a.branchId,istDateKey(now)))throw Error('Separate adjustment approval is unavailable in dormant GST mode.');
   const shift=await tx.get(this.db.collection('shifts').doc(cart.shiftId)),products=await tx.get(this.db.collection('products').limit(501)),sale=await tx.get(root.collection('sales').doc(cart.txId));
   if(!shift.exists||products.size>500||sale.exists)throw Error('Shift, catalog or cart unavailable.');
   const review=submitSharedAdjustment(key,a,cart,products.docs.map(d=>({...d.data(),id:d.id} as Product)),{...shift.data(),id:shift.id} as Shift,adjustment,now);
   tx.create(ref,{...review,requestHash:hash});
   return {ok:true,reviewId:key,deduplicated:false};
  });
 }
 async reviewAdjustment(a:CheckoutActor,reviewId:string,decision:'APPROVE'|'REJECT',note:string){
  this.assertRehearsal();
  if(!id(reviewId))throw Error('Invalid review ID.');
  const now=new Date().toISOString();
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const ref=this.db.collection('posInventory').doc(a.branchId).collection('adjustmentReviews').doc(reviewId),snap=await tx.get(ref);
   if(!snap.exists)throw Error('Adjustment review missing.');
   const review=snap.data() as SharedAdjustmentReview;
   await this.auth(tx,review.requester);
   // Same reviewer retry after an ambiguous response returns the original decision.
   if(review.status!=='SUBMITTED'&&review.reviewer?.uid===a.uid&&review.reviewNote===note.trim()&&((decision==='REJECT'&&review.status==='REJECTED')||(decision==='APPROVE'&&['APPROVED','TAX_REVIEW_REQUIRED','CONSUMED'].includes(review.status))))return {ok:true,reviewId,status:review.status};
   if(decision==='APPROVE'&&await this.readGstPolicy(tx,a.branchId,istDateKey(now)))throw Error('Separate adjustment approval is unavailable in dormant GST mode.');
   const next=reviewSharedAdjustment(review,a,decision,note,now);
   tx.set(ref,next,{merge:true});
   return {ok:true,reviewId,status:next.status};
  });
 }
 async pack(a:CheckoutActor,key:string,input:PackingPlanInput){
  this.assertRehearsal();
  if(!id(key)||!canExecuteProduction(a.role)||!id(input.batchId)||typeof input.notes!=='string'||input.notes.length>500||!Array.isArray(input.materials)||!input.materials.length||input.materials.length>100)throw Error('Invalid packing command.');
  const hash=digest(input),now=new Date().toISOString(),day=istDateKey(now);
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
  this.assertRehearsal();
  if(!id(saleId)||!id(key)||!input||Buffer.byteLength(JSON.stringify(input),'utf8')>32000)throw Error('Invalid refund command.');
  const hash=digest([saleId,input]),now=new Date().toISOString();
  return this.db.runTransaction(async tx=>{
   await this.auth(tx,a);
   const root=this.db.collection('posInventory').doc(a.branchId),ackRef=root.collection('refundCommands').doc(key),ack=await tx.get(ackRef);
   if(ack.exists){const d=ack.data()!;if(d.actorUid!==a.uid||d.hash!==hash)throw Error('Refund command conflict.');return {ok:true,saleId,refundId:key,deduplicated:true};}
   const saleRef=root.collection('sales').doc(saleId),snap=await tx.get(saleRef);
   if(!snap.exists)throw Error('Sale not found.');
   const sale=snap.data() as Sale;
   const firstManaged=(await tx.get(root.collection('firstShiftLifecycle').doc('first'))).data();
   const managed=firstManaged?.shiftId===sale.shiftId?firstManaged:(await tx.get(root.collection('nextShiftLifecycle').doc(sale.shiftId))).data();
   if(managed?.shiftId===sale.shiftId&&(await tx.get(root.collection('blindShiftCounts').doc(sale.shiftId))).exists)throw Error('Managed first shift count submitted; refund requires separate settlement.');
   const originals=await tx.getAll(root.collection('journals').doc('je_sale_'+saleId),root.collection('journals').doc('je_cogs_'+saleId));
   const plan=planSharedPartialRefund(key,sale,originals.filter(d=>d.exists).map(d=>d.data() as JournalEntry),a,input,now);
   tx.set(saleRef,plan.sale);
   for(const j of plan.journals)tx.create(root.collection('journals').doc(j.id),j);
   tx.create(root.collection('refundRecords').doc(key),plan.record);
   tx.create(ackRef,{actorUid:a.uid,hash,saleId,refundId:key,createdAt:now});
   return {ok:true,saleId,refundId:key,deduplicated:false};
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
   const firstManaged=(await tx.get(root.collection('firstShiftLifecycle').doc('first'))).data();
   const managed=firstManaged?.shiftId===sale.shiftId?firstManaged:(await tx.get(root.collection('nextShiftLifecycle').doc(sale.shiftId))).data();
   if(managed?.shiftId===sale.shiftId&&(await tx.get(root.collection('blindShiftCounts').doc(sale.shiftId))).exists)throw Error('Managed first shift count submitted; refund requires separate settlement.');
   const originals=await tx.getAll(root.collection('journals').doc('je_sale_'+saleId),root.collection('journals').doc('je_cogs_'+saleId));
   const plan=planSharedPreparedRefund(sale,originals.filter(d=>d.exists).map(d=>d.data() as JournalEntry),a,reason,now);
   tx.set(saleRef,plan.sale);
   for(const j of plan.journals)tx.create(root.collection('journals').doc(j.id),j);
   tx.create(ackRef,{actorUid:a.uid,hash,saleId,createdAt:now});
   return {ok:true,saleId,deduplicated:false};
  });
 }
}
