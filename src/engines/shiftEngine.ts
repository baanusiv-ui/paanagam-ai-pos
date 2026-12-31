import { DenominationCount, PettyCashExpense, Sale, Shift } from '../types/domain';

export function sumDenominationsPaise(d: DenominationCount): number {
  const notesRupees =
    d[500] * 500 +
    d[200] * 200 +
    d[100] * 100 +
    d[50] * 50 +
    d[20] * 20 +
    d[10] * 10;
  return notesRupees * 100 + Math.max(0, d.coinsPaise);
}

export interface BlindShiftCloseResult {
  closedShift: Shift;
  cashVariancePaise: number;
  pettyCashVariancePaise: number;
  replenishmentPaise: number;
  pendingReplenishmentPaise: number;
  eligiblePettyExpenses: PettyCashExpense[];
}

export function closeShiftBlind(params: {
  shift: Shift;
  salesInShift: Sale[];
  pettyExpensesInShift: PettyCashExpense[];
  configuredPettyFloatPaise: number;
  denominations: DenominationCount;
  countedPettyCashPaise: number;
  isOffline?: boolean;
}): BlindShiftCloseResult {
  const {
    shift,
    salesInShift,
    pettyExpensesInShift,
    configuredPettyFloatPaise,
    denominations,
    countedPettyCashPaise,
    isOffline = false,
  } = params;

  const countedSalesCashPaise = sumDenominationsPaise(denominations);

  // Sum cash payments from completed non-refunded sales in this shift
  const cashSalesPaise = salesInShift
    .filter((s) => s.shiftId === shift.id && s.paymentStatus !== 'REFUNDED')
    .reduce((sum, s) => {
      const cashPart = s.paymentSplits
        .filter((p) => p.method === 'CASH')
        .reduce((pSum, p) => pSum + p.amountPaise, 0);
      return sum + cashPart;
    }, 0);

  const drawerCapitalPaise = shift.drawerCapitalPaise ?? 0;
  if (!Number.isSafeInteger(drawerCapitalPaise) || drawerCapitalPaise < 0 || drawerCapitalPaise > 100_000_000)
    throw new Error('Invalid linked drawer capital');
  const expense = shift.drawerExpensePaise ?? 0;
  if (!Number.isSafeInteger(expense) || expense < 0 || expense > 100_000_000)
    throw new Error('Invalid drawer expense');
  const expectedSalesCashPaise = shift.openingCashPaise + cashSalesPaise + drawerCapitalPaise - expense;
  const cashVariancePaise = countedSalesCashPaise - expectedSalesCashPaise;

  // Fixed petty cash imprest math:
  // Expected remaining petty cash = openingPettyCash - approved petty expenses
  const eligiblePettyExpenses = pettyExpensesInShift.filter(
    (e) =>
      e.shiftId === shift.id &&
      e.approvalStatus === 'APPROVED' &&
      !e.postedToDailyExpense
  );
  const approvedExpenseTotalPaise = eligiblePettyExpenses.reduce(
    (sum, e) => sum + e.amountPaise,
    0
  );

  const expectedPettyCashPaise = Math.max(
    0,
    shift.openingPettyCashPaise - approvedExpenseTotalPaise
  );
  const pettyCashVariancePaise = countedPettyCashPaise - expectedPettyCashPaise;

  // Replenish actual approved expenditure from available daily cash sales
  // Never silently replenish a petty cash shortage as a normal expense
  const targetReplenishment = Math.max(
    0,
    configuredPettyFloatPaise - expectedPettyCashPaise
  );
  const availableCashForReplenishment = Math.max(0, countedSalesCashPaise);
  const replenishmentPaise = Math.min(targetReplenishment, availableCashForReplenishment);
  const pendingReplenishmentPaise = Math.max(0, targetReplenishment - replenishmentPaise);

  const closedShift: Shift = {
    ...shift,
    status: 'CLOSED',
    denominations,
    countedSalesCashPaise,
    countedPettyCashPaise,
    expectedSalesCashPaise,
    expectedPettyCashPaise,
    cashVariancePaise,
    pettyCashVariancePaise,
    replenishmentPaise,
    pendingReplenishmentPaise,
    provisionalOffline: isOffline,
    closedAt: new Date().toISOString(),
  };

  return {
    closedShift,
    cashVariancePaise,
    pettyCashVariancePaise,
    replenishmentPaise,
    pendingReplenishmentPaise,
    eligiblePettyExpenses,
  };
}

/**
 * Strict Cashier Projection: strips expected cash balances & sales totals.
 * Reveals ONLY cashVariancePaise and pettyCashVariancePaise after shift closes.
 */
export function toCashierShiftView(shift: Shift): Omit<
  Shift,
  'expectedSalesCashPaise' | 'expectedPettyCashPaise' | 'drawerCapitalPaise' | 'drawerExpensePaise'
> {
  const { expectedSalesCashPaise: _e1, expectedPettyCashPaise: _e2, drawerCapitalPaise: _capital, drawerExpensePaise: _expense, ...safe } = shift;
  return safe;
}
