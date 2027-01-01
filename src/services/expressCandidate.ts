import {validateUpi} from '../../supabase-runtime/gpay-delayed.mjs';
import {matchReconciliation} from './shiftReconciliation';
import {gpayOwnerReadiness} from './gpayReconciliationConfig';
import {adminMirror,isAdminGrant,adminOperations} from '../../supabase-runtime/admin-grant.mjs';
import {isBatchEligibleForConsumption,sortBatchesForConsumption,getBatchRemainingValuePaise} from '../engines/fifoEngine';
import {cashProduct} from './cashPreflight';
import {cashOperation,validateCashTender,isDirectPurchaseConfirmation} from '../../supabase-runtime/inventory-release.mjs';
import {googleSession} from '../../supabase-runtime/google-owner-authorization.mjs';
import {approvalDocumentId,reviewDocumentId,trialAction,trialEvidence} from './trialReview';
import {projectCommercialFinance} from './unifiedCashFlow';
import {printerSettings,changePrinter} from './outletPrinter';
import {physicalStock} from './physicalStock';
import {purchaseTimeline,reviewMasters} from './masterReview';
import {eligibleBom,outletPrices,openingProducts,updateBook,importPreparedOpeningBook} from './openingBook';
import {inventoryImport,ImportError} from './inventoryImport';
import {receiveStock} from './expressReceiving';
import {changeMenuDisplay,readMenuDisplay} from './menuDisplay';
import { createHash, randomUUID } from 'node:crypto';
import { phoneRegisterStore,createOpeningStore,googleDashboardStore,separateCashierRecord } from './posSqlCheckoutStore';
import { PosSqlCheckoutRehearsal } from './posSqlCheckoutRehearsal';
import { closeShiftBlind, toCashierShiftView } from '../engines/shiftEngine';
import {registerGst,ownerMfaZeroOpening,ownerMfaFreshOpening,assertFreshOpeningEvidence,type FreshScope} from './zeroOpening';
import {assertInventoryBaseline,assertFinishedInventoryDigest} from './posInventoryBaseline';
import { istDateKey } from '../utils/navigation';
import type { Sale, Shift } from '../types/domain';

const money=(v:number)=>Number.isSafeInteger(v)&&v>=0&&v<=100000000;
const branchId='branch_valayapatty';
type StoreArgs=Parameters<typeof createOpeningStore>;
export function validateShiftAmounts(firstShiftZero:boolean,cash:number,petty:number){
 if(firstShiftZero&&(cash!==0||petty!==0))throw Error('First shift must open at zero');
 if(!money(cash)||!money(petty))throw Error('Invalid opening');
}
const registerOps=['state','menuDisplay','open','close','checkout','hold','retrieve','discard','reconcile'];
export function permitsCommand(role:string,op:string){
 if(role==='OWNER')return true;
 if(role==='INVENTORY_MANAGER')return ['state','stock','receive'].includes(op);
 if(role==='BRANCH_MANAGER')return [...registerOps,'physicalStock','movements','workspace','trialPreview','trialReview','reviewClose','stock','receive','recordRefund'].includes(op);
 return role==='CASHIER'&&registerOps.includes(op);
}
export async function cashierCommand(pool:StoreArgs[0], access:StoreArgs[1]&{name?:string;authenticationMethod?:string}, command:any,terminal?:{at:string;eventId:string},cashRelease=false){
 const admin=isAdminGrant(access);
 if((admin||access.authenticationMethod==='google_admin_aal2')&&(!admin||terminal||!adminOperations.includes(command?.op)))throw Error('Operation not permitted');
 const google=access.authenticationMethod==='google_session';
 const sid=googleSession(access);
 const direct=google&&command?.op==='inventoryImport'&&isDirectPurchaseConfirmation(command.input);
 const phone=access.authenticationMethod==='approved_phone';
 if(phone&&(terminal||!cashRelease||!['state','open','close','checkout'].includes(command?.op)))throw Error('Operation not permitted');
 const cash=(google||phone)&&cashRelease&&process.env.POS_WEB_COMMERCIAL_APPROVED==='1'&&cashOperation(command?.op);
 const phoneUpi=phone&&command.op==='checkout'&&command.input?.payments?.[0]?.method==='UPI';
 if(phoneUpi){
  if(!cash)throw Error('Operation not permitted');
  validateUpi(command.input);
 }else if(cash&&command.op==='checkout')validateCashTender(command.input);
 const ownerSettings=google&&['catalogue','editCatalogue','saveMenuDisplay'].includes(command?.op);
 if(google){
  if(ownerSettings&&command.op==='editCatalogue'&&(!command.input||Object.keys(command.input).some(k=>!['expectedVersion','id','tracking','pricePaise','action','hash'].includes(k))))throw Error('Operation not permitted');
  if(!sid||terminal||!cash&&!ownerSettings&&!['workspace','ownerReview','billingMenu','menuDisplay','stock','movements','inventoryImport'].includes(command?.op))throw Error('Operation not permitted');
  if(command.op==='inventoryImport'&&command.input!=null&&!direct){
   const {draft}=command.input;
   if(Object.keys(command.input).length!==1||!draft||Object.keys(draft).length!==2||
      !Array.isArray(draft.ingredients)||draft.ingredients.length||!Array.isArray(draft.purchases)||
      !draft.purchases.length||draft.purchases.length>500)throw Error('Only direct purchases are permitted');
  }
 }
 const db=phone?phoneRegisterStore(pool,access):google?googleDashboardStore(pool,access,direct,ownerSettings?command.op:undefined,cash):createOpeningStore(pool,access);
 if(!permitsCommand(access.role,command?.op))throw Error('Operation not permitted');
 const actor={uid:access.userId,role:access.role as 'OWNER'|'CASHIER'|'BRANCH_MANAGER'|'INVENTORY_MANAGER',branchId,name:access.name||access.role};
 const commercialAuthorized=terminal?process.env.POS_DESKTOP_COMMERCIAL_APPROVED==='1'&&process.env.POS_DESKTOP_SINGLE_WRITER==='1':process.env.POS_WEB_COMMERCIAL_APPROVED==='1';
 const pos=new PosSqlCheckoutRehearsal(db,terminal?.at,commercialAuthorized);
 const root=db.collection('posInventory').doc(branchId);
 const nested=(name:string)=>root.collection(name);
 const {op,input}=command;
 if(op==='physicalStock')return physicalStock(db,access,input);
 if(op==='inventoryImport'&&(google||access.aal==='aal2')&&access.role==='OWNER'){
  try{return await inventoryImport(db,actor,input,sid)}
  catch(e){if(e instanceof ImportError)return {error:e.message};throw e}
 }
 if(op==='stock'){
  const result=await receiveStock(db,actor);
  if(google&&'stock' in result){
   const {stock,suppliers,revision,receipts,purchaseFinance,commercialFinance}=result;
   return {stock,suppliers,revision,receipts,purchaseFinance,commercialFinance};
  }
  return result;
 }
 if(op==='receive'&&input)return receiveStock(db,actor,input,terminal?.at);
 if(op==='reconcile')return pos.reconcileCheckout(actor,input);
 if(op==='checkout'){
  if(!input||input.discountPercent!==0||input.adjustmentApprovalId||!input.expectedQuoteFingerprint||
    !['DINE_IN','TAKEAWAY'].includes(input.orderType)||!Array.isArray(input.lines)||input.lines.length>50||
    !Array.isArray(input.payments)||input.payments.length>3)throw Error('Invalid tender');
  const result=await pos.checkout(actor,input,phoneUpi);
  return db.runTransaction(async tx=>{
   const sale=(await tx.get(nested('sales').doc(result.saleId))).data();
   if(!sale||sale.cashierUid!==actor.uid)throw Error('Missing receipt');
   const outbox=sale.receiptConsent?(await tx.get(nested('receiptOutbox').doc(result.saleId))).data():undefined;
   const receiptQueued=!!outbox&&outbox.saleId===sale.id&&outbox.channel==='POS_META'&&outbox.status==='QUEUED';
   return {sale,receiptQueued,deduplicated:result.deduplicated};
  });
 }
 if(op==='recordRefund'){
  if(!Number.isSafeInteger(input.previous)||input.previous<0)throw Error('Refund revision required');
  return pos.refundPartial(actor,input.saleId,'refund_'+input.saleId+'_'+input.previous,input.refund);
 }
 if(op==='refund')return pos.refundPartial(actor,command.saleId,command.key,input);
 if(op==='fullRefund')return pos.refundFullSettled(actor,command.saleId,command.key,input);
 if(op==='produce')return pos.produce(actor,command.key,input);
 if(op==='pack')return pos.pack(actor,command.key,input);
 return db.runTransaction(async tx=>{
  const all=async(collection:ReturnType<typeof db.collection>)=>{
   const result=await tx.get(collection.limit(1001));
   if(result.size>1000)throw Error('Page limit exceeded');
   return result.docs.map(d=>({...d.data(),id:d.id}));
  };
  const branch=(await tx.get(db.collection('branches').doc(branchId))).data();
  const user=(await tx.get(db.collection('users').doc(actor.uid))).data();
  const bookRef=nested('settings').doc('opening_catalog');
  const book=(await tx.get(bookRef)).data();
  const activeOwner=branch?.active===true&&(separateCashierRecord(db,actor,user)||adminMirror(access,user)||user?.uid===actor.uid&&user.role===actor.role&&user.active===true&&user.branchId===branchId);
  const baseline=(await tx.get(root)).data();
  const gst=async(day:string)=>registerGst((await tx.get(nested('settings').doc('gst'))).data(),baseline,day);
  if(op==='previewZero'||op==='approveZero'){
   if(!activeOwner||!book||baseline||branch.pettyCashFloatPaise||!input)throw Error('Opening prerequisites missing');
   const scope=await tx.openingScope() as FreshScope;
   const fresh=scope.opening_mode==='FRESH_START';
   if(scope.opening_state!=='pending'||(fresh?input.openingMode!=='FRESH_START':input.openingMode==='FRESH_START'||input.legacyWritesFrozen!==true))throw Error('Opening mode or approval invalid');
   if(fresh&&(branch.pettyCashFloatPaise!==0||await tx.hasOpeningActivity()))throw Error('Existing activity prevents fresh opening');
   openingProducts(await all(db.collection('products')),book);
   for(const ref of [db.collection('shifts'),db.collection('productionBatches'),...['sales','journals','lots','finishedGoods','movements','refundRecords','purchaseReceipts','checkoutCommands','heldBills','blindShiftCounts','productionCommands','packingCommands','packingRecords'].map(nested)]){
    if((await tx.get(ref.limit(1))).size)throw Error('Existing activity prevents opening');
   }
   const day=istDateKey(new Date().toISOString());
   const stored=(await tx.get(nested('settings').doc('gst'))).data();
   if(!fresh&&stored!==undefined){
    const existing=registerGst(stored,undefined,day);
    if(!existing||existing.validThrough!==input.validThrough||existing.reviewReference!==input.reviewReference)throw Error('Existing GST evidence must match');
   }
   const ingredients=await all(db.collection('ingredients'));
   if(op==='approveZero'&&(typeof input.payload!=='string'||!input.payload))throw Error('Preview statement required');
   const approval=op==='approveZero'?input.payload:undefined;
   const result=fresh?ownerMfaFreshOpening(access,ingredients,scope,(await tx.get(nested('settings').doc('legacy_write_exclusion'))).data(),stored,day,input.confirmed,approval,book.digest):
    ownerMfaZeroOpening(access,ingredients,input,day,approval,book.digest);
   if(op==='approveZero'){
    if(!result.manifest||input.payload!==result.payload)throw Error('Opening approval changed');
    tx.create(root,result.manifest);
    return {ok:true};
   }
   return {payload:result.payload};
  }
  if(op==='catalogue'||op==='editCatalogue'){
   if(!activeOwner)throw Error('Inactive owner or outlet');
   const recipes=await all(db.collection('bomRecipes'));
   if(access.role!=='OWNER'||(!ownerSettings&&access.aal!=='aal2'))throw Error('Owner required');
   const master=await all(db.collection('products'));
   const prepared=(await tx.get(nested('settings').doc('opening_catalog_prepared_v1'))).data();
   if(op==='catalogue'){
    let freshOpening: {mode:'FRESH_START';ready:boolean;empty:boolean;gstReference?:string;gstValidThrough?:string}|undefined;
    if(book&&!baseline){
     const scope=await tx.openingScope() as FreshScope;
     if(scope.opening_mode==='FRESH_START'){
      freshOpening={mode:'FRESH_START',ready:false,empty:!(await tx.hasOpeningActivity())&&branch.pettyCashFloatPaise===0};
      const day=istDateKey(new Date().toISOString());
      const stored=(await tx.get(nested('settings').doc('gst'))).data();
      try{
       const gst=registerGst(stored,undefined,day);
       if(gst){freshOpening.gstReference=gst.reviewReference;freshOpening.gstValidThrough=gst.validThrough;}
       assertFreshOpeningEvidence(scope,(await tx.get(nested('settings').doc('legacy_write_exclusion'))).data(),stored,day);
       freshOpening.ready=freshOpening.empty;
      }catch{/* Missing or invalid evidence fails closed. */}
     }
    }
    const ingredients=await all(db.collection('ingredients'));
    const lots=book?await tx.get(nested('lots').limit(1001)):undefined;
    const receipts=book?await tx.get(nested('purchaseReceipts').limit(1001)):undefined;
    const review=book&&ingredients.length<=500&&lots&&lots.size<=1000&&receipts&&receipts.size<=1000
      ?reviewMasters(access,book,recipes,ingredients,purchaseTimeline(branchId,
        lots.docs.map(d=>({...d.data(),id:d.id})),receipts.docs.map(d=>d.data())))
      :undefined;
    return {book:outletPrices(book),review,freshOpening,preparedAvailable:!book&&!!prepared,hasBaseline:!!baseline,links:book?.recipes.map((r:import('./openingBook').Book['recipes'][number])=>({id:r.id,bom:eligibleBom(r,recipes)})),
    ingredients:ingredients.map(i=>({id:i.id,name:i.name,unit:i.storageUnit||i.unit})),
    staff:(await all(db.collection('users'))).filter(u=>u.branchId===branchId).map(u=>({name:u.name,role:u.role,active:u.active})).filter(u=>u.role)};
   }
   const next=input?.importPrepared===true?importPreparedOpeningBook(access,book,prepared,master,new Date().toISOString(),recipes):updateBook(access,book,input,master,terminal?.at??new Date().toISOString(),recipes);
   if(admin||ownerSettings){
    // The POS role can update the versioned opening book only. Retain its prior history atomically.
    const history=book.ownerChangeHistory??[];
    if(!Array.isArray(history))throw Error('Invalid catalogue history');
    const before=book.recipes.find((r:{id:string})=>r.id===input.id);
    const after=next.recipes.find(r=>r.id===input.id);
    if(!before||!after)throw Error('Missing catalogue item');
    const change={actor:actor.uid,at:next.updatedAt,version:next.version,action:input.action??'price',product:input.id,
     priorPrice:before.pricePaise,nextPrice:after.pricePaise,priorLink:before.bom??null,nextLink:after.bom??null};
    tx.set(bookRef,{...next,ownerChangeHistory:[...history,change]});
   }else tx.set(bookRef,next);
   return {version:next.version};
  }
  // Diagnostic only; never authorizes a sale or imports an opening document.
  if(op==='openingReadiness'){
   const ownerReady=user?.active===true&&user.role===actor.role&&user.branchId===branchId&&user.uid===actor.uid;
   let gstReady=false;
   try{gstReady=!!(await gst(istDateKey(new Date().toISOString())));}catch{/* missing, invalid or expired */}
   const recipes=await all(db.collection('bomRecipes'));
   const products=openingProducts(await all(db.collection('products')),book,recipes);
   const sellable=products.filter(p=>p.available===true&&p.productType!=='RESALE');
   const linked=sellable.filter(p=>p.inventoryTracking==='BILLING_ONLY'||recipes.some(r=>r.id===p.recipeId&&r.productId===p.id&&r.approved===true));
   return {checks:{ownerMirror:ownerReady,outlet:branch?.active===true,gstEvidence:gstReady,
    inventoryBaselinePresent:baseline?.state==='RECONCILED_READ_ONLY'&&baseline.legacyWritesFrozen===true,
    sellableProducts:sellable.length,approvedLinkedRecipes:linked.length},diagnosticOnly:true};
  }
  // Private active membership is authoritative for a Google summary. Never create a
  // register mirror or ignore a conflicting mirror when one already exists.
  const mirrorMatches=user?.uid===actor.uid&&user.role===actor.role&&user.active===true&&user.branchId===branchId;
  if(branch?.active!==true||(!mirrorMatches&&!adminMirror(access,user)&&!separateCashierRecord(db,actor,user)))throw Error('Inactive outlet membership');
  if(actor.role==='INVENTORY_MANAGER'&&op==='state')return {sessionUser:actor,products:[],heldBills:[],sales:[],branches:[branch],revision:''};
  if(op==='ownerReview'){
   if(!google||!sid||(input!=null&&(input.section!=='staff'||Object.keys(input).length!==1))||actor.role!=='OWNER')throw Error('Operation not permitted');
   const asOf=new Date().toISOString();
   if(input?.section==='staff'){
    const users=await all(db.collection('users'));
    return users.filter(u=>u.branchId===branchId&&['CASHIER','INVENTORY_MANAGER','BRANCH_MANAGER'].includes(u.role))
     .map(u=>({name:typeof u.name==='string'?u.name:'Unnamed',role:u.role,active:u.active===true}));
   }
   const lots=await all(nested('lots'));
   const fifo=sortBatchesForConsumption(lots.filter(l=>isBatchEligibleForConsumption(l,branchId,asOf)),false)
    .map(l=>({ingredient:l.ingredientId,code:l.batchCode,date:l.receivedAt,remaining:l.remainingQty,value:getBatchRemainingValuePaise(l),...(l.expiryDate?{expiryDate:l.expiryDate}:{}),...(l.expiresAt?{expiresAt:l.expiresAt}:{})}));
   const ingredients=await all(db.collection('ingredients'));
   const review=book?reviewMasters(access,book,await all(db.collection('bomRecipes')),ingredients,
    purchaseTimeline(branchId,lots,await all(nested('purchaseReceipts')))):null;
   return {review,fifo};
  }
  if(op==='movements'){
   if((!google&&access.aal!=='aal2')||!['OWNER','BRANCH_MANAGER'].includes(actor.role))throw Error('Operation not permitted');
   return (await all(nested('movements'))).filter(m=>m.branchId===branchId)
    .sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,50)
    .map(m=>({date:m.createdAt,ingredient:m.ingredientId,kind:m.movementType,quantity:m.qtyDeltaBase}));
  }
  const printerRef=nested('settings').doc('printer_pbx1');
  if(op==='savePrinter'){
   if(!activeOwner)throw Error('Active owner required');
   const next=changePrinter(printerSettings((await tx.get(printerRef)).data()),input,access);
   tx.set(printerRef,next);
   return next;
  }
  if(op==='billingMenu'){
   if(access.role!=='OWNER'||(!google&&access.aal!=='aal2'))throw Error('Owner required');
   return {display:readMenuDisplay((await tx.get(nested('settings').doc('display_menu'))).data()),
    products:openingProducts(await all(db.collection('products')),book,await all(db.collection('bomRecipes')))};
  }
  if(op==='menuDisplay'&&cash)return readMenuDisplay((await tx.get(nested('settings').doc('display_menu'))).data());
  if(op==='menuDisplay'){
   const display=readMenuDisplay((await tx.get(nested('settings').doc('display_menu'))).data());
   const raw=(await tx.get(printerRef)).data();
   try{return {...display,printer:printerSettings(raw)};}catch{return display;}
  }
  if(op==='saveMenuDisplay'){
   if(access.role!=='OWNER'||(!ownerSettings&&access.aal!=='aal2'))throw Error('Owner required');
   const ref=nested('settings').doc('display_menu');
   const previous=readMenuDisplay((await tx.get(ref)).data());
   const next=changeMenuDisplay(previous,input,openingProducts(await all(db.collection('products')),book,await all(db.collection('bomRecipes'))),actor.uid,terminal?.at??new Date().toISOString());
   tx.create(nested('settings').doc('display_menu_audit_'+next.version),{
    action:'BILLING_MENU_UPDATED',actor:actor.uid,role:actor.role,at:next.updatedAt,previous,next
   });
   tx.set(ref,next);
   return next;
  }
  const shifts=await all(db.collection('shifts'));
  const settings=nested('settings');
  if(['trialPreview','trialReview','trialApprove'].includes(op)){
   if(access.aal!=='aal2'||!['OWNER','BRANCH_MANAGER'].includes(actor.role)||
      book?.openingBalancePaise!==0||book?.openingInventoryPaise!==0||baseline?.state!=='RECONCILED_READ_ONLY')throw Error('Review unavailable');
   const evidence=trialEvidence({shifts,sales:await all(nested('sales')),journals:await all(nested('journals')),
    refunds:await all(nested('refundRecords')),counts:await all(nested('blindShiftCounts')),commands:await all(nested('checkoutCommands'))});
   const prior=(await tx.get(settings.doc(reviewDocumentId))).data();
   const approved=(await tx.get(settings.doc(approvalDocumentId))).data();
   const action=trialAction(evidence,{...actor,aal:access.aal},op,input,prior,approved);
   if(action.view)return action.view;
   if(action.key&&action.record)tx.create(settings.doc(action.key),action.record);
   return {recorded:true,duplicate:!!action.duplicate};
  }
  const live=shifts.filter(s=>s.status==='OPEN'||s.status==='REOPENED');
  const active:Shift|undefined=live.find(s=>s.status==='OPEN');
  const review=op==='reviewClose';
  const adminClose=google&&op==='close'&&input?.version!==undefined;
  if(op==='workspace'||review||adminClose){
   if((!google&&access.aal!=='aal2')||!['OWNER','BRANCH_MANAGER'].includes(actor.role))throw Error('Operation not permitted');
   const sales:Sale[]=await all(nested('sales'));
   const unresolved=(await all(nested('heldBills'))).filter(h=>!h.resolvedAt);
   const counts=await all(nested('blindShiftCounts'));
   const current=sales.filter(s=>s.shiftId===active?.id);
   const issue=live.length>1?'Multiple active records. Reconcile the outlet ledger before proceeding.'
    :live.some(s=>s.branchId!==branchId||s.status!=='OPEN'||s.deviceId!=='express')?'Register scope or reopened shift requires manual review.'
    :active&&counts.some(c=>c.id===active.id)?'A blind count already exists. Do not submit a second count.'
    :active&&unresolved.length?'Resolve held orders on the original register first.'
    :current.some(s=>s.offlinePendingSync||s.branchId!==branchId||s.cashierUid!==active?.cashierUid)?'Resolve unmatched bills before closing.':'';
   const version=createHash('sha256').update(JSON.stringify([actor.uid,live,current,unresolved,counts.map(c=>c.id)])).digest('hex');
   if(adminClose){
    if(actor.role!=='OWNER'||!active||active.cashierUid!==actor.uid||issue||active.id!==input.id||version!==input.version||input.confirmed!==true)
      throw Error('Shift requires review');
   }else if(review){
    if(!active||issue||!money(active.openingCashPaise)||!money(active.openingPettyCashPaise)||active.cashierUid===actor.uid||active.id!==input?.id||version!==input.version||
       input.confirmed!==true||typeof input.remarks!=='string'||input.remarks.trim().length<5||input.remarks.length>500)
      throw Error('Shift requires review');
    const original=(await tx.get(db.collection('users').doc(active.cashierUid))).data();
    if(original?.role!=='CASHIER'||original.branchId!==branchId||original.uid!==active.cashierUid)throw Error('Shift requires review');
   }else{
    const approval=(await tx.get(settings.doc(approvalDocumentId))).data();
    const projection=projectCommercialFinance(sales,await all(nested('checkoutCommands')),await all(nested('refundRecords')),await all(nested('journals')));
    const verifiedIds=new Set(projection.flows.filter(f=>f.kind==='SALE').map(f=>f.id));
    const commercial=sales.filter(s=>verifiedIds.has(s.id));
    const total={
     revenue:projection.flows.reduce((n,f)=>n+f.cashPaise+f.clearingPaise,0),
     cost:commercial.filter(s=>s.paymentStatus!=='REFUNDED').reduce((n,s)=>n+s.cogsPaise-(s.sharedRefundSummary?.cogsPaise??0),0),
     excludedBills:projection.excludedBills,unverifiedBills:projection.unverifiedBills,commercialReviewRequired:projection.reviewRequired
    };
    const raw=(await tx.get(printerRef)).data();
    let printer;
    try{printer=printerSettings(raw);}catch{/* Keep management available. */}
    const original=active?(await tx.get(db.collection('users').doc(active.cashierUid))).data():null;
    const commercialBills=commercial.filter(s=>s.paymentStatus!=='REFUNDED').length;
    const totalRefunds=commercial.reduce((n,s)=>n+(s.sharedRefundSummary?.count??0),0);
    const notes=actor.role==='OWNER'?await all(nested('shiftReconciliations')):[];
    const closedHistory=shifts.filter(s=>s.status==='CLOSED').sort((a,b)=>String(b.closedAt).localeCompare(String(a.closedAt))).slice(0,30)
     .map(s=>({...matchReconciliation(s,notes.find(n=>n.id===s.id),counts.some(c=>c.id===s.id)),closed:s.closedAt,variance:s.cashVariancePaise,petty:s.pettyCashVariancePaise,counted:counts.some(c=>c.id===s.id),reviewed:Boolean(s.reviewedByUid)}));
    const activeSummary=active&&{id:active.id,opened:active.openedAt,name:original?.name||active.cashierName,own:active.cashierUid===actor.uid,cashier:original?.role==='CASHIER',
     openingCashPaise:active.openingCashPaise,openingPettyCashPaise:active.openingPettyCashPaise,...(actor.role==='OWNER'?{...(active.drawerExpensePaise?{drawerExpensePaise:active.drawerExpensePaise}:{}),drawerCapitalPaise:active.drawerCapitalPaise??0,
     drawerCapitalEnabled:process.env.POS_DRAWER_CAPITAL_ENABLED==='1'}:{})};
    if(google)return {sessionUser:actor,products:[],sales:[],heldBills:[],branches:[{id:branchId}],revision:'',
     overview:{...total,held:unresolved.length,bills:current.length,commercialBills,totalBills:sales.length,
      refunds:current.reduce((n,s)=>n+(s.sharedRefundSummary?.count??0),0),totalRefunds,
      trialApproved:!!approval,history:closedHistory,issue,version,
      active:activeSummary,
      receiptWorker:process.env.POS_META_RECEIPTS_ENABLED==='1',
      exchangeWorker:process.env.POS_PBOS_EXCHANGE_REHEARSAL==='1',
      ...(actor.role==='OWNER'?{gpayReconciliation:gpayOwnerReadiness(access)}:{})}};
    return {sessionUser:actor,products:[],sales:[],heldBills:[],branches:[{id:branchId,pettyCashFloatPaise:branch.pettyCashFloatPaise??0}],revision:'',printer,
     overview:{...total,trialApproved:!!approval,version,issue,receiptWorker:process.env.POS_META_RECEIPTS_ENABLED==='1',exchangeWorker:process.env.POS_PBOS_EXCHANGE_REHEARSAL==='1',held:unresolved.length,bills:current.length,commercialBills,totalBills:sales.length,refunds:current.reduce((n,s)=>n+(s.sharedRefundSummary?.count??0),0),totalRefunds,
      active:activeSummary,
      history:closedHistory}};
   }
  }
  if(live.length>1||live.some(s=>s.status==='REOPENED'))throw Error('Shift requires review');
  if(active&&((!review&&active.cashierUid!==actor.uid)||active.branchId!==branchId))throw Error('Foreign shift');
  const now=terminal?.at??new Date().toISOString();
  const policy=op==='open'||op==='state'?await gst(istDateKey(now)):undefined;
  if(op==='open'||op==='state'){
   if(!policy)throw Error('GST evidence unavailable');
   assertInventoryBaseline(baseline,branchId,await all(db.collection('ingredients')),await all(nested('lots')));
   assertFinishedInventoryDigest(baseline,await all(nested('finishedGoods')));
  }
  const firstShiftZero=Boolean(baseline?.opening||terminal&&baseline?.verifiedOpening)&&!shifts.length;
  if(op==='open'){
   validateShiftAmounts(firstShiftZero,input?.cash,input?.petty);
   // Replaying the same request must never create a new shift, including after close.
   const id=input.requestId===undefined?randomUUID():input.requestId;
   if(typeof id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))throw Error('Invalid opening request');
   if(active){
    if(active.id===id&&active.openingCashPaise===input.cash&&active.openingPettyCashPaise===input.petty)return {id};
    throw Error('Shift already open');
   }
   if(shifts.some(s=>s.id===id))throw Error('Shift request expired');
   tx.create(db.collection('shifts').doc(id),{id,branchId,cashierUid:actor.uid,cashierName:actor.name,deviceId:'express',status:'OPEN',openedAt:now,openingCashPaise:input.cash,openingPettyCashPaise:input.petty});
   return {id};
  }
  const held=(await all(nested('heldBills'))).filter(h=>!h.resolvedAt&&h.createdByUid===actor.uid);
  if(op==='state'){
   if(!policy)throw Error('GST configuration unavailable');
   const approved=await all(db.collection('bomRecipes'));
   const products=openingProducts(await all(db.collection('products')),book,approved);
   const sales=active?(await all(nested('sales'))).filter(s=>s.shiftId===active.id):[];
   const menuDisplay=readMenuDisplay((await tx.get(nested('settings').doc('display_menu'))).data());
   const rawPrinter=(await tx.get(printerRef)).data();
   let printer;
   try{printer=printerSettings(rawPrinter);}catch{/* Invalid preferences must not block billing. */}
   return {sessionUser:actor,printer:cash?undefined:printer,products:cash?products.filter(p=>cashProduct(p,approved)):products,menuDisplay,firstShiftZero,activeShift:active&&(actor.role==='OWNER'?active:toCashierShiftView(active)),heldBills:held,sales,revision:policy.revision,
    branches:[{id:branchId,pettyCashFloatPaise:branch.pettyCashFloatPaise??0}]};
  }
  if(!active||active.id!==(review?input.id:command.shiftId))throw Error('Shift changed');
  if(op==='hold'){
   if(!Array.isArray(input.lines)||!input.lines.length||input.lines.length>50)throw Error('Invalid cart');
   const id=terminal?.eventId??randomUUID();
   tx.create(nested('heldBills').doc(id),{id,branchId,label:'Express',tableNumber:'',createdByUid:actor.uid,createdAt:now,discountPercent:0,orderType:input.orderType,lines:input.lines});
   return {id};
  }
  if(op==='retrieve'||op==='discard'){
   const bill=held.find(h=>h.id===input.id);
   if(!bill)throw Error('Already claimed');
   tx.set(nested('heldBills').doc(bill.id),{...bill,resolvedAt:now,resolution:op});
   return {id:bill.id};
  }
  if(op==='close'||review){
   if(held.length||!money(input.countedPettyCashPaise)||!['500','200','100','50','20','10','coinsPaise'].every(k=>money(input.denominations[k])))throw Error('Invalid count');
   const sales:Sale[]=(await all(nested('sales'))).filter(s=>s.shiftId===active.id);
   if(sales.length!==input.billCount||sales.reduce((n,s)=>n+(s.sharedRefundSummary?.count??0),0)!==input.refundCount)throw Error('Sales changed');
   const {closedShift}=closeShiftBlind({shift:active,salesInShift:sales,pettyExpensesInShift:[],configuredPettyFloatPaise:branch.pettyCashFloatPaise??0,denominations:input.denominations,countedPettyCashPaise:input.countedPettyCashPaise});
   const partial=sales.reduce((n,s)=>n+(s.paymentStatus==='REFUNDED'?0:s.sharedRefundSummary?.tenders.CASH??0),0);
   closedShift.expectedSalesCashPaise!-=partial;
   closedShift.cashVariancePaise!+=partial;
   tx.create(nested('blindShiftCounts').doc(active.id),{actorUid:actor.uid,submittedAt:now,denominations:input.denominations,countedPettyCashPaise:input.countedPettyCashPaise,...(review?{review:true,reason:input.remarks,role:actor.role,version:input.version}:{})});
   tx.set(db.collection('shifts').doc(active.id),{...closedShift,...(terminal?{closedAt:now}:{}),...(review?{reviewedByUid:actor.uid,reviewedAt:now}:{}),closingRemarks:String(input.remarks??'').slice(0,500)});
   return {id:active.id};
  }
  throw Error('Unknown cashier operation');
 });
}
