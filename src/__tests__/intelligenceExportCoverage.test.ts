import {describe,it,expect} from 'vitest';
import {assessExportCoverage} from '../services/intelligenceExportCoverage';
const branch='branch_valayapatty';
const row=(id:string,branchId=branch)=>({id,branchId});
const empty={legacy:[],shared:[]};
describe('export ledger coverage',()=>{
  it('counts unmatched sources without exposing IDs',()=>{
    const result=assessExportCoverage(branch,{sales:{legacy:[row('fixture-matched'),row('fixture-legacy')],shared:[row('fixture-matched'),row('fixture-shared')]},refunds:empty,journals:empty});
    expect(result.datasets.sales).toEqual({legacyCount:2,sharedCount:2,matchedIdCount:1,legacyOnlyCount:1,sharedOnlyCount:1});
    expect(result.hasLegacyOnlyRecords).toBe(true);
    expect(result.authoritative).toBe(false);
    expect(JSON.stringify(result)).not.toContain('fixture-');
  });
  it('never certifies empty or matching ID sets',()=>{
    for(const sales of [empty,{legacy:[row('one')],shared:[row('one')]}]){
      const result=assessExportCoverage(branch,{sales,refunds:empty,journals:empty});
      expect(result.hasLegacyOnlyRecords).toBe(false);
      expect(result.valueReconciliationVerified).toBe(false);
      expect(result.sourceCompletenessVerified).toBe(false);
      expect(result.authoritative).toBe(false);
    }
  });
  it('rejects duplicate or foreign identities',()=>{
    for(const legacy of [[row('one'),row('one')],[row('one','other')],[row('')]]){
      expect(()=>assessExportCoverage(branch,{sales:{legacy,shared:[]},refunds:empty,journals:empty})).toThrow();
    }
    expect(()=>assessExportCoverage('other',{sales:empty,refunds:empty,journals:empty})).toThrow();
  });
});
