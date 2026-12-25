import { randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { googleSession } from '../../supabase-runtime/google-owner-authorization.mjs';
import { createBalancedJournalEntry, DEFAULT_CHART_OF_ACCOUNTS } from '../engines/accountingEngine';
import type { Ingredient, PurchaseBatch } from '../types/domain';
import { googleDashboardStore, separateCashierRecord } from './posSqlCheckoutStore';
import { assertInventoryBaseline, reconcileInventoryBaseline } from './posInventoryBaseline';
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
export function validPurchaseAmendmentSave(input:unknown):input is Request & {token:string} {
 if(!input||typeof input!=='object'||Array.isArray(input))return false;
 const {token,...request}=input as Record<string,unknown>;
 return typeof token==='string'&&/^[a-f0-9]{64}$/.test(token)&&validPurchaseAmendmentRequest(request);
}
async function preparePurchaseAmendment(pool:Args[0],scope:Args[1],input:unknown){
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
  const account=receipt.payment==='CASH'?'1010':['BANK','UPI'].includes(receipt.payment)?'1030':receipt.payment==='CREDIT'?'2200':'';
  const secret=process.env.POS_OWNER_BROKER_KEY_HEX;
  const sid=googleSession(scope);
  const unitCost=input.correctedTotalPaise/lot.initialQty;
  const canPost=process.env.POS_PURCHASE_AMENDMENT_APPROVED==='1'&&!!sid&&!!secret&&/^[a-f0-9]{64}$/.test(secret)&&
    /^direct_[a-f0-9]{64}$/.test(receipt.id)&&/^lot_[a-f0-9]{64}$/.test(lot.id)&&!!account&&
    lot.remainingQty>=0&&lot.remainingQty<=lot.initialQty&&
    Number.isSafeInteger(lot.remainingInvoiceValuePaise)&&lot.remainingInvoiceValuePaise!>=0&&lot.remainingInvoiceValuePaise!<=receipt.totalPaise&&
    (lot.remainingQty>0||lot.remainingInvoiceValuePaise===0)&&
    Number.isFinite(unitCost)&&unitCost>=0.0001&&Number.isFinite(receipt.lines[0].quantity)&&receipt.lines[0].quantity>0&&
    receipt.journal?.referenceId===receipt.id&&Array.isArray(receipt.journal?.lines)&&receipt.journal.lines.length===2&&
    receipt.journal.lines.some((l:any)=>l.accountCode==='1200'&&l.debitPaise===receipt.totalPaise&&l.creditPaise===0)&&
    receipt.journal.lines.some((l:any)=>l.accountCode===account&&l.creditPaise===receipt.totalPaise&&l.debitPaise===0);
  let candidate: {payload:string;token:string}|undefined;
  if(canPost&&secret&&sid){
   const built=buildPurchaseAmendmentCandidate({actorUid:actor.uid,branchId:actor.branchId,account,sid,secret,reason:input.reason,
    receipt,lot,baseline,master,lots,plan,corrected:input.correctedTotalPaise,original:input.expectedTotalPaise,now:new Date().toISOString()});
   candidate=built;
  }
  return {candidate,status:'preview_only',receiptId:receipt.id,payment:receipt.payment??'REVIEW',
    ingredientId:lot.ingredientId,originalQty:plan.originalQty,remainingQty:plan.remainingQty,
    consumedQty:plan.consumedQty,
    unit:master.find(i=>i.id===lot.ingredientId)?.storageUnit??master.find(i=>i.id===lot.ingredientId)?.unit??'',
    originalTotalPaise:plan.originalTotalPaise,correctedTotalPaise:plan.correctedTotalPaise,
    inventoryReductionPaise:plan.inventoryReductionPaise,consumedCostReductionPaise:plan.consumedCostReductionPaise,
    totalAdjustmentPaise:plan.totalAdjustmentPaise,canPost:!!candidate,
    message:candidate?'Save requires matching independent payment'+(plan.consumedQty>0?' and FIFO consumption':'')+' evidence already verified by the database reviewer. No change made yet.':'Review only. Payment evidence, consumed stock disposition or posting approval remains required. No change made.'};
 });
}

export function buildPurchaseAmendmentCandidate(params:{
 actorUid:string;branchId:string;account:string;sid:string;secret:string;reason:string;
 receipt:any;lot:PurchaseBatch;baseline:any;master:Ingredient[];lots:PurchaseBatch[];
 plan:ReturnType<typeof planPurchaseAmendment>;corrected:number;original:number;now:string;
}){
 const {actorUid,branchId,account,sid,secret,reason,receipt,lot,baseline,master,lots,plan,corrected,original,now}=params;
 const unitCost=corrected/lot.initialQty;
 const afterLot={...plan.updatedBatch,unitCostPaise:unitCost,unitCostMicroPaise:Math.round(unitCost*10000)};
 const afterManifest={...baseline,...reconcileInventoryBaseline(branchId,master,lots.map(b=>b.id===lot.id?afterLot:b))};
 const afterReceipt={...receipt,totalPaise:corrected,netPaise:corrected,batches:[afterLot],
  lines:[{...receipt.lines[0],netPaise:corrected,rate:corrected/100/receipt.lines[0].quantity}],
  journal:{...receipt.journal,totalDebitPaise:corrected,totalCreditPaise:corrected,
   lines:receipt.journal.lines.map((l:any)=>({...l,debitPaise:l.debitPaise?corrected:0,creditPaise:l.creditPaise?corrected:0}))}};
 const delta=plan.totalAdjustmentPaise;
 const invDelta=plan.inventoryReductionPaise;
 const cogsDelta=plan.consumedCostReductionPaise;
 const journal={...createBalancedJournalEntry({id:'je_amend_'+receipt.id,branchId,referenceId:receipt.id,
  narration:'Verified purchase price correction: '+reason,postedBy:actorUid,
  lines:[
   {accountCode:account,accountName:DEFAULT_CHART_OF_ACCOUNTS.find(a=>a.code===account)!.name,debitPaise:delta,creditPaise:0},
   ...(invDelta>0?[{accountCode:'1200',accountName:'Inventory (FIFO Stock)',debitPaise:0,creditPaise:invDelta}]:[]),
   ...(cogsDelta>0?[{accountCode:'5000',accountName:'Cost of Goods Sold (FIFO)',debitPaise:0,creditPaise:cogsDelta}]:[]),
  ]}),date:now,createdAt:now};
 const base={receiptId:receipt.id,lotId:lot.id,originalPaise:original,correctedPaise:corrected,reason,
  beforeReceipt:receipt,beforeLot:lot,beforeManifest:baseline,afterReceipt,afterLot,afterManifest};
 const token=createHmac('sha256',Buffer.from(secret,'hex')).update(JSON.stringify(['purchase-amendment-review-v1',actorUid,sid,base])).digest('hex');
 return {token,payload:JSON.stringify({...base,journal})};
}

export async function reviewPurchaseHistoryAmendment(pool:Args[0],scope:Args[1],input:unknown){
 const result=await preparePurchaseAmendment(pool,scope,input);
 const {candidate,...preview}=result;
 return {...preview,...(candidate?{token:candidate.token}:{})};
}
export async function savePurchaseHistoryAmendment(pool:Args[0],scope:Args[1],input:unknown){
 if(process.env.POS_PURCHASE_AMENDMENT_APPROVED!=='1'||!validPurchaseAmendmentSave(input))throw Error('Purchase amendment save unavailable');
 const {token,...request}=input;
 const prepared=await preparePurchaseAmendment(pool,scope,request);
 const candidate=prepared.candidate;
 const sid=googleSession(scope),secret=process.env.POS_OWNER_BROKER_KEY_HEX;
 if(!candidate||!sid||!secret||!/^[a-f0-9]{64}$/.test(secret)||
    !timingSafeEqual(Buffer.from(token,'hex'),Buffer.from(candidate.token,'hex')))throw Error('Purchase review expired');
 const deadline=Math.floor(Date.now()/1000)+25;
 const proof=createHmac('sha256',Buffer.from(secret,'hex')).update(['purchase-amendment-v1','pos','paanagam','branch_valayapatty',scope.userId,sid,deadline,candidate.payload].join(':')).digest('hex');
 const c=await pool.connect();
 try{
  await c.query("select pos_google.confirm_purchase_amendment_v1($1,$2,$3,$4,decode($5,'hex'))",[scope.userId,sid,deadline,candidate.payload,proof]);
  return {status:'saved',receiptId:request.receiptId};
 }finally{c.release()}
}
