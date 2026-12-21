import {createHash} from 'node:crypto';

const branch='branch_valayapatty';
export const reviewDocumentId='trial_20261218_review_v1';
export const approvalDocumentId='trial_20261218_approval_v1';
const specs=[
 {time:'2026-12-18T00:09:15.924Z',method:'CASH',qty:3,account:'1010'},
 {time:'2026-12-18T00:11:46.427Z',method:'UPI',qty:1,account:'1040'}
];
type Doc=Record<string,any>;
export function assertTrialClearedForExchange(sales:Doc[],approval?:Doc){
 // Do not publish a pre-opening trial while the independent decision is pending.
 // The register and financial reports retain the original entries.
 if(!approval&&sales.some(s=>specs.some(spec=>s.createdAt===spec.time)))
  throw Error('Trial approval pending. Analytics publication held.');
}
type Source={sales:Doc[];journals:Doc[];refunds:Doc[];shifts:Doc[];counts:Doc[];commands:Doc[]};
function requireMatch(ok:unknown):asserts ok{
 if(!ok)throw Error('Trial evidence requires independent review');
}
function one(rows:Doc[]){
 requireMatch(rows.length===1);
 return rows[0];
}
// Hash only server-read evidence. Canonical keys avoid JSONB order differences.
function digest(value:unknown){
 return createHash('sha256').update(JSON.stringify(value,(_,v)=>
  v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex');
}
function bills(source:Pick<Source,'sales'|'journals'|'refunds'>){
 return specs.map(({time,qty,account,method})=>{
  const sale=one(source.sales.filter(s=>s.createdAt===time));
  const total=qty*2000;
  const item=sale.items?.[0],payment=sale.paymentSplits?.[0];
  requireMatch(sale.branchId===branch&&sale.id&&sale.txId===sale.id&&sale.billNumber==='PNG-20261218-'+sale.id&&
   sale.paymentStatus==='PAID'&&sale.paymentMethod===method&&sale.paymentSplits?.length===1&&payment.method===method&&
   payment.amountPaise===total&&!payment.reference&&sale.totalPaise===total&&sale.subtotalPaise===total&&
   sale.discountPaise===0&&sale.taxPaise===0&&sale.cogsPaise===0&&sale.offlinePendingSync===false&&
   sale.orderType==='DINE_IN'&&sale.items?.length===1&&item.productId==='hot_lemon'&&item.qty===qty&&
   item.unitPricePaise===2000&&item.lineTotalPaise===total&&item.inventoryTracking==='BILLING_ONLY'&&
   !sale.sharedRefundSummary&&!source.refunds.some(r=>r.saleId===sale.id));
  const journal=one(source.journals.filter(j=>j.referenceId===sale.billNumber||j.id==='je_sale_'+sale.id));
  requireMatch(journal.branchId===branch&&journal.id==='je_sale_'+sale.id&&journal.referenceId===sale.billNumber&&
   journal.totalDebitPaise===total&&journal.totalCreditPaise===total&&journal.lines.length===2&&
   journal.lines.some((l:Doc)=>l.accountCode===account&&l.debitPaise===total&&l.creditPaise===0)&&
   journal.lines.some((l:Doc)=>l.accountCode==='4000'&&l.creditPaise===total&&l.debitPaise===0));
  return {sale,journal};
 });
}
export function trialEvidence(source:Source){
 const pairs=bills(source);
 const shift=one(source.shifts.filter(h=>h.id===pairs[0].sale.shiftId));
 const count=one(source.counts.filter(c=>c.id===shift.id));
 const counted=(d:Doc)=>d?.['500']===1&&['200','100','50','20','10','coinsPaise'].every(k=>d[k]===0);
 requireMatch(shift.branchId===branch&&shift.status==='CLOSED'&&shift.cashierUid&&
  shift.openedAt==='2026-12-18T00:09:00.044Z'&&shift.closedAt==='2026-12-18T00:12:42.836Z'&&
  shift.openingCashPaise===10000&&shift.expectedSalesCashPaise===16000&&shift.countedSalesCashPaise===50000&&
  shift.cashVariancePaise===34000&&counted(count.denominations)&&counted(shift.denominations)&&
  source.sales.filter(s=>s.shiftId===shift.id).length===2);
 const commands=pairs.map(({sale})=>{
  requireMatch(sale.shiftId===shift.id&&sale.cashierUid===shift.cashierUid);
  return one(source.commands.filter(c=>c.saleId===sale.id&&c.actorUid===shift.cashierUid));
 });
 return {version:digest([pairs,shift,count,commands]),ledger:digest(pairs),shiftId:shift.id,cashier:shift.cashierUid,
  links:pairs.map(({sale,journal})=>({saleId:sale.id,bill:sale.billNumber,journalId:journal.id,amountPaise:sale.totalPaise,method:sale.paymentMethod}))};
}
type Evidence=ReturnType<typeof trialEvidence>;
type Actor={uid:string;role:string;aal:string};
export function trialAction(e:Evidence,actor:Actor,op:string,input:Doc,review?:Doc,approval?:Doc){
 requireMatch(actor.aal==='aal2'&&actor.uid&&['OWNER','BRANCH_MANAGER'].includes(actor.role));
 if(op==='trialPreview')return {view:{...e,review,reviewHash:review?digest(review):undefined,approval}};
 requireMatch(input?.version===e.version&&input.simulatedDrawer===true&&input.noCash===true&&input.noUpi===true&&input.noStock===true);
 const now=new Date().toISOString();
 if(op==='trialReview'){
  requireMatch(actor.role==='BRANCH_MANAGER'&&actor.uid!==e.cashier);
  const refs=[input.cashRef,input.upiRef,input.countRef];
  requireMatch(refs.every(r=>typeof r==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._/-]{3,79}$/.test(r)));
  const record={...e,reviewer:actor.uid,refs,assurance:'aal2',finding:'NO_FUNDS_OR_STOCK_MOVED_SIMULATED_FLOAT_AND_COUNT'};
  if(review){
   const {at,...saved}=review;
   requireMatch(digest(saved)===digest(record));
   return {duplicate:true};
  }
  requireMatch(!approval);
  return {key:reviewDocumentId,record:{...record,at:now}};
 }
 requireMatch(op==='trialApprove'&&actor.role==='OWNER'&&review?.version===e.version&&review.ledger===e.ledger&&
  review.reviewer&&review.reviewer!==actor.uid&&review.reviewer!==e.cashier&&review.assurance==='aal2'&&
  input.reviewHash===digest(review));
 const record={...e,reviewHash:digest(review),owner:actor.uid,assurance:'aal2',kind:'TRIAL_REPORT_ADJUSTMENT',
  revenueAdjustmentPaise:-8000,drawerExceptionPaise:34000,drawerPostingPaise:0};
 if(approval){
  const {at,...saved}=approval;
  requireMatch(digest(saved)===digest(record));
  return {duplicate:true};
 }
 return {key:approvalDocumentId,record:{...record,at:now}};
}
export function commercialRows<T extends Doc,J extends Doc>(sales:T[],journals:J[],refunds:Doc[],approval?:Doc,review?:Doc){
 if(!approval)return {sales,journals};
 const pairs=bills({sales,journals,refunds});
 requireMatch(approval.kind==='TRIAL_REPORT_ADJUSTMENT'&&approval.ledger===digest(pairs)&&approval.assurance==='aal2'&&
  approval.owner&&review?.reviewer&&review.assurance==='aal2'&&review.reviewer!==review.cashier&&
  review.finding==='NO_FUNDS_OR_STOCK_MOVED_SIMULATED_FLOAT_AND_COUNT'&&approval.drawerExceptionPaise===34000&&
  approval.owner!==review.reviewer&&approval.reviewHash===digest(review)&&
  review.version===approval.version&&review.ledger===approval.ledger&&approval.revenueAdjustmentPaise===-8000&&approval.drawerPostingPaise===0);
 return {sales:sales.filter(s=>!pairs.some(p=>p.sale.id===s.id)),journals:journals.filter(j=>!pairs.some(p=>p.journal.id===j.id))};
}
