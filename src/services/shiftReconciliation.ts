type Closure = { id:string; closedAt?:string; cashVariancePaise?:number; pettyCashVariancePaise?:number };
const labels = {
  MISC_EXPENSE: 'Miscellaneous expense · reconciliation only',
  TEA_ADVANCE: 'Tea advance from X · credit outstanding · reconciliation only',
  TEST: 'Testing only · excluded from commercial reconciliation'
};
export function matchReconciliation(s:Closure, record:unknown, counted:boolean){
  if(!counted || !record || typeof record!=='object')return {};
  const r=record as Record<string,unknown>;
  if(!s.closedAt || s.id!==r.id || s.closedAt!==r.closedAt || !Number.isSafeInteger(s.cashVariancePaise) ||
     !Number.isSafeInteger(s.pettyCashVariancePaise) || s.cashVariancePaise!==r.cash || s.pettyCashVariancePaise!==r.petty ||
     r.version!==1 || typeof r.reason!=='string' || !Object.hasOwn(labels,r.reason))return {};
  if(r.reason!=='TEST'&&(r.petty!==0 || (r.reason==='MISC_EXPENSE'?s.cashVariancePaise!>=0:s.cashVariancePaise!<=0)))return {};
  return {resolution:labels[r.reason as keyof typeof labels]};
}
