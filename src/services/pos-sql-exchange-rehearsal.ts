import {assertTrialClearedForExchange,commercialRows,approvalDocumentId,reviewDocumentId} from './trialReview';
// Isolated clean-start SQL publisher. No fake legacy comparison, no live writer grants.
import type {Ingredient,JournalEntry,PurchaseBatch,Sale,StockMovement,ProductionBatch} from '../types/domain';
import type {LedgerRefund} from '../engines/sharedLedgerReport';
import type {ValuedFinishedLot} from '../engines/sharedFinishedStock';
import type {InventoryBaselineManifest} from './posInventoryBaseline';
import {projectSalesCandidate,projectInventoryCandidate} from './intelligenceExportProjection';
import {grossProductDemand,dailyMovementTotals} from './intelligenceExportSnapshot';
import {partitionStockMovements} from './intelligenceExportReadiness';
import {compareRawStockMovements} from './intelligenceExportStockMovement';
import {compareFinishedStock} from './intelligenceExportFinishedCoverage';
import {assessAllocationOrder} from './intelligenceExportAllocationOrder';
import {loyaltyAtClose,type LoyaltyClose} from '../engines/loyaltyEngine';
import {publishLoyaltyDay,publishNextPosCandidateSnapshot} from './pos-pbos-exchange';
import {verifiedPurchaseIds} from './masterReview';
import {projectGrossItemEconomics,projectBomReadiness} from './pos-economics-projection';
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
  const result=await publishNextPosCandidateSnapshot((sql,args)=>c.query(sql,args),snapshot,day,projectCandidateHours(day,sales,refunds),economics);
  if(process.env.POS_PBOS_LOYALTY_REHEARSAL!=='1'){
   await c.query('COMMIT');return result;
  }
  // Re-evaluate earlier closes too. A late full refund can change subsequent repeat counts.
  const closes=await c.query(`select distinct on (business_day) to_char(business_day,'YYYY-MM-DD') as day,evidence
   from pos.loyalty_close_evidence where organization_id=$1 and outlet_id=$2
   and business_day<least($3::date,(now() at time zone 'Asia/Kolkata')::date)
   order by business_day,source_revision desc limit 1001`,[org,branchId,day]);
  if(closes.rows.length>1000)throw Error('Loyalty close reconciliation capacity exceeded');
  const seenRewards=new Set<string>();
  let published=0;
  for(const row of closes.rows){
   const evidence=row.evidence as LoyaltyClose;
   const counts=loyaltyAtClose(String(row.day),day,evidence,sales);
   for(const event of evidence.redemptions){
    if(seenRewards.has(event.id))throw Error('Conflicting loyalty activity dates');
    seenRewards.add(event.id);
   }
   const out=await publishLoyaltyDay((sql,args)=>c.query(sql,args),String(row.day),counts);
   if(out.state==='published')published++;
  }
  await c.query('COMMIT');
  return {...result,loyalty:{verifiedDays:closes.rows.length,published}};
 }catch(e){try{await c.query('ROLLBACK')}catch{poisoned=true;}throw e;}finally{c.release(poisoned);}
}
