import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURATED_101_SOP_RECIPES } from '../data/curated101SopRecipes';
import {
  buildComprehensiveAnalysisSnapshot,
  buildCustomerAnalysisSummary,
  buildFinancialAnalysisSummary,
  buildInventoryAnalysisSummary,
  buildOperationalAnalysisSummary,
  buildPosPublicMenuStock,
  buildProductAnalysisSummary,
  buildSalesAnalysisSummary,
  createAnalysisSyncEvent,
} from '../engines/intelligenceTelemetryEngine';
import { realtimeAnalysisSyncService } from '../services/realtimeAnalysisSyncService';
import { buildRemoteSopFromDoc, upsertSyncedSopsIntoLocalState } from '../services/sopSyncService';
import {
  Customer,
  DailyExpense,
  Employee,
  Ingredient,
  PettyCashExpense,
  Product,
  PurchaseBatch,
  Recipe,
  ReturnRefundRecord,
  Sale,
  Shift,
  StockMovement,
  WastageRecord,
} from '../types/domain';

describe('Real-Time Automatic Analysis Synchronization & 101 SOP Matching', () => {
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = `${today}T10:15:00.000Z`;
  const fortyDaysAgo = new Date(Date.now() - 40 * 86400000).toISOString();

  const sampleProducts: Product[] = [
    {
      id: 'prod_coffee',
      sku: 'PAA-BEV-001',
      barcode: '8901001',
      name: 'Kumbakonam Degree Filter Coffee',
      tamilName: 'கும்பகோணம் டிகிரி பில்டர் காபி',
      category: 'Beverages',
      pricePaise: 5500, // POS authoritative price Rs 55 (higher than SOP default Rs 35)
      taxRatePercent: 5,
      taxInclusive: true,
      packagingCostPaise: 300,
      description: 'Signature filter coffee',
      allergens: ['Dairy'],
      isVeg: true,
      available: true,
      department: 'BEVERAGE',
      modifiers: [],
    },
    {
      id: 'prod_idli',
      sku: 'PAA-TIF-016',
      barcode: '8901002',
      name: 'Malligai Poo Idli (2 Pcs)',
      tamilName: 'மல்லிகைப்பூ இட்லி',
      category: 'Tiffin',
      pricePaise: 6000,
      taxRatePercent: 5,
      taxInclusive: true,
      packagingCostPaise: 400,
      description: 'Soft steamed idli',
      allergens: [],
      isVeg: true,
      available: true,
      department: 'KITCHEN',
      modifiers: [],
    },
  ];

  const sampleRecipes: Recipe[] = [
    {
      id: 'rec_coffee',
      productId: 'prod_coffee',
      name: 'Kumbakonam Degree Filter Coffee',
      version: 1,
      yieldPortions: 1,
      packagingCostPaise: 300,
      energyAllocationPaise: 100,
      targetFoodCostPercent: 28,
      approved: true,
      ingredients: [],
    },
  ];

  const sampleSales: Sale[] = [
    {
      id: 'sale_1',
      txId: 'tx_1',
      billNumber: 'BR1-0001',
      branchId: 'branch_1',
      shiftId: 'shift_1',
      cashierUid: 'emp_1',
      cashierName: 'Arun',
      customerId: 'cust_1',
      customerPhone: '9876543210',
      orderType: 'DINE_IN',
      items: [
        {
          productId: 'prod_coffee',
          name: 'Kumbakonam Degree Filter Coffee',
          tamilName: 'காபி',
          qty: 4,
          unitPricePaise: 5500,
          modifierNames: [],
          modifierTotalPaise: 0,
          taxRatePercent: 5,
          taxPaise: 1000,
          lineTotalPaise: 22000,
          fifoCostPaise: 1200,
          department: 'BEVERAGE',
        },
        {
          productId: 'prod_idli',
          name: 'Malligai Poo Idli (2 Pcs)',
          tamilName: 'இட்லி',
          qty: 2,
          unitPricePaise: 6000,
          modifierNames: [],
          modifierTotalPaise: 0,
          taxRatePercent: 5,
          taxPaise: 571,
          lineTotalPaise: 12000,
          fifoCostPaise: 1500,
          department: 'KITCHEN',
        },
      ],
      subtotalPaise: 34000,
      discountPaise: 2000,
      taxPaise: 1571,
      totalPaise: 32000,
      cogsPaise: 7800,
      paymentMethod: 'SPLIT',
      paymentSplits: [
        { method: 'CASH', amountPaise: 12000 },
        { method: 'UPI', amountPaise: 20000 },
      ],
      paymentStatus: 'PAID',
      kdsStatus: 'SERVED',
      createdAt: nowIso,
    },
    {
      id: 'sale_2_refunded',
      txId: 'tx_2',
      billNumber: 'BR1-0002',
      branchId: 'branch_1',
      shiftId: 'shift_1',
      cashierUid: 'emp_1',
      cashierName: 'Arun',
      customerId: 'cust_2',
      orderType: 'TAKEAWAY',
      items: [
        {
          productId: 'prod_idli',
          name: 'Malligai Poo Idli (2 Pcs)',
          tamilName: 'இட்லி',
          qty: 1,
          unitPricePaise: 6000,
          modifierNames: [],
          modifierTotalPaise: 0,
          taxRatePercent: 5,
          taxPaise: 286,
          lineTotalPaise: 6000,
          fifoCostPaise: 1500,
          department: 'KITCHEN',
        },
      ],
      subtotalPaise: 6000,
      discountPaise: 0,
      taxPaise: 286,
      totalPaise: 6000,
      cogsPaise: 1500,
      paymentMethod: 'CASH',
      paymentSplits: [{ method: 'CASH', amountPaise: 6000 }],
      paymentStatus: 'REFUNDED',
      kdsStatus: 'CANCELLED',
      createdAt: nowIso,
    },
  ];

  const sampleReturns: ReturnRefundRecord[] = [
    {
      id: 'ret_1',
      saleId: 'sale_2_refunded',
      billNumber: 'BR1-0002',
      branchId: 'branch_1',
      reason: 'Customer cancelled',
      refundMethod: 'CASH',
      amountPaise: 6000,
      stockAction: 'STOCK_RESTORED',
      processedByUid: 'emp_1',
      processedByName: 'Arun',
      createdAt: nowIso,
    },
  ];

  const sampleShifts: Shift[] = [
    {
      id: 'shift_1',
      branchId: 'branch_1',
      cashierUid: 'emp_1',
      cashierName: 'Arun',
      deviceId: 'POS-01',
      status: 'CLOSED',
      openingCashPaise: 50000,
      openingPettyCashPaise: 20000,
      countedSalesCashPaise: 11500,
      expectedSalesCashPaise: 62000,
      cashVariancePaise: -500,
      openedAt: nowIso,
      closedAt: nowIso,
    },
  ];

  const sampleExpenses: DailyExpense[] = [
    {
      id: 'exp_1',
      branchId: 'branch_1',
      category: 'SALARIES',
      description: 'Daily shift wages',
      payee: 'Staff',
      amountPaise: 5000,
      approvedBy: 'admin',
      createdAt: nowIso,
    },
    {
      id: 'exp_2',
      branchId: 'branch_1',
      category: 'GAS',
      description: 'Commercial LPG',
      payee: 'Indane',
      amountPaise: 3000,
      approvedBy: 'admin',
      createdAt: nowIso,
    },
    {
      id: 'exp_3',
      branchId: 'branch_1',
      category: 'ELECTRICITY',
      description: 'Power usage',
      payee: 'TNEB',
      amountPaise: 2000,
      approvedBy: 'admin',
      createdAt: nowIso,
    },
  ];

  const samplePettyCash: PettyCashExpense[] = [
    {
      id: 'petty_1',
      branchId: 'branch_1',
      shiftId: 'shift_1',
      voucherNumber: 'PC-01',
      category: 'Supplies',
      payee: 'Local Shop',
      description: 'Banana leaf',
      amountPaise: 1500,
      createdByUid: 'emp_1',
      createdByName: 'Arun',
      approvalStatus: 'APPROVED',
      postedToDailyExpense: false,
      createdAt: nowIso,
    },
  ];

  const sampleIngredients: Ingredient[] = [
    {
      id: 'ing_milk',
      name: 'Fresh Cow Milk',
      tamilName: 'பசும்பால்',
      unit: 'ml',
      purchasePricePaise: 5,
      reorderLevel: 5000,
      safetyStock: 2000,
      category: 'Dairy',
      perishable: true,
    },
  ];

  const sampleBatches: PurchaseBatch[] = [
    {
      id: 'batch_1',
      branchId: 'branch_1',
      ingredientId: 'ing_milk',
      supplierId: 'sup_1',
      batchCode: 'MLK-001',
      initialQty: 10000,
      remainingQty: 3000,
      unitCostPaise: 5,
      receivedAt: nowIso,
      expiryDate: new Date(Date.now() + 3 * 86400000).toISOString(),
    },
  ];

  const sampleMovements: StockMovement[] = [
    {
      id: 'mov_1',
      idempotencyKey: 'mov_idemp_1',
      branchId: 'branch_1',
      ingredientId: 'ing_milk',
      batchId: 'batch_1',
      movementType: 'POS_CONSUME',
      qtyDeltaBase: -400,
      unitCostPaise: 5,
      totalCostPaise: 2000,
      referenceId: 'sale_1',
      actorUid: 'emp_1',
      createdAt: nowIso,
    },
  ];

  const sampleWastage: WastageRecord[] = [
    {
      id: 'wst_1',
      branchId: 'branch_1',
      ingredientId: 'ing_milk',
      batchId: 'batch_1',
      category: 'SPOILAGE',
      qtyBase: 200,
      unit: 'ml',
      estimatedLossPaise: 1000,
      reason: 'Curdled batch',
      recordedByUid: 'emp_1',
      recordedByName: 'Arun',
      createdAt: nowIso,
    },
  ];

  const sampleCustomers: Customer[] = [
    {
      id: 'cust_1',
      name: 'Karthik',
      phone: '9876543210',
      tier: 'GOLD',
      loyaltyPoints: 250,
      totalSpentPaise: 32000,
      visits: 5,
      lastVisitAt: nowIso,
      whatsappConsent: true,
      optedOut: false,
    },
    {
      id: 'cust_2',
      name: 'Priya',
      phone: '9876543211',
      tier: 'BRONZE',
      loyaltyPoints: 20,
      totalSpentPaise: 6000,
      visits: 1,
      lastVisitAt: fortyDaysAgo,
      whatsappConsent: true,
      optedOut: false,
    },
  ];

  const sampleEmployees: Employee[] = [
    {
      id: 'emp_1',
      name: 'Arun',
      role: 'CASHIER',
      branchId: 'branch_1',
      pin: '1234',
      deviceId: 'POS-01',
      checkedIn: true,
      monthlySalaryPaise: 1800000,
    },
  ];

  beforeEach(() => {
    realtimeAnalysisSyncService.clearQueue();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('computes accurate metrics across all 6 business analysis categories', () => {
    const sales = buildSalesAnalysisSummary(sampleSales, sampleReturns, 'branch_1');
    expect(sales.billCount).toBe(1); // excludes REFUNDED
    expect(sales.grossSalesPaise).toBe(34000); // Pre-discount subtotal; do not add discount again.
    expect(sales.discountPaise).toBe(2000);
    expect(sales.netSalesPaise).toBe(32000);
    expect(sales.refundsPaise).toBe(6000);
    expect(sales.refundCount).toBe(1);
    expect(sales.gstPaise).toBe(1571);
    expect(sales.averageBillValuePaise).toBe(32000);

    const product = buildProductAnalysisSummary(sampleSales, sampleProducts, sampleRecipes, 'branch_1');
    expect(product.totalUnitsSold).toBe(6);
    expect(product.totalRevenuePaise).toBe(34000);
    expect(product.itemSales.find((i) => i.productId === 'prod_coffee')?.classification).toBe('STAR');
    expect(product.categorySales).toHaveLength(2);

    const financial = buildFinancialAnalysisSummary(
      sampleSales,
      sampleShifts,
      sampleExpenses,
      samplePettyCash,
      sampleRecipes,
      'branch_1'
    );
    expect(financial.cashSalesPaise).toBe(12000);
    expect(financial.upiSalesPaise).toBe(20000);
    expect(financial.cogsPaise).toBe(7800); // (1200*4) + (1500*2)
    expect(financial.labourExpensesPaise).toBe(5000);
    expect(financial.lpgExpensesPaise).toBe(3000);
    expect(financial.electricityExpensesPaise).toBe(2000);
    expect(financial.pettyCashSpentPaise).toBe(1500);
    expect(financial.cashVariancePaise).toBe(-500);
    expect(financial.grossProfitPaise).toBe(24200);
    expect(financial.netOperatingProfitPaise).toBe(12700); // 24200 - 10000 - 1500

    const inventory = buildInventoryAnalysisSummary(
      sampleBatches,
      sampleMovements,
      sampleWastage,
      sampleIngredients,
      'branch_1'
    );
    expect(inventory.stockValuationPaise).toBe(15000);
    expect(inventory.stockConsumptionQty).toBe(400);
    expect(inventory.stockConsumptionValuePaise).toBe(2000);
    expect(inventory.wastageQty).toBe(200);
    expect(inventory.wastageValuePaise).toBe(1000);
    expect(inventory.spoilageValuePaise).toBe(1000);
    expect(inventory.expiryRiskItems[0]?.batchCode).toBe('MLK-001');
    expect(inventory.lowStockAlerts).toHaveLength(1);

    const customer = buildCustomerAnalysisSummary(sampleCustomers, sampleSales, 'ALL');
    expect(customer.totalCustomers).toBe(2);
    expect(customer.repeatCustomers).toBe(1);
    expect(customer.newCustomers).toBe(1);
    expect(customer.inactiveCustomersCount).toBe(1);
    expect(customer.retentionRatePercent).toBe(50);

    const operational = buildOperationalAnalysisSummary(
      sampleSales,
      sampleShifts,
      sampleWastage,
      sampleEmployees,
      sampleRecipes,
      'branch_1'
    );
    expect(operational.cancellationRatePercent).toBe(50);
    expect(operational.refundRatePercent).toBe(50);
    expect(operational.staffProductivity[0]?.name).toBe('Arun');
    expect(operational.shiftPerformance[0]?.totalSalesPaise).toBe(32000);

    const snapshot = buildComprehensiveAnalysisSnapshot({
      sales: sampleSales,
      returns: sampleReturns,
      products: sampleProducts,
      recipes: sampleRecipes,
      shifts: sampleShifts,
      dailyExpenses: sampleExpenses,
      pettyCash: samplePettyCash,
      batches: sampleBatches,
      stockMovements: sampleMovements,
      wastageRecords: sampleWastage,
      ingredients: sampleIngredients,
      customers: sampleCustomers,
      employees: sampleEmployees,
      branchId: 'branch_1',
    });
    expect(snapshot.schemaVersion).toBe('2.0');
    expect(snapshot.salesAnalysis.netSalesPaise).toBe(32000);
  });

  it('generates versioned AnalysisSyncEvent v2.0 payloads and manages immediate dispatch + offline retry queue', async () => {
    const evt = createAnalysisSyncEvent({
      eventType: 'pos.sale.completed',
      outletId: 'branch_1',
      datasetName: 'pos_daily_sales_summaries',
      recordId: 'sale_1',
      operationType: 'CREATE',
      payload: { totalPaise: 32000 },
    });

    expect(evt.schemaVersion).toBe('2.0');
    expect(evt.sourceApplication).toBe('paanagam-pos');
    expect(evt.destinationApplication).toBe('paanagam-intelligence');
    expect(evt.firebaseProjectId).toBe('cryptic-form-279508');
    expect(evt.firestoreDatabaseId).toBe('ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3');

    // Simulate network failure -> event must queue locally without throwing
    const failFetch = vi.fn().mockRejectedValue(new Error('Hub offline'));
    vi.stubGlobal('fetch', failFetch);

    const failedResult = await realtimeAnalysisSyncService.dispatchAnalysisEvent(evt);
    expect(failedResult.ok).toBe(false);
    expect(failedResult.queued).toBe(true);
    expect(realtimeAnalysisSyncService.getQueueLength()).toBe(1);
    expect(realtimeAnalysisSyncService.getState().status).toBe('ERROR');
    expect(realtimeAnalysisSyncService.getState().pendingEvents).toHaveLength(1);
    expect(realtimeAnalysisSyncService.getPendingEvents()[0]?.lastError).toBe('Hub offline');
    expect(realtimeAnalysisSyncService.getPendingEvents()[0]?.retryAttempts).toBe(1);

    // Simulate Hub recovery -> retry drains queue and acknowledges event
    const okFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, acknowledged: true, eventId: evt.eventId }),
    });
    vi.stubGlobal('fetch', okFetch);

    const retryRes = await realtimeAnalysisSyncService.retryFailedEvents();
    expect(retryRes.processed).toBe(1);
    expect(retryRes.successCount).toBe(1);
    expect(retryRes.failedCount).toBe(0);
    expect(realtimeAnalysisSyncService.getQueueLength()).toBe(0);
    expect(realtimeAnalysisSyncService.getState().pendingEvents).toHaveLength(0);
    expect(realtimeAnalysisSyncService.getState().latestAcknowledgedEventId).toBe(evt.eventId);
    expect(realtimeAnalysisSyncService.getState().status).toBe('CONNECTED');
  });

  it('loads all 101 active SOP recipes, matches by SKU & dish name, and preserves POS pricing', () => {
    expect(CURATED_101_SOP_RECIPES).toHaveLength(101);

    const remoteSops = CURATED_101_SOP_RECIPES.map((r) =>
      buildRemoteSopFromDoc(r.id, r as unknown as Record<string, unknown>)
    );
    const upsertRes = upsertSyncedSopsIntoLocalState({
      sops: remoteSops,
      currentIngredients: sampleIngredients,
      currentRecipes: sampleRecipes,
      products: sampleProducts,
    });

    expect(upsertRes.recipesAppliedCount).toBe(101);
    expect(upsertRes.nextRecipes).toHaveLength(101);

    // Filter coffee matched to prod_coffee via SKU PAA-BEV-001
    const matchedCoffee = upsertRes.nextRecipes.find((r) => r.sopDetails?.sku === 'PAA-BEV-001');
    expect(matchedCoffee?.productId).toBe('prod_coffee');

    // Public menu stock uses POS authoritative sellingPriceInr (Rs 55) & excludes FIFO purchase costs
    const publicMenu = buildPosPublicMenuStock(sampleProducts, upsertRes.nextRecipes);
    const coffeePublic = publicMenu.find((p) => p.sku === 'PAA-BEV-001');
    expect(coffeePublic?.sellingPriceInr).toBe(55);
    expect(coffeePublic).not.toHaveProperty('fifoCostPaise');
    expect(coffeePublic).not.toHaveProperty('marginPercent');
  });
});
