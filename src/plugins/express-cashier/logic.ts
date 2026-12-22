import { calculatePosTotals, resolveUnitPriceForSize, type CartLineInput } from '../../engines/posEngine';
import { closeShiftBlind } from '../../engines/shiftEngine';
import type {
  DenominationCount, HeldBill, HeldBillCartLine, OrderType, PaymentSplit, PettyCashExpense,
  Product, ProductSizeVariant, ReturnRefundRecord, Sale, Shift,
} from '../../types/domain';

// Express cannot silently consume discounted held orders.
export const canRetrieveExpressBill = (bill: Pick<HeldBill, 'discountPercent'>) => bill.discountPercent === 0;

export const PAGE_SIZE = 24; // 4 rows x 6 columns
export const MAX_QTY = 10000; // Same ceiling as validateCanonicalCart.

export const isSellable = (p: Product) => p.available && p.productType !== 'RESALE';

export function paginate<T>(items: T[], page: number, size = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(0, page), pages - 1);
  return { pages, current, slots: items.slice(current * size, (current + 1) * size) };
}

export function lineKey(line: CartLineInput): string {
  return [
    line.product.id,
    line.sizeVariant || 'REGULAR',
    line.selectedModifiers.map((m) => m.id).sort().join(','),
    JSON.stringify(line.substitutionOverrides || {}),
    line.orderType || 'DINE_IN',
  ].join('|');
}

/** Switches every line to one service type, merging lines that become identical. */
export function setOrderType(lines: CartLineInput[], orderType: 'DINE_IN' | 'TAKEAWAY'): CartLineInput[] {
  const merged = new Map<string, CartLineInput>();
  for (const line of lines) {
    const next = { ...line, orderType };
    const found = merged.get(lineKey(next));
    merged.set(lineKey(next), found ? { ...found, qty: clampQty(found.qty + next.qty) } : next);
  }
  return [...merged.values()];
}

export const unitPrice = (line: CartLineInput) =>
  resolveUnitPriceForSize(line.product, line.sizeVariant) +
  line.selectedModifiers.reduce((s, m) => s + m.pricePaise, 0);

export const clampQty = (qty: number) =>
  Number.isFinite(qty) ? Math.min(MAX_QTY, Math.max(0, Math.floor(qty))) : 0;

/** Sets (never adds) the quantity of a line, so re-tapping a tile cannot duplicate it. */
export function setLineQty(lines: CartLineInput[], line: CartLineInput, qty: number): CartLineInput[] {
  const key = lineKey(line);
  const next = clampQty(qty);
  const at = lines.findIndex((l) => lineKey(l) === key);
  if (at < 0) return next ? [...lines, { ...line, qty: next }] : lines;
  if (!next) return lines.filter((_, i) => i !== at);
  return lines.map((l, i) => (i === at ? { ...l, qty: next } : l));
}

export function cartSummary(lines: CartLineInput[]) {
  return {
    count: lines.reduce((s, l) => s + l.qty, 0),
    totalPaise: lines.length ? calculatePosTotals(lines, 0, 0).totalPaise : 0,
  };
}

export function effectiveOrderType(lines: CartLineInput[]): OrderType {
  const dine = lines.some((l) => (l.orderType || 'DINE_IN') === 'DINE_IN');
  const away = lines.some((l) => l.orderType === 'TAKEAWAY');
  return dine && away ? 'DINE_IN_TAKEAWAY' : away ? 'TAKEAWAY' : 'DINE_IN';
}

/** Rebuilds cart lines from saved ids. Returns null if anything is no longer sellable. */
export function restoreLines(saved: HeldBillCartLine[], products: Product[]): CartLineInput[] | null {
  if (!Array.isArray(saved) || !saved.length || saved.length > 50) return null;
  const out: CartLineInput[] = [];
  for (const row of saved) {
    if (!row || !Number.isSafeInteger(row.qty) || row.qty < 1 || row.qty > MAX_QTY ||
        !Array.isArray(row.modifierIds) || new Set(row.modifierIds).size !== row.modifierIds.length ||
        (row.orderType !== undefined && !['DINE_IN','TAKEAWAY'].includes(row.orderType))) return null;
    const product = products.find((p) => p.id === row.productId);
    if (!product || !isSellable(product)) return null;
    const modifiers = product.modifiers.filter((m) => row.modifierIds.includes(m.id));
    if (modifiers.length !== row.modifierIds.length) return null;
    const size: ProductSizeVariant = row.sizeVariant || 'REGULAR';
    if (size !== 'REGULAR' && !product.sizeOptions?.some((s) => s.variant === size)) return null;
    out.push({
      product,
      qty: row.qty,
      sizeVariant: size,
      selectedModifiers: modifiers,
      substitutionOverrides: row.substitutionOverrides || {},
      orderType: row.orderType || 'DINE_IN',
    });
  }
  return out;
}

export const toSavedLines = (lines: CartLineInput[]): HeldBillCartLine[] =>
  lines.map((l) => ({
    productId: l.product.id,
    qty: l.qty,
    sizeVariant: l.sizeVariant,
    modifierIds: l.selectedModifiers.map((m) => m.id),
    substitutionOverrides: l.substitutionOverrides,
    orderType: l.orderType,
  }));

export const holdRef = (id: string) => 'H-' + id.replace(/^hold_/, '').replace(/-/g, '').slice(0, 6).toUpperCase();

/** Amount and count as they were when held; priceChanged flags a catalogue change since then. */
export function heldSummary(bill: HeldBill, products: Product[]) {
  let amountPaise = 0;
  let priceChanged = false;
  const rows = bill.lines.map((l) => {
    const p = products.find((x) => x.id === l.productId);
    const now = p
      ? resolveUnitPriceForSize(p, l.sizeVariant) +
        p.modifiers.filter((m) => l.modifierIds.includes(m.id)).reduce((s, m) => s + m.pricePaise, 0)
      : 0;
    const price = l.unitPricePaise ?? now;
    if (price !== now) priceChanged = true;
    amountPaise += price * l.qty;
    return { name: p?.name ?? l.productId, tamilName: p?.tamilName ?? '', qty: l.qty, amountPaise: price * l.qty };
  });
  return { rows, amountPaise, priceChanged, count: bill.lines.reduce((s, l) => s + l.qty, 0) };
}

export type PayMethod = 'CASH' | 'UPI' | 'CARD' | 'SPLIT';
export const DENOMINATIONS = [10, 20, 50, 100, 200, 500] as const;

/** Builds the tender for completePosSale. An empty cash field means the exact amount was received. */
export function buildTender(
  method: PayMethod,
  totalPaise: number,
  cashReceivedPaise: number | null,
  splitCashPaise: number,
): { splits: PaymentSplit[]; changePaise: number; error?: 'SHORT' | 'SPLIT' } {
  if (method === 'SPLIT') {
    if (!Number.isSafeInteger(splitCashPaise) || splitCashPaise <= 0 || splitCashPaise >= totalPaise) {
      return { splits: [], changePaise: 0, error: 'SPLIT' };
    }
    return {
      splits: [
        { method: 'CASH', amountPaise: splitCashPaise },
        { method: 'UPI', amountPaise: totalPaise - splitCashPaise },
      ],
      changePaise: 0,
    };
  }
  const changePaise = method === 'CASH' && cashReceivedPaise !== null ? cashReceivedPaise - totalPaise : 0;
  if (changePaise < 0) return { splits: [], changePaise, error: 'SHORT' };
  return { splits: [{ method, amountPaise: totalPaise }], changePaise };
}

export const EMPTY_COUNT: DenominationCount = { 500: 0, 200: 0, 100: 0, 50: 0, 20: 0, 10: 0, coinsPaise: 0 };

export function shiftSummary(input: {
  shift: Shift;
  sales: Sale[];
  refunds: ReturnRefundRecord[];
  pettyExpenses: PettyCashExpense[];
  pettyFloatPaise: number;
  denominations: DenominationCount;
  countedPettyCashPaise: number;
}) {
  const sales = input.sales.filter((s) => s.shiftId === input.shift.id);
  const paid = sales.filter((s) => s.paymentStatus !== 'REFUNDED');
  const reversed = sales.filter((s) => s.paymentStatus === 'REFUNDED');
  const refundedIds = new Set(input.refunds.map((r) => r.saleId));
  const sum = (rows: Sale[]) => rows.reduce((t, s) => t + s.totalPaise, 0);
  const partial = paid.reduce((total,s)=>total+(s.sharedRefundSummary?.netPaise??0)+(s.sharedRefundSummary?.taxPaise??0),0);
  const partialCash = paid.reduce((total,s)=>total+(s.sharedRefundSummary?.tenders.CASH??0),0);
  for(const sale of reversed)if(sale.sharedRefundSummary)refundedIds.add(sale.id);
  const tender = (method: PaymentSplit['method']) =>
    paid.reduce((t, s) => t - (method==='CASH'||method==='UPI'||method==='CARD'?s.sharedRefundSummary?.tenders[method]??0:0) + s.paymentSplits.filter((p) => p.method === method).reduce((a, p) => a + p.amountPaise, 0), 0);
  // Reuse the existing blind-close engine so the preview matches what gets posted.
  const result = closeShiftBlind({
    shift: input.shift,
    salesInShift: input.sales,
    pettyExpensesInShift: input.pettyExpenses,
    configuredPettyFloatPaise: input.pettyFloatPaise,
    denominations: input.denominations,
    countedPettyCashPaise: input.countedPettyCashPaise,
  });
  return {
    openingPaise: input.shift.openingCashPaise,
    bills: sales.length,
    grossPaise: sum(sales),
    netPaise: sum(paid)-partial,
    cashPaise: tender('CASH'),
    upiPaise: tender('UPI'),
    cardPaise: tender('CARD'),
    refundsPaise: partial+sum(reversed.filter((s) => refundedIds.has(s.id))),
    cancellationsPaise: sum(reversed.filter((s) => !refundedIds.has(s.id))),
    expectedCashPaise: result.closedShift.expectedSalesCashPaise!-partialCash,
    actualCashPaise: result.closedShift.countedSalesCashPaise!,
    differencePaise: result.cashVariancePaise+partialCash,
  };
}
