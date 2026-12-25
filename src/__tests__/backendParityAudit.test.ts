import { describe, expect, it } from 'vitest';
import { enrichFinanceRows, signedAmountPaise, summarize, type FinanceRow } from '../services/ownerFinanceModel';
import { buildRecipeCostingSnapshot, recipeCostingReview } from '../../supabase-runtime/recipe-costing.mjs';
import { isPreviewReadOnlyAllowed } from '../../supabase-runtime/cors.mjs';
import { permitsCommand } from '../services/expressCandidate';
import { changeMenuDisplay, displayedProducts, readMenuDisplay } from '../services/menuDisplay';
import { outletPrices, recoveredDigest, type Book } from '../services/openingBook';
import { fiveRecoveryPrices } from '../services/productCatalogue';
import type { Ingredient, Product, PurchaseBatch, Recipe } from '../types/domain';

const baseIngredient: Ingredient = {
  id: 'ing_milk',
  code: 'MILK',
  name: 'Milk',
  tamilName: 'பால்',
  unit: 'ml',
  defaultClassification: 'PRIMARY',
  purchaseUnit: 'l',
  storageUnit: 'ml',
  consumptionUnit: 'ml',
  purchaseToStorageFactor: 1000,
  storageToConsumptionFactor: 1,
  minStock: 100,
  reorderLevel: 200,
  safetyStock: 50,
  category: 'Dairy',
  perishable: true,
};

const baseBatch: PurchaseBatch = {
  id: 'lot_1',
  branchId: 'branch_valayapatty',
  ingredientId: 'ing_milk',
  supplierId: 'sup_1',
  batchCode: 'M1',
  initialQty: 1000,
  remainingQty: 1000,
  unitCostPaise: 6, // 100ml = 600p (₹6)
  receivedAt: '2026-12-01T00:00:00Z',
  expiryDate: '2027-12-31',
  sourceType: 'PURCHASE',
};

const makeProduct = (id: string, name: string, pricePaise: number, recipeId?: string): Product => ({
  id,
  name,
  sku: id,
  barcode: '',
  category: 'Hot Beverages',
  tamilName: '',
  pricePaise,
  available: true,
  recipeId,
  description: '',
  department: 'BEVERAGE',
  taxInclusive: false,
  taxRatePercent: 0,
  modifiers: [],
  allergens: [],
  isVeg: true,
  packagingCostPaise: 0,
});

describe('PR #134 final review corrections', () => {
  it('verifies finance reversal signs against supabase-runtime/finance.sql row semantics (both OUT and IN)', () => {
    const outEntry: FinanceRow = {
      id: '11111111-1111-4111-8111-111111111111',
      seq: 1,
      kind: 'ENTRY',
      entryType: 'DAILY',
      category: 'WATER',
      direction: 'OUT',
      amountPaise: 50000,
      paymentMethod: 'CASH',
      occurredOn: '2026-12-25',
      payee: 'Water Supplier',
      supplierPhone: '',
      supplierGstin: '',
      invoiceRef: 'INV-1',
      description: 'Drinking water',
      reversesId: null,
      reason: '',
      attachmentName: '',
      createdBy: 'owner',
      createdAt: '2026-12-25T05:00:00Z',
    };
    // finance.sql line 184 copies v_orig.direction and v_orig.amount_paise into the REVERSAL row.
    const outReversal: FinanceRow = {
      ...outEntry,
      id: '22222222-2222-4222-8222-222222222222',
      seq: 2,
      kind: 'REVERSAL',
      reversesId: outEntry.id,
      reason: 'Recorded in error',
    };
    const inEntry: FinanceRow = {
      ...outEntry,
      id: '33333333-3333-4333-8333-333333333333',
      seq: 3,
      entryType: 'OWNER_CAPITAL',
      category: 'OWNER_CAPITAL',
      direction: 'IN',
      amountPaise: 100000,
    };
    const inReversal: FinanceRow = {
      ...inEntry,
      id: '44444444-4444-4444-8444-444444444444',
      seq: 4,
      kind: 'REVERSAL',
      reversesId: inEntry.id,
      reason: 'Duplicate capital entry',
    };

    expect(signedAmountPaise(outEntry)).toBe(-50000);
    expect(signedAmountPaise(outReversal)).toBe(50000);
    expect(signedAmountPaise(inEntry)).toBe(100000);
    expect(signedAmountPaise(inReversal)).toBe(-100000);

    const enriched = enrichFinanceRows([outEntry, outReversal, inEntry, inReversal]);
    expect(enriched.map(r => r.status)).toEqual(['REVERSED', 'REVERSAL', 'REVERSED', 'REVERSAL']);
    expect(enriched.reduce((sum, r) => sum + r.signedAmountPaise, 0)).toBe(0);
    expect(summarize([outEntry, outReversal, inEntry, inReversal])).toMatchObject({
      investedPaise: 0,
      spentPaise: 0,
      availablePaise: 0,
    });
  });

  it('verifies actual Ginger Tea ₹17 (outletPrices) and Filter Coffee ₹20 (fiveRecoveryPrices) rules and BOM linkage', () => {
    const recoveredBook: Book = {
      tab: 'HOT_BEVERAGES',
      gid: '499518696',
      organization: 'paanagam',
      outlet: 'branch_valayapatty',
      gst: '0',
      openingInventoryPaise: 0,
      openingBalancePaise: 0,
      sugarNote: '',
      version: 21,
      digest: recoveredDigest,
      updatedBy: 'owner',
      updatedAt: '2026-12-22T00:00:00Z',
      recipes: [
        { id: 'hot_ginger', name: 'Ginger Tea', category: 'Hot Beverages', lines: [], tracking: 'FIFO', pricePaise: 2000 },
      ],
    };
    expect(outletPrices(recoveredBook)?.recipes[0].pricePaise).toBe(1700);
    // Outlet isolation: foreign outlet never receives the Valayapatty price override.
    expect(outletPrices({ ...recoveredBook, outlet: 'other_outlet' })?.recipes[0].pricePaise).toBe(2000);
    expect(fiveRecoveryPrices['Filter Coffee']).toBe(2000);

    const recipes: Recipe[] = [
      {
        id: 'rec_ginger',
        productId: 'hot_ginger',
        name: 'Ginger Tea',
        version: 1,
        approved: true,
        yieldPortions: 1,
        packagingCostPaise: 0,
        energyAllocationPaise: 0,
        ingredients: [{ ingredientId: 'ing_milk', qtyPerBatch: 100, unit: 'ml', roleInRecipe: 'PRIMARY', prepLossPercent: 0, cookLossPercent: 0 }],
      },
      {
        id: 'rec_wrong_link',
        productId: 'hot_filter_coffee',
        name: 'Filter Coffee',
        version: 2,
        approved: true,
        yieldPortions: 1,
        packagingCostPaise: 0,
        energyAllocationPaise: 0,
        ingredients: [{ ingredientId: 'ing_milk', qtyPerBatch: 100, unit: 'ml', roleInRecipe: 'PRIMARY', prepLossPercent: 0, cookLossPercent: 0 }],
      },
    ];

    const snapshot = buildRecipeCostingSnapshot({
      outletId: 'branch_valayapatty',
      book: undefined,
      rawProducts: [
        makeProduct('hot_ginger', 'Ginger Tea', 1700, 'rec_ginger'),
        makeProduct('hot_filter_coffee', 'Filter Coffee', 2000, 'rec_filter_coffee_v1'), // mismatched recipeId!
        makeProduct('hot_unlinked', 'Herbal Tea', 1500), // no approved BOM!
      ],
      recipes,
      ingredients: [baseIngredient],
      batches: [baseBatch],
      filterProductId: undefined,
      filterRecipeId: undefined,
      asOfDate: '2026-12-25',
    });

    expect(snapshot.pricingRule).toBe('INGREDIENT_COST_X3_OWNER_APPROVAL_REQUIRED');
    expect(snapshot.items).toHaveLength(3);

    const ginger = snapshot.items.find((i: any) => i.productId === 'hot_ginger')!;
    expect(ginger).toMatchObject({
      bomLinked: true,
      currentSellingPricePaise: 1700,
      ingredientCostPerServingPaise: 600,
      suggestedSellingPricePaise: 1800,
      suggestedSellingPriceRequiresOwnerApproval: true,
    });

    const coffee = snapshot.items.find((i: any) => i.productId === 'hot_filter_coffee')!;
    expect(coffee.bomLinked).toBe(false);
    expect(coffee.currentSellingPricePaise).toBe(2000);
    expect(coffee.validationIssues).toContain('BOM_NOT_LINKED_TO_CATALOGUE');

    const unlinked = snapshot.items.find((i: any) => i.productId === 'hot_unlinked')!;
    expect(unlinked).toMatchObject({
      recipeId: null,
      bomLinked: false,
      currentSellingPricePaise: 1500,
      ingredientCostPerServingPaise: null,
      totalProductionCostPerServingPaise: null,
      foodCostPercent: null,
      isFullyCosted: false,
      suggestedSellingPricePaise: null,
      suggestedSellingPriceMultiplier: 3,
      suggestedSellingPriceRequiresOwnerApproval: true,
      validationIssues: ['APPROVED_BOM_MISSING'],
    });
  });

  it('enforces outlet isolation, role checks, preview mutation denial, and 4x6 grid ordering', async () => {
    await expect(
      recipeCostingReview(
        { pool: {} },
        { role: 'CASHIER', organizationId: 'paanagam', outletId: 'branch_valayapatty' },
        null,
      ),
    ).rejects.toThrow();
    await expect(
      recipeCostingReview(
        { pool: {} },
        { role: 'OWNER', organizationId: 'paanagam', outletId: 'foreign_outlet' },
        null,
      ),
    ).rejects.toThrow();
    await expect(
      recipeCostingReview(
        { pool: {} },
        { role: 'OWNER', organizationId: 'foreign_org', outletId: 'branch_valayapatty' },
        null,
      ),
    ).rejects.toThrow();

    expect(isPreviewReadOnlyAllowed('POST', '/cashier', { op: 'menuDisplay' })).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/cashier', { op: 'workspace' })).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'recipeCosting' })).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/cashier', { op: 'checkout' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/cashier', { op: 'saveMenuDisplay' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'purchaseAmendmentSave' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/finance', { op: 'create' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/finance', { op: 'reverse' })).toBe(false);

    const products = [{ id: 'hot_ginger' }, { id: 'hot_filter_coffee' }, { id: 'hot_tea' }];
    const updated = changeMenuDisplay(
      readMenuDisplay(undefined),
      { expectedVersion: 0, rows: 4, columns: 6, hiddenProductIds: ['hot_tea'], orderedProductIds: ['hot_filter_coffee', 'hot_ginger'] },
      products,
      'owner_1',
      '2026-12-25T10:00:00Z',
    );
    expect(updated.rows).toBe(4);
    expect(updated.columns).toBe(6);
    expect(displayedProducts(products, updated).map(p => p.id)).toEqual(['hot_filter_coffee', 'hot_ginger']);

    expect(permitsCommand('OWNER', 'recipeCosting')).toBe(true);
    expect(permitsCommand('CASHIER', 'checkout')).toBe(true);
    expect(permitsCommand('CASHIER', 'saveMenuDisplay')).toBe(false);
    expect(permitsCommand('INVENTORY_MANAGER', 'stock')).toBe(true);
    expect(permitsCommand('INVENTORY_MANAGER', 'checkout')).toBe(false);
  });
});
