import type {Product,Recipe,Ingredient,PurchaseBatch,PaymentSplit,Sale,Shift,UserRole,StockMovement,JournalEntry,ProductSizeVariant,ProductionBatch,Supplier} from '../types/domain';
import {calculatePosTotals,validateCanonicalCart,validateSplitPayments} from './posEngine';
import type {CartLineInput} from './posEngine';
import {validateCheckoutReceiptContact,type CheckoutReceiptContact} from './checkoutReceiptContact';
import {checkoutQuoteFingerprint} from './checkoutQuote';
import {checkoutPricingProducts} from './checkoutGstPolicy';
import type {DormantGstPolicy} from './checkoutGstPolicy';
import {assertApprovedFixedAdjustment} from './sharedAdjustmentApproval';
import type {SharedAdjustmentReview} from './sharedAdjustmentApproval';
import {planBillAdjustment} from './billAdjustmentEngine';
import {explodeAndConsumeBomForOrder} from './bomEngine';
import {buildJournalEntriesForSale,createBalancedJournalEntry} from './accountingEngine';
import {canAccessModule} from '../utils/rbac';
import {canApprovePurchase} from './procurementEngine';
import {pendingPreparedCoffeeCups} from './preparedCoffeeOrder';
import {verifySemiFinishedStock,validateStockedRecipeLine} from './sharedSemiFinishedStock';
import {verifyFinishedStock,consumeFinishedStock} from './sharedFinishedStock';
import type {ValuedFinishedLot} from './sharedFinishedStock';
import {getBatchRemainingValuePaise,consumeIngredientFIFO,isBatchEligibleForConsumption} from './fifoEngine';

export type CheckoutActor={uid:string;role:UserRole;branchId:string;name:string};
export type CheckoutInput={txId:string;shiftId:string;orderType:'DINE_IN'|'TAKEAWAY';lines:{productId:string;qty:number;sizeVariant?:ProductSizeVariant;modifierIds:string[]}[];discountPercent:number;adjustmentApprovalId?:string;expectedQuoteFingerprint?:string;payments:PaymentSplit[];receiptContact?:CheckoutReceiptContact};
export type CheckoutPlan={sale:Sale;batches:PurchaseBatch[];movements:StockMovement[];journals:JournalEntry[];finishedLots:ValuedFinishedLot[]};
const id=(s:unknown)=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const money=(n:number)=>Number.isSafeInteger(n)&&n>=0;
export function planSharedCheckout(p:{openingPolicy?:boolean;input:CheckoutInput;actor:CheckoutActor;shift:Shift;products:Product[];recipes:Recipe[];ingredients:Ingredient[];batches:PurchaseBatch[];finishedStockPresent:boolean;finishedLots?:ValuedFinishedLot[];production?:ProductionBatch[];productionJournals?:JournalEntry[];suppliers?:Supplier[];adjustmentReview?:SharedAdjustmentReview;gstPolicy?:DormantGstPolicy;billNumber:string;day:string;now:string}):CheckoutPlan{
 const {input,actor,shift,recipes,ingredients,batches,day,now}=p;
 const receiptContact=validateCheckoutReceiptContact(input.receiptContact);
 const gstRevision=p.gstPolicy?.revision;
 const products=checkoutPricingProducts(p.products,gstRevision);
 if(gstRevision&&(!input.expectedQuoteFingerprint||input.adjustmentApprovalId))throw Error('Dormant GST requires a current quote and no separate adjustment approval.');
 if(!id(actor.uid)||!id(actor.branchId)||actor.branchId==='ALL'||!canAccessModule(actor.role,'pos_billing'))throw Error('Authorized billing staff required.');
 if(!id(input.txId)||!id(input.shiftId)||!shift||shift.id!==input.shiftId||shift.branchId!==actor.branchId||shift.cashierUid!==actor.uid||shift.status!=='OPEN')throw Error('Open assigned cashier shift required.');
 if(p.finishedStockPresent&&!p.finishedLots?.length)throw Error('Finished-goods stock requires shared production reconciliation.');
 let finishedLots=(p.finishedLots??[]).slice();
 verifyFinishedStock(finishedLots,p.production??[],p.productionJournals??[],actor.branchId);
 verifySemiFinishedStock(batches,ingredients,recipes,p.production??[],p.productionJournals??[],actor.branchId);
 const productionLotIds=new Set(batches.filter(l=>l.sourceType==='PRODUCTION').map(l=>l.id));
 let finishedCost=0,semiFinishedCost=0;
 if(!['DINE_IN','TAKEAWAY'].includes(input.orderType)||!Number.isFinite(input.discountPercent)||input.discountPercent<0||input.discountPercent>50)throw Error('Unsupported channel or discount.');
 if(!Array.isArray(input.lines)||!input.lines.length||input.lines.length>50)throw Error('Provide 1–50 cart lines.');
 const lines:CartLineInput[]=validateCanonicalCart(input.lines.map(l=>{
  const product=products.find(x=>x.id===l.productId);
  if(!product||!Array.isArray(l.modifierIds)||l.modifierIds.length>20||l.modifierIds.some(m=>!id(m)))throw Error('Invalid catalog item or modifier.');
  if(l.modifierIds.length||product.modifierBomRules?.length)throw Error('Modifier stock integration requires validation before shared checkout.');
  return {product,qty:l.qty,selectedModifiers:[],sizeVariant:l.sizeVariant,orderType:input.orderType};
 }),products,true);
 if(input.expectedQuoteFingerprint!==undefined&&(typeof input.expectedQuoteFingerprint!=='string'||input.expectedQuoteFingerprint.length>32000||input.expectedQuoteFingerprint!==checkoutQuoteFingerprint(input,p.products,gstRevision)))throw Error('Original checkout price snapshot changed; reconcile manually.');
 const coffeeLines=lines.filter(l=>l.product.id==='prod_filter_kaapi');
 const pendingCoffee=coffeeLines.length?pendingPreparedCoffeeCups(batches,p.production??[],actor.branchId):0;
 if(pendingCoffee&&coffeeLines.length&&(coffeeLines.reduce((n,l)=>n+l.qty,0)!==pendingCoffee||coffeeLines.some(l=>l.sizeVariant&&l.sizeVariant!=='REGULAR')))
  throw Error('Complete the existing '+pendingCoffee+'-cup prepared Filter Coffee order before any new coffee sale.');
 const original=calculatePosTotals(lines);
 const approved=input.adjustmentApprovalId?assertApprovedFixedAdjustment(p.adjustmentReview,actor,input,products,now):undefined;
 if(input.adjustmentApprovalId&&p.adjustmentReview?.id!==input.adjustmentApprovalId)throw Error('Adjustment approval identity mismatch.');
 const discount=approved?.amountPaise??Math.round(original.subtotalPaise*input.discountPercent/100);
 const adj=discount>0?planBillAdjustment(lines,approved??{kind:'FIXED',amountPaise:discount,reason:'Percentage checkout discount'}):null;
 const totalPaise=adj?.totalPaise??original.totalPaise,taxPaise=adj?.taxPaise??original.taxPaise;
 if(!money(totalPaise)||totalPaise<=0||!money(taxPaise))throw Error('Invalid payable amount.');
 if(!Array.isArray(input.payments)||!input.payments.length||input.payments.length>3||input.payments.some(s=>!['CASH','UPI','CARD'].includes(s.method)||!money(s.amountPaise)||s.amountPaise<=0||(s.reference!==undefined&&(typeof s.reference!=='string'||s.reference.length>100)))||new Set(input.payments.map(s=>s.method)).size!==input.payments.length||input.payments.reduce((a,s)=>a+s.amountPaise,0)!==totalPaise)throw Error('Exact positive cash/UPI/card tender totals required; no loyalty or credit posting.');
 const split=validateSplitPayments(totalPaise,input.payments);
 let next=batches.slice();const movements:StockMovement[]=[];
 const items=original.items.map((item,i)=>{
  const product=lines[i].product;
  const adjusted={...item,taxPaise:adj?.lines[i].taxPaise??item.taxPaise,lineTotalPaise:adj?.lines[i].totalPaise??item.lineTotalPaise};
  if(p.openingPolicy&&product.inventoryTracking==='BILLING_ONLY'){
   if(!gstRevision||product.productType==='RESALE'||!Number.isSafeInteger(product.pricePaise)||product.pricePaise<=0||item.unitPricePaise<=0)throw Error('Invalid billing-only price or policy');
   return {...adjusted,inventoryTracking:'BILLING_ONLY' as const,fifoCostPaise:0,costed:false};
  }
  if(product.productType==='RESALE'){
   const ing=ingredients.find(x=>x.id===product.resaleIngredientId&&x.active!==false&&x.defaultClassification==='PURCHASED_FINISHED');
   const supplier=p.suppliers?.find(s=>s.id===product.resaleSupplierId&&s.active!==false);
   const per=product.resaleStorageQtyPerSale??0,need=item.qty*per;
   if(!ing||!supplier||ing.supplierId!==supplier.id||product.recipeId||item.sizeVariant!=='REGULAR'||product.packagingCostPaise!==0||!Number.isFinite(need)||need<=0||Number(per.toFixed(6))!==per||Number(need.toFixed(6))!==need)throw Error('Unverified resale configuration.');
   const eligible=next.filter(l=>l.ingredientId===ing.id&&l.supplierId===supplier.id&&l.sourceType==='PURCHASE'&&isBatchEligibleForConsumption(l,actor.branchId,day));
   const a=consumeIngredientFIFO(eligible,actor.branchId,ing.id,need,p.billNumber,true,day);
   if(a.shortfallQty||!a.allocations.length||a.totalCostPaise<=0)throw Error('Insufficient verified resale stock.');
   const changed=new Map(a.updatedBatches.map(l=>[l.id,l]));next=next.map(l=>changed.get(l.id)??l);
   movements.push(...a.allocations.map((l,j):StockMovement=>({id:input.txId+'-'+i+'-'+j,idempotencyKey:'RESALE:'+input.txId+':'+i+':'+j,branchId:actor.branchId,ingredientId:ing.id,batchId:l.batchId,movementType:'POS_CONSUME',qtyDeltaBase:-l.qtyUsed,unitCostPaise:l.unitCostPaise,totalCostPaise:l.totalCostPaise,referenceId:p.billNumber,actorUid:actor.uid,createdAt:now})));
   return {...adjusted,fifoCostPaise:a.totalCostPaise,costed:true};
  }
  const matches=recipes.filter(r=>r.productId===product.id&&r.approved&&r.targetType!=='SEMI_FINISHED');
  if(matches.length!==1||!product.recipeId||matches[0].id!==product.recipeId)throw Error('One approved canonical recipe required for '+product.name);
  const recipe=matches[0];
  if(finishedLots.some(l=>l.productId===product.id)){
   if(item.sizeVariant!=='REGULAR'||product.packagingCostPaise!==0||recipe.packagingCostPaise!==0||recipe.orderTypePackaging?.[input.orderType]?.length||finishedLots.some(l=>l.productId===product.id&&l.recipeId!==recipe.id))throw Error('Finished goods require verified regular-size and packaging mapping.');
   const a=consumeFinishedStock(finishedLots,actor.branchId,product.id,item.qty,day);
   finishedLots=a.lots;finishedCost+=a.costPaise;
   movements.push(...a.allocations.map((l,j):StockMovement=>({id:input.txId+'-'+i+'-'+j,idempotencyKey:'FINISHED:'+input.txId+':'+i+':'+j,branchId:actor.branchId,ingredientId:product.id,batchId:l.lot.id,movementType:'POS_CONSUME',qtyDeltaBase:-l.qty,unitCostPaise:l.costPaise/l.qty,totalCostPaise:l.costPaise,referenceId:p.billNumber,actorUid:actor.uid,createdAt:now,notes:'Finished production lot'})));
   return {...adjusted,fifoCostPaise:a.costPaise,costed:true};
  }
  const relevant=[...recipe.ingredients,...(recipe.orderTypePackaging?.[input.orderType]??[])];
  if(!Number.isFinite(recipe.yieldPortions)||recipe.yieldPortions<=0||!relevant.length)throw Error('Unsupported or unreconciled BOM for '+product.name);
  relevant.forEach(l=>validateStockedRecipeLine(l,ingredients,recipes));
  const size=recipe.sizeVariantMultipliers?.[item.sizeVariant??'REGULAR']??1;if(!Number.isFinite(size)||size<=0)throw Error('Invalid recipe size multiplier.');
  const r=explodeAndConsumeBomForOrder({recipe,portionCount:item.qty,orderType:input.orderType,sizeVariant:item.sizeVariant??'REGULAR',recipes,ingredients,batches:next,branchId:actor.branchId,referenceId:p.billNumber,idempotencyPrefix:'SHARED:'+input.txId+':'+i,actorUid:actor.uid,referenceDateIso:now,stockedSemiFinishedOnly:true});
  if(r.shortfalls.length||!r.allocations.length||r.allocations.some(a=>a.qtyUsed<=0||!money(a.totalCostPaise)||a.unitCostPaise<=0))throw Error('Insufficient or unverified stock for '+product.name);
  const cost=r.ingredientCostPaise+r.packagingCostPaise+r.consumablesCostPaise;
  if(!money(cost)||cost<=0)throw Error('Invalid FIFO cost.');
  semiFinishedCost+=r.allocations.filter(a=>productionLotIds.has(a.batchId)).reduce((s,a)=>s+a.totalCostPaise,0);
  next=r.updatedBatches;movements.push(...r.movements.map((m,j)=>({...m,id:input.txId+'-'+i+'-'+j,createdAt:now})));
  return {...item,taxPaise:adj?.lines[i].taxPaise??item.taxPaise,lineTotalPaise:adj?.lines[i].totalPaise??item.lineTotalPaise,fifoCostPaise:cost,costed:true};
 });
 const cogs=items.reduce((s,i)=>s+i.fifoCostPaise,0);
 const value=(lots:PurchaseBatch[])=>lots.reduce((s,l)=>s+getBatchRemainingValuePaise(l),0);
 if(!money(cogs)||value(batches)-value(next)+(p.finishedLots??[]).reduce((s,l)=>s+l.remainingValuePaise,0)-finishedLots.reduce((s,l)=>s+l.remainingValuePaise,0)!==cogs||movements.reduce((s,m)=>s+m.totalCostPaise,0)!==cogs||items.reduce((s,i)=>s+i.lineTotalPaise,0)!==totalPaise)throw Error('Stock, tax or accounting conservation failed.');
 const sale:Sale={id:input.txId,txId:input.txId,billNumber:p.billNumber,branchId:actor.branchId,shiftId:shift.id,cashierUid:actor.uid,cashierName:actor.name,...(receiptContact?{customerPhone:receiptContact.phone,receiptConsent:{purpose:'POS_RECEIPT' as const,capturedAt:now,capturedByUid:actor.uid}}:{}),orderType:input.orderType,items,subtotalPaise:original.subtotalPaise,discountPaise:discount,...(approved?{adjustmentApprovalId:input.adjustmentApprovalId!,adjustmentApprovedByUid:p.adjustmentReview!.reviewer!.uid,adjustmentReason:approved.reason}:{}),taxPaise,totalPaise,cogsPaise:cogs,paymentMethod:split.paymentMethod,paymentSplits:input.payments.map(s=>({...s})),paymentStatus:'PAID',kdsStatus:'NEW',createdAt:now,offlinePendingSync:false,bomConsumptionTxId:input.txId};
 if(gstRevision)sale.gstTreatment={mode:'DORMANT_UNREGISTERED',policyRevision:gstRevision};
 const productionCost=finishedCost+semiFinishedCost;
 const journals=buildJournalEntriesForSale(sale).map(j=>{
  if(j.id==='je_cogs_'+sale.id&&productionCost>0){
   return {...createBalancedJournalEntry({id:j.id,branchId:sale.branchId,referenceId:sale.billNumber,narration:j.narration,postedBy:actor.uid,lines:[{accountCode:'5000',accountName:'Cost of Goods Sold (FIFO)',debitPaise:cogs,creditPaise:0},...(cogs>productionCost?[{accountCode:'1200',accountName:'Inventory (FIFO Stock)',debitPaise:0,creditPaise:cogs-productionCost}]:[]),{accountCode:'1210',accountName:'Semi-Finished Production Inventory',debitPaise:0,creditPaise:productionCost}]}),date:now,createdAt:now};
  }
  return {...j,date:now,createdAt:now};
 });
 return {sale,batches:next,movements,journals,finishedLots};
}
export function planSharedPreparedRefund(sale:Sale,originalJournals:JournalEntry[],actor:CheckoutActor,reason:string,now:string){
 if(!actor.uid||!canApprovePurchase(actor.role)||actor.branchId!==sale.branchId||sale.paymentStatus!=='PAID'||sale.sharedRefundSummary||!reason.trim()||reason.length>500)throw Error('Authorized manager, paid bill and refund reason required.');
 const revenue=originalJournals.find(j=>j.id==='je_sale_'+sale.id);
 if(!revenue||revenue.branchId!==sale.branchId||revenue.referenceId!==sale.billNumber||revenue.totalDebitPaise!==sale.totalPaise||revenue.totalCreditPaise!==sale.totalPaise)throw Error('Original settled journal required.');
 const journal=createBalancedJournalEntry({id:'je_refund_'+sale.id,branchId:sale.branchId,referenceId:sale.billNumber,narration:'Full refund '+sale.billNumber,postedBy:actor.uid,lines:revenue.lines.map(l=>({...l,debitPaise:l.creditPaise,creditPaise:l.debitPaise}))});
 // Prepared goods are not returned to sellable inventory. Reclassify original COGS as wastage.
 const journals=[journal];
 if(sale.cogsPaise>0){
  const cogs=originalJournals.find(j=>j.id==='je_cogs_'+sale.id);
  if(!cogs||cogs.branchId!==sale.branchId||cogs.totalDebitPaise!==sale.cogsPaise||cogs.totalCreditPaise!==sale.cogsPaise)throw Error('Original COGS journal required.');
  journals.push(createBalancedJournalEntry({id:'je_refund_wst_'+sale.id,branchId:sale.branchId,referenceId:sale.billNumber,narration:'Prepared refund wastage',postedBy:actor.uid,lines:[{accountCode:'5100',accountName:'Inventory Wastage & Variance Loss',debitPaise:sale.cogsPaise,creditPaise:0},{accountCode:'5000',accountName:'Cost of Goods Sold (FIFO)',debitPaise:0,creditPaise:sale.cogsPaise}]}));
 }
 const refunded:Sale={...sale,paymentStatus:'REFUNDED',kdsStatus:'CANCELLED',refundedAt:now,cancellationReason:reason.trim(),stockReversalApplied:'WASTAGE_LOGGED'};
 return {sale:refunded,journals:journals.map(j=>({...j,date:now,createdAt:now}))};
}
