import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishPosCandidateSnapshot } from './pos-pbos-exchange';
import { validateCandidateFinancials } from './pos-candidate-financials-contract';
import { summarizeOperatingExpensesFromJournals, isDayClosedFromShifts, isExpenseLedgerCompleteForDay, isSourceFreshForDay } from './pos-financials-projection';
import { projectApprovedBomCostProjection } from './pos-economics-projection';
import type { JournalEntry } from '../types/domain';
import { posRehearsalFixture as fixture } from './__fixtures__/pbos-pos-rehearsal-snapshot';

afterEach(() => vi.unstubAllEnvs());
const enable = () => {
  vi.stubEnv('PAANAGAM_SUPABASE_CANDIDATE', '1');
  vi.stubEnv('POS_PBOS_EXCHANGE_REHEARSAL', '1');
};

describe('POS → PBOS candidate financials extension', () => {
  it('validates exact post-refund ledger schema and rejects extra/double-counting fields', () => {
    expect(validateCandidateFinancials(null)).toBeNull();
    const valid = {
      netCogsPaise: 35000,
      operatingExpensesPaise: null,
      wastageCostPaise: 6000,
      reportingComplete: true,
      sourceFresh: true,
      basis: 'post_refund_ledger_only' as const,
    };
    expect(validateCandidateFinancials(valid)).toEqual(valid);
    expect(() => validateCandidateFinancials({ ...valid, basis: 'gross_purchases' })).toThrow();
    expect(() => validateCandidateFinancials({ ...valid, capitalTransferPaise: 1000 })).toThrow();
    expect(() => validateCandidateFinancials({ ...valid, netCogsPaise: -1 })).toThrow();
  });

  it('publishes financials alone without altering default SQL when omitted', async () => {
    enable();
    const q = vi.fn(async (_sql: string, _args: unknown[]) => ({ rows: [{ revision: 1 }] }));
    const financials = {
      netCogsPaise: 35000,
      operatingExpensesPaise: 25000,
      wastageCostPaise: 6000,
      reportingComplete: true,
      sourceFresh: true,
      basis: 'post_refund_ledger_only' as const,
    };
    await expect(
      publishPosCandidateSnapshot(q, fixture, fixture.day, 1, null, null, { ...financials, purchasePaise: 999 })
    ).rejects.toThrow();
    expect(q).not.toHaveBeenCalled();

    await expect(
      publishPosCandidateSnapshot(q, fixture, fixture.day, 1, null, null, financials)
    ).resolves.toMatchObject({ state: 'published', authoritative: false });
    expect(q.mock.calls[0][0]).toContain('hourly_sales,financials)');
    expect(q.mock.calls[0][0]).toContain('$17::jsonb,$18::jsonb)');
    expect(JSON.parse(String(q.mock.calls[0][1][17]))).toEqual(financials);
  });

  it('publishes both economics and financials cleanly and preserves replay checks', async () => {
    enable();
    const q = vi
      .fn(async (_sql: string, _args: unknown[]) => ({ rows: [] as Record<string, unknown>[] }))
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ revision: 1 }] });
    const item = fixture.sales.productDemand[0];
    const economics = {
      items: [{ ...item, postedLineTotalPaise: fixture.sales.totals.grossCollectedPaise, costedUnits: 0, recordedFifoCostPaise: null }],
      bomReadiness: [],
    };
    const financials = {
      netCogsPaise: 1200,
      operatingExpensesPaise: null,
      wastageCostPaise: 0,
      reportingComplete: false,
      sourceFresh: true,
      basis: 'post_refund_ledger_only' as const,
    };
    const res = await publishPosCandidateSnapshot(q, fixture, fixture.day, 1, null, economics, financials);
    expect(res.state).toBe('already_published');
    expect(q.mock.calls[0][0]).toContain('hourly_sales,economics,financials)');
    expect(q.mock.calls[1][0]).toContain('and economics is not distinct from $18::jsonb and financials is not distinct from $19::jsonb');
  });

  it('nets valid operating expense reversals and excludes purchases, capital, transfers, COGS 5000, wastage 5100 and depreciation 6600', () => {
    const mk = (id: string, accountCode: string, debitPaise: number, creditPaise = 0, date = '2027-01-02T05:00:00Z'): JournalEntry => ({
      id,
      branchId: 'branch_valayapatty',
      date,
      referenceId: id,
      narration: id,
      lines: [{ accountCode, accountName: accountCode, debitPaise, creditPaise }],
      totalDebitPaise: debitPaise,
      totalCreditPaise: creditPaise,
      postedBy: 'test-owner',
      createdAt: date,
    });
    const journals: JournalEntry[] = [
      mk('exp_elec', '6300', 5000, 0),
      mk('exp_elec_rev', '6300', 0, 1000), // reversal nets to 4000
      mk('exp_rent', '6200', 10000, 0),
      mk('excl_dep', '6600', 3000, 0), // depreciation excluded
      mk('excl_cogs', '5000', 8000, 0), // COGS excluded
      mk('excl_waste', '5100', 2000, 0), // wastage excluded (reported separately)
      mk('excl_inv', '1200', 15000, 0), // purchase excluded
      mk('excl_cap', '3000', 0, 50000), // capital excluded
      mk('excl_cash', '1030', 20000, 0), // bank transfer excluded
      mk('other_day', '6100', 9999, 0, '2027-01-01T05:00:00Z'), // wrong IST day
    ];
    expect(summarizeOperatingExpensesFromJournals('branch_valayapatty', '2027-01-02', journals)).toBe(14000);
    // Missing expense records stay null (never zero)
    expect(summarizeOperatingExpensesFromJournals('branch_valayapatty', '2027-01-02', [mk('only_cap', '3000', 0, 50000)])).toBeNull();
    // Verified zero expenses returns 0 when expense ledger completeness is explicitly certified
    expect(summarizeOperatingExpensesFromJournals('branch_valayapatty', '2027-01-02', [mk('only_cap', '3000', 0, 50000)], true)).toBe(0);
    // Net credit-only reversal fails closed (null)
    expect(summarizeOperatingExpensesFromJournals('branch_valayapatty', '2027-01-02', [mk('credit_only', '6300', 0, 1000)], true)).toBeNull();
  });

  it('derives dayClosed authoritatively from persisted shift records (fail closed on open/missing shifts)', () => {
    expect(isDayClosedFromShifts('branch_valayapatty', '2027-01-02', [])).toBe(false);
    expect(
      isDayClosedFromShifts('branch_valayapatty', '2027-01-02', [
        { branchId: 'branch_valayapatty', status: 'OPEN', openedAt: '2027-01-02T02:00:00Z' },
      ])
    ).toBe(false);
    expect(
      isDayClosedFromShifts('branch_valayapatty', '2027-01-02', [
        { branchId: 'branch_valayapatty', status: 'CLOSED', openedAt: '2027-01-02T02:00:00Z' },
      ])
    ).toBe(false);
    expect(
      isDayClosedFromShifts('branch_valayapatty', '2027-01-02', [
        { branchId: 'branch_valayapatty', status: 'CLOSED', openedAt: '2027-01-02T02:00:00Z', closedAt: '2027-01-02T15:00:00Z' },
        { branchId: 'other_branch', status: 'OPEN', openedAt: '2027-01-02T02:00:00Z' },
      ])
    ).toBe(true);
    expect(
      isDayClosedFromShifts('branch_valayapatty', '2027-01-02', [
        { branchId: 'branch_valayapatty', status: 'CLOSED', openedAt: '2027-01-02T02:00:00Z', closedAt: '2027-01-02T15:00:00Z' },
        { branchId: 'branch_valayapatty', status: 'OPEN', openedAt: '2027-01-02T10:00:00Z' },
      ])
    ).toBe(false);
    // Overnight shift crossing midnight IST (23:30 IST Jan 1 -> 00:30 IST Jan 2) affects both days
    const overnight = [{ branchId: 'branch_valayapatty', status: 'OPEN' as const, openedAt: '2027-01-01T18:00:00Z', closedAt: '2027-01-01T19:00:00Z' }];
    expect(isDayClosedFromShifts('branch_valayapatty', '2027-01-01', overnight)).toBe(false);
    expect(isDayClosedFromShifts('branch_valayapatty', '2027-01-02', overnight)).toBe(false);
  });

  it('derives expense-ledger completeness and source freshness from persisted records and timestamps', () => {
    expect(isExpenseLedgerCompleteForDay('branch_valayapatty', '2027-01-02', null)).toBe(false);
    expect(isExpenseLedgerCompleteForDay('branch_valayapatty', '2027-01-02', { branchId: 'branch_valayapatty', businessDay: '2027-01-02', status: 'OPEN', verifiedAt: '2027-01-02T16:00:00Z' })).toBe(false);
    expect(isExpenseLedgerCompleteForDay('branch_valayapatty', '2027-01-02', { branchId: 'other', businessDay: '2027-01-02', status: 'COMPLETE', verifiedAt: '2027-01-02T16:00:00Z' })).toBe(false);
    expect(isExpenseLedgerCompleteForDay('branch_valayapatty', '2027-01-02', { branchId: 'branch_valayapatty', businessDay: '2027-01-02', status: 'COMPLETE', verifiedAt: '2027-01-02T16:00:00Z' })).toBe(true);
    // Automatic invalidation when a financial amendment is posted after verifiedAt
    expect(isExpenseLedgerCompleteForDay('branch_valayapatty', '2027-01-02', { branchId: 'branch_valayapatty', businessDay: '2027-01-02', status: 'COMPLETE', verifiedAt: '2027-01-02T16:00:00Z' }, '2027-01-02T16:05:00Z')).toBe(false);
    expect(isExpenseLedgerCompleteForDay('branch_valayapatty', '2027-01-02', { branchId: 'branch_valayapatty', businessDay: '2027-01-02', status: 'COMPLETE', verifiedAt: '2027-01-02T16:00:00Z' }, '2027-01-02T15:55:00Z')).toBe(true);
    // Malformed amendment timestamp fails closed (invalidates close)
    expect(isExpenseLedgerCompleteForDay('branch_valayapatty', '2027-01-02', { branchId: 'branch_valayapatty', businessDay: '2027-01-02', status: 'COMPLETE', verifiedAt: '2027-01-02T16:00:00Z' }, 'not-a-timestamp')).toBe(false);

    const now = Date.parse('2027-01-02T18:00:00Z');
    expect(isSourceFreshForDay([], now)).toBe(false);
    expect(isSourceFreshForDay(['bad-ts'], now)).toBe(false);
    expect(isSourceFreshForDay(['2026-12-30T00:00:00Z'], now, 36)).toBe(false);
    expect(isSourceFreshForDay(['2027-01-02T12:00:00Z'], now, 36)).toBe(true);
  });

  it('projects privacy-safe approved BOM estimated cost with 3x suggested price and fails closed on missing rate', () => {
    const ingredients = [
      { id: 'milk', active: true },
      { id: 'coffee', active: true },
    ];
    const recipes = [
      {
        id: 'r1', productId: 'filter-coffee', approved: true, targetType: 'FINISHED_PRODUCT', yieldPortions: 10,
        ingredients: [{ ingredientId: 'milk', qty: 1000 }, { ingredientId: 'coffee', qty: 100 }],
      },
      {
        id: 'r2', productId: 'ginger-tea', approved: true, targetType: 'FINISHED_PRODUCT', yieldPortions: 10,
        ingredients: [{ ingredientId: 'milk', qty: 500 }, { ingredientId: 'ginger', qty: 50 }],
      },
    ];
    const rates = new Map<string, number>([['milk', 6], ['coffee', 2]]); // batch=6200p, /10=620p, x3=1860p
    const projected = projectApprovedBomCostProjection(recipes, ingredients, rates);
    expect(projected).toEqual([
      {
        productId: 'filter-coffee',
        approvedRecipeCount: 1,
        yieldPortions: 10,
        verifiedLineCount: 2,
        totalLineCount: 2,
        estimatedBatchCostPaise: 6200,
        estimatedCostPerServingPaise: 620,
        suggestedPricePaise: 1860,
      },
      {
        productId: 'ginger-tea',
        approvedRecipeCount: 1,
        yieldPortions: 10,
        verifiedLineCount: 1,
        totalLineCount: 2,
        estimatedBatchCostPaise: null,
        estimatedCostPerServingPaise: null,
        suggestedPricePaise: null,
      },
    ]);
  });
});
