import {describe,it,expect} from 'vitest';
import {compareExportFinancialValues} from '../services/intelligenceExportValueReconciliation';
const branchId='branch_valayapatty',createdAt='2026-12-12T05:00:00+05:30';
const sale={id:'fixture-sale',branchId,createdAt,billNumber:'fixture-bill',subtotalPaise:1000,discountPaise:100,taxPaise:45,totalPaise:945,paymentStatus:'PAID'};
const refund={id:'fixture-refund',branchId,createdAt,saleId:sale.id,amountPaise:945};
const journal={id:'fixture-journal',branchId,createdAt,referenceId:'fixture-bill',totalDebitPaise:945,totalCreditPaise:945};
const empty={legacy:[],shared:[]};
describe('common financial comparison',()=>{
  it('recognizes equivalent common fields without granting authoritative status',()=>{
    const result=compareExportFinancialValues(branchId,{sales:{legacy:[sale],shared:[{...sale,createdAt:'2026-12-11T23:30:00Z'}]},refunds:{legacy:[refund],shared:[{...refund,totalPaise:945}]},journals:{legacy:[journal],shared:[journal]}});
    expect(result.values.sales.matchedValueCount).toBe(1);
    expect(result.values.refunds.matchedValueCount).toBe(1);
    expect(result.values.journals.matchedValueCount).toBe(1);
    expect(result.hasValueDiscrepancies).toBe(false);
    expect(result.valueReconciliationVerified).toBe(false);
    expect(result.authoritative).toBe(false);
    expect(JSON.stringify(result)).not.toContain('fixture-');
  });
  it('detects mismatched values even when IDs match',()=>{
    const result=compareExportFinancialValues(branchId,{sales:{legacy:[sale],shared:[{...sale,taxPaise:50,totalPaise:950}]},refunds:{legacy:[refund],shared:[{...refund,totalPaise:900}]},journals:{legacy:[journal],shared:[{...journal,totalDebitPaise:900,totalCreditPaise:900}]}});
    for(const value of Object.values(result.values))expect(value.mismatchedValueCount).toBe(1);
    expect(result.hasValueDiscrepancies).toBe(true);
  });
  it('rejects invalid arithmetic, ambiguous dates, pending sync and missing values as uncomparable',()=>{
    for(const shared of [{...sale,totalPaise:999},{...sale,createdAt:'2026-12-12T05:00:00'},{...sale,offlinePendingSync:true},{...sale,taxPaise:undefined}]){
      const result=compareExportFinancialValues(branchId,{sales:{legacy:[sale],shared:[shared]},refunds:empty,journals:empty});
      expect(result.values.sales.uncomparableCount).toBe(1);
      expect(result.hasValueDiscrepancies).toBe(true);
    }
  });
  it('unmatched rows remain coverage gaps, not invented comparisons',()=>{
    const result=compareExportFinancialValues(branchId,{sales:{legacy:[sale],shared:[]},refunds:empty,journals:empty});
    expect(result.hasLegacyOnlyRecords).toBe(true);
    expect(result.values.sales.matchedValueCount).toBe(0);
    expect(result.sourceCompletenessVerified).toBe(false);
  });
});
