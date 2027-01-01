import { dailySharedReport, type LedgerRefund } from '../engines/sharedLedgerReport';
import type { JournalEntry, Sale } from '../types/domain';
import { validateCandidateFinancials, type CandidateFinancials } from './pos-candidate-financials-contract';

/** Explicit non-double-counted financial projection for one IST business day.
 *
 * Wastage accounting rule:
 *   - `netCogsPaise` = `saleCogsPaise - discardedCostPaise` (FIFO COGS net of return reclassification).
 *   - `wastageCostPaise` = `discardedCostPaise` (returned items discarded, reported separately).
 *   - Operating profit in PBOS must NOT deduct `wastageCostPaise` twice if already included in expenses.
 *
 * Excluded from `operatingExpensesPaise`:
 *   - Raw inventory purchases, capital contributions, cash transfers, COGS (5000) and return wastage (5100).
 *   - When verified operating expense records are absent, `operatingExpensesPaise` stays `null` (never zero).
 */
export function projectCandidateFinancials(params: {
  branchId: string;
  day: string;
  sales: Sale[];
  refunds: LedgerRefund[];
  journals: JournalEntry[];
  operatingExpensesPaise?: number | null;
  reportingComplete?: boolean;
  sourceFresh?: boolean;
}): CandidateFinancials {
  const report = dailySharedReport(
    params.branchId,
    params.day,
    params.sales,
    params.refunds,
    params.journals
  );
  const candidate = {
    netCogsPaise: report.netCogsPaise,
    operatingExpensesPaise: params.operatingExpensesPaise ?? null,
    wastageCostPaise: report.discardedCostPaise,
    reportingComplete: params.reportingComplete === true,
    sourceFresh: params.sourceFresh === true,
    basis: 'post_refund_ledger_only' as const,
  };
  const validated = validateCandidateFinancials(candidate);
  if (!validated) throw new Error('Expected validated candidate financials projection.');
  return validated;
}
