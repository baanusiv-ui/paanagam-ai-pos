import {projectCustomerReceiptCoverage,publishReceiptCoverage} from './pos-customer-receipt-coverage';
import {assertTrialClearedForExchange,commercialRows,approvalDocumentId,reviewDocumentId} from './trialReview';
// Isolated clean-start SQL publisher. No fake legacy comparison, no live writer grants.
import type {Ingredient,JournalEntry,PurchaseBatch,Sale,Shift,StockMovement,ProductionBatch} from '../types/domain';
import type {LedgerRefund} from '../engines/sharedLedgerReport';
import type {ValuedFinishedLot} from '../engines/sharedFinishedStock';
import type {InventoryBaselineManifest} from './posInventoryBaseline';
import {projectSalesCandidate,projectInventoryCandidate} from './intelligenceExportProjection';
import {grossProductDemand,dailyMovementTotals} from './intelligenceExportSnapshot';
import {partitionStockMovements} from './intelligenceExportReadiness';
import {compareRawStockMovements} from './intelligenceExportStockMovement';
import {compareFinishedStock} from './intelligenceExportFinishedCoverage';
import {assessAllocationOrder} from './intelligenceExportAllocationOrder';
import {publishNextPosCandidateSnapshot} from './pos-pbos-exchange';
import {verifiedPurchaseIds} from './masterReview';
import {projectGrossItemEconomics,projectBomReadiness} from './pos-economics-projection';
import {projectCandidateFinancials,isDayClosedFromShifts,isExpenseLedgerCompleteForDay,isSourceFreshForDay} from './pos-financials-projection';
import {projectCandidateHours} from './pos-candidate-hours';
import {istDateKey} from '../utils/navigation';
type Row=Record<string,unknown>;
type Client={query(sql:string,args?:unknown[]):Promise<{rows:Row[]}>;release(destroy?:boolean):void};
type Pool={connect():Promise<Client>};
const org='paanagam',branchId='branch_valayapatty',root='posInventory/'+branchId;
const blockers=['PRODUCTION_SOURCE_COMPLETENESS_UNVERIFIED','FULL_VALUE_RECONCILIATION_UNVERIFIED','FIFO_FEFO_ORDER_UNVERIFIED','LIVE_EXPORT_ACCEPTANCE_PENDING'];
export async function runPosSqlExchangeRehearsal(pool:Pool,day:string){
 if((process.env.NODE_ENV!=='test'&&process.env.POS_EXPRESS_CANDIDATE!=='1')||process.env.PAANAGAM_SUPABASE_CANDIDATE!=='1'||process.env.POS_PBOS_EXCHANGE_REHEARSAL!=='1')throw Error('SQL export restricted to isolated tests');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Error('Invalid IST day');
 const c=await pool.connect();let poisoned=false;
 try{
  await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
  await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['pos-pbos:'+org+':'+branchId+':'+day]);
  async function list<T>(path:string,max:number):Promise<T[]>{
   const r=await c.query('select document_id,body from pos.checkout_candidate_documents where organization_id=$1 and outlet_id=$2 and collection_path=$3 order by document_id limit $4',[org,branchId,path,max+1]);
   if(r.rows.length>max)throw Error('SQL export source exceeds reconciliation capacity');
   return r.rows.map(row=>{const v=row.body as Row;if(!v||typeof v!=='object'||Array.isArray(v)||typeof row.document_id!=='string'||(v.id!==undefined&&v.id!==row.document_id))throw Error('Invalid SQL source document');return {...v,id:row.document_id} as T;});
  }
  const manifestRows=await c.query('select body from pos.checkout_candidate_documents where organization_id=$1 and outlet_id=$2 and collection_path=$3 and document_id=$4',[org,branchId,'posInventory',branchId]);
  if(manifestRows.rows.length!==1)throw Error('Verified inventory baseline required');
  const manifest=manifestRows.rows[0].body as InventoryBaselineManifest;
  const rawSales=await list<Sale>(root+'/sales',1000),refunds=await list<LedgerRefund>(root+'/refundRecords',1000),rawJournals=await list<JournalEntry>(root+'/journals',5000);
  const audit=async(key:string)=>(await c.query('select body from pos.checkout_candidate_documents where organization_id=$1 and outlet_id=$2 and collection_path=$3 and document_id=$4',[org,branchId,root+'/settings',key])).rows[0]?.body as Row|undefined;
  const approval=await audit(approvalDocumentId);
  assertTrialClearedForExchange(rawSales,approval);
  const {sales,journals}=commercialRows(rawSales,rawJournals,refunds,approval,approval?await audit(reviewDocumentId):undefined);
  const ingredients=await list<Ingredient>('ingredients',500),rawLots=await list<PurchaseBatch>(root+'/lots',1000),finishedLots=await list<ValuedFinishedLot>(root+'/finishedGoods',500),production=await list<ProductionBatch>('productionBatches',500),movements=await list<StockMovement>(root+'/movements',5000);
  // No legacy mirror is manufactured. Existing immutable ledger checks and
  // independently verified stock baseline are required for the clean start.
  if(!rawSales.length&&!refunds.length&&!rawLots.length&&!finishedLots.length)throw Error('No business evidence; missing is not zero sales');
  if([...sales,...refunds].some(r=>!istDateKey(r.createdAt)||istDateKey(r.createdAt)>day))throw Error('Source extends beyond requested business day');
  const s=projectSalesCandidate({branchId,day,sales,refunds,journals});
  const i=projectInventoryCandidate({branchId,day,manifest,ingredients,lots:rawLots});
  const parts=partitionStockMovements(rawLots,finishedLots,movements);
  const raw=compareRawStockMovements({branchId,day,manifest,ingredients,lots:rawLots,movements:parts.raw});
  const finished=compareFinishedStock({branchId,day,manifest,lots:finishedLots,production,journals,movements:parts.finished});
  const allocation=assessAllocationOrder({rawLots,finishedLots,rawMovements:parts.raw,finishedMovements:parts.finished});
  if(parts.unclassifiedCount||raw.hasDiscrepancies||raw.chronologyRequiresEvidence||finished.hasDiscrepancies||allocation.hasPotentialMismatches||allocation.raw.ambiguousGroupCount||allocation.finished.ambiguousGroupCount)throw Error('SQL export source reconciliation is incomplete');
  const snapshot={status:'candidate_snapshot_reconciled',authoritative:false,productionExportAllowed:false,outletId:'valayapatty-namakkal',day,currency:'INR',monetaryUnit:'integer_paise',timezone:'Asia/Kolkata',sales:{totals:s.totals,productDemand:grossProductDemand(sales,day),productDemandBasis:'gross_posted_units_before_refunds'},inventory:{coverage:i.coverage,snapshotKind:i.snapshotKind,historicalBalanceVerified:false,rows:i.rows,dailyMovements:dailyMovementTotals({day,ingredients,rawLots,finishedLots,movements})},blockers};
  // Off by default; enable only after the shared exchange extension is applied and verified.
  const economics=process.env.POS_PBOS_ECONOMICS_REHEARSAL==='1'
   ? {items:projectGrossItemEconomics(sales,day),bomReadiness:projectBomReadiness(await list<Parameters<typeof projectBomReadiness>[0][number]>('bomRecipes',1000),ingredients,
     verifiedPurchaseIds(branchId,rawLots,await list<Parameters<typeof verifiedPurchaseIds>[2][number]>(root+'/purchaseReceipts',1000)))}
   : null;
  let financials=null;
  if(process.env.POS_PBOS_FINANCIALS_REHEARSAL==='1'){
   const shifts=await list<Shift>(root+'/shifts',500);
   const persistedDayClosed=isDayClosedFromShifts(branchId,day,shifts);
   const expenseCloseDoc=await audit('expenseLedgerClose:'+day);
   const dayExpenseTimestamps=journals
    .filter(j=>j.branchId===branchId&&istDateKey(j.date)===day&&j.lines.some(l=>l.accountCode.startsWith('6')&&l.accountCode!=='6600'))
    .map(j=>Date.parse(j.createdAt))
    .filter(Number.isFinite);
   const latestExpenseAmendmentAt=dayExpenseTimestamps.length?new Date(Math.max(...dayExpenseTimestamps)).toISOString():null;
   const hasVerifiedExpenseLedger=isExpenseLedgerCompleteForDay(branchId,day,expenseCloseDoc,latestExpenseAmendmentAt);
   const dayTimestamps=[
    ...sales.map(x=>x.createdAt),
    ...refunds.map(x=>x.createdAt),
    ...journals.map(x=>x.createdAt),
    ...shifts.map(x=>x.closedAt??x.openedAt),
   ];
   const sourceFresh=isSourceFreshForDay(dayTimestamps,Date.now());
   financials=projectCandidateFinancials({branchId,day,sales,refunds,journals,hasVerifiedExpenseLedger,dayClosed:persistedDayClosed,sourceFresh});
  }
  const result=await publishNextPosCandidateSnapshot((sql,args)=>c.query(sql,args),snapshot,day,projectCandidateHours(day,sales,refunds),economics,financials);
  if(process.env.POS_PBOS_CUSTOMER_COVERAGE_REHEARSAL==='1'){
   const acks=await list<Record<string,unknown>>(root+'/checkoutCommands',1000);
   const coverage=projectCustomerReceiptCoverage(day,sales,acks,refunds,journals,s.totals.bills);
   if(coverage)await publishReceiptCoverage((sql,args)=>c.query(sql,args),day,result.revision,coverage);
  }
  await c.query('COMMIT');return result;
 }catch(e){try{await c.query('ROLLBACK')}catch{poisoned=true;}throw e;}finally{c.release(poisoned);}
}
