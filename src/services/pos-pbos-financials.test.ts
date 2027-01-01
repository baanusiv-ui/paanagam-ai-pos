import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishPosCandidateSnapshot } from './pos-pbos-exchange';
import { validateCandidateFinancials } from './pos-candidate-financials-contract';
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
});
