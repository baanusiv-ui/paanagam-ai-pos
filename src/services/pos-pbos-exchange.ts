// Candidate only: preserve the pinned POS/PBOS reconciliation contract.
import {parsePosRehearsalSnapshot} from './__fixtures__/pbos-pos-rehearsal-contract';
import {validateCandidateEconomics} from './pos-candidate-economics-contract';
import {validateCandidateHours} from './pos-candidate-hours';
type Query=(sql:string,args:unknown[])=>Promise<{rows:Record<string,unknown>[]}>;
const columns=["organization_id","outlet_id","business_day","revision","bills","refund_events","subtotal_paise","discount_paise","gross_collected_paise","refund_paise","net_collections_paise","net_tax_paise","net_revenue_paise","product_demand","raw_inventory","daily_movements","hourly_sales"];
const insertSQL='insert into pos_pbos_exchange.candidate_snapshots('+columns.join(',')+') values ($1,$2,$3::date,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16::jsonb,$17::jsonb) on conflict (organization_id,outlet_id,business_day,revision) do nothing returning revision';
const replaySQL='select revision from pos_pbos_exchange.candidate_snapshots where organization_id=$1 and outlet_id=$2 and business_day=$3::date and revision=$4 and bills=$5 and refund_events=$6 and subtotal_paise=$7 and discount_paise=$8 and gross_collected_paise=$9 and refund_paise=$10 and net_collections_paise=$11 and net_tax_paise=$12 and net_revenue_paise=$13 and product_demand=$14::jsonb and raw_inventory=$15::jsonb and daily_movements=$16::jsonb and hourly_sales is not distinct from $17::jsonb';
function validatedArgs(snapshot:unknown,day:string,revision:number,hours:unknown=null,economics:unknown=null){
 if(process.env.PAANAGAM_SUPABASE_CANDIDATE!=='1'||process.env.POS_PBOS_EXCHANGE_REHEARSAL!=='1')throw Error('Explicit isolated exchange mode required');
 if(!Number.isSafeInteger(revision)||revision<1||revision>2147483647)throw Error('Invalid source revision');
 const v=parsePosRehearsalSnapshot(snapshot,day);
 if(v.productDemand.length>10000)throw Error('Exchange demand capacity exceeded');
 const t=v.totals;
 const args=['paanagam','branch_valayapatty',day,revision,t.bills,t.refundEvents,t.subtotalPaise,t.discountPaise,t.grossCollectedPaise,t.refundPaise,t.netCollectionsPaise,t.netTaxPaise,t.netRevenuePaise,JSON.stringify(v.productDemand),JSON.stringify(v.inventory),JSON.stringify(v.dailyMovements),hours==null?null:JSON.stringify(validateCandidateHours(hours,t))];
 if(economics!=null){
  const validated=validateCandidateEconomics(economics,v.productDemand,t.grossCollectedPaise);
  args.push(JSON.stringify(validated));
 }
 return args;
}
const sqlFor=(args:unknown[],replay=false)=>args.length===18
 ? replay?replaySQL+' and economics is not distinct from $18::jsonb':insertSQL.replace('hourly_sales)','hourly_sales,economics)').replace('$17::jsonb)','$17::jsonb,$18::jsonb)')
 : replay?replaySQL:insertSQL;
export async function publishPosCandidateSnapshot(query:Query,snapshot:unknown,day:string,revision:number,hours:unknown=null,economics:unknown=null){
 const args=validatedArgs(snapshot,day,revision,hours,economics);
 const r=await query(sqlFor(args),args);
 if(r.rows.length===1)return {revision,state:'published' as const,authoritative:false as const};
 // An exact repeat is safe; a changed payload at the same revision cannot overwrite.
 const prior=await query(sqlFor(args,true),args);
 if(prior.rows.length===1)return {revision,state:'already_published' as const,authoritative:false as const};
 throw Error('Exchange revision conflict; reconcile before issuing a new revision');
}

 // Caller must hold the outlet/day transaction lock and use one consistent SQL snapshot.
 export async function publishNextPosCandidateSnapshot(query:Query,snapshot:unknown,day:string,hours:unknown=null,economics:unknown=null){
  const args=validatedArgs(snapshot,day,1,hours,economics);
  const latest=await query('select revision from pos_pbos_exchange.candidate_snapshots where organization_id=$1 and outlet_id=$2 and business_day=$3::date order by revision desc limit 1',args.slice(0,3));
  if(latest.rows.length>1)throw Error('Unexpected revision rows');
  const n=latest.rows.length?Number(latest.rows[0].revision):0;
  if(!Number.isSafeInteger(n)||n<0||n>=2147483647)throw Error('Invalid previous revision');
  if(n>0){args[3]=n;const match=await query(sqlFor(args,true),args);if(match.rows.length===1)return {revision:n,state:'already_published' as const,authoritative:false as const};}
  return publishPosCandidateSnapshot(query,snapshot,day,n+1,hours,economics);
 }

// Called inside the serializable exchange transaction, in ascending day order.
export async function publishLoyaltyDay(query:Query,day:string,counts:ReturnType<typeof import('../engines/loyaltyEngine').loyaltyAtClose>){
 if(process.env.PAANAGAM_SUPABASE_CANDIDATE!=='1'||process.env.POS_PBOS_EXCHANGE_REHEARSAL!=='1'||
    process.env.POS_PBOS_LOYALTY_REHEARSAL!=='1'||(process.env.NODE_ENV!=='test'&&process.env.POS_EXPRESS_CANDIDATE!=='1'))
  throw Error('Explicit loyalty rehearsal required');
 const scope=['paanagam','branch_valayapatty',day];
 const values=[counts.members,counts.redemptions,counts.customers,counts.returningCustomers];
 if(!/^\d{4}-\d\d-\d\d$/.test(day)||!values.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647)||
    counts.returningCustomers>counts.customers)throw Error('Invalid loyalty aggregate');
 await query('select pg_advisory_xact_lock(hashtextextended($1,0))',['pos-loyalty:'+scope.join(':')]);
 const {rows}=await query('select revision,members,redemptions,customers,returning_customers from pos_pbos_exchange.loyalty_daily where organization_id=$1 and outlet_id=$2 and business_day=$3::date order by revision desc limit 1',scope);
 const last=rows[0];
 if(last&&[last.members,last.redemptions,last.customers,last.returning_customers].every((v,i)=>v===values[i]))
  return {revision:last.revision,state:'already_published'};
 const revision=Number(last?.revision??0)+1;
 if(!Number.isSafeInteger(revision)||revision<1||revision>2147483647)throw Error('Invalid loyalty revision');
 const inserted=await query('insert into pos_pbos_exchange.loyalty_daily(organization_id,outlet_id,business_day,revision,members,redemptions,customers,returning_customers) values ($1,$2,$3::date,$4,$5,$6,$7,$8) on conflict do nothing returning revision',[...scope,revision,...values]);
 if(inserted.rows.length!==1)throw Object.assign(Error('Retry loyalty snapshot'),{code:'40001'});
 return {revision,state:'published'};
}
