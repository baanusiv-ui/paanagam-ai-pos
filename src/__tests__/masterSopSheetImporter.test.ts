import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  analyzeMasterSopSheetLocally,
  applyMasterSopSheetUpdates,
  buildAiPayloadForServer,
  parseMasterSopCsv,
} from '../services/masterSopSheetImporter';
import { SEED_INGREDIENTS, SEED_PRODUCTS, SEED_RECIPES } from '../data/seedData';

const MASTER_CSV_PATH = path.resolve(process.cwd(), 'public/assets/aistudio/Paanagam_Sop_8ab05781');

describe('Master SOP Sheet Importer & AI Rules Engine', () => {
  const csvText = fs.readFileSync(MASTER_CSV_PATH, 'utf8');
  const parsed = parseMasterSopCsv(csvText);

  it('parses the attached Paanagam Master SOP CSV completely and excludes Reference docs', () => {
    expect(parsed.totalRows).toBeGreaterThan(550);
    expect(parsed.ingredientMasterRows.length).toBeGreaterThanOrEqual(115);
    expect(parsed.referenceRows.length).toBeGreaterThan(100);

    // Reference rows like OTH-*, RM-*, SRC-*, FLD-*, DSI-* must never enter recipes or ingredients
    const leakedRef = parsed.recipeRows.find((r) =>
      /^(OTH|ISL|RM|CST|SRC|FLD|DSI|PDF|DOC-EXT)-/i.test(r.sopId)
    );
    expect(leakedRef).toBeUndefined();
  });

  it('deduplicates spelling typos and detects combined ingredients cleanly', () => {
    expect(parsed.deduplicatedIngredients.length).toBeLessThan(parsed.ingredientMasterRows.length);

    const names = parsed.deduplicatedIngredients.map((i) => i.canonicalNameEn);
    expect(names).toContain('Butterscotch Ice Cream');
    expect(names).toContain('Paneer');
    expect(names).toContain('Ice Cubes');
    expect(names).toContain('Strawberry Syrup');
    expect(names).toContain('Blue Curacao Syrup');
    expect(names).toContain('Boiled Tapioca Pearls');

    const capsicumCabbage = parsed.combinedIngredientsDetected.find((c) =>
      c.rawName.toUpperCase().includes('CAPSICUM')
    );
    expect(capsicumCabbage).toBeDefined();
    expect(capsicumCabbage?.segregatedInto).toEqual(['Capsicum', 'Cabbage']);

    const gas = parsed.deduplicatedIngredients.find(
      (i) => i.canonicalNameEn === 'LPG Cooking Gas Allocation'
    );
    const ice = parsed.deduplicatedIngredients.find((i) => i.canonicalNameEn === 'Ice Cubes');
    expect(gas?.classification).toBe('CONSUMABLE');
    expect(ice?.classification).toBe('CONSUMABLE');
  });

  it('produces deterministic AI audit insights including rate anomalies and food-cost pricing', () => {
    const payload = buildAiPayloadForServer(parsed);
    expect(payload.totalRows).toBe(parsed.totalRows);
    expect(payload.rateAnomalies.length).toBeGreaterThan(0);

    const report = analyzeMasterSopSheetLocally(
      parsed,
      SEED_INGREDIENTS,
      SEED_PRODUCTS,
      SEED_RECIPES
    );
    expect(report.mode).toBe('LOCAL');
    expect(report.segregationActions.length).toBeGreaterThan(0);

    const decotionFix = report.rateAnomalies.find((a) =>
      a.ingredientName.toLowerCase().includes('decoction')
    );
    expect(decotionFix).toBeDefined();
    expect(decotionFix?.recommendedRateInr).toBe(140);

    const eggFix = report.rateAnomalies.find((a) => a.ingredientName.toLowerCase() === 'egg');
    expect(eggFix).toBeDefined();
    expect(eggFix?.recommendedRateInr).toBe(7);

    expect(report.menuPricingSuggestions.length).toBeGreaterThan(10);
  });

  it('applies semi-finished sub-BOMs, segregated burgers, explicit bakery prices, and opening FIFO stock', () => {
    const report = analyzeMasterSopSheetLocally(
      parsed,
      SEED_INGREDIENTS,
      SEED_PRODUCTS,
      SEED_RECIPES
    );

    const applied = applyMasterSopSheetUpdates({
      parsed,
      aiReport: report,
      currentIngredients: SEED_INGREDIENTS,
      currentRecipes: SEED_RECIPES,
      currentProducts: SEED_PRODUCTS,
      currentBatches: [],
      currentExceptions: [],
      branchId: 'branch_valayapatty',
      options: {
        segregateCombinedIngredients: true,
        applyAiRateFixes: true,
        applyAiMenuPricing: true,
        preserveExistingMenuPrices: false,
        initializeOpeningStockForZeroStock: true,
        includeDraftsAndReviewRecipes: true,
        includeDraftsInMenu: false,
        targetFoodCostPercent: 35,
      },
    });

    expect(applied.summary.ingredientsCreated).toBeGreaterThan(50);
    expect(applied.summary.semiFinishedCreatedOrUpdated).toBeGreaterThanOrEqual(10);
    expect(applied.summary.recipesCreated).toBeGreaterThan(100);
    expect(applied.summary.menuProductsCreated).toBeGreaterThan(50);
    expect(applied.summary.openingBatchesCreated).toBeGreaterThan(50);

    // Combined CAPSICUM & CABBAGE must be segregated into Capsicum & Cabbage
    const activeCombined = applied.nextIngredients.find(
      (i) => i.active !== false && /capsicum\s*&\s*cabbage/i.test(i.name)
    );
    expect(activeCombined).toBeUndefined();
    const capsicumIng = applied.nextIngredients.find((i) => i.name === 'Capsicum');
    const cabbageIng = applied.nextIngredients.find((i) => i.name === 'Cabbage');
    expect(capsicumIng).toBeDefined();
    expect(cabbageIng).toBeDefined();

    // Semi-finished sub-BOM link check (e.g., Mango Ice Chai uses Sugar Syrup Base)
    const sugarSyrupRecipe = applied.nextRecipes.find(
      (r) => r.targetType === 'SEMI_FINISHED' && r.name?.toLowerCase().includes('sugar syrup')
    );
    expect(sugarSyrupRecipe).toBeDefined();

    // Explicit price extraction check: Jam Bun (₹25)
    const jamBun = applied.nextProducts.find((p) => p.name.toLowerCase().includes('jam bun'));
    expect(jamBun).toBeDefined();
    expect(jamBun?.pricePaise).toBe(2500);

    // Multi-named drinks & Reg/Lrg variants
    const blackTea = applied.nextProducts.find((p) => p.name.toLowerCase().includes('black tea'));
    const lemonTea = applied.nextProducts.find((p) => p.name.toLowerCase().includes('lemon tea'));
    expect(blackTea).toBeDefined();
    expect(lemonTea).toBeDefined();

    // All initialized FIFO batches must be valid non-negative active batches
    for (const b of applied.nextBatches) {
      expect(b.branchId).toBe('branch_valayapatty');
      expect(b.status).toBe('ACTIVE');
      expect(b.initialQty).toBeGreaterThan(0);
      expect(b.remainingQty).toBe(b.initialQty);
      expect(b.unitCostPaise).toBeGreaterThanOrEqual(0);
    }
  });
});
