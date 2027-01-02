/** Strict optional candidate financial projection matching PBOS candidateFinancials.ts.
 * Excludes raw purchases, capital contributions, cash transfers and gross posted item totals
 * to prevent double-counting. Missing or unverified inputs always stay null (never zero).
 */
export type CandidateFinancials = {
  netCogsPaise: number | null;
  operatingExpensesPaise: number | null;
  wastageCostPaise: number | null;
  reportingComplete: boolean;
  sourceFresh: boolean;
  basis: 'post_refund_ledger_only';
};

const KEYS = [
  'netCogsPaise',
  'operatingExpensesPaise',
  'wastageCostPaise',
  'reportingComplete',
  'sourceFresh',
  'basis',
] as const;

const isNullableSafeNonNegInt = (v: unknown): v is number | null =>
  v === null || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);

export function validateCandidateFinancials(value: unknown): CandidateFinancials | null {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid candidate financials object.');
  }
  const r = value as Record<string, unknown>;
  if (
    Object.keys(r).length !== KEYS.length ||
    KEYS.some((k) => !Object.hasOwn(r, k))
  ) {
    throw new Error('Unexpected candidate financials fields.');
  }
  if (
    !isNullableSafeNonNegInt(r.netCogsPaise) ||
    !isNullableSafeNonNegInt(r.operatingExpensesPaise) ||
    !isNullableSafeNonNegInt(r.wastageCostPaise) ||
    typeof r.reportingComplete !== 'boolean' ||
    typeof r.sourceFresh !== 'boolean' ||
    r.basis !== 'post_refund_ledger_only'
  ) {
    throw new Error('Invalid candidate financials values or basis.');
  }
  return {
    netCogsPaise: r.netCogsPaise,
    operatingExpensesPaise: r.operatingExpensesPaise,
    wastageCostPaise: r.wastageCostPaise,
    reportingComplete: r.reportingComplete,
    sourceFresh: r.sourceFresh,
    basis: 'post_refund_ledger_only',
  };
}
