// Internal diagnostic only: compare exact matched IDs across source formats.
// Never infer equivalence for unmatched records or missing financial fields.
import {assessExportCoverage} from './intelligenceExportCoverage';
type Row={id:string;branchId:string;[key:string]:unknown};
type Pair={legacy:Row[];shared:Row[]};
const money=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const validDate=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));
function sale(r:Row):unknown[]|null{
  const {subtotalPaise,discountPaise,taxPaise,totalPaise,paymentStatus,createdAt,billNumber}=r;
  if(!money(subtotalPaise)||!money(discountPaise)||!money(taxPaise)||!money(totalPaise)||discountPaise>subtotalPaise||subtotalPaise-discountPaise+taxPaise!==totalPaise||!['PAID','REFUNDED','PARTIAL','CREDIT'].includes(String(paymentStatus))||!validDate(createdAt)||typeof billNumber!=='string'||!billNumber.trim()||r.offlinePendingSync===true)return null;
  return [subtotalPaise,discountPaise,taxPaise,totalPaise,paymentStatus,Date.parse(createdAt),billNumber];
}
function refund(r:Row,legacy:boolean):unknown[]|null{
  const total=legacy?r.amountPaise:r.totalPaise;
  if(!money(total)||total===0||typeof r.saleId!=='string'||!r.saleId||!validDate(r.createdAt))return null;
  // Only common gross value and sale linkage are comparable. Legacy refund
  // documents do not establish shared tax, COGS or settlement allocation.
  return [total,r.saleId,Date.parse(r.createdAt)];
}
function journal(r:Row):unknown[]|null{
  if(!money(r.totalDebitPaise)||!money(r.totalCreditPaise)||r.totalDebitPaise!==r.totalCreditPaise||typeof r.referenceId!=='string'||!r.referenceId||!validDate(r.createdAt))return null;
  return [r.totalDebitPaise,r.totalCreditPaise,r.referenceId,Date.parse(r.createdAt)];
}
export function compareExportFinancialValues(branchId:string,input:{sales:Pair;refunds:Pair;journals:Pair}){
  const coverage=assessExportCoverage(branchId,input);
  const compare=(pair:Pair,project:(r:Row,legacy:boolean)=>unknown[]|null)=>{
    const byId=new Map(pair.shared.map(r=>[r.id,r]));
    let matchedValueCount=0,mismatchedValueCount=0,uncomparableCount=0;
    for(const r of pair.legacy){
      const s=byId.get(r.id);if(!s)continue;
      const a=project(r,true),b=project(s,false);
      if(!a||!b)uncomparableCount++;
      else if(JSON.stringify(a)===JSON.stringify(b))matchedValueCount++;
      else mismatchedValueCount++;
    }
    return {matchedValueCount,mismatchedValueCount,uncomparableCount};
  };
  const values={sales:compare(input.sales,sale),refunds:compare(input.refunds,refund),journals:compare(input.journals,journal)};
  return {...coverage,status:'candidate_common_value_comparison' as const,values,hasValueDiscrepancies:Object.values(values).some(x=>x.mismatchedValueCount>0||x.uncomparableCount>0),valueReconciliationVerified:false as const,sourceCompletenessVerified:false as const,authoritative:false as const};
}
