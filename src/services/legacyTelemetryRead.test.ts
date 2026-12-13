import { describe, expect, it } from 'vitest';
import { filterLegacyTelemetry, safeCsvCell } from './legacyTelemetryRead';
describe('legacy telemetry read safety',()=>{
  it('excludes unknown branch and missing date in filtered reads',()=>{
    const rows=[{branchId:'branch_valayapatty',date:'2026-12-20'},{date:'2026-12-20'},{branchId:'other',date:'2026-12-20'},{branchId:'branch_valayapatty'}];
    expect(filterLegacyTelemetry(rows,{branchId:'branch_valayapatty',startDate:'2026-12-20',endDate:'2026-12-20'})).toEqual([rows[0]]);
  });
  it('uses IST for zoned timestamps and rejects invalid dates',()=>{
    const rows=[{createdAt:'2026-12-19T19:00:00Z'},{createdAt:'2026-12-19T18:00:00Z'},{date:'2026-02-30'},{createdAt:'2026-12-20T01:00:00'}];
    expect(filterLegacyTelemetry(rows,{startDate:'2026-12-20',endDate:'2026-12-20'})).toEqual([rows[0]]);
    expect(()=>filterLegacyTelemetry(rows,{startDate:'2026-02-30'})).toThrow();
    expect(()=>filterLegacyTelemetry(rows,{startDate:'2026-12-21',endDate:'2026-12-20'})).toThrow();
    expect(()=>filterLegacyTelemetry(rows,{branchId:['branch_valayapatty']})).toThrow();
  });
  it('escapes quotes and formula-like strings while retaining numeric values',()=>{
    for(const v of ['=1+1',' +1','-2','@A1','\tvalue','\nvalue'])expect(safeCsvCell(v).startsWith('"\'')).toBe(true);
    expect(safeCsvCell(-2)).toBe('"-2"');
    expect(safeCsvCell('a"b')).toBe('"a""b"');
    expect(safeCsvCell(null)).toBe('""');
  });
});
