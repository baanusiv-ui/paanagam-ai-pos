import { describe, expect, it } from 'vitest';
import { usesExpressCashier } from '../plugins/express-cashier';
import {
  buildTender, canRetrieveExpressBill, cartSummary, EMPTY_COUNT, heldSummary, holdRef, PAGE_SIZE, paginate, restoreLines,
  setLineQty, setOrderType, shiftSummary, toSavedLines,
} from '../plugins/express-cashier/logic';
import type { HeldBill, Product, Sale, Shift } from '../types/domain';

const product = (over: Partial<Product> = {}): Product => ({
  id: 'p1', sku: 'S1', barcode: '1', name: 'Test drink', tamilName: '', category: 'Test', pricePaise: 2000,
  taxRatePercent: 5, taxInclusive: true, packagingCostPaise: 0, description: '', allergens: [], isVeg: true,
  available: true, department: 'BEVERAGE', modifiers: [], ...over,
});
const line = (p = product(), qty = 1) => ({ product: p, qty, selectedModifiers: [], sizeVariant: 'REGULAR' as const, substitutionOverrides: {}, orderType: 'DINE_IN' as const });

describe('express cashier routing', () => {
  it('is opt-in, cashier only and stays out of the rehearsal build', () => {
    expect(usesExpressCashier('CASHIER', false, 'true')).toBe(true);
    expect(usesExpressCashier('CASHIER', false, undefined)).toBe(false);
    expect(usesExpressCashier('CASHIER', true, 'true')).toBe(false);
    for (const role of ['OWNER', 'ADMIN', 'SUPER_ADMIN', 'BRANCH_MANAGER'] as const) {
      expect(usesExpressCashier(role, false, 'true')).toBe(false);
    }
  });
});

describe('express cashier cart', () => {
  it('pages 24 tiles and clamps the page number', () => {
    const items = Array.from({ length: 50 }, (_, i) => i);
    expect(PAGE_SIZE).toBe(24);
    expect(paginate(items, 0).slots).toHaveLength(24);
    expect(paginate(items, 9)).toMatchObject({ pages: 3, current: 2 });
    expect(paginate([], 0)).toMatchObject({ pages: 1, current: 0 });
  });
  it('sets quantity instead of duplicating a line and removes at zero', () => {
    const once = setLineQty([], line(), 3);
    const again = setLineQty(once, line(), 5);
    expect(again).toHaveLength(1);
    expect(cartSummary(again)).toEqual({ count: 5, totalPaise: 10000 });
    expect(setLineQty(again, line(), 0)).toEqual([]);
  });
  it('merges lines that become identical when the service type changes', () => {
    const mixed = [line(product(), 1), { ...line(product(), 2), orderType: 'TAKEAWAY' as const }];
    expect(setOrderType(mixed, 'TAKEAWAY')).toEqual([expect.objectContaining({ qty: 3, orderType: 'TAKEAWAY' })]);
  });
  it('refuses to restore anything no longer sellable', () => {
    const saved = toSavedLines([line()]);
    expect(restoreLines(saved, [product()])).toHaveLength(1);
    expect(restoreLines(saved, [product({ available: false })])).toBeNull();
    expect(restoreLines(saved, [])).toBeNull();
    expect(restoreLines([], [product()])).toBeNull();
    expect(restoreLines(Array(51).fill(saved[0]), [product()])).toBeNull();
    for (const qty of [0,-1,1.5,10001,NaN,Infinity])
      expect(restoreLines([{...saved[0],qty}], [product()])).toBeNull();
    expect(restoreLines([{...saved[0],modifierIds:['x','x']}], [product()])).toBeNull();
  });
});

describe('express cashier holds and tender', () => {
  const bill: HeldBill = {
    id: 'hold_ab12cd34-0000', label: 'Express', orderType: 'DINE_IN', tableNumber: '', discountPercent: 0,
    createdByUid: 'u', createdAt: '2026-01-01T00:00:00.000Z', lines: [{ productId: 'p1', qty: 2, modifierIds: [], unitPricePaise: 1500 }],
  };
  it('rejects discounted held bills rather than consuming them at full price', () => {
    expect(canRetrieveExpressBill(bill)).toBe(true);
    expect(canRetrieveExpressBill({...bill, discountPercent: 10})).toBe(false);
  });
  it('keeps the held price and flags a later change', () => {
    expect(holdRef(bill.id)).toBe('H-AB12CD');
    expect(heldSummary(bill, [product()])).toMatchObject({ count: 2, amountPaise: 3000, priceChanged: true });
  });
  it('rejects short cash and impossible splits', () => {
    expect(buildTender('CASH', 5500, 5000, 0).error).toBe('SHORT');
    expect(buildTender('CASH', 5500, 10000, 0).changePaise).toBe(4500);
    expect(buildTender('CASH', 5500, null, 0).changePaise).toBe(0);
    expect(buildTender('SPLIT', 5500, null, 5500).error).toBe('SPLIT');
    expect(buildTender('SPLIT', 5500, null, 2000).splits).toEqual([
      { method: 'CASH', amountPaise: 2000 }, { method: 'UPI', amountPaise: 3500 },
    ]);
  });
});

describe('express cashier shift summary', () => {
  it('reconciles cash, excluding reversed bills', () => {
    const shift: Shift = { id: 's', branchId: 'b', cashierUid: 'u', cashierName: 'C', deviceId: 'd', status: 'OPEN', openingCashPaise: 10000, openingPettyCashPaise: 0, openedAt: '2026-01-01T00:00:00.000Z' };
    const sale = (id: string, method: 'CASH' | 'UPI', totalPaise: number, paymentStatus: Sale['paymentStatus'] = 'PAID') =>
      ({ id, shiftId: 's', totalPaise, paymentStatus, paymentSplits: [{ method, amountPaise: totalPaise }] }) as Sale;
    const result = shiftSummary({
      shift, refunds: [], pettyExpenses: [], pettyFloatPaise: 0, countedPettyCashPaise: 0,
      sales: [sale('1', 'CASH', 3000), sale('2', 'UPI', 2000), sale('3', 'CASH', 1000, 'REFUNDED')],
      denominations: { ...EMPTY_COUNT, coinsPaise: 12500 },
    });
    expect(result).toMatchObject({ bills: 3, grossPaise: 6000, netPaise: 5000, cashPaise: 3000, upiPaise: 2000, cancellationsPaise: 1000, expectedCashPaise: 13000, actualCashPaise: 12500, differencePaise: -500 });
    const partial = shiftSummary({
      shift, refunds: [], pettyExpenses: [], pettyFloatPaise: 0, countedPettyCashPaise: 0,
      sales: [{...sale('4','CASH',3000),sharedRefundSummary:{quantities:[1],netPaise:500,taxPaise:0,cogsPaise:100,count:1,tenders:{CASH:500}}}],
      denominations:{...EMPTY_COUNT,coinsPaise:12500}
    });
    expect(partial).toMatchObject({cashPaise:2500,netPaise:2500,refundsPaise:500,expectedCashPaise:12500,differencePaise:0});
  });
});
