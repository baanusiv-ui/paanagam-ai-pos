import {createHash,randomUUID} from 'node:crypto';
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import type {Ingredient,PurchaseOrder,Supplier,UserRole,PurchaseBatch} from '../types/domain';
import {canAccessModule,canManageWastageAndStock} from '../utils/rbac';
import {assertSupplierDeactivatable,canDraftPurchase,canManageSupplier,canApprovePurchase,createPurchaseDraft,transitionPurchase,validateSupplier} from '../engines/procurementEngine';
import {planPurchaseReceipt} from '../engines/purchaseReceiptEngine';
import type {PurchaseReceiptPlan,ReceiptInput} from '../engines/purchaseReceiptEngine';
import {assertInventoryBaseline,reconcileInventoryBaseline} from './posInventoryBaseline';
import type {InventoryBaselineManifest} from './posInventoryBaseline';
import {istDateKey} from '../utils/navigation';
export class ProcurementError extends Error {constructor(public status:number,message:string){super(message);}}

/** The local Firestore emulator can invalidate a contending transaction with
 * INVALID_ARGUMENT instead of ABORTED. Retry the entire idempotent command in
 * a fresh transaction, never a single failed RPC or a business validation.
 * Production errors retain the normal Firestore SDK handling. */
export async function retryClosedProcurementEmulatorTransaction<T>(
 run:()=>Promise<T>,env:{NODE_ENV?:string;FIRESTORE_EMULATOR_HOST?:string}=process.env
):Promise<T>{
 const local=env.NODE_ENV!=='production'&&/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(env.FIRESTORE_EMULATOR_HOST??'');
 for(let attempt=0;;attempt++){
  try{return await run();}
  catch(e){
   const error=e as {code?:unknown;message?:unknown}|null;
   if(!local||attempt>=2||e instanceof ProcurementError||error?.code!==3||
     typeof error.message!=='string'||!/^(?:3 INVALID_ARGUMENT: )?Transaction is invalid or closed\.?$/.test(error.message))throw e;
   await new Promise<void>(resolve=>setTimeout(resolve,50*(attempt+1)));
  }
 }
}

type Actor={uid:string;role:UserRole;branchId:string};
export type ReceiptReview={id:string;poId:string;invoiceKey:string;invoiceNumber:string;totalPaise:number;receivedBy:string;status:'SUBMITTED'|'APPROVED_PENDING_POSTING'|'REJECTED'|'POSTED';postedAt?:string;postedBy?:string;reviewedBy?:string;reviewedAt?:string;reason?:string;plan:PurchaseReceiptPlan};
type State={suppliers:Supplier[];orders:PurchaseOrder[];revision:number;receiptReviews?:ReceiptReview[]};
function parseReceipt(raw:unknown):ReceiptInput {
 const c=object(raw);
 if(!Array.isArray(c.lines)||c.lines.length<1||c.lines.length>100)return fail(400,'Provide 1–100 invoice lines.');
 if(c.taxTreatment!=='NON_RECOVERABLE'&&c.taxTreatment!=='RECOVERABLE')return fail(400,'Select tax treatment.');
 return {invoiceNumber:str(c.invoiceNumber,100),invoiceDate:str(c.invoiceDate,10),invoiceTotalPaise:number(c.invoiceTotalPaise),taxTreatment:c.taxTreatment,lines:c.lines.map(raw=>{const l=object(raw);return {ingredientId:validId(l.ingredientId)?l.ingredientId:fail(400,'Invalid ingredient ID.'),qty:number(l.qty),netPaise:number(l.netPaise),cgstPaise:number(l.cgstPaise),sgstPaise:number(l.sgstPaise),igstPaise:number(l.igstPaise),batchCode:str(l.batchCode,100),...(l.expiryDate?{expiryDate:str(l.expiryDate,10)}:{})};})};
}
const empty=():State=>({suppliers:[],orders:[],revision:0});
const validId=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const fail=(status:number,message:string):never=>{throw new ProcurementError(status,message);};
function object(x:unknown):Record<string,unknown>{if(!x||typeof x!=='object'||Array.isArray(x))return fail(400,'Expected object.');return x as Record<string,unknown>;}
function str(x:unknown,max=160){if(typeof x!=='string'||x.length>max)return fail(400,'Invalid text field.');return x;}
function number(x:unknown){if(typeof x!=='number'||!Number.isFinite(x))return fail(400,'Invalid number.');return x;}
export function authorizeProcurement(profile:Record<string,unknown>|undefined,actor:Actor,branch:Record<string,unknown>|undefined){
 if(!profile||profile.uid!==actor.uid||profile.active!==true||profile.role!==actor.role||profile.branchId!==actor.branchId||!branch||branch.active!==true)fail(403,'Active staff membership and outlet required.');
 if(!canAccessModule(actor.role,'procurement')&&!canAccessModule(actor.role,'suppliers'))fail(403,'Procurement access denied.');
}
export function applyProcurementCommand(state:State,raw:unknown,actor:Actor,ingredients:Ingredient[],id:string,now:string):{state:State;recordId:string}{
 const c=object(raw),kind=c.kind;let suppliers=state.suppliers.slice(),orders=state.orders.slice(),receiptReviews=(state.receiptReviews??[]).slice(),recordId=id;
 if(kind==='SAVE_SUPPLIER'){
  if(!canAccessModule(actor.role,'suppliers')||!canManageSupplier(actor.role))fail(403,'Supplier administration required.');
  const existingId=c.id===undefined?undefined:validId(c.id)?c.id:fail(400,'Invalid supplier ID.');
  const prior=existingId?suppliers.find(s=>s.id===existingId):undefined;
  if(existingId&&!prior)fail(404,'Supplier not found.');
  const i=object(c.input),clean=validateSupplier({name:str(i.name),phone:str(i.phone,40),gstin:str(i.gstin,15),creditDays:number(i.creditDays),category:str(i.category??''),contactPerson:str(i.contactPerson??'')},suppliers,existingId);
  recordId=existingId??id;
  const supplier:Supplier={...(prior??{id,qualityRating:0,onTimePercent:0,outstandingPaise:0,active:true}),...clean,id:recordId};
  suppliers=prior?suppliers.map(s=>s.id===recordId?supplier:s):[supplier,...suppliers];
 }else if(kind==='DEACTIVATE_SUPPLIER'){
  if(!canAccessModule(actor.role,'suppliers')||!canManageSupplier(actor.role))fail(403,'Supplier administration required.');
  recordId=validId(c.id)?c.id:fail(400,'Invalid supplier ID.');
  if(!suppliers.some(s=>s.id===recordId))fail(404,'Supplier not found.');
  assertSupplierDeactivatable(recordId,orders);
  suppliers=suppliers.map(s=>s.id===recordId?{...s,active:false}:s);
 }else if(kind==='CREATE_PO'){
  if(!canAccessModule(actor.role,'procurement')||!canDraftPurchase(actor.role))fail(403,'Purchase drafting permission required.');
  if(!Array.isArray(c.items)||c.items.length<1||c.items.length>200)fail(400,'Provide 1–200 items.');
  const items=(c.items as unknown[]).map(raw=>{const i=object(raw);return {ingredientId:validId(i.ingredientId)?i.ingredientId:fail(400,'Invalid ingredient ID.'),qty:number(i.qty),unitCostPaise:number(i.unitCostPaise)};});
  const supplierId=validId(c.supplierId)?c.supplierId:fail(400,'Invalid supplier ID.');
  const po=createPurchaseDraft({id,poNumber:'PO-'+now.slice(0,10).replace(/-/g,'')+'-'+id.slice(0,12),branchId:actor.branchId,actorUid:actor.uid,supplierId,items,suppliers,ingredients,now});
  orders=[po,...orders];
 }else if(kind==='TRANSITION_PO'){
  if(!canAccessModule(actor.role,'procurement'))fail(403,'Purchase access required.');
  recordId=validId(c.id)?c.id:fail(400,'Invalid order ID.');
  const po=orders.find(o=>o.id===recordId);
  if(!po) return fail(404,'Order not found.');
  if(c.next!=='SUBMITTED'&&c.next!=='APPROVED'&&c.next!=='ORDERED'&&c.next!=='CANCELLED')return fail(400,'Unsupported transition.');
  if(c.next==='CANCELLED'&&receiptReviews.some(r=>r.poId===po.id&&r.status!=='REJECTED'&&r.status!=='POSTED'))fail(409,'Resolve receipt review before cancelling the PO.');
  const updated=transitionPurchase(po,c.next,actor,now,str(c.reason??'',500));
  orders=orders.map(o=>o.id===recordId?updated:o);
 }else if(kind==='SUBMIT_RECEIPT_REVIEW'){
  if(!canAccessModule(actor.role,'procurement')||!canManageWastageAndStock(actor.role))fail(403,'Receiving permission required.');
  const poId=validId(c.poId)?c.poId:fail(400,'Invalid purchase order ID.');
  const po=orders.find(o=>o.id===poId);
  if(!po)return fail(404,'Purchase order not found.');
  if(receiptReviews.some(r=>r.poId===poId&&r.status!=='REJECTED'&&r.status!=='POSTED'))fail(409,'This order already has an unposted receipt review.');
  const plan=planPurchaseReceipt({id,po,input:parseReceipt(c.input),suppliers,ingredients,prior:receiptReviews.filter(r=>r.status==='POSTED').map(r=>r.plan),actor,day:istDateKey(now),now});
  if(receiptReviews.some(r=>r.invoiceKey===plan.invoiceKey&&r.status!=='REJECTED'))fail(409,'Invoice already has an active receipt review.');
  receiptReviews=[{id,poId,invoiceKey:plan.invoiceKey,invoiceNumber:plan.invoiceNumber,totalPaise:plan.totalPaise,receivedBy:actor.uid,status:'SUBMITTED',plan},...receiptReviews];
 }else if(kind==='REVIEW_RECEIPT'){
  if(!canAccessModule(actor.role,'procurement')||!canApprovePurchase(actor.role))fail(403,'Manager approval required.');
  recordId=validId(c.id)?c.id:fail(400,'Invalid review ID.');
  const r=receiptReviews.find(x=>x.id===recordId);
  if(!r)return fail(404,'Receipt review not found.');
  if(r.status!=='SUBMITTED'||r.receivedBy===actor.uid)fail(409,'Independent review of a submitted receipt required.');
  if(c.decision!=='APPROVE'&&c.decision!=='REJECT')return fail(400,'Invalid review decision.');
  const reason=str(c.reason??'',500).trim();
  if(c.decision==='REJECT'&&!reason)fail(400,'Rejection reason required.');
  const updated:ReceiptReview={...r,status:c.decision==='APPROVE'?'APPROVED_PENDING_POSTING':'REJECTED',reviewedBy:actor.uid,reviewedAt:now,reason};
  receiptReviews=receiptReviews.map(x=>x.id===r.id?updated:x);
 }else return fail(400,'Unsupported procurement command.');
 const next={suppliers,orders,receiptReviews,revision:state.revision+1};
 // Bounded branch aggregate deliberately fails closed rather than silently dropping history.
 if(suppliers.length>500||orders.length>500||receiptReviews.length>200||Buffer.byteLength(JSON.stringify(next),'utf8')>400000)fail(409,'Procurement capacity reached; archive migration required.');
 return {state:next,recordId};
}
export class PosProcurementRepository{
 constructor(private db:Firestore){}
 private async authorize(tx:Transaction,actor:Actor){
  if(!validId(actor.uid)||!validId(actor.branchId)||actor.branchId==='ALL')fail(403,'Invalid staff or outlet.');
  const profile=await tx.get(this.db.collection('users').doc(actor.uid));
  const branch=await tx.get(this.db.collection('branches').doc(actor.branchId));
  authorizeProcurement(profile.data(),actor,branch.data());
 }
 private root(actor:Actor){return this.db.collection('posProcurement').doc(actor.branchId);}
 async read(actor:Actor){
  return this.db.runTransaction(async tx=>{
   await this.authorize(tx,actor);
   const snap=await tx.get(this.root(actor));
   const master=await tx.get(this.db.collection('ingredients').limit(501));
   if(master.size>500)fail(409,'Ingredient master exceeds supported planning limit.');
   const ingredients=master.docs.map(d=>({...d.data(),id:d.id} as Ingredient)).filter(i=>i.active!==false).map(i=>({id:i.id,name:i.name,unit:i.unit,storageUnit:i.storageUnit??i.unit,perishable:i.perishable===true,active:i.active!==false}));
   const state=snap.exists?snap.data() as State:empty();
   return {...state,receiptReviews:(state.receiptReviews??[]).map(({plan,...r})=>({...r,netPaise:plan.netPaise,taxPaise:plan.taxPaise,lines:plan.lines})),ingredients};
  });
 }
 // Not exposed by the procurement HTTP command route. Rehearsal only.
 async postApprovedReceipt(actor:Actor,key:string,reviewId:string){
  if(!process.env.FIRESTORE_EMULATOR_HOST||process.env.NODE_ENV==='production')fail(503,'Inventory posting requires emulator rehearsal.');
  if(!validId(key)||!validId(reviewId)||!canApprovePurchase(actor.role))fail(403,'Authorized receipt posting required.');
  const now=new Date().toISOString(),day=istDateKey(now);
  return this.db.runTransaction(async tx=>{
   await this.authorize(tx,actor);
   const root=this.root(actor),inventory=this.db.collection('posInventory').doc(actor.branchId),ackRef=root.collection('receiptPostingCommands').doc(key),ack=await tx.get(ackRef);
   if(ack.exists){const a=ack.data()!;if(a.actorUid!==actor.uid||a.reviewId!==reviewId)fail(409,'Receipt posting command conflict.');return {ok:true,reviewId,deduplicated:true};}
   const s=await tx.get(root),state=s.data() as State|undefined;
   if(!state)return fail(404,'Procurement records missing.');
   const reviews=state.receiptReviews??[],review=reviews.find(r=>r.id===reviewId);
   if(!review||review.status!=='APPROVED_PENDING_POSTING'||review.reviewedBy!==actor.uid||review.receivedBy===actor.uid||!review.reviewedAt)return fail(409,'Original independent reviewer and approved unposted receipt required.');
   const receiver=await tx.get(this.db.collection('users').doc(review.receivedBy));
   const ru=receiver.data();
   if(!ru||ru.uid!==review.receivedBy||ru.active!==true||ru.branchId!==actor.branchId||!canAccessModule(ru.role as UserRole,'procurement')||!canManageWastageAndStock(ru.role as UserRole))return fail(403,'Original receiver authorization changed.');
   const po=state.orders.find(o=>o.id===review.poId),supplier=state.suppliers.find(s=>s.id===po?.supplierId);
   if(!po||!supplier||po.branchId!==actor.branchId)return fail(409,'Approved PO or supplier no longer available.');
   const manifest=await tx.get(inventory),master=await tx.get(this.db.collection('ingredients').limit(501)),stock=await tx.get(inventory.collection('lots').limit(1001));
   if(master.size>500||stock.size>1000)return fail(409,'Inventory exceeds rehearsal limits.');
   const ingredients=master.docs.map(d=>({...d.data(),id:d.id} as Ingredient)),batches=stock.docs.map(d=>({...d.data(),id:d.id} as PurchaseBatch)),m=manifest.data() as InventoryBaselineManifest|undefined;
   assertInventoryBaseline(m,actor.branchId,ingredients,batches);
   // Only ordinary purchased lots; intermediate output has a different accounting origin.
   if(review.plan.lines.some(l=>{const i=ingredients.find(x=>x.id===l.ingredientId);return !i||i.defaultClassification==='SEMI_FINISHED'||!!i.semiFinishedRecipeId;}))return fail(409,'Semi-finished stock requires production posting.');
   const old=review.plan;
   const plan=planPurchaseReceipt({id:review.id,po,input:{invoiceNumber:old.invoiceNumber,invoiceDate:old.invoiceDate,invoiceTotalPaise:old.totalPaise,taxTreatment:'NON_RECOVERABLE',lines:old.lines},suppliers:state.suppliers,ingredients,prior:reviews.filter(r=>r.status==='POSTED').map(r=>r.plan),actor:{uid:review.receivedBy,role:ru.role as UserRole,branchId:actor.branchId},day,now});
   if(plan.invoiceKey!==review.invoiceKey||plan.totalPaise!==review.totalPaise||plan.netPaise!==old.netPaise||plan.taxPaise!==old.taxPaise||JSON.stringify(plan.updatedOrder.items)!==JSON.stringify(old.updatedOrder.items)||plan.updatedOrder.status!==old.updatedOrder.status||plan.batches.some(l=>batches.some(b=>b.id===l.id)))return fail(409,'Receipt plan changed after approval.');
   const invoiceRef=this.db.collection('posReceiptInvoiceClaims').doc(createHash('sha256').update(plan.invoiceKey).digest('hex')),invoice=await tx.get(invoiceRef);
   if(invoice.exists)return fail(409,'Supplier invoice already posted.');
   const next=reconcileInventoryBaseline(actor.branchId,ingredients,[...batches,...plan.batches]);
   if(next.valuePaise-m!.valuePaise!==plan.totalPaise||plan.movements.reduce((n,l)=>n+l.totalCostPaise,0)!==plan.totalPaise||!Number.isSafeInteger(supplier.outstandingPaise)||supplier.outstandingPaise<0||!Number.isSafeInteger(supplier.outstandingPaise+plan.totalPaise))return fail(409,'Receipt valuation or payable does not reconcile.');
   const posted:ReceiptReview={...review,status:'POSTED',postedAt:now,postedBy:actor.uid,plan};
   const updated={...state,revision:state.revision+1,orders:state.orders.map(o=>o.id===po.id?plan.updatedOrder:o),suppliers:state.suppliers.map(s=>s.id===supplier.id?{...s,outstandingPaise:s.outstandingPaise+plan.totalPaise}:s),receiptReviews:reviews.map(r=>r.id===reviewId?posted:r)};
   if(Buffer.byteLength(JSON.stringify(updated),'utf8')>400000||plan.batches.length+plan.movements.length+plan.costSnapshots.length+6>450)return fail(409,'Receipt exceeds safe transaction limits.');
   for(const l of plan.batches)tx.create(inventory.collection('lots').doc(l.id),l);
   for(const l of plan.movements)tx.create(inventory.collection('movements').doc(l.id),l);
   for(const l of plan.costSnapshots)tx.create(inventory.collection('costSnapshots').doc(l.id),l);
   tx.create(inventory.collection('journals').doc(plan.journal.id),plan.journal);
   tx.create(invoiceRef,{branchId:actor.branchId,supplierId:supplier.id,reviewId,postedAt:now});
   tx.set(inventory,{...m,...next});
   tx.set(root,updated);
   tx.create(ackRef,{actorUid:actor.uid,reviewId,createdAt:now});
   return {ok:true,reviewId,deduplicated:false};
  });
 }
 async execute(actor:Actor,key:string,raw:unknown){
  if(!validId(key)||key.length<16)fail(400,'Valid command idempotency key required.');
  const c=object(raw);
  const payload=JSON.stringify(c);
  if(Buffer.byteLength(payload,'utf8')>64000)fail(400,'Command too large.');
  const hash=createHash('sha256').update(payload).digest('hex');
  const id=randomUUID(),now=new Date().toISOString();
  return retryClosedProcurementEmulatorTransaction(()=>this.db.runTransaction(async tx=>{
   await this.authorize(tx,actor);
   const root=this.root(actor),ackRef=root.collection('commands').doc(key);
   const prior=await tx.get(ackRef);
   if(prior.exists){
    const a=prior.data()!;
    if(a.actorUid!==actor.uid||a.hash!==hash)fail(409,'Idempotency key already used for a different command.');
    return {ok:true,recordId:String(a.recordId),revision:Number(a.revision),deduplicated:true};
   }
   const snap=await tx.get(root),state=snap.exists?snap.data() as State:empty();
   let ingredients:Ingredient[]=[];
   if(c.kind==='CREATE_PO'||c.kind==='SUBMIT_RECEIPT_REVIEW'){
    const rows=c.kind==='CREATE_PO'?c.items:parseReceipt(c.input).lines;
    if(!Array.isArray(rows)||rows.length<1||rows.length>200)fail(400,'Provide 1–200 items.');
    const ids=[...new Set((rows as unknown[]).map(r=>{const i=object(r);return validId(i.ingredientId)?i.ingredientId:fail(400,'Invalid ingredient ID.');}))];
    const docs=await tx.getAll(...ids.map(i=>this.db.collection('ingredients').doc(i)));
    ingredients=docs.filter(d=>d.exists).map(d=>({...d.data(),id:d.id} as Ingredient));
   }
   let result:ReturnType<typeof applyProcurementCommand>;
   try{result=applyProcurementCommand(state,c,actor,ingredients,id,now);}catch(e){if(e instanceof ProcurementError)throw e;return fail(409,e instanceof Error?e.message:'Command rejected.');}
   tx.set(root,result.state);
   tx.create(ackRef,{actorUid:actor.uid,branchId:actor.branchId,hash,kind:c.kind,recordId:result.recordId,revision:result.state.revision,createdAt:now});
   return {ok:true,recordId:result.recordId,revision:result.state.revision,deduplicated:false};
  }));
 }
}
