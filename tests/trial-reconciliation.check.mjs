import assert from 'node:assert/strict';
import {commercialRows,trialEvidence,trialAction} from '../src/services/trialReview.ts';

// Called only by the existing isolated PostgreSQL browser fixture.
export async function checkTrial({seed,q,root,branchId,access,manager,command}){
 const shiftId='synthetic_trial',cashierUid='cashier';
 const denominations={500:1,200:0,100:0,50:0,20:0,10:0,coinsPaise:0};
 const shift={id:shiftId,branchId,cashierUid,status:'CLOSED',openedAt:'2026-12-18T00:09:00.044Z',closedAt:'2026-12-18T00:12:42.836Z',
  openingCashPaise:10000,expectedSalesCashPaise:16000,countedSalesCashPaise:50000,cashVariancePaise:34000,denominations};
 const source={shifts:[shift],counts:[{id:shiftId,denominations}],commands:[],sales:[],journals:[],refunds:[]};
 for(const [method,qty,accountCode,createdAt] of [['CASH',3,'1010','2026-12-18T00:09:15.924Z'],['UPI',1,'1040','2026-12-18T00:11:46.427Z']]){
  const id='synthetic_'+method,total=qty*2000,billNumber='PNG-20261218-'+id;
  source.sales.push({id,branchId,cashierUid,shiftId,createdAt,billNumber,txId:id,paymentStatus:'PAID',paymentMethod:method,
   paymentSplits:[{method,amountPaise:total}],subtotalPaise:total,totalPaise:total,discountPaise:0,taxPaise:0,cogsPaise:0,
   offlinePendingSync:false,orderType:'DINE_IN',items:[{productId:'hot_lemon',qty,unitPricePaise:2000,lineTotalPaise:total,inventoryTracking:'BILLING_ONLY'}]});
  source.commands.push({id,actorUid:cashierUid,saleId:id});
  source.journals.push({id:'je_sale_'+id,referenceId:billNumber,branchId,totalDebitPaise:total,totalCreditPaise:total,
   lines:[{accountCode,debitPaise:total,creditPaise:0},{accountCode:'4000',debitPaise:0,creditPaise:total}]});
 }
 for(const mutate of [
  s=>s.sales[0].taxPaise=1,s=>s.sales[1].paymentSplits[0].reference='settled',s=>s.sales[0].totalPaise++,
  s=>s.refunds.push({saleId:s.sales[0].id}),s=>s.counts[0].denominations[500]=0,s=>s.shifts[0].cashVariancePaise=0,
  s=>s.shifts[0].status='OPEN',s=>s.commands.pop(),s=>s.journals[0].lines[0].debitPaise++,s=>s.sales[0].branchId='foreign'
 ]){
  const copy=structuredClone(source);mutate(copy);assert.throws(()=>trialEvidence(copy));
 }
 await seed(root+'/settings','opening_catalog',{openingBalancePaise:0,openingInventoryPaise:0});
 for(const [k,path] of Object.entries({shifts:'shifts',counts:root+'/blindShiftCounts',commands:root+'/checkoutCommands',sales:root+'/sales',journals:root+'/journals'})){
  for(const row of source[k])await seed(path,row.id,row);
 }
 const snapshot=async()=> (await q("select collection_path,document_id,body from pos.checkout_candidate_documents where document_id not like 'trial_20261218_%' order by 1,2")).rows;
 const before=await snapshot();
 const run=(who,op,input)=>command(who,{op,input});
 const preview=await run(access,'trialPreview');
 const input={version:preview.version,cashRef:'CASH-01',upiRef:'BANK-02',countRef:'COUNT-03',noCash:true,noUpi:true,noStock:true,simulatedDrawer:true};
 await assert.rejects(run(access,'trialApprove',input));
 await assert.rejects(run(access,'trialReview',input));
 await assert.rejects(run({...access,outletId:'foreign'},'trialPreview'));
 for(const changes of [{noUpi:false},{noCash:false},{noStock:false},{simulatedDrawer:false},{version:'old'},{countRef:''}]){
  await assert.rejects(run(manager,'trialReview',{...input,...changes}));
 }
 assert.equal((await run(manager,'trialReview',input)).duplicate,false);
 assert.equal((await run(manager,'trialReview',input)).duplicate,true);
 await assert.rejects(run(manager,'trialReview',{...input,cashRef:'changed'}));
 const reviewed=await run(access,'trialPreview');
 const approve={...input,reviewHash:reviewed.reviewHash};
 await assert.rejects(run({...access,aal:'aal1'},'trialApprove',approve));
 await assert.rejects(run(manager,'trialApprove',approve));
 await assert.rejects(run(access,'trialApprove',{...approve,reviewHash:'changed'}));
 assert.throws(()=>trialAction(trialEvidence(source),{uid:manager.userId,role:'OWNER',aal:'aal2'},'trialApprove',approve,reviewed.review));
 const initial=await run(access,'workspace');
 assert.equal((await run(access,'trialApprove',approve)).duplicate,false);
 assert.equal((await run(access,'trialApprove',approve)).duplicate,true);
 const final=await run(access,'workspace');
 // Historical trials never enter verified commercial revenue, even before approval.
 assert.equal(source.sales.reduce((sum,s)=>sum+s.totalPaise,0),8000);
 assert.equal(initial.overview.excludedBills,2);
 assert.equal(final.overview.excludedBills,2);
 assert.equal(initial.overview.revenue,final.overview.revenue);
 assert.equal(initial.overview.commercialBills,final.overview.commercialBills);
 assert.equal(initial.overview.cost,final.overview.cost);
 assert.equal(initial.overview.unverifiedBills,final.overview.unverifiedBills);
 assert.equal(initial.overview.trialApproved,false);
 assert.equal(final.overview.trialApproved,true);
 const {review,approval}=await run(access,'trialPreview');
 assert.equal(approval.drawerPostingPaise,0);
 assert.equal(approval.drawerExceptionPaise,34000);
 for(const modification of [{drawerExceptionPaise:0},{drawerPostingPaise:34000},{owner:review.reviewer}]){
  assert.throws(()=>commercialRows(source.sales,source.journals,[],{...approval,...modification},review));
 }
 const rows=commercialRows([...source.sales,{id:'keep'}],source.journals,[],approval,review);
 assert.deepEqual(rows,{sales:[{id:'keep'}],journals:[]});
 assert.deepEqual(await snapshot(),before);
 console.log('Trial review: independent AAL2 approval, replay, scoped exclusions and untouched originals verified');
}
