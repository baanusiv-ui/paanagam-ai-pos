import { dailySharedReport, type LedgerRefund } from '../engines/sharedLedgerReport';
import { istDateKey } from '../utils/navigation';
import type { JournalEntry, Sale, Shift } from '../types/domain';
import { validateCandidateFinancials, type CandidateFinancials } from './pos-candidate-financials-contract';

/** Authoritative persisted expense-ledger completeness check for one IST business day.
 * Reads the persisted settings document `expenseLedgerClose:<YYYY-MM-DD>`.
 * Returns true ONLY when branchId and businessDay match, status === 'COMPLETE',
 * verifiedAt is a valid ISO timestamp, AND no subsequent financial amendment
 * (`latestAmendmentAt`) occurred after `verifiedAt` (automatic invalidation).
 */
export function isExpenseLedgerCompleteForDay(
  branchId: string,
  day: string,
  record: Record<string, unknown> | null | undefined,
  latestAmendmentAt?: string | null
): boolean {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  if (
    record.branchId !== branchId ||
    record.businessDay !== day ||
    record.status !== 'COMPLETE' ||
    typeof record.verifiedAt !== 'string'
  ) {
    return false;
  }
  const verifiedMs = Date.parse(record.verifiedAt);
  if (!Number.isFinite(verifiedMs)) return false;
  if (typeof latestAmendmentAt === 'string') {
    const amendMs = Date.parse(latestAmendmentAt);
    if (!Number.isFinite(amendMs) || amendMs > verifiedMs) return false;
  }
  return true;
}

/** Derives source freshness from actual record timestamps relative to `nowMs`.
 * Returns false if there are no timestamps, any timestamp is invalid, or the newest
 * timestamp is older than `maxAgeHours` (default 36h for IST closed-day cycle).
 */
export function isSourceFreshForDay(
  timestamps: readonly (string | undefined | null)[],
  nowMs: number,
  maxAgeHours = 36
): boolean {
  if (!Number.isFinite(nowMs) || !Number.isFinite(maxAgeHours) || maxAgeHours <= 0) return false;
  const parsed: number[] = [];
  for (const ts of timestamps) {
    if (typeof ts !== 'string') return false;
    const ms = Date.parse(ts);
    if (!Number.isFinite(ms)) return false;
    parsed.push(ms);
  }
  if (parsed.length === 0) return false;
  const newest = Math.max(...parsed);
  return nowMs - newest <= maxAgeHours * 3_600_000 && newest <= nowMs + 5 * 60_000;
}

/** Authoritative persisted day-close check from POS shift records for one IST day.
 * Handles overnight shifts (opened on `day` OR closed on `day`).
 * Returns true ONLY when at least one shift belongs to this branch & IST day AND
 * every such shift is CLOSED with a valid closedAt timestamp.
 */
export function isDayClosedFromShifts(
  branchId: string,
  day: string,
  shifts: readonly Pick<Shift, 'branchId' | 'status' | 'openedAt' | 'closedAt'>[]
): boolean {
  const dayShifts = shifts.filter((s) => {
    if (s.branchId !== branchId) return false;
    const openedDay = istDateKey(s.openedAt);
    const closedDay = typeof s.closedAt === 'string' && Number.isFinite(Date.parse(s.closedAt))
      ? istDateKey(s.closedAt)
      : null;
    return openedDay === day || closedDay === day;
  });
  if (dayShifts.length === 0) return false;
  return dayShifts.every(
    (s) =>
      s.status === 'CLOSED' &&
      typeof s.closedAt === 'string' &&
      Number.isFinite(Date.parse(s.closedAt))
  );
}

/** Sums verified operating expense journals (6xxx excluding 6600 depreciation) for one IST day.
 * Nets debit - credit so valid expense reversals are included accurately.
 * Explicitly excludes:
 *   - 10xx cash/bank transfers, 12xx inventory purchases, 13xx/15xx deposits & fixed assets
 *   - 2xxx liabilities/tax, 3xxx capital contributions/equity, 4xxx revenue
 *   - 5000 COGS & 5100 Inventory Wastage (reported separately)
 *   - 6600 Depreciation Expense (matches accountingEngine.ts; excluded from operating profit)
 * Distinguishes verified zero expenses from missing expense records:
 *   - If no 6xxx expense line exists and `hasVerifiedExpenseLedger` is true -> returns `0` (verified zero).
 *   - If no 6xxx expense line exists and `hasVerifiedExpenseLedger` is false/omitted -> returns `null` (missing).
 *   - If net reversals produce a negative total -> returns `null` (fail closed).
 */
export function summarizeOperatingExpensesFromJournals(
  branchId: string,
  day: string,
  journals: JournalEntry[],
  hasVerifiedExpenseLedger = false
): number | null {
  let matchedLines = 0;
  let totalPaise = 0;
  for (const j of journals) {
    if (j.branchId !== branchId || istDateKey(j.date) !== day) continue;
    for (const line of j.lines) {
      if (!line.accountCode.startsWith('6') || line.accountCode === '6600') continue;
      if (!Number.isSafeInteger(line.debitPaise) || line.debitPaise < 0) {
        throw new Error(`Invalid expense debit on journal ${j.id}`);
      }
      if (!Number.isSafeInteger(line.creditPaise) || line.creditPaise < 0) {
        throw new Error(`Invalid expense credit on journal ${j.id}`);
      }
      matchedLines += 1;
      totalPaise += line.debitPaise - line.creditPaise;
      if (!Number.isSafeInteger(totalPaise)) {
        throw new Error('Unsafe operating expense aggregate');
      }
    }
  }
  if (matchedLines === 0) return hasVerifiedExpenseLedger ? 0 : null;
  if (totalPaise < 0) return null;
  return totalPaise;
}

/** Explicit non-double-counted financial projection for one IST business day.
 *
 * Wastage accounting rule (verified against accountingEngine.ts:348-354 & sharedLedgerReport.ts:31,51-52):
 *   - On sale: DR 5000 (COGS) / CR 1200 (Inventory) = saleCogsPaise.
 *   - On discarded return: DR 5100 (Wastage) / CR 5000 (COGS) = discardedCostPaise.
 *   - Therefore `netCogsPaise = saleCogsPaise - discardedCostPaise` and `wastageCostPaise = discardedCostPaise`.
 *   - Operating profit (before depreciation, excl. 6600) =
 *       `netRevenuePaise - netCogsPaise - wastageCostPaise - operatingExpensesPaise`
 *     (wastage is deducted EXACTLY ONCE — never omitted, never double-counted).
 *
 * Reporting completeness rule (fail-closed):
 *   - Uses explicit caller `reportingComplete` if provided; otherwise true ONLY when
 *     `dayClosed === true && hasVerifiedExpenseLedger === true && opex !== null`.
 */
export function projectCandidateFinancials(params: {
  branchId: string;
  day: string;
  sales: Sale[];
  refunds: LedgerRefund[];
  journals: JournalEntry[];
  operatingExpensesPaise?: number | null;
  hasVerifiedExpenseLedger?: boolean;
  dayClosed?: boolean;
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
  const opex =
    params.operatingExpensesPaise !== undefined
      ? params.operatingExpensesPaise
      : summarizeOperatingExpensesFromJournals(
          params.branchId,
          params.day,
          params.journals,
          params.hasVerifiedExpenseLedger === true
        );
  const computedComplete =
    params.dayClosed === true &&
    params.hasVerifiedExpenseLedger === true &&
    opex !== null;
  const candidate = {
    netCogsPaise: report.netCogsPaise,
    operatingExpensesPaise: opex,
    wastageCostPaise: report.discardedCostPaise,
    reportingComplete:
      params.reportingComplete !== undefined
        ? params.reportingComplete === true && opex !== null
        : computedComplete,
    sourceFresh: params.sourceFresh === true,
    basis: 'post_refund_ledger_only' as const,
  };
  const validated = validateCandidateFinancials(candidate);
  if (!validated) throw new Error('Expected validated candidate financials projection.');
  return validated;
}
