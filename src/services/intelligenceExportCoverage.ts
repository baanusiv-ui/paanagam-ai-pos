// ID coverage is not value reconciliation. No IDs or financial records leave this diagnostic.
type Identity = {id:string;branchId:string};
type Pair = {legacy:Identity[];shared:Identity[]};
export function assessExportCoverage(branchId:string,input:{sales:Pair;refunds:Pair;journals:Pair}){
  if(branchId!=='branch_valayapatty')throw Error('Foreign export outlet.');
  const compare=(pair:Pair)=>{
    const ids=(rows:Identity[])=>{
      if(rows.some(r=>r.branchId!==branchId||typeof r.id!=='string'||!r.id||r.id.includes('/'))||new Set(rows.map(r=>r.id)).size!==rows.length)throw Error('Invalid ledger coverage identity.');
      return new Set(rows.map(r=>r.id));
    };
    const legacy=ids(pair.legacy),shared=ids(pair.shared);
    const legacyOnly=[...legacy].filter(id=>!shared.has(id)).length;
    const sharedOnly=[...shared].filter(id=>!legacy.has(id)).length;
    return {legacyCount:legacy.size,sharedCount:shared.size,matchedIdCount:legacy.size-legacyOnly,legacyOnlyCount:legacyOnly,sharedOnlyCount:sharedOnly};
  };
  const datasets={sales:compare(input.sales),refunds:compare(input.refunds),journals:compare(input.journals)};
  return {status:'candidate_coverage_only' as const,outletId:'valayapatty-namakkal',datasets,hasLegacyOnlyRecords:Object.values(datasets).some(d=>d.legacyOnlyCount>0),hasAnyRecords:Object.values(datasets).some(d=>d.legacyCount+d.sharedCount>0),valueReconciliationVerified:false as const,sourceCompletenessVerified:false as const,authoritative:false as const};
}
