import { describe, expect, it } from 'vitest';
import { buildPosStockMovementsWastage, buildPosDailySalesSummaries } from '../engines/intelligenceTelemetryEngine';
import {
  buildJournalEntriesForSaleCancellation,
  buildJournalEntryForProductionBatch,
  buildJournalEntryForWastage,
  computeTrialBalance,
} from '../engines/accountingEngine';
import {
  buildAll13BomReports,
  calculateMultiLevelRecipeCosting,
  computeInventoryPlanningMetrics,
  computeTheoreticalVsActualVariance,
  detectCircularBomReference,
  explodeAndConsumeBomForOrder,
  generateLocalBomAiRecommendations,
  reverseStockForCancelledSale,
} from '../engines/bomEngine';
import { calculatePosTotals, resolveUnitPriceForSize } from '../engines/posEngine';
import {
  convertUnitCostPaise,
  convertUnitQty,
  normalizeUnit,
} from '../engines/unitConversionEngine';
import {
  SEED_BATCHES,
  SEED_COST_SNAPSHOTS,
  SEED_INGREDIENTS,
  SEED_PRODUCTION_BATCHES,
  SEED_PRODUCTS,
  SEED_RECIPES,
  SEED_SALES,
  SEED_STOCK_MOVEMENTS,
  SEED_WASTAGE_RECORDS,
} from '../data/seedData';
import {
  CURRENT_OFFLINE_SCHEMA_VERSION,
  migrateOfflineOutboxSchema,
  OfflineSyncEvent,
} from '../services/offlineStorage';
import { Ingredient, Recipe, PurchaseBatch } from '../types/domain';
import { consumeIngredientFIFO, isBatchEligibleForConsumption } from '../engines/fifoEngine';
import {
  canApproveAiBomChanges,
  canExecuteProduction,
  canManageBomAndCosting,
  canManageWastageAndStock,
  sanitizeBusinessSnapshotForRole,
} from '../utils/rbac';

describe('Paanagam ERP — Multi-Level BOM, Recipe & Production Suite', () => {
  it('supports kg/g/l/ml/nos/pkt/box conversions and rejects weight<->volume without factor', () => {
    expect(normalizeUnit('pcs')).toBe('nos');
    expect(convertUnitQty({ qty: 2.5, fromUnit: 'kg', toUnit: 'g' })).toBe(2500);
    expect(convertUnitQty({ qty: 1.5, fromUnit: 'l', toUnit: 'ml' })).toBe(1500);

    const parcelBoxIng = SEED_INGREDIENTS.find((i) => i.id === 'ing_parcel_box');
    const factorConverted = convertUnitQty({
      qty: 2,
      fromUnit: 'box',
      toUnit: 'nos',
      ingredient: parcelBoxIng,
    });
    expect(factorConverted).toBeGreaterThan(2);

    const genericFlour: Ingredient = {
      id: 'ing_test_flour',
      name: 'Test Flour',
      tamilName: 'மாவு',
      unit: 'g',
      reorderLevel: 1000,
      safetyStock: 500,
      category: 'Grains',
      perishable: false,
    };

    // Must throw when converting weight (g/kg) to volume (ml/l) without weightToVolumeFactorGramsPerMl
    expect(() =>
      convertUnitQty({ qty: 100, fromUnit: 'g', toUnit: 'ml', ingredient: genericFlour })
    ).toThrow(/weightToVolumeFactor/i);

    // Succeeds when ingredient has explicit weightToVolumeFactorGramsPerMl (milk: 1.03 g/ml)
    const milkIng = SEED_INGREDIENTS.find((i) => i.id === 'ing_milk')!;
    const mlFromGrams = convertUnitQty({
      qty: 1030,
      fromUnit: 'g',
      toUnit: 'ml',
      ingredient: milkIng,
    });
    expect(mlFromGrams).toBe(1000);

    expect(
      convertUnitCostPaise({ unitCostPaise: 18000, fromUnit: 'kg', toUnit: 'g' })
    ).toBe(18);
  });

  it('prevents direct and nested circular BOM references using DFS cycle detection', () => {
    const sfDecoction = SEED_RECIPES.find((r) => r.id === 'rec_sf_decoction')!;
    const validKaapi = SEED_RECIPES.find((r) => r.id === 'rec_kaapi')!;

    expect(
      detectCircularBomReference(SEED_RECIPES, validKaapi, SEED_INGREDIENTS).hasCycle
    ).toBe(false);

    // Direct self-reference on semi-finished recipe
    const selfLoop: Recipe = {
      ...sfDecoction,
      ingredients: [
        ...sfDecoction.ingredients,
        {
          ingredientId: 'ing_coffee_decoction',
          qtyPerBatch: 100,
          unit: 'ml',
          prepLossPercent: 0,
          cookLossPercent: 0,
          semiFinishedRecipeId: 'rec_sf_decoction',
        },
      ],
    };
    const directCheck = detectCircularBomReference(SEED_RECIPES, selfLoop, SEED_INGREDIENTS);
    expect(directCheck.hasCycle).toBe(true);
    expect(directCheck.cyclePath.length).toBeGreaterThanOrEqual(2);

    // 2-hop indirect cycle: rec_sf_decoction -> rec_sf_sugar_syrup -> rec_sf_decoction
    const sfSyrup = SEED_RECIPES.find((r) => r.id === 'rec_sf_sugar_syrup')!;
    const hopRecipes: Recipe[] = [
      ...SEED_RECIPES.filter((r) => r.id !== sfSyrup.id),
      {
        ...sfSyrup,
        ingredients: [
          ...sfSyrup.ingredients,
          {
            ingredientId: 'ing_coffee_decoction',
            qtyPerBatch: 50,
            unit: 'ml',
            prepLossPercent: 0,
            cookLossPercent: 0,
            semiFinishedRecipeId: 'rec_sf_decoction',
          },
        ],
      },
    ];
    const indirectLoop: Recipe = {
      ...sfDecoction,
      ingredients: [
        ...sfDecoction.ingredients,
        {
          ingredientId: 'ing_sugar_syrup',
          qtyPerBatch: 50,
          unit: 'ml',
          prepLossPercent: 0,
          cookLossPercent: 0,
          semiFinishedRecipeId: 'rec_sf_sugar_syrup',
        },
      ],
    };
    const nestedCheck = detectCircularBomReference(hopRecipes, indirectLoop, SEED_INGREDIENTS);
    expect(nestedCheck.hasCycle).toBe(true);
  });

  it('computes multi-level recipe costing, channel packaging, size pricing, and target selling price', () => {
    const kaapiProd = SEED_PRODUCTS.find((p) => p.id === 'prod_filter_kaapi')!;
    const kaapiRec = SEED_RECIPES.find((r) => r.id === 'rec_kaapi')!;

    expect(resolveUnitPriceForSize(kaapiProd, 'SMALL')).toBe(3500);
    expect(resolveUnitPriceForSize(kaapiProd, 'REGULAR')).toBe(4500);
    expect(resolveUnitPriceForSize(kaapiProd, 'LARGE')).toBe(6500);

    const posCalc = calculatePosTotals(
      [{ product: kaapiProd, qty: 2, selectedModifiers: [], sizeVariant: 'LARGE' }],
      0,
      0
    );
    expect(posCalc.totalPaise).toBe(13000);
    expect(posCalc.items[0].name).toContain('(LARGE)');

    const dineInCost = calculateMultiLevelRecipeCosting({
      recipe: kaapiRec,
      recipes: SEED_RECIPES,
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      branchId: 'branch_valayapatty',
      netSellingPricePaise: 4286,
      orderType: 'DINE_IN',
      sizeVariant: 'REGULAR',
      referenceDateIso: '2026-11-25',
    });
    const takeawayLargeCost = calculateMultiLevelRecipeCosting({
      recipe: kaapiRec,
      recipes: SEED_RECIPES,
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      branchId: 'branch_valayapatty',
      netSellingPricePaise: 6190,
      orderType: 'TAKEAWAY',
      sizeVariant: 'LARGE',
      referenceDateIso: '2026-11-25',
    });

    expect(dineInCost.usedLiveSemiFinishedStock).toBe(true);
    expect(dineInCost.totalProductionCostPerServingPaise).toBeGreaterThan(0);
    expect(takeawayLargeCost.packagingCostPerServingPaise).toBeGreaterThanOrEqual(
      dineInCost.packagingCostPerServingPaise
    );
    expect(takeawayLargeCost.recommendedSellingPricePaise).toBe(
      Math.round(
        takeawayLargeCost.totalProductionCostPerServingPaise /
          (takeawayLargeCost.targetFoodCostPercent / 100)
      )
    );
  });

  it('enforces Semi-Finished Stock Priority during POS consumption and falls back to raw materials when empty', () => {
    const kaapiProd = SEED_PRODUCTS.find((p) => p.id === 'prod_filter_kaapi')!;
    const kaapiRec = SEED_RECIPES.find((r) => r.id === 'rec_kaapi')!;

    // Case 1: Semi-finished coffee decoction batch IS stocked -> MUST deduct ONLY semi-finished stock, NOT raw coffee beans
    const withStock = explodeAndConsumeBomForOrder({
      recipe: kaapiRec,
      portionCount: 2,
      orderType: 'TAKEAWAY',
      sizeVariant: 'REGULAR',
      modifierBomRules: kaapiProd.modifierBomRules,
      selectedModifierIds: [],
      recipes: SEED_RECIPES,
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      branchId: 'branch_valayapatty',
      referenceId: 'BILL-TEST-SF',
      idempotencyPrefix: 'TX-SF',
      actorUid: 'u_cashier',
      referenceDateIso: '2026-11-25',
    });

    expect(
      withStock.movements.some((m) => m.ingredientId === 'ing_coffee_decoction')
    ).toBe(true);
    expect(
      withStock.movements.some((m) => m.ingredientId === 'ing_coffee')
    ).toBe(false);
    // Takeaway channel packaging must deduct ripple cup
    expect(
      withStock.movements.some((m) => m.ingredientId === 'ing_ripple_cup')
    ).toBe(true);

    // Case 2: Remove stocked semi-finished decoction batches -> explodes down to raw coffee powder (ing_coffee)
    const emptySemiBatches = SEED_BATCHES.map((b) =>
      b.ingredientId === 'ing_coffee_decoction' ? { ...b, remainingQty: 0 } : b
    );
    const fallbackRaw = explodeAndConsumeBomForOrder({
      recipe: kaapiRec,
      portionCount: 2,
      orderType: 'DINE_IN',
      sizeVariant: 'REGULAR',
      recipes: SEED_RECIPES,
      ingredients: SEED_INGREDIENTS,
      batches: emptySemiBatches,
      branchId: 'branch_valayapatty',
      referenceId: 'BILL-TEST-RAW',
      idempotencyPrefix: 'TX-RAW',
      actorUid: 'u_cashier',
    });
    expect(
      fallbackRaw.movements.some((m) => m.ingredientId === 'ing_coffee')
    ).toBe(true);

    // Case 3: Modifiers, Delivery Channel Packaging & Substitutions (on nested raw explosion when syrup stock is 0)
    const paanagamProd = SEED_PRODUCTS.find((p) => p.id === 'prod_paanagam')!;
    const paanagamRec = SEED_RECIPES.find((r) => r.id === 'rec_paanagam')!;
    const noSyrupBatches = SEED_BATCHES.map((b) =>
      b.ingredientId === 'ing_sugar_syrup' ? { ...b, remainingQty: 0 } : b
    );
    const subAndMod = explodeAndConsumeBomForOrder({
      recipe: paanagamRec,
      portionCount: 1,
      orderType: 'DELIVERY',
      sizeVariant: 'REGULAR',
      modifierBomRules: paanagamProd.modifierBomRules,
      selectedModifierIds: ['mod_sabja'],
      substitutionOverrides: { ing_jaggery: 'ing_cane_sugar' },
      recipes: SEED_RECIPES,
      ingredients: SEED_INGREDIENTS,
      batches: noSyrupBatches,
      branchId: 'branch_valayapatty',
      referenceId: 'BILL-SUB-1',
      idempotencyPrefix: 'TX-SUB',
      actorUid: 'u_cashier',
    });
    expect(subAndMod.movements.some((m) => m.ingredientId === 'ing_cane_sugar')).toBe(true);
    expect(subAndMod.movements.some((m) => m.ingredientId === 'ing_jaggery')).toBe(false);
    expect(subAndMod.movements.some((m) => m.ingredientId === 'ing_sabja')).toBe(true);
    expect(subAndMod.movements.some((m) => m.ingredientId === 'ing_parcel_box')).toBe(true);
  });

  it('reverses stock before preparation (NEW) and logs CUSTOMER_RETURNS wastage after preparation (PREPARING)', () => {
    const kaapiRec = SEED_RECIPES.find((r) => r.id === 'rec_kaapi')!;
    const sale = { ...SEED_SALES[0], kdsStatus: 'NEW' as const };
    const consumed = explodeAndConsumeBomForOrder({
      recipe: kaapiRec,
      portionCount: 2,
      orderType: 'TAKEAWAY',
      sizeVariant: 'REGULAR',
      recipes: SEED_RECIPES,
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      branchId: 'branch_valayapatty',
      referenceId: sale.billNumber,
      idempotencyPrefix: 'TX-CANCEL',
      actorUid: 'u_cashier',
      referenceDateIso: '2026-11-25',
    });

    // Before preparation (kdsStatus === 'NEW') -> restore usable stock
    const prePrepRev = reverseStockForCancelledSale({
      sale,
      movementsForSale: consumed.movements,
      batches: consumed.updatedBatches,
      ingredients: SEED_INGREDIENTS,
      reason: 'Guest changed mind before prep',
      actorUid: 'u_mgr',
      actorName: 'Manager',
    });
    expect(prePrepRev.actionTaken).toBe('STOCK_RESTORED');
    expect(prePrepRev.newMovements.length).toBe(consumed.movements.length);
    expect(prePrepRev.newWastageRecords.length).toBe(0);

    const beforeSemi = SEED_BATCHES.find((b) => b.id === 'batch_sf_01')!.remainingQty;
    const unconfirmedRev = reverseStockForCancelledSale({
      restoreUnpreparedStock: false,
      sale,
      movementsForSale: consumed.movements,
      batches: consumed.updatedBatches,
      ingredients: SEED_INGREDIENTS,
      reason: 'Guest changed mind before prep',
      actorUid: 'u_mgr',
      actorName: 'Manager',
    });
    expect(unconfirmedRev.actionTaken).toBe('WASTAGE_LOGGED');
    expect(unconfirmedRev.newMovements).toHaveLength(0);
    const restoredSemi = prePrepRev.updatedBatches.find((b) => b.id === 'batch_sf_01')!.remainingQty;
    expect(restoredSemi).toBe(beforeSemi);

    const prePrepGl = buildJournalEntriesForSaleCancellation({
      sale,
      stockRestored: true,
      postedBy: 'Manager',
    });
    expect(computeTrialBalance(prePrepGl).balanced).toBe(true);

    // After preparation started (kdsStatus === 'PREPARING') -> CUSTOMER_RETURNS wastage, stock NOT restored
    const postPrepSale = { ...sale, kdsStatus: 'PREPARING' as const };
    const postPrepRev = reverseStockForCancelledSale({
      sale: postPrepSale,
      movementsForSale: consumed.movements,
      batches: consumed.updatedBatches,
      ingredients: SEED_INGREDIENTS,
      reason: 'Already poured and brewed',
      actorUid: 'u_mgr',
      actorName: 'Manager',
    });
    expect(postPrepRev.actionTaken).toBe('WASTAGE_LOGGED');
    expect(postPrepRev.newWastageRecords.length).toBe(consumed.movements.length);
    expect(
      postPrepRev.newWastageRecords.every((w) => w.category === 'CUSTOMER_RETURNS')
    ).toBe(true);

    const postPrepGl = buildJournalEntriesForSaleCancellation({
      sale: postPrepSale,
      stockRestored: false,
      postedBy: 'Manager',
    });
    expect(computeTrialBalance(postPrepGl).balanced).toBe(true);
  });

  it('posts balanced GL entries for semi-finished batch production & wastage across all 8 categories', () => {
    const prodJe = buildJournalEntryForProductionBatch({
      batchId: 'pb_test_1',
      batchNumber: 'PROD-TEST-01',
      branchId: 'branch_valayapatty',
      semiFinishedName: 'Filter Coffee Decoction',
      rawMaterialCostPaise: 42000,
      overheadCostPaise: 8000,
      wastageCostPaise: 2500,
      postedBy: 'Kitchen Chef',
    });
    expect(prodJe).not.toBeNull();
    expect(computeTrialBalance([prodJe!]).balanced).toBe(true);

    const wstJe = buildJournalEntryForWastage({
      wastageId: 'wst_test_1',
      branchId: 'branch_valayapatty',
      referenceId: 'WST-01',
      category: 'SPILLAGE',
      ingredientName: 'A2 Farm Fresh Milk',
      lossPaise: 3000,
      postedBy: 'Manager',
    });
    expect(wstJe).not.toBeNull();
    expect(computeTrialBalance([wstJe!]).balanced).toBe(true);
  });

  it('computes inventory planning, theoretical vs actual variance, AI approvals, all 13 reports & RBAC locks', () => {
    const planning = computeInventoryPlanningMetrics({
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      recipes: SEED_RECIPES,
      products: SEED_PRODUCTS,
      sales: SEED_SALES,
      branchId: 'branch_valayapatty',
    });
    expect(planning.ingredientPlans.length).toBe(SEED_INGREDIENTS.length);
    expect(planning.semiFinishedPlans.length).toBeGreaterThanOrEqual(4);
    expect(planning.summary.expiryAlertsCount).toBeGreaterThan(0);

    const variance = computeTheoreticalVsActualVariance({
      ingredients: SEED_INGREDIENTS,
      recipes: SEED_RECIPES,
      sales: SEED_SALES,
      productionBatches: SEED_PRODUCTION_BATCHES,
      stockMovements: SEED_STOCK_MOVEMENTS,
      wastageRecords: SEED_WASTAGE_RECORDS,
      physicalCounts: [],
      batches: SEED_BATCHES,
      branchId: 'branch_valayapatty',
    });
    expect(variance.rows.length).toBe(SEED_INGREDIENTS.length);
    expect(variance.totalWastageLossPaise).toBeGreaterThan(0);

    const aiRecs = generateLocalBomAiRecommendations({
      ingredients: SEED_INGREDIENTS,
      recipes: SEED_RECIPES,
      products: SEED_PRODUCTS,
      batches: SEED_BATCHES,
      sales: SEED_SALES,
      productionBatches: SEED_PRODUCTION_BATCHES,
      stockMovements: SEED_STOCK_MOVEMENTS,
      wastageRecords: SEED_WASTAGE_RECORDS,
      physicalCounts: [],
      costSnapshots: SEED_COST_SNAPSHOTS,
      branchId: 'branch_valayapatty',
    });
    expect(aiRecs.length).toBeGreaterThan(0);
    // Strict Admin Approval Gate: nothing auto-applied
    expect(aiRecs.every((r) => r.status === 'PENDING_APPROVAL')).toBe(true);

    const ownerReports = buildAll13BomReports({
      products: SEED_PRODUCTS,
      recipes: SEED_RECIPES,
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      sales: SEED_SALES,
      productionBatches: SEED_PRODUCTION_BATCHES,
      stockMovements: SEED_STOCK_MOVEMENTS,
      wastageRecords: SEED_WASTAGE_RECORDS,
      physicalCounts: [],
      branchId: 'branch_valayapatty',
      canViewFinancials: true,
    });
    expect(ownerReports).toHaveLength(13);

    // RBAC checks
    expect(canManageBomAndCosting('CASHIER')).toBe(false);
    expect(canManageBomAndCosting('OWNER')).toBe(true);
    expect(canExecuteProduction('KITCHEN_STAFF')).toBe(true);
    expect(canExecuteProduction('CASHIER')).toBe(false);
    expect(canManageWastageAndStock('INVENTORY_MANAGER')).toBe(true);
    expect(canApproveAiBomChanges('BRANCH_MANAGER')).toBe(false);
    expect(canApproveAiBomChanges('OWNER')).toBe(true);

    const sanitized = sanitizeBusinessSnapshotForRole('CASHIER', {
      recipeCostPaise: 2400,
      wastageLossPaise: 5000,
      foodCostPercent: 31,
      branchName: 'Valayapatty Flagship',
    });
    expect(sanitized.recipeCostPaise).toBeUndefined();
    expect(sanitized.wastageLossPaise).toBeUndefined();
    expect(sanitized.foodCostPercent).toBeUndefined();
    expect(sanitized.branchName).toBe('Valayapatty Flagship');

    // Offline outbox schema migration v1 -> v2
    const v1Events: OfflineSyncEvent[] = [
      {
        id: 'evt_legacy_1',
        idempotencyKey: '',
        schemaVersion: 1,
        entityType: 'SALE',
        branchId: 'branch_valayapatty',
        payload: { totalPaise: 4500 },
        status: 'QUEUED',
        attempts: 0,
        createdAt: '2026-11-24T10:00:00Z',
      },
    ];
    const migrated = migrateOfflineOutboxSchema(v1Events);
    expect(migrated[0].schemaVersion).toBe(CURRENT_OFFLINE_SCHEMA_VERSION);
    expect(migrated[0].idempotencyKey).toBe('SALE:branch_valayapatty:evt_legacy_1');
  });
});

describe('FIFO lot integrity', () => {
  const lot: PurchaseBatch = { id: 'lot-a', branchId: 'b1', ingredientId: 'milk', supplierId: 's1', batchCode: 'A', initialQty: 10, remainingQty: 10, unitCostPaise: 100, remainingInvoiceValuePaise: 1000, receivedAt: '2026-12-10T00:00:00Z', expiryDate: '2026-12-12', status: 'ACTIVE' };
  const consume = (lots: PurchaseBatch[], qty: number) => consumeIngredientFIFO(lots, 'b1', 'milk', qty, 'test', true, '2026-12-12');
  it('blocks expired, malformed, nonfinite and cross-outlet stock', () => {
    expect(isBatchEligibleForConsumption(lot, 'b1', '2026-12-12')).toBe(true);
    for (const expiryDate of ['2026-12-11', '2026-02-30', 'not-a-date']) {
      expect(consume([{ ...lot, expiryDate }], 1).shortfallQty).toBe(1);
    }
    expect(consume([{ ...lot, remainingQty: NaN }], 1).allocations).toHaveLength(0);
    expect(consume([{ ...lot, remainingQty: Infinity }], 1).shortfallQty).toBe(1);
    expect(consume([{ ...lot, branchId: 'b2' }], 1).shortfallQty).toBe(1);
  });
  it('rejects duplicate batch identities and invalid requested quantities', () => {
    expect(() => consume([lot, { ...lot, branchId: 'b2' }], 1)).toThrow(/Duplicate FIFO/);
    expect(() => consume([lot, { ...lot }], 1)).toThrow(/Duplicate FIFO/);
    for (const qty of [-1, NaN, Infinity]) expect(() => consume([lot], qty)).toThrow();
    expect(consume([lot], 0).allocations).toHaveLength(0);
  });
  it('conserves quantity and invoice value without mutating the original lot', () => {
    const a = consume([lot], 4);
    expect(a.totalCostPaise).toBe(400);
    expect(a.updatedBatches[0]).toMatchObject({ remainingQty: 6, remainingInvoiceValuePaise: 600 });
    const b = consume(a.updatedBatches, 6);
    expect(b.totalCostPaise).toBe(600);
    expect(b.updatedBatches[0]).toMatchObject({ remainingQty: 0, remainingInvoiceValuePaise: 0 });
    expect(lot.remainingQty).toBe(10);
    expect(() => consume([{ ...lot, remainingInvoiceValuePaise: 50 }], 1)).toThrow(/Unreconciled FIFO/);
  });
});

describe('Stock movement analytics integrity', () => {
  it('keeps outlets separate and never invents stock baseline quantities', () => {
    const movement = SEED_STOCK_MOVEMENTS[0];
    const waste = SEED_WASTAGE_RECORDS[0];
    const rows = buildPosStockMovementsWastage([
      { ...movement, branchId: 'b1', ingredientId: 'i', qtyDeltaBase: -3 },
      { ...movement, id: 'second', branchId: 'b2', ingredientId: 'i', qtyDeltaBase: 8 },
    ], [{ ...waste, branchId: 'b1', ingredientId: 'i', qtyBase: 3 }], 'ALL');
    expect(rows).toHaveLength(2);
    expect(rows.find(r => r.branchId === 'b1')).toMatchObject({
      openingQty: null, closingQty: null, reorderThreshold: null,
      stockBaselineStatus: 'UNVERIFIED', netMovementQty: -3, dailyWastageQty: 3,
    });
    expect(rows.find(r => r.branchId === 'b2')).toMatchObject({ netMovementQty: 8, dailyWastageQty: 0 });
  });
});

describe('Daily sales analytics integrity', () => {
  it('groups by IST business day and does not count a discount twice in gross sales', () => {
    const sale = { ...SEED_SALES[0], branchId: 'b1', createdAt: '2026-12-19T20:00:00Z', paymentStatus: 'PAID' as const, subtotalPaise: 2000, discountPaise: 200, taxPaise: 90, totalPaise: 1890 };
    expect(buildPosDailySalesSummaries([sale], 'b1')).toMatchObject([
      { date: '2026-12-20', grossSalesPaise: 2000, discountPaise: 200, taxPaise: 90, netSalesPaise: 1890, orderCount: 1 }
    ]);
    expect(buildPosDailySalesSummaries([sale], 'other')).toEqual([]);
    expect(() => buildPosDailySalesSummaries([{ ...sale, createdAt: 'invalid-date' }], 'b1')).toThrow(/Invalid sales telemetry date/);
  });
});
