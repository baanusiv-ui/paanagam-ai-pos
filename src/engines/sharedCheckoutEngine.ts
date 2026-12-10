import type {Product,Recipe,Ingredient,PurchaseBatch,PaymentSplit,Sale,Shift,UserRole,StockMovement,JournalEntry,ProductSizeVariant} from '../types/domain';
import {calculatePosTotals,validateCanonicalCart,validateSplitPayments} from './posEngine';
import type {CartLineInput} from './posEngine';
import {planBillAdjustment} from './billAdjustmentEngine';
import {explodeAndConsumeBomForOrder} from './bomEngine';
import {buildJournalEntriesForSale,createBalancedJournalEntry} from './accountingEngine';
import {canAccessModule} from '../utils/rbac';
import {canApprovePurchase} from './procurementEngine';
import {getBatchRemainingValuePaise} from './fifoEngine';

export type CheckoutActor={uid:string;role:UserRole;branchId:string;name:string};
export type CheckoutInput={txId:string;shiftId:string;orderType:'DINE_IN'|'TAKEAWAY';lines:{productId:string;qty:number;sizeVariant?:ProductSizeVariant;modifierIds:string[]}[];discountPercent:number;payments:PaymentSplit[]};
export type CheckoutPlan={sale:Sale;batches:PurchaseBatch[];movements:StockMovement[];journals:JournalEntry[]};
const id=(s:unknown)=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const money=(n:number)=>Number.isSafeInteger(n)&&n>=0;
export function planSharedCheckout(p:{input:CheckoutInput;actor:CheckoutActor;shift:Shift;products:Product[];recipes:Recipe[];ingredients:Ingredient[];batches:PurchaseBatch[];finishedStockPresent:boolean;billNumber:string;day:string;now:string}):CheckoutPlan{
 const {input,actor,shift,products,recipes,ingredients,batches,day,now}=p;
 if(!id(actor.uid)||!id(actor.branchId)||actor.branchId==='ALL'||!canAccessModule(actor.role,'pos_billing'))throw Error('Authorized billing staff required.');
 if(!id(input.txId)||!id(input.shiftId)||!shift||shift.id!==input.shiftId||shift.branchId!==actor.branchId||shift.cashierUid!==actor.uid||shift.status!=='OPEN')throw Error('Open assigned cashier shift required.');
 if(p.finishedStockPresent)throw Error('Finished-goods stock requires shared production reconciliation.');
 if(!['DINE_IN','TAKEAWAY'].includes(input.orderType)||!Number.isFinite(input.discountPercent)||input.discountPercent<0||input.discountPercent>50)throw Error('Unsupported channel or discount.');
 if(!Array.isArray(input.lines)||!input.lines.length||input.lines.length>50)throw Error('Provide 1–50 cart lines.');
 const lines:CartLineInput[]=validateCanonicalCart(input.lines.map(l=>{
  const product=products.find(x=>x.id===l.productId);
  if(!product||!Array.isArray(l.modifierIds)||l.modifierIds.length>20||l.modifierIds.some(m=>!id(m)))throw Error('Invalid catalog item or modifier.');
  if(l.modifierIds.length||product.modifierBomRules?.length)throw Error('Modifier stock integration requires validation before shared checkout.');
  return {product,qty:l.qty,selectedModifiers:[],sizeVariant:l.sizeVariant,orderType:input.orderType};
 }),products);
 const original=calculatePosTotals(lines);
 const discount=Math.round(original.subtotalPaise*input.discountPercent/100);
 const adj=discount>0?planBillAdjustment(lines,{kind:'FIXED',amountPaise:discount,reason:'Percentage checkout discount'}):null;
 const totalPaise=adj?.totalPaise??original.totalPaise,taxPaise=adj?.taxPaise??original.taxPaise;
 if(!money(totalPaise)||totalPaise<=0||!money(taxPaise))throw Error('Invalid payable amount.');
 if(!Array.isArray(input.payments)||!input.payments.length||input.payments.length>3||input.payments.some(s=>!['CASH','UPI','CARD'].includes(s.method)||!money(s.amountPaise)||s.amountPaise<=0||(s.reference!==undefined&&(typeof s.reference!=='string'||s.reference.length>100)))||new Set(input.payments.map(s=>s.method)).size!==input.payments.length||input.payments.reduce((a,s)=>a+s.amountPaise,0)!==totalPaise)throw Error('Exact positive cash/UPI/card tender totals required; no loyalty or credit posting.');
 const split=validateSplitPayments(totalPaise,input.payments);
 let next=batches.slice();const movements:StockMovement[]=[];
 const items=original.items.map((item,i)=>{
  const product=lines[i].product;
  const matches=recipes.filter(r=>r.productId===product.id&&r.approved&&r.targetType!=='SEMI_FINISHED');
  if(matches.length!==1||!product.recipeId||matches[0].id!==product.recipeId)throw Error('One approved canonical recipe required for '+product.name);
  const recipe=matches[0],relevant=[...recipe.ingredients,...(recipe.orderTypePackaging?.[input.orderType]??[])];
  if(!Number.isFinite(recipe.yieldPortions)||recipe.yieldPortions<=0||!relevant.length||relevant.some(l=>!Number.isFinite(l.qtyPerBatch)||l.qtyPerBatch<=0||l.semiFinishedRecipeId||l.lineType==='SEMI_FINISHED'||l.roleInRecipe==='SEMI_FINISHED'||l.substitutes?.length||!ingredients.some(x=>x.id===l.ingredientId&&x.active!==false&&!x.semiFinishedRecipeId)))throw Error('Unsupported or unreconciled BOM for '+product.name);
  const size=recipe.sizeVariantMultipliers?.[item.sizeVariant??'REGULAR']??1;if(!Number.isFinite(size)||size<=0)throw Error('Invalid recipe size multiplier.');
  const r=explodeAndConsumeBomForOrder({recipe,portionCount:item.qty,orderType:input.orderType,sizeVariant:item.sizeVariant??'REGULAR',recipes,ingredients,batches:next,branchId:actor.branchId,referenceId:p.billNumber,idempotencyPrefix:'SHARED:'+input.txId+':'+i,actorUid:actor.uid,referenceDateIso:day});
  if(r.shortfalls.length||!r.allocations.length||r.allocations.some(a=>a.qtyUsed<=0||!money(a.totalCostPaise)||a.unitCostPaise<=0))throw Error('Insufficient or unverified stock for '+product.name);
  const cost=r.ingredientCostPaise+r.packagingCostPaise+r.consumablesCostPaise;
  if(!money(cost)||cost<=0)throw Error('Invalid FIFO cost.');
  next=r.updatedBatches;movements.push(...r.movements.map((m,j)=>({...m,id:input.txId+'-'+i+'-'+j,createdAt:now})));
  return {...item,taxPaise:adj?.lines[i].taxPaise??item.taxPaise,lineTotalPaise:adj?.lines[i].totalPaise??item.lineTotalPaise,fifoCostPaise:cost,costed:true};
 });
 const cogs=items.reduce((s,i)=>s+i.fifoCostPaise,0);
 const value=(lots:PurchaseBatch[])=>lots.reduce((s,l)=>s+getBatchRemainingValuePaise(l),0);
 if(!money(cogs)||value(batches)-value(next)!==cogs||movements.reduce((s,m)=>s+m.totalCostPaise,0)!==cogs||items.reduce((s,i)=>s+i.lineTotalPaise,0)!==totalPaise)throw Error('Stock, tax or accounting conservation failed.');
 const sale:Sale={id:input.txId,txId:input.txId,billNumber:p.billNumber,branchId:actor.branchId,shiftId:shift.id,cashierUid:actor.uid,cashierName:actor.name,orderType:input.orderType,items,subtotalPaise:original.subtotalPaise,discountPaise:discount,taxPaise,totalPaise,cogsPaise:cogs,paymentMethod:split.paymentMethod,paymentSplits:input.payments.map(s=>({...s})),paymentStatus:'PAID',kdsStatus:'NEW',createdAt:now,offlinePendingSync:false,bomConsumptionTxId:input.txId};
 const journals=buildJournalEntriesForSale(sale).map(j=>({...j,date:now,createdAt:now}));
 return {sale,batches:next,movements,journals};
}
export function planSharedPreparedRefund(sale:Sale,originalJournals:JournalEntry[],actor:CheckoutActor,reason:string,now:string){
 if(!actor.uid||!canApprovePurchase(actor.role)||actor.branchId!==sale.branchId||sale.paymentStatus!=='PAID'||!reason.trim()||reason.length>500)throw Error('Authorized manager, paid bill and refund reason required.');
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
