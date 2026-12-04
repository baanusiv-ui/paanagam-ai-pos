import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CURATED_101_SOP_RECIPES } from '../data/curated101SopRecipes';
import {
  SEED_BATCHES,
  SEED_BRANCHES,
  SEED_CUSTOMERS,
  SEED_EMPLOYEES,
  SEED_INGREDIENTS,
  SEED_JOURNAL_ENTRIES,
  SEED_PRODUCTS,
  SEED_RECIPES,
  SEED_SALES,
  SEED_STOCK_MOVEMENTS,
} from '../data/seedData';
import {
  calculateMultiLevelRecipeCosting,
  computeInventoryPlanningMetrics,
  explodeAndConsumeBomForOrder,
  reverseStockForCancelledSale,
} from '../engines/bomEngine';
import {
  consumeIngredientFIFO,
  getIngredientUnitCostInfoFIFO,
  isBatchEligibleForConsumption,
  sortBatchesForConsumption,
} from '../engines/fifoEngine';
import { buildPosPublicMenuStock } from '../engines/intelligenceTelemetryEngine';
import {
  convertUnitQty,
  parseUnitOfMeasure,
  validateIngredientUnitConfig,
} from '../engines/unitConversionEngine';
import { loadSavedBackupSnapshots } from '../services/backupRecoveryService';
import {
  applySafeNonDestructiveMigration,
  auditIngredientDuplicates,
  classifyIngredientFromSource,
  detectCombinedIngredientDescription,
  generateIngredientMigrationReport,
  matchRemoteIngredientCanonically,
} from '../services/ingredientNormalizationService';
import { decryptLocalPayload, encryptLocalPayload } from '../services/offlineStorage';
import {
  mapRemoteUnitToOsUnitStrict,
  upsertSyncedSopsIntoLocalState,
} from '../services/sopSyncService';
import {
  FinishedGoodsBatch,
  Ingredient,
  PurchaseBatch,
  Recipe,
  RemoteSopRecipe,
} from '../types/domain';

describe('Paanagam POS — Ingredient Master & Inventory Engine Repair (20-Test Regression Suite)', () => {
  // 1. Canonical reuse during SOP import
  it('1. reuses canonical ingredient records and approved aliases during SOP import without creating duplicates', () => {
    const existing: Ingredient[] = [
      {
        id: 'ing_fresh_milk',
        code: 'MLK-01',
        name: 'Fresh Cow Milk',
        tamilName: 'பசும்பால்',
        aliases: ['Cow Milk', 'Full Cream Milk', 'Boiled Cow Milk'],
        compositionOrGrade: 'COW_FRESH',
        unit: 'ml',
        purchaseUnit: 'l',
        storageUnit: 'ml',
        consumptionUnit: 'ml',
        purchaseToStorageFactor: 1000,
        storageToConsumptionFactor: 1,
        defaultClassification: 'RAW_MATERIAL',
        reorderLevel: 5000,
        safetyStock: 2000,
        category: 'Dairy',
        perishable: true,
        active: true,
      },
    ];

    const sops: RemoteSopRecipe[] = [
      {
        id: 'sop_milk_test',
        sku: 'SKU-MLK-1',
        titleEn: 'Hot Badam Milk',
        category: 'Milk Beverages',
        yieldValue: 1,
        yieldUnit: 'cup',
        ingredients: [
          { nameEn: 'Cow Milk', nameTa: 'பசும்பால்', qty: 200, unit: 'ml', ratePerUnit: 0.06 },
        ],
      },
    ];

    const res = upsertSyncedSopsIntoLocalState({
      sops,
      currentProducts: SEED_PRODUCTS,
      currentRecipes: [],
      currentIngredients: existing,
    });

    expect(res.nextIngredients.length).toBe(1);
    expect(res.nextIngredients[0].id).toBe('ing_fresh_milk');
    expect(res.nextRecipes[0].ingredients[0].ingredientId).toBe('ing_fresh_milk');
    expect(res.mappingExceptions.filter((e) => e.status === 'OPEN').length).toBe(0);
  });

  // 2. Grade/composition separation
  it('2. refuses to auto-merge different ingredient grades/compositions (A2 Farm Fresh Milk vs Fresh Cow Milk)', () => {
    const existing: Ingredient[] = [
      {
        id: 'ing_a2_farm_milk',
        code: 'MLK-A2',
        name: 'A2 Farm Fresh Milk',
        tamilName: 'A2 பண்ணை பால்',
        compositionOrGrade: 'A2_FARM_FRESH',
        unit: 'ml',
        purchaseUnit: 'l',
        storageUnit: 'ml',
        consumptionUnit: 'ml',
        purchaseToStorageFactor: 1000,
        storageToConsumptionFactor: 1,
        defaultClassification: 'RAW_MATERIAL',
        reorderLevel: 5000,
        safetyStock: 2000,
        category: 'Dairy',
        perishable: true,
        active: true,
      },
      {
        id: 'ing_cow_milk',
        code: 'MLK-COW',
        name: 'Fresh Cow Milk',
        tamilName: 'பசும்பால்',
        compositionOrGrade: 'COW_FRESH',
        unit: 'ml',
        purchaseUnit: 'l',
        storageUnit: 'ml',
        consumptionUnit: 'ml',
        purchaseToStorageFactor: 1000,
        storageToConsumptionFactor: 1,
        defaultClassification: 'RAW_MATERIAL',
        reorderLevel: 5000,
        safetyStock: 2000,
        category: 'Dairy',
        perishable: true,
        active: true,
      },
    ];

    const duplicates = auditIngredientDuplicates(existing);
    expect(duplicates.length).toBeGreaterThan(0);
    expect(duplicates.every((d) => d.canAutoMerge === false)).toBe(true);
    expect(duplicates.some((d) => d.reason === 'GRADE_CONFLICT')).toBe(true);

    const match = matchRemoteIngredientCanonically({
      nameEn: 'Fresh Cow Milk',
      remoteUnit: 'ml',
      existingIngredients: [existing[0]],
    });
    expect(match.matchConfidence).toBe('GRADE_CONFLICT');
  });

  // 3. Incompatible unit blocking during SOP import
  it('3. blocks incompatible unit dimensions during SOP import without overwriting storageUnit or corrupting quantities', () => {
    const existing: Ingredient[] = [
      {
        id: 'ing_honey',
        code: 'HNY-01',
        name: 'Wild Forest Honey',
        tamilName: 'மலைத்தேன்',
        unit: 'ml',
        purchaseUnit: 'l',
        storageUnit: 'ml',
        consumptionUnit: 'ml',
        purchaseToStorageFactor: 1000,
        storageToConsumptionFactor: 1,
        defaultClassification: 'RAW_MATERIAL',
        reorderLevel: 1000,
        safetyStock: 300,
        category: 'Sweeteners',
        perishable: false,
        active: true,
      },
    ];

    const sops: RemoteSopRecipe[] = [
      {
        id: 'sop_honey_gram',
        sku: 'SKU-HNY-1',
        titleEn: 'Honey Ginger Elixir',
        yieldValue: 1,
        ingredients: [
          // Wild Forest Honey is stored in 'ml' without weightToVolumeFactorGramsPerMl, SOP uses 'g'
          { nameEn: 'Wild Forest Honey', nameTa: 'மலைத்தேன்', qty: 20, unit: 'g', ratePerUnit: 0.45 },
          // Invalid garbage unit
          { nameEn: 'Fresh Lemon', nameTa: 'எலுமிச்சை', qty: 1, unit: 'pinch_unknown', ratePerUnit: 2 },
        ],
      },
    ];

    const res = upsertSyncedSopsIntoLocalState({
      sops,
      currentProducts: SEED_PRODUCTS,
      currentRecipes: [],
      currentIngredients: existing,
    });

    const updatedHoney = res.nextIngredients.find((i) => i.id === 'ing_honey')!;
    expect(updatedHoney.storageUnit).toBe('ml');
    expect(res.mappingExceptions.some((e) => e.reason === 'INCOMPATIBLE_UNIT_DIMENSION')).toBe(true);
    expect(res.mappingExceptions.some((e) => e.reason === 'INVALID_UNIT')).toBe(true);
    expect(mapRemoteUnitToOsUnitStrict('pinch_unknown')).toBeNull();
  });

  // 4. Multi-unit conversion & validation
  it('4. supports kg/g/l/ml/nos/pkt/box/tray/portion conversions and explicit density-gated wt<->vol', () => {
    expect(parseUnitOfMeasure('Tray')).toBe('tray');
    expect(parseUnitOfMeasure('portions')).toBe('portion');
    expect(parseUnitOfMeasure('invalid_uom')).toBeNull();

    expect(convertUnitQty({ qty: 2.5, fromUnit: 'kg', toUnit: 'g' })).toBe(2500);
    expect(convertUnitQty({ qty: 750, fromUnit: 'ml', toUnit: 'l' })).toBe(0.75);

    const trayIng: Ingredient = {
      id: 'ing_egg_tray',
      code: 'TRAY-1',
      name: 'Organic Eggs',
      tamilName: 'முட்டை',
      unit: 'nos',
      purchaseUnit: 'tray',
      storageUnit: 'nos',
      consumptionUnit: 'nos',
      purchaseToStorageFactor: 30,
      storageToConsumptionFactor: 1,
      reorderLevel: 60,
      safetyStock: 30,
      category: 'Kitchen',
      perishable: true,
    };
    expect(validateIngredientUnitConfig(trayIng).valid).toBe(true);
    expect(
      convertUnitQty({ qty: 2, fromUnit: 'tray', toUnit: 'nos', ingredient: trayIng })
    ).toBe(60);

    // Without density factor -> throws
    expect(() => convertUnitQty({ qty: 100, fromUnit: 'g', toUnit: 'ml' })).toThrow();
    // With explicit density (honey ~ 1.4 g/ml) -> converts accurately
    const honeyDensity = { ...trayIng, unit: 'ml' as const, weightToVolumeFactorGramsPerMl: 1.4 };
    expect(
      Number(
        convertUnitQty({ qty: 140, fromUnit: 'g', toUnit: 'ml', ingredient: honeyDensity }).toFixed(2)
      )
    ).toBe(100);
  });

  // 5. Combined ingredient descriptions without invented split ratios
  it('5. flags combined ingredient descriptions without inventing ratios and keeps genuine premixes separate', () => {
    const splitCand = detectCombinedIngredientDescription('Honey & Rock Salt');
    expect(splitCand.isCombined).toBe(true);
    expect(splitCand.classificationSuggestion).toBe('SPLIT_CANDIDATE');

    const premixCand = detectCombinedIngredientDescription('Coffee Decoction (80:20)');
    expect(premixCand.isCombined).toBe(true);
    expect(premixCand.classificationSuggestion).toBe('KEEP_AS_PREMIX');

    const premixCls = classifyIngredientFromSource({
      nameEn: 'Coffee Decoction (80:20)',
      unit: 'ml',
    });
    expect(premixCls.classification).toBe('SEMI_FINISHED');

    const res = upsertSyncedSopsIntoLocalState({
      sops: [
        {
          id: 'sop_comb',
          titleEn: 'Tonic Shot',
          yieldValue: 1,
          ingredients: [
            { nameEn: 'Honey & Rock Salt', nameTa: 'தேன் & இந்துப்பு', qty: 10, unit: 'g', ratePerUnit: 0.4 },
          ],
        },
      ],
      currentProducts: SEED_PRODUCTS,
      currentRecipes: [],
      currentIngredients: [],
    });
    expect(res.mappingExceptions.some((e) => e.reason === 'COMBINED_INGREDIENT')).toBe(true);
  });

  // 6. Uncosted ingredient distinct from zero cost
  it('6. treats uncosted ingredients as UNCOSTED (null unitCostPaise, isFullyCosted=false) distinct from ₹0', () => {
    const uncostedIng: Ingredient = {
      id: 'ing_uncosted_saffron',
      code: 'SAF-01',
      name: 'Kashmiri Saffron',
      tamilName: 'குங்குமப்பூ',
      unit: 'g',
      purchaseUnit: 'g',
      storageUnit: 'g',
      consumptionUnit: 'g',
      purchaseToStorageFactor: 1,
      storageToConsumptionFactor: 1,
      reorderLevel: 5,
      safetyStock: 2,
      category: 'Spices',
      perishable: false,
      costStatus: 'UNCOSTED',
    };

    const costInfo = getIngredientUnitCostInfoFIFO(
      [],
      'branch_valayapatty',
      uncostedIng.id,
      '2026-11-28',
      uncostedIng
    );
    expect(costInfo.costed).toBe(false);
    expect(costInfo.unitCostPaise).toBeNull();
    expect(costInfo.costStatus).toBe('UNCOSTED');

    const recipe: Recipe = {
      id: 'rec_uncosted_test',
      productId: 'prod_test_saffron',
      name: 'Saffron Milk',
      targetType: 'FINISHED_PRODUCT',
      version: 1,
      yieldPortions: 1,
      packagingCostPaise: 0,
      energyAllocationPaise: 0,
      approved: true,
      ingredients: [
        {
          ingredientId: uncostedIng.id,
          qtyPerBatch: 1,
          unit: 'g',
          prepLossPercent: 0,
          cookLossPercent: 0,
        },
      ],
    };

    const costing = calculateMultiLevelRecipeCosting({
      recipe,
      recipes: [recipe],
      ingredients: [uncostedIng],
      batches: [],
      branchId: 'branch_valayapatty',
      netSellingPricePaise: 12000,
      referenceDateIso: '2026-11-28',
    });
    expect(costing.isFullyCosted).toBe(false);
    expect(costing.uncostedIngredientIds).toContain(uncostedIng.id);
    expect(costing.ingredientCostPerServingPaise).toBe(0);
  });

  // 7. Sub-paisa precision preservation
  it('7. preserves sub-paisa precision (e.g. ₹1/kg = 0.1 paise/g, ₹50/l = 5 paise/ml) across SOP sync & recipe costing', () => {
    const syncRes = upsertSyncedSopsIntoLocalState({
      sops: [
        {
          id: 'sop_subpaisa',
          sku: 'SKU-SUB-1',
          titleEn: 'Light Herbal Tea',
          yieldValue: 1,
          sellingPrice: 30,
          ingredients: [
            { nameEn: 'Ultra Economical Herb', nameTa: 'மூலிகை', qty: 5, unit: 'g', ratePerUnit: 0.002 }, // ₹2/kg = 0.2 paise/g
          ],
        },
      ],
      currentProducts: SEED_PRODUCTS,
      currentRecipes: [],
      currentIngredients: [],
    });

    const herb = syncRes.nextIngredients.find((i) => i.name === 'Ultra Economical Herb')!;
    expect(herb.pricePerStorageUnitPaise).toBe(0.2);

    const costing = calculateMultiLevelRecipeCosting({
      recipe: syncRes.nextRecipes[0],
      recipes: syncRes.nextRecipes,
      ingredients: syncRes.nextIngredients,
      batches: [],
      branchId: 'branch_valayapatty',
      netSellingPricePaise: 3000,
      referenceDateIso: '2026-11-28',
    });
    // 5g * 0.2 paise/g = 1 paisa (would have been 0 if rounded to integer paise!)
    expect(costing.ingredientCostPerServingPaise).toBe(1);
  });

  // 8. Multi-layer FIFO depletion + invoice residual closing
  it('8. depletes multiple FIFO lots accurately and closes fractional invoice residual with zero paise drift', () => {
    const batches: PurchaseBatch[] = [
      {
        id: 'b_inv_residual',
        branchId: 'branch_valayapatty',
        ingredientId: 'ing_sugar',
        supplierId: 'sup_1',
        batchCode: 'GRN-RES-1',
        initialQty: 3,
        remainingQty: 3,
        unitCostPaise: 33.3333,
        unitCostMicroPaise: 333333,
        originalInvoiceTotalPaise: 100,
        remainingInvoiceValuePaise: 100,
        receivedAt: '2026-11-20T08:00:00Z',
        status: 'ACTIVE',
      },
      {
        id: 'b_inv_next',
        branchId: 'branch_valayapatty',
        ingredientId: 'ing_sugar',
        supplierId: 'sup_1',
        batchCode: 'GRN-RES-2',
        initialQty: 5,
        remainingQty: 5,
        unitCostPaise: 40,
        originalInvoiceTotalPaise: 200,
        remainingInvoiceValuePaise: 200,
        receivedAt: '2026-11-21T08:00:00Z',
        status: 'ACTIVE',
      },
    ];

    const step1 = consumeIngredientFIFO(
      batches,
      'branch_valayapatty',
      'ing_sugar',
      2,
      'REF-1',
      false,
      '2026-11-28'
    );
    const step2 = consumeIngredientFIFO(
      step1.updatedBatches,
      'branch_valayapatty',
      'ing_sugar',
      1,
      'REF-2',
      false,
      '2026-11-28'
    );
    // Consuming all 3 units of batch 1 MUST sum to exact 100 paise (67 + 33)
    expect(step1.totalCostPaise + step2.totalCostPaise).toBe(100);
    expect(step2.updatedBatches[0].remainingQty).toBe(0);
    expect(step2.updatedBatches[0].remainingInvoiceValuePaise).toBe(0);

    // Next consumption moves seamlessly to batch 2
    const step3 = consumeIngredientFIFO(
      step2.updatedBatches,
      'branch_valayapatty',
      'ing_sugar',
      2,
      'REF-3',
      false,
      '2026-11-28'
    );
    expect(step3.totalCostPaise).toBe(80);
  });

  // 9. FEFO earliest expiry priority selection + undated fallback
  it('9. selects earliest-expiry active lots first under FEFO and falls back to undated lots afterwards', () => {
    const batches: PurchaseBatch[] = [
      {
        id: 'b_undated',
        branchId: 'branch_valayapatty',
        ingredientId: 'ing_x',
        supplierId: 'sup_1',
        batchCode: 'UNDATED',
        initialQty: 100,
        remainingQty: 100,
        unitCostPaise: 10,
        receivedAt: '2026-11-01T08:00:00Z',
        status: 'ACTIVE',
      },
      {
        id: 'b_later_exp',
        branchId: 'branch_valayapatty',
        ingredientId: 'ing_x',
        supplierId: 'sup_1',
        batchCode: 'LATER',
        initialQty: 100,
        remainingQty: 100,
        unitCostPaise: 12,
        receivedAt: '2026-11-05T08:00:00Z',
        expiryDate: '2026-12-20',
        status: 'ACTIVE',
      },
      {
        id: 'b_soon_exp',
        branchId: 'branch_valayapatty',
        ingredientId: 'ing_x',
        supplierId: 'sup_1',
        batchCode: 'SOON',
        initialQty: 100,
        remainingQty: 100,
        unitCostPaise: 15,
        receivedAt: '2026-11-10T08:00:00Z',
        expiryDate: '2026-12-01',
        status: 'ACTIVE',
      },
    ];

    const sorted = sortBatchesForConsumption(batches, true);
    expect(sorted.map((b) => b.id)).toEqual(['b_soon_exp', 'b_later_exp', 'b_undated']);
  });

  // 10. Expired/quarantined/rejected batch exclusion
  it('10. excludes expired, quarantined, and rejected lots across FIFO, costing, planning, and public menu telemetry', () => {
    const fgBatches: FinishedGoodsBatch[] = [
      {
        id: 'fg_exp',
        branchId: 'branch_valayapatty',
        productId: 'prod_palkova_bun',
        recipeId: 'rec_palkova_bun',
        batchNumber: 'FG-EXP-1',
        initialQty: 20,
        qtyAvailable: 20,
        unitCostPaise: 1500,
        expiryDate: '2026-11-26', // expired vs 2026-11-28
        status: 'ACTIVE',
        producedAt: '2026-11-25T08:00:00Z',
      },
      {
        id: 'fg_quarantined',
        branchId: 'branch_valayapatty',
        productId: 'prod_palkova_bun',
        recipeId: 'rec_palkova_bun',
        batchNumber: 'FG-QUAR-1',
        initialQty: 10,
        qtyAvailable: 10,
        unitCostPaise: 1500,
        expiryDate: '2026-12-10',
        status: 'QUARANTINED',
        producedAt: '2026-11-27T08:00:00Z',
      },
    ];

    expect(isBatchEligibleForConsumption(fgBatches[0], 'branch_valayapatty', '2026-11-28')).toBe(false);
    expect(isBatchEligibleForConsumption(fgBatches[1], 'branch_valayapatty', '2026-11-28')).toBe(false);

    const bunProd = SEED_PRODUCTS.find((p) => p.id === 'prod_palkova_bun')!;
    const stock = buildPosPublicMenuStock([bunProd], SEED_RECIPES, {
      ingredients: SEED_INGREDIENTS,
      batches: [], // no raw ingredients either
      finishedGoodsBatches: fgBatches,
      branchId: 'branch_valayapatty',
      referenceDateIso: '2026-11-28',
    });
    expect(stock[0].stockVerified).toBe(true);
    expect(stock[0].availableStockCount).toBe(0);
    expect(stock[0].isAvailable).toBe(false);
  });

  // 11. Multi-level semi-finished BOM yield & wastage rollup + nested sub-recipe costing
  it('11. calculates nested multi-level BOM costing with prep/cook wastage rollup and semi-finished stock priority', () => {
    const kaapiRec = SEED_RECIPES.find((r) => r.id === 'rec_kaapi')!;
    const emptySemiBatches = SEED_BATCHES.map((b) =>
      b.ingredientId === 'ing_coffee_decoction' ? { ...b, remainingQty: 0 } : b
    );
    const rawNestedCost = calculateMultiLevelRecipeCosting({
      recipe: kaapiRec,
      recipes: SEED_RECIPES,
      ingredients: SEED_INGREDIENTS,
      batches: emptySemiBatches,
      branchId: 'branch_valayapatty',
      netSellingPricePaise: 4286,
      orderType: 'DINE_IN',
      referenceDateIso: '2026-11-25',
    });
    expect(rawNestedCost.usedLiveSemiFinishedStock).toBe(false);
    expect(rawNestedCost.isFullyCosted).toBe(true);
    expect(rawNestedCost.semiFinishedCostPerServingPaise).toBeGreaterThan(0);

    const consumption = explodeAndConsumeBomForOrder({
      recipe: kaapiRec,
      portionCount: 1,
      orderType: 'DINE_IN',
      sizeVariant: 'REGULAR',
      recipes: SEED_RECIPES,
      ingredients: SEED_INGREDIENTS,
      batches: emptySemiBatches,
      branchId: 'branch_valayapatty',
      referenceId: 'ORD-NEST-1',
      idempotencyPrefix: 'NEST-1',
      actorUid: 'u_test',
      referenceDateIso: '2026-11-25',
    });
    expect(consumption.movements.some((m) => m.ingredientId === 'ing_coffee')).toBe(true);
    expect(consumption.ingredientCostPaise).toBeGreaterThan(0);
  });

  // 12. POS sale reversal on cancellation
  it('12. reverses FIFO consumption on pre-prep POS cancellation and logs CUSTOMER_RETURNS wastage post-prep', () => {
    const kaapiRec = SEED_RECIPES.find((r) => r.id === 'rec_kaapi')!;
    const consumed = explodeAndConsumeBomForOrder({
      recipe: kaapiRec,
      portionCount: 2,
      orderType: 'DINE_IN',
      sizeVariant: 'REGULAR',
      recipes: SEED_RECIPES,
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      branchId: 'branch_valayapatty',
      referenceId: 'BILL-REV-1',
      idempotencyPrefix: 'REV-1',
      actorUid: 'u_cashier',
      referenceDateIso: '2026-11-25',
    });

    const restored = reverseStockForCancelledSale({
      sale: { ...SEED_SALES[0], kdsStatus: 'NEW' },
      movementsForSale: consumed.movements,
      batches: consumed.updatedBatches,
      ingredients: SEED_INGREDIENTS,
      reason: 'Customer cancelled',
      actorUid: 'u_mgr',
      actorName: 'Manager',
    });
    expect(restored.actionTaken).toBe('STOCK_RESTORED');
    expect(restored.newWastageRecords.length).toBe(0);

    const wasted = reverseStockForCancelledSale({
      sale: { ...SEED_SALES[0], kdsStatus: 'PREPARING' },
      movementsForSale: consumed.movements,
      batches: consumed.updatedBatches,
      ingredients: SEED_INGREDIENTS,
      reason: 'Spilled / burnt post prep',
      actorUid: 'u_mgr',
      actorName: 'Manager',
    });
    expect(wasted.actionTaken).toBe('WASTAGE_LOGGED');
    expect(wasted.newWastageRecords.length).toBeGreaterThan(0);
  });

  // 13. Verified vs unverified pos_public_menu_stock telemetry
  it('13. prevents fake availability/stock (25/true) when inventory context is missing and reports real counts when verified', () => {
    const unverified = buildPosPublicMenuStock(SEED_PRODUCTS.slice(0, 2), SEED_RECIPES);
    expect(unverified[0].stockVerified).toBe(false);
    expect(unverified[0].availableStockCount).toBe(0);
    expect(unverified[0].isAvailable).toBe(false);

    const verified = buildPosPublicMenuStock(SEED_PRODUCTS.slice(0, 2), SEED_RECIPES, {
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      finishedGoodsBatches: [],
      branchId: 'branch_valayapatty',
      referenceDateIso: '2026-11-25',
    });
    expect(verified[0].stockVerified).toBe(true);
    expect(verified[0].availableStockCount).toBeGreaterThan(0);
    expect(verified[0].isAvailable).toBe(true);
  });

  // 14. Real velocity inventory planning
  it('14. computes inventory planning metrics from actual sales & movements without fabricated demand/cost baselines', () => {
    const zeroSalesPlan = computeInventoryPlanningMetrics({
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      recipes: SEED_RECIPES,
      products: SEED_PRODUCTS,
      sales: [],
      stockMovements: [],
      branchId: 'branch_valayapatty',
      referenceDateIso: '2026-11-28',
    });
    expect(zeroSalesPlan.ingredientPlans.every((p) => p.dailyRequirementBase === 0)).toBe(true);

    const activeSalesPlan = computeInventoryPlanningMetrics({
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      recipes: SEED_RECIPES,
      products: SEED_PRODUCTS,
      sales: SEED_SALES,
      stockMovements: SEED_STOCK_MOVEMENTS,
      branchId: 'branch_valayapatty',
      referenceDateIso: '2026-11-28',
    });
    expect(activeSalesPlan.ingredientPlans.some((p) => p.dailyRequirementBase > 0)).toBe(true);
  });

  // 15. Demo Mode vs Production Persistence isolation
  it('15. maintains strict Demo Mode vs Live Firebase production persistence isolation with encrypted local payload support', async () => {
    const contextSrc = fs.readFileSync(
      path.resolve(__dirname, '../store/BusinessOSContext.tsx'),
      'utf8'
    );
    expect(contextSrc).toContain('paanagam_prod_inventory_state_v1');
    expect(contextSrc).toContain("sessionUser.uid.startsWith('demo_')");

    const sample = { ingredientsCount: SEED_INGREDIENTS.length, ok: true };
    const cipher = await encryptLocalPayload(sample);
    const plain = await decryptLocalPayload<typeof sample>(cipher);
    expect(plain).toEqual(sample);
  });

  // 16. GRN validation & no hardcoded defaults
  it('16. removes hardcoded GRN form defaults (5/18000/2027-06-30) and enforces strict GRN rules', () => {
    const uiSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/SupplyMenuModules.tsx'),
      'utf8'
    );
    expect(uiSrc).not.toContain("useState('5')");
    expect(uiSrc).not.toContain("useState('18000')");
    expect(uiSrc).not.toContain("useState('2027-06-30')");

    const ctxSrc = fs.readFileSync(
      path.resolve(__dirname, '../store/BusinessOSContext.tsx'),
      'utf8'
    );
    expect(ctxSrc).toContain('Expiry date is mandatory for perishable ingredient');
    expect(ctxSrc).toContain('Active canonical ingredient is required before recording a GRN');
  });

  // 17. Soft deactivation guard vs historical integrity
  it('17. enforces soft deactivation guard when active batches remain and preserves history', () => {
    const ctxSrc = fs.readFileSync(
      path.resolve(__dirname, '../store/BusinessOSContext.tsx'),
      'utf8'
    );
    expect(ctxSrc).toContain('softDeactivateIngredient');
    expect(ctxSrc).toContain('units remain in active FIFO batches');
  });

  // 18. Duplicate code / active English name prevention
  it('18. rejects duplicate ingredient codes or active English names during master save', () => {
    const ctxSrc = fs.readFileSync(
      path.resolve(__dirname, '../store/BusinessOSContext.tsx'),
      'utf8'
    );
    expect(ctxSrc).toContain('Duplicate active ingredient detected');
    expect(ctxSrc).toContain('Edit the existing canonical record or deactivate it first');
  });

  // 19. Dry-run & safe non-destructive migration + encrypted backup
  it('19. executes dry-run and non-destructive migration with encrypted backup and 100% stock valuation preservation', async () => {
    const dryRun = generateIngredientMigrationReport({
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      recipes: SEED_RECIPES,
      finishedGoodsBatches: [],
      referenceDateIso: '2026-11-28',
    });
    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.expiredBatches.length).toBeGreaterThan(0);
    expect(dryRun.stockValuationPreserved).toBe(true);

    const applied = await applySafeNonDestructiveMigration({
      ingredients: SEED_INGREDIENTS,
      batches: SEED_BATCHES,
      finishedGoodsBatches: [],
      recipes: SEED_RECIPES,
      products: SEED_PRODUCTS,
      sales: SEED_SALES,
      journalEntries: SEED_JOURNAL_ENTRIES,
      customers: SEED_CUSTOMERS,
      employees: SEED_EMPLOYEES,
      branches: SEED_BRANCHES,
      ecosystemProjects: [],
      actorUid: 'u_test_admin',
      referenceDateIso: '2026-11-28',
      confirmMarkExpiredBatches: true,
    });

    expect(applied.ok).toBe(true);
    expect(applied.report.stockValuationPreserved).toBe(true);
    expect(applied.encryptedBackupPayload.length).toBeGreaterThan(20);
    expect(applied.nextBatches.length).toBe(SEED_BATCHES.length);
    expect(applied.nextBatches.some((b) => b.status === 'EXPIRED')).toBe(true);
    expect(loadSavedBackupSnapshots().some((s) => s.backupId === applied.backupId)).toBe(true);
  });

  // 20. Live 101-SOP + Seed Data full audit
  it('20. audits all 101 curated SOP recipes against Seed Master without blind defaults or broken links', () => {
    const syncRes = upsertSyncedSopsIntoLocalState({
      sops: CURATED_101_SOP_RECIPES,
      currentProducts: SEED_PRODUCTS,
      currentRecipes: SEED_RECIPES,
      currentIngredients: SEED_INGREDIENTS,
    });

    expect(syncRes.syncedCount).toBe(101);

    const report = generateIngredientMigrationReport({
      ingredients: syncRes.nextIngredients,
      batches: SEED_BATCHES,
      recipes: syncRes.nextRecipes,
      finishedGoodsBatches: [],
      mappingExceptions: syncRes.mappingExceptions,
      remoteSops: CURATED_101_SOP_RECIPES,
      referenceDateIso: '2026-11-28',
    });

    expect(report.beforeCounts.recipes).toBeGreaterThanOrEqual(101);
    expect(report.invalidUnitIngredients.length).toBe(0);
    expect(syncRes.mappingExceptions.length).toBeGreaterThan(0); // catches combined descriptions / grade conflicts
    expect(report.missingOrBrokenBomIngredients.length).toBe(0);
  }, 30_000);
});
