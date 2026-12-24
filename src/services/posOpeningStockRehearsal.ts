import type { App, Firestore, Transaction } from './backendTypes';
const getFirestore = (_app: App, _dbId?: string): Firestore => { throw new Error('Firestore retired (Supabase-only).'); };
import {createHash} from 'node:crypto';
import type {Ingredient,Supplier,StockMovement} from '../types/domain';
import {createBalancedJournalEntry} from '../engines/accountingEngine';
import {planOpeningStockReview,type OpeningStockEvidence} from './posOpeningStockReview';
import {finishedInventoryDigest,reconcileInventoryBaseline} from './posInventoryBaseline';
import {istDateKey} from '../utils/navigation';

type Actor={uid:string;branchId:string;role:string};
const branchId='branch_valayapatty';
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(s);
const ref=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_.\/-]{1,100}$/.test(s);
function canonical(v:unknown):unknown{return Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,canonical(x)])):v;}
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');

/** Atomic first-opening posting, only for a local isolated demo project.
 * The narrow capital contribution path requires explicit evidence; no default
 * funding assumption or supplier debt posting. Live cutover is not enabled. */
export class PosOpeningStockRehearsal{
 constructor(private app:App){}
 private db(){
  if(process.env.NODE_ENV==='production'||!/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')||!this.app.options.projectId?.startsWith('demo-'))throw Error('Local demo emulator required.');
  return getFirestore(this.app);
 }
 private async auth(tx:Transaction,a:Actor,roles:string[]){
  const db=this.db();
  if(!id(a.uid)||a.branchId!==branchId||!roles.includes(a.role))throw Error('Authorized scoped opening-stock actor required.');
  const u=await tx.get(db.collection('users').doc(a.uid)),b=await tx.get(db.collection('branches').doc(branchId));
  if(u.data()?.uid!==a.uid||u.data()?.active!==true||u.data()?.role!==a.role||u.data()?.branchId!==branchId||b.data()?.active!==true)throw Error('Staff authorization changed.');
  if(a.role==='OWNER'&&!(await tx.get(db.collection('admins').doc(a.uid))).exists)throw Error('Owner authorization changed.');
 }
 private async context(tx:Transaction){
  const db=this.db(),master=await tx.get(db.collection('ingredients').limit(10)),procurement=await tx.get(db.collection('posProcurement').doc(branchId));
  const ingredients=master.docs.map(d=>({...d.data(),id:d.id} as Ingredient)),suppliers=procurement.data()?.suppliers as Supplier[]|undefined;
  if(master.size!==9||!Array.isArray(suppliers)||suppliers.length>500||master.docs.some(d=>d.data().id!==d.id))throw Error('Reviewed ingredient and supplier masters required.');
  return {ingredients,suppliers};
 }
 async submit(actor:Actor,evidence:OpeningStockEvidence,funding:{kind:'OWNER_CAPITAL';reference:string}){
  const db=this.db(),now=new Date().toISOString();
  if(evidence.preparedBy!==actor.uid||evidence.businessDay!==istDateKey(now)||evidence.countedAt>now||
   funding?.kind!=='OWNER_CAPITAL'||!ref(funding.reference)||evidence.lots.length>200)throw Error('Current count and explicit capital contribution evidence required.');
  const hash=digest({evidence,funding});
  return db.runTransaction(async tx=>{
   await this.auth(tx,actor,['OWNER','INVENTORY_MANAGER']);
   const root=db.collection('posInventory').doc(branchId),audit=db.collection('openingStockReviews').doc(branchId);
   const prior=await tx.get(audit),baseline=await tx.get(root);
   if(prior.exists){
    if(prior.data()?.hash!==hash||prior.data()?.preparedBy!==actor.uid)throw Error('Conflicting opening-stock review.');
    return {state:prior.data()?.state,hash,alreadySubmitted:true};
   }
   if(baseline.exists)throw Error('Opening inventory already initialized.');
   const {ingredients,suppliers}=await this.context(tx),plan=planOpeningStockReview(evidence,ingredients,suppliers);
   if(plan.baseline.valuePaise<=0||!plan.batches.length)throw Error('Positive reviewed opening inventory required.');
   tx.create(audit,{state:'SUBMITTED',hash,evidence,funding,preparedBy:actor.uid,baseline:plan.baseline,masterDigest:digest(ingredients.slice().sort((a,b)=>a.id.localeCompare(b.id))),submittedAt:now});
   return {state:'SUBMITTED',hash,alreadySubmitted:false};
  });
 }
 async approveAndPost(actor:Actor,expectedHash:string,approvalReference:string){
  const db=this.db(),now=new Date().toISOString();
  if(!/^[a-f0-9]{64}$/.test(expectedHash)||!ref(approvalReference))throw Error('Exact reviewed digest and independent approval evidence required.');
  return db.runTransaction(async tx=>{
   await this.auth(tx,actor,['OWNER','ACCOUNTANT']);
   const root=db.collection('posInventory').doc(branchId),audit=db.collection('openingStockReviews').doc(branchId),prior=await tx.get(audit),baseline=await tx.get(root);
   const review=prior.data();
   if(!review||review.hash!==expectedHash||review.preparedBy===actor.uid)throw Error('Independent reviewer and exact submitted batch required.');
   if(review.state==='POSTED'){
    if(!baseline.exists||review.verifiedBy!==actor.uid||review.approvalReference!==approvalReference)throw Error('Conflicting opening-stock acknowledgement.');
    return {state:'POSTED',alreadyPosted:true,productionClearance:false};
   }
   if(review.state!=='SUBMITTED'||baseline.exists||review.evidence.businessDay!==istDateKey(now)||digest({evidence:review.evidence,funding:review.funding})!==expectedHash)throw Error('Opening review stale or inventory already initialized.');
   const preparer=await tx.get(db.collection('users').doc(review.preparedBy));
   if(preparer.data()?.active!==true||preparer.data()?.uid!==review.preparedBy||preparer.data()?.branchId!==branchId||!['OWNER','INVENTORY_MANAGER'].includes(preparer.data()?.role))throw Error('Preparer authorization changed.');
   const {ingredients,suppliers}=await this.context(tx),plan=planOpeningStockReview(review.evidence,ingredients,suppliers);
   if(plan.baseline.digest!==review.baseline.digest||plan.baseline.valuePaise!==review.baseline.valuePaise||digest(ingredients.slice().sort((a,b)=>a.id.localeCompare(b.id)))!==review.masterDigest||review.funding.kind!=='OWNER_CAPITAL'||!ref(review.funding.reference))throw Error('Reviewed master or lot evidence changed.');
   // Empty first opening only. Refuse legacy business records and orphaned
   // authoritative stock or financial records; never reconcile by overwriting.
   for(const c of ['sales','journalEntries','stockMovements','productionBatches','wastageRecords','returnRefunds','pettyCashExpenses']){
    if(!(await tx.get(db.collection(c).where('branchId','==',branchId).limit(1))).empty)throw Error('Legacy records require a separate migration.');
   }
   for(const c of ['lots','finishedGoods','movements','journals','sales','checkoutCommands','productionCommands']){
    if(!(await tx.get(root.collection(c).limit(1))).empty)throw Error('Existing inventory records require reconciliation.');
   }
   const total=plan.baseline.valuePaise,journal=createBalancedJournalEntry({id:'je_opening_inventory',branchId,referenceId:'opening-inventory',narration:'Reviewed opening inventory capital contribution',postedBy:actor.uid,lines:[{accountCode:'1200',accountName:'Inventory (FIFO Stock)',debitPaise:total,creditPaise:0},{accountCode:'3000',accountName:'Owner & Partner Capital',debitPaise:0,creditPaise:total}]});
   for(const lot of plan.batches){
    tx.create(root.collection('lots').doc(lot.id),{...lot,idempotencyKey:'OPENING:'+lot.id});
    const move:StockMovement={id:'opening-'+lot.id,idempotencyKey:'OPENING:'+lot.id,branchId,ingredientId:lot.ingredientId,batchId:lot.id,movementType:'ADJUSTMENT',qtyDeltaBase:lot.initialQty,unitCostPaise:lot.unitCostPaise,totalCostPaise:lot.originalInvoiceTotalPaise!,referenceId:'opening-inventory',notes:'Reviewed opening count',actorUid:actor.uid,createdAt:now};
    tx.create(root.collection('movements').doc(move.id),move);
   }
   // The lot digest includes idempotency keys; retain the same validated lot
   // representation rather than introducing a second mutable baseline.
   const postedLots=plan.batches.map(l=>({...l,idempotencyKey:'OPENING:'+l.id}));
   const posted=reconcileInventoryBaseline(branchId,ingredients,postedLots);
   tx.create(root.collection('journals').doc(journal.id),{...journal,date:now,createdAt:now});
   tx.create(root,{...posted,branchId,state:'RECONCILED_READ_ONLY',sourceRevision:review.evidence.sourceRevision,preparedBy:review.preparedBy,verifiedBy:actor.uid,legacyWritesFrozen:true,finishedDigest:finishedInventoryDigest([])});
   tx.update(audit,{state:'POSTED',verifiedBy:actor.uid,approvalReference,postedAt:now});
   return {state:'POSTED',alreadyPosted:false,productionClearance:false};
  });
 }
}
