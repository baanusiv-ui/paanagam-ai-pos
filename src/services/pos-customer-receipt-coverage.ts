import type {Sale,JournalEntry} from '../types/domain';
import type {LedgerRefund} from '../engines/sharedLedgerReport';
import {projectCommercialFinance} from './unifiedCashFlow';
import {validateCheckoutReceiptContact} from '../engines/checkoutReceiptContact';
import {istDateKey} from '../utils/navigation';
type Ack=Record<string,unknown>;
type Query=(sql:string,args:unknown[])=>Promise<{rows:Record<string,unknown>[]}>;
export type ReceiptCoverage={grossVerifiedBills:number;receiptConsentedBills:number;unidentifiedBills:number;distinctConsentedContacts:number};
const org='paanagam',outlet='branch_valayapatty';
/** Aggregate only. Purchase receipt consent never becomes marketing consent.
 * Include gross posted bills (including later refunds), not physical visits.
 * Anonymous/invalid consent stays unidentified, and incomplete verified ledger
 * returns no evidence rather than fabricated zero. No identifiers leave POS. */
export function projectCustomerReceiptCoverage(day:string,sales:Sale[],acks:Ack[],refunds:LedgerRefund[],journals:JournalEntry[],expectedBills:number):ReceiptCoverage|null{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day||!Number.isSafeInteger(expectedBills)||expectedBills<0||sales.length>1000||acks.length>1000)return null;
 const f=projectCommercialFinance(sales,acks,refunds,journals);
 if(f.reviewRequired)return null;
 const ids=new Set(f.flows.filter(x=>x.kind==='SALE'&&x.date===day).map(x=>x.id));
 const posted=sales.filter(s=>istDateKey(s.createdAt)===day);
 if(posted.length!==expectedBills||ids.size!==expectedBills||posted.some(s=>s.branchId!==outlet||!ids.has(s.id)))return null;
 let consented=0;
 const contacts=new Set<string>();
 for(const sale of posted){
  if(sale.receiptConsent?.purpose!=='POS_RECEIPT'||sale.receiptConsent.capturedAt!==sale.createdAt||sale.receiptConsent.capturedByUid!==sale.cashierUid)continue;
  try{const c=validateCheckoutReceiptContact({phone:sale.customerPhone,consent:true});if(c){contacts.add(c.phone);consented++;}}catch{/* missing or unverified identity remains unidentified */}
 }
 return {grossVerifiedBills:posted.length,receiptConsentedBills:consented,unidentifiedBills:posted.length-consented,distinctConsentedContacts:contacts.size};
}
export async function publishReceiptCoverage(query:Query,day:string,revision:number,c:ReceiptCoverage){
 if(process.env.PAANAGAM_SUPABASE_CANDIDATE!=='1'||process.env.POS_PBOS_EXCHANGE_REHEARSAL!=='1'||process.env.POS_PBOS_CUSTOMER_COVERAGE_REHEARSAL!=='1')throw Error('Customer coverage exchange held');
 const counts=[c.grossVerifiedBills,c.receiptConsentedBills,c.unidentifiedBills,c.distinctConsentedContacts];
 if(!Number.isSafeInteger(revision)||revision<1||!counts.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000)||counts[1]+counts[2]!==counts[0]||counts[3]>counts[1])throw Error('Invalid receipt coverage');
 const args=[org,outlet,day,revision,...counts];
 const created=await query('insert into pos_pbos_exchange.customer_receipt_coverage_daily(organization_id,outlet_id,business_day,revision,gross_verified_bills,receipt_consented_bills,unidentified_bills,distinct_consented_contacts) values($1,$2,$3::date,$4,$5,$6,$7,$8) on conflict do nothing returning revision',args);
 if(created.rows.length===1)return 'published';
 const same=await query('select revision from pos_pbos_exchange.customer_receipt_coverage_daily where organization_id=$1 and outlet_id=$2 and business_day=$3::date and revision=$4 and gross_verified_bills=$5 and receipt_consented_bills=$6 and unidentified_bills=$7 and distinct_consented_contacts=$8',args);
 if(same.rows.length===1)return 'already_published';
 throw Error('Receipt coverage revision conflict');
}
