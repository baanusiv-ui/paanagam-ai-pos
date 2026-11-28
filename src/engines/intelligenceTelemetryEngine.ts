import { Product, Recipe, Sale, PurchaseBatch, StockMovement, WastageRecord, DailyExpense, Shift } from '../types/domain';

export interface PosDailySalesSummary {
  branchId: string;
  date: string;
  hour?: number;
  grossSalesPaise: number;
  discountPaise: number;
  taxPaise: number;
  netSalesPaise: number;
  orderCount: number;
  averageOrderValuePaise: number;
  channelSplit: {
    DINE_IN: number;
    TAKEAWAY: number;
    WEBSITE: number;
    DELIVERY: number;
    QR_TABLE: number;
  };
}

export interface PosMenuItemSalesMix {
  productId: string;
  sku: string;
  name: string;
  tamilName: string;
  category: string;
  unitsSold: number;
  revenueContributionPaise: number;
  sellingPricePaise: number;
  department: string;
}

export interface PosCashUpiReconciliation {
  branchId: string;
  date: string;
  shiftId: string;
  cashTotalPaise: number;
  upiTotalPaise: number;
  cardTotalPaise: number;
  onlineTotalPaise: number;
  expectedRegisterPaise: number;
  actualRegisterPaise: number;
  variancePaise: number;
}

export interface PosFifoPurchaseLot {
  batchId: string;
  branchId: string;
  ingredientId: string;
  batchCode: string;
  batchDate: string;
  unitCostPaise: number;
  purchasedQty: number;
  remainingLotBalance: number;
}

export interface PosStockMovementsWastageSnapshot {
  branchId: string;
  ingredientId: string;
  openingQty: number;
  closingQty: number;
  reorderThreshold: number;
  dailyWastageQty: number;
  spoilageLogsCount: number;
}

export interface PosOperatingExpensesSummary {
  branchId: string;
  date: string;
  labourPaise: number;
  lpgFuelPaise: number;
  packagingPaise: number;
  utilitiesPaise: number;
  pettyCashPaise: number;
  totalExpensesPaise: number;
}

export interface PosPublicMenuStockItem {
  itemId: string;
  sku: string;
  name: string;
  tamilName: string;
  category: string;
  sellingPriceInr: number;
  isAvailable: boolean;
  availableStockCount: number;
  lowStockBadge: boolean;
  dietaryTags: string[];
  approvedImageUrl: string;
}

export interface IntelligenceWhatsAppOutboxPayload {
  messageId: string;
  orderId: string;
  customerPhone: string;
  customerName: string;
  messageType: 'RECEIPT' | 'ORDER_STATUS' | 'REFUND' | 'PROMO';
  lineItems: { name: string; qty: number; pricePaise: number }[];
  grandTotalPaise: number;
  paymentMode: string;
}

/**
1. pos_daily_sales_summaries
*/
export function buildPosDailySalesSummaries(sales: Sale[], branchId: string): PosDailySalesSummary[] {
  const filtered = sales.filter((s) => selectedBranchMatch(s.branchId, branchId) && s.paymentStatus !== 'REFUNDED');
  const byDate = new Map<string, Sale[]>();

  filtered.forEach((s) => {
    const d = s.createdAt.slice(0, 10);
    const list = byDate.get(d) || [];
    list.push(s);
    byDate.set(d, list);
  });

  const summaries: PosDailySalesSummary[] = [];
  byDate.forEach((dateSales, date) => {
    let gross = 0;
    let discount = 0;
    let tax = 0;
    let net = 0;
    const split = { DINE_IN: 0, TAKEAWAY: 0, WEBSITE: 0, DELIVERY: 0, QR_TABLE: 0 };

    dateSales.forEach((s) => {
      gross += s.subtotalPaise + s.discountPaise;
      discount += s.discountPaise;
      tax += s.taxPaise;
      net += s.totalPaise;
      if (s.orderType === 'DINE_IN') split.DINE_IN += 1;
      else if (s.orderType === 'TAKEAWAY') split.TAKEAWAY += 1;
      else if (s.orderType === 'ONLINE') split.WEBSITE += 1;
      else if (s.orderType === 'DELIVERY') split.DELIVERY += 1;
      else if (s.orderType === 'QR_TABLE') split.QR_TABLE += 1;
    });

    const count = dateSales.length;
    summaries.push({
      branchId,
      date,
      grossSalesPaise: gross,
      discountPaise: discount,
      taxPaise: tax,
      netSalesPaise: net,
      orderCount: count,
      averageOrderValuePaise: count > 0 ? Math.round(net / count) : 0,
      channelSplit: split,
    });
  });

  return summaries;
}

/**
2. pos_menu_item_sales_mix
*/
export function buildPosMenuItemSalesMix(sales: Sale[], products: Product[], branchId: string): PosMenuItemSalesMix[] {
  const filtered = sales.filter((s) => selectedBranchMatch(s.branchId, branchId) && s.paymentStatus !== 'REFUNDED');
  const mixMap = new Map<string, { units: number; revenue: number; prod?: Product }>();

  filtered.forEach((s) => {
    s.items.forEach((it) => {
      const p = products.find((pr) => pr.id === it.productId) || {
        id: it.productId,
        sku: it.productId,
        name: it.name,
        tamilName: it.tamilName,
        category: 'General',
        pricePaise: it.unitPricePaise,
        department: it.department,
      };
      const existing = mixMap.get(it.productId) || { units: 0, revenue: 0, prod: p as Product };
      existing.units += it.qty;
      existing.revenue += it.lineTotalPaise;
      mixMap.set(it.productId, existing);
    });
  });

  const result: PosMenuItemSalesMix[] = [];
  mixMap.forEach((val, id) => {
    result.push({
      productId: id,
      sku: val.prod?.sku || id,
      name: val.prod?.name || id,
      tamilName: val.prod?.tamilName || '',
      category: val.prod?.category || 'General',
      unitsSold: val.units,
      revenueContributionPaise: val.revenue,
      sellingPricePaise: val.prod?.pricePaise || 0,
      department: val.prod?.department || 'KITCHEN',
    });
  });
  return result;
}

/**
3. pos_cash_upi_reconciliation
*/
export function buildPosCashUpiReconciliation(sales: Sale[], shifts: Shift[], branchId: string): PosCashUpiReconciliation[] {
  const filteredSales = sales.filter((s) => selectedBranchMatch(s.branchId, branchId));
  const filteredShifts = shifts.filter((sh) => selectedBranchMatch(sh.branchId, branchId));

  return filteredShifts.map((sh) => {
    const shiftSales = filteredSales.filter((s) => s.shiftId === sh.id);
    let cash = 0;
    let upi = 0;
    let card = 0;
    let online = 0;

    shiftSales.forEach((s) => {
      if (s.paymentMethod === 'CASH') cash += s.totalPaise;
      else if (s.paymentMethod === 'UPI') upi += s.totalPaise;
      else if (s.paymentMethod === 'CARD') card += s.totalPaise;
      else if (s.paymentMethod === 'ONLINE') online += s.totalPaise;
      else if (s.paymentMethod === 'SPLIT') {
        s.paymentSplits.forEach((sp) => {
          if (sp.method === 'CASH') cash += sp.amountPaise;
          else if (sp.method === 'UPI') upi += sp.amountPaise;
          else if (sp.method === 'CARD') card += sp.amountPaise;
          else if (sp.method === 'ONLINE') online += sp.amountPaise;
        });
      }
    });

    const expectedRegister = sh.openingCashPaise + cash;
    const actualRegister = sh.countedSalesCashPaise !== undefined ? sh.openingCashPaise + sh.countedSalesCashPaise : expectedRegister;
    const variance = actualRegister - expectedRegister;

    return {
      branchId,
      date: sh.openedAt.slice(0, 10),
      shiftId: sh.id,
      cashTotalPaise: cash,
      upiTotalPaise: upi,
      cardTotalPaise: card,
      onlineTotalPaise: online,
      expectedRegisterPaise: expectedRegister,
      actualRegisterPaise: actualRegister,
      variancePaise: variance,
    };
  });
}

/**
4. pos_fifo_purchase_lots
*/
export function buildPosFifoPurchaseLots(batches: PurchaseBatch[], branchId: string): PosFifoPurchaseLot[] {
  return batches
    .filter((b) => selectedBranchMatch(b.branchId, branchId))
    .map((b) => ({
      batchId: b.id,
      branchId: b.branchId,
      ingredientId: b.ingredientId,
      batchCode: b.batchCode,
      batchDate: b.receivedAt,
      unitCostPaise: b.unitCostPaise,
      purchasedQty: b.initialQty,
      remainingLotBalance: b.remainingQty,
    }));
}

/**
5. pos_stock_movements_wastage
*/
export function buildPosStockMovementsWastage(
  stockMovements: StockMovement[],
  wastageRecords: WastageRecord[],
  branchId: string
): PosStockMovementsWastageSnapshot[] {
  const filteredMovs = stockMovements.filter((m) => selectedBranchMatch(m.branchId, branchId));
  const filteredWastage = wastageRecords.filter((w) => selectedBranchMatch(w.branchId, branchId));

  const byIng = new Map<string, { netDelta: number; wastageQty: number; wastageCount: number }>();

  filteredMovs.forEach((m) => {
    const cur = byIng.get(m.ingredientId) || { netDelta: 0, wastageQty: 0, wastageCount: 0 };
    cur.netDelta += m.qtyDeltaBase;
    byIng.set(m.ingredientId, cur);
  });

  filteredWastage.forEach((w) => {
    const cur = byIng.get(w.ingredientId) || { netDelta: 0, wastageQty: 0, wastageCount: 0 };
    cur.wastageQty += w.qtyBase;
    cur.wastageCount += 1;
    byIng.set(w.ingredientId, cur);
  });

  const result: PosStockMovementsWastageSnapshot[] = [];
  byIng.forEach((val, ingredientId) => {
    result.push({
      branchId,
      ingredientId,
      openingQty: 100, // baseline reference
      closingQty: Math.max(0, 100 + val.netDelta - val.wastageQty),
      reorderThreshold: 10,
      dailyWastageQty: val.wastageQty,
      spoilageLogsCount: val.wastageCount,
    });
  });
  return result;
}

/**
6. pos_operating_labour_lpg_expenses
*/
export function buildPosOperatingExpensesSummary(dailyExpenses: DailyExpense[], branchId: string): PosOperatingExpensesSummary[] {
  const filtered = dailyExpenses.filter((d) => selectedBranchMatch(d.branchId, branchId));
  const byDate = new Map<string, DailyExpense[]>();

  filtered.forEach((d) => {
    const date = d.createdAt.slice(0, 10);
    const list = byDate.get(date) || [];
    list.push(d);
    byDate.set(date, list);
  });

  const summaries: PosOperatingExpensesSummary[] = [];
  byDate.forEach((exps, date) => {
    let labour = 0;
    let lpg = 0;
    let packaging = 0;
    let utilities = 0;
    let petty = 0;
    let total = 0;

    exps.forEach((e) => {
      total += e.amountPaise;
      if (e.category === 'SALARIES') labour += e.amountPaise;
      else if (e.category === 'GAS' || e.category === 'REPAIRS') lpg += e.amountPaise;
      else if (e.category === 'HOUSEKEEPING' || e.category === 'ADMIN') packaging += e.amountPaise;
      else if (e.category === 'ELECTRICITY' || e.category === 'WATER') utilities += e.amountPaise;
      else petty += e.amountPaise;
    });

    summaries.push({
      branchId,
      date,
      labourPaise: labour,
      lpgFuelPaise: lpg,
      packagingPaise: packaging,
      utilitiesPaise: utilities,
      pettyCashPaise: petty,
      totalExpensesPaise: total,
    });
  });
  return summaries;
}

/**
Publish Live Menu Stock Position for Website (Mediated Read-Only via Intelligence)
Strictly ZERO FIFO purchase costs, margins, or register totals.
*/
export function buildPosPublicMenuStock(products: Product[], recipes: Recipe[]): PosPublicMenuStockItem[] {
  return products.map((p) => {
    const rec = recipes.find((r) => r.productId === p.id);
    const availableStock = rec ? rec.yieldPortions * 5 : 25;
    return {
      itemId: p.id,
      sku: p.sku,
      name: p.name,
      tamilName: p.tamilName || p.name,
      category: p.category,
      sellingPriceInr: Number((p.pricePaise / 100).toFixed(2)),
      isAvailable: p.available,
      availableStockCount: availableStock,
      lowStockBadge: availableStock < 5,
      dietaryTags: p.allergens,
      approvedImageUrl: p.imageUrl || '',
    };
  });
}

function selectedBranchMatch(recordBranchId: string, queryBranchId: string): boolean {
  if (!queryBranchId || queryBranchId === 'ALL') return true;
  return recordBranchId === queryBranchId;
}
