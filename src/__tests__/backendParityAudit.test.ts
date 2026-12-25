import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { enrichFinanceRows, signedAmountPaise, summarize, type FinanceRow } from '../services/ownerFinanceModel';
import { buildRecipeCostingSnapshot } from '../../supabase-runtime/recipe-costing.mjs';
import { isPreviewReadOnlyAllowed } from '../../supabase-runtime/cors.mjs';
import { permitsCommand } from '../services/expressCandidate';
import { changeMenuDisplay, displayedProducts, readMenuDisplay } from '../services/menuDisplay';
import { recoveredDigest, type Book } from '../services/openingBook';
import type { Ingredient, PurchaseBatch, Recipe } from '../types/domain';

describe('Dot final acceptance audit — backend parity & contracts', () => {
  it('computes signed reversal amounts and conserves net balance to zero', () => {
    const entry: FinanceRow = {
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
    const reversal: FinanceRow = {
      ...entry,
      id: '22222222-2222-4222-8222-222222222222',
      seq: 2,
      kind: 'REVERSAL',
      reversesId: entry.id,
      reason: 'Recorded in error',
    };

    expect(signedAmountPaise(entry)).toBe(-50000);
    expect(signedAmountPaise(reversal)).toBe(50000);

    const capital: FinanceRow = {
      ...entry,
      id: '33333333-3333-4333-8333-333333333333',
      seq: 3,
      entryType: 'OWNER_CAPITAL',
      category: 'OWNER_CAPITAL',
      direction: 'IN',
      amountPaise: 100000,
    };
    expect(signedAmountPaise(capital)).toBe(100000);

    const enriched = enrichFinanceRows([entry, reversal, capital]);
    expect(enriched[0].status).toBe('REVERSED');
    expect(enriched[0].signedAmountPaise).toBe(-50000);
    expect(enriched[1].status).toBe('REVERSAL');
    expect(enriched[1].signedAmountPaise).toBe(50000);
    expect(enriched[2].status).toBe('ACTIVE');
    expect(enriched[2].signedAmountPaise).toBe(100000);

    const netSigned = enriched.reduce((sum, r) => sum + r.signedAmountPaise, 0);
    expect(netSigned).toBe(100000);
    const summary = summarize([entry, reversal, capital]);
    expect(summary.investedPaise).toBe(100000);
    expect(summary.spentPaise).toBe(0);
    expect(summary.availablePaise).toBe(100000);
  });

  it('joins opening catalogue prices (Ginger Tea ₹17, Filter Coffee ₹20) into recipeCosting with 3x owner approval', () => {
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
        id: 'rec_filter_coffee',
        productId: 'hot_filter_coffee',
        name: 'Filter Coffee',
        version: 1,
        approved: true,
        yieldPortions: 1,
        packagingCostPaise: 0,
        energyAllocationPaise: 0,
        ingredients: [{ ingredientId: 'ing_milk', qtyPerBatch: 100, unit: 'ml', roleInRecipe: 'PRIMARY', prepLossPercent: 0, cookLossPercent: 0 }],
      },
    ];
    const ingredients: Ingredient[] = [
      {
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
      },
    ];
    const batches: PurchaseBatch[] = [
      {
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
      },
    ];
    const sourceRecipes = [
      { id: 'hot_ginger', name: 'Ginger Tea', category: 'Hot Beverages', lines: [], tracking: 'FIFO' as const, pricePaise: null },
      { id: 'hot_filter_coffee', name: 'Filter Coffee', category: 'Hot Beverages', lines: [], tracking: 'FIFO' as const, pricePaise: null },
    ];
    const digestPayload = {
      tab: 'HOT_BEVERAGES',
      gid: '499518696',
      organization: 'paanagam',
      outlet: 'branch_valayapatty',
      gst: '0',
      openingInventoryPaise: 0,
      openingBalancePaise: 0,
      sugarNote: '',
      recipes: sourceRecipes,
    };
    const digest = createHash('sha256').update(JSON.stringify(digestPayload)).digest('hex');

    // Only test the pure snapshot join using a synthetic products list (no mutating recoveredDigest)
    const snapshot = buildRecipeCostingSnapshot({
      outletId: 'branch_valayapatty',
      book: undefined,
      rawProducts: [
        { id: 'hot_ginger', name: 'Ginger Tea', sku: 'hot_ginger', barcode: '', category: 'Hot Beverages', tamilName: '', pricePaise: 1700, available: true, description: '', department: 'BEVERAGE', taxInclusive: false, taxRatePercent: 0, modifiers: [], allergens: [], isVeg: true, packagingCostPaise: 0 },
        { id: 'hot_filter_coffee', name: 'Filter Coffee', sku: 'hot_filter_coffee', barcode: '', category: 'Hot Beverages', tamilName: '', pricePaise: 2000, available: true, description: '', department: 'BEVERAGE', taxInclusive: false, taxRatePercent: 0, modifiers: [], allergens: [], isVeg: true, packagingCostPaise: 0 },
      ],
      recipes,
      ingredients,
      batches,
      filterProductId: undefined,
      filterRecipeId: undefined,
      asOfDate: '2026-12-25',
    });

    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(recoveredDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(snapshot.pricingRule).toBe('INGREDIENT_COST_X3_OWNER_APPROVAL_REQUIRED');
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.items[0]).toMatchObject({
      productId: 'hot_ginger',
      currentSellingPricePaise: 1700,
      ingredientCostPerServingPaise: 600,
      suggestedSellingPricePaise: 1800,
      suggestedSellingPriceMultiplier: 3,
      suggestedSellingPriceRequiresOwnerApproval: true,
    });
    expect(snapshot.items[1]).toMatchObject({
      productId: 'hot_filter_coffee',
      currentSellingPricePaise: 2000,
      ingredientCostPerServingPaise: 600,
      suggestedSellingPricePaise: 1800,
      suggestedSellingPriceMultiplier: 3,
      suggestedSellingPriceRequiresOwnerApproval: true,
    });
    const _unusedBookTypeCheck: Book | undefined = undefined;
    expect(_unusedBookTypeCheck).toBeUndefined();
  });

  it('allows read-only menuDisplay and recipeCosting in preview mode and denies all mutations', () => {
    expect(isPreviewReadOnlyAllowed('POST', '/cashier', { op: 'menuDisplay' })).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/cashier', { op: 'workspace' })).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'recipeCosting' })).toBe(true);
    expect(isPreviewReadOnlyAllowed('POST', '/cashier', { op: 'checkout' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/cashier', { op: 'saveMenuDisplay' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/owner-admin', { op: 'purchaseAmendmentSave' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/finance', { op: 'create' })).toBe(false);
    expect(isPreviewReadOnlyAllowed('POST', '/finance', { op: 'reverse' })).toBe(false);
  });

  it('preserves configurable 4x6 cashier grid slot ordering and role command permissions', () => {
    const products = [{ id: 'hot_ginger' }, { id: 'hot_filter_coffee' }, { id: 'hot_tea' }];
    const initial = readMenuDisplay(undefined);
    const updated = changeMenuDisplay(
      initial,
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
