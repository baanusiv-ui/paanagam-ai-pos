import { describe, it, expect } from 'vitest';
import {
  calculateMultiLevelRecipeCosting,
  calculateSuggestedSellingPricePaise,
} from '../engines/bomEngine';
import { NAVIGABLE_MODULES } from '../utils/navigation';
import { canAccessModule, getAllowedModules } from '../utils/rbac';
import { fiveRecoveryPrices } from '../services/productCatalogue';
import { outletPrices, recoveredDigest, type Book } from '../services/openingBook';
import { validRecipeCostingRequest } from '../../supabase-runtime/recipe-costing.mjs';
import { adminAllowed } from '../../supabase-runtime/owner-admin.mjs';
import type { Ingredient, PurchaseBatch, Recipe, UserRole } from '../types/domain';

describe('Owner-approved 3x food cost pricing rule', () => {
  it('computes exact actual per-serving ingredient cost × 3 and rejects invalid input', () => {
    expect(calculateSuggestedSellingPricePaise(0)).toBe(0);
    expect(calculateSuggestedSellingPricePaise(600)).toBe(1800);
    expect(calculateSuggestedSellingPricePaise(667)).toBe(2001);
    expect(() => calculateSuggestedSellingPricePaise(-1)).toThrow();
    expect(() => calculateSuggestedSellingPricePaise(Number.NaN)).toThrow();
    expect(() => calculateSuggestedSellingPricePaise(Number.POSITIVE_INFINITY)).toThrow();
  });

  it('exposes suggestedSellingPricePaise on fully costed recipes and requires owner approval', () => {
    const ingredients: Ingredient[] = [
      {
        id: 'ing_milk',
        code: 'ING-MILK',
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
        id: 'lot_milk_1',
        branchId: 'branch_valayapatty',
        ingredientId: 'ing_milk',
        supplierId: 'sup_1',
        batchCode: 'MLK-1',
        initialQty: 1000,
        remainingQty: 1000,
        unitCostPaise: 6, // ₹60 / L = 6p / ml
        receivedAt: '2026-12-01T00:00:00Z',
        expiryDate: '2027-12-31',
        sourceType: 'PURCHASE',
      },
    ];
    const recipe: Recipe = {
      id: 'rec_test_milk',
      productId: 'prod_test_milk',
      name: 'Test Milk',
      version: 1,
      approved: true,
      yieldPortions: 1,
      ingredients: [
        {
          ingredientId: 'ing_milk',
          qtyPerBatch: 100, // 100 ml * 6p = 600p (₹6)
          unit: 'ml',
          roleInRecipe: 'PRIMARY',
          prepLossPercent: 0,
          cookLossPercent: 0,
        },
      ],
      packagingCostPaise: 50,
      energyAllocationPaise: 50,
      labourAllocationPaise: 200,
      electricityFuelAllocationPaise: 100,
      targetFoodCostPercent: 32,
      updatedAt: '2026-12-01T00:00:00Z',
    };

    const result = calculateMultiLevelRecipeCosting({
      recipe,
      recipes: [recipe],
      ingredients,
      batches,
      branchId: 'branch_valayapatty',
      netSellingPricePaise: 2000,
      referenceDateIso: '2026-12-25',
    });

    expect(result.isFullyCosted).toBe(true);
    expect(result.ingredientCostPerServingPaise).toBe(600);
    expect(result.suggestedSellingPricePaise).toBe(1800);
    expect(result.suggestedSellingPriceMultiplier).toBe(3);
    expect(result.suggestedSellingPriceRequiresOwnerApproval).toBe(true);

    // Uncosted recipe must return null instead of inventing a suggested price
    const uncosted = calculateMultiLevelRecipeCosting({
      recipe,
      recipes: [recipe],
      ingredients,
      batches: [],
      branchId: 'branch_valayapatty',
      netSellingPricePaise: 2000,
      referenceDateIso: '2026-12-25',
    });
    expect(uncosted.isFullyCosted).toBe(false);
    expect(uncosted.suggestedSellingPricePaise).toBeNull();
    expect(uncosted.suggestedSellingPriceRequiresOwnerApproval).toBe(true);
  });
});

describe('POS / PBOS module boundary and protected prices', () => {
  it('includes OS management screens in role-filtered navigation', () => {
    for (const excluded of [
      'ai_advisor',
      'marketing_intelligence',
      'google_analytics',
      'branch_management',
      'franchise_management',
    ] as const) {
      expect(NAVIGABLE_MODULES.has(excluded)).toBe(true);
    }
    for (const retained of [
      'pos_billing',
      'orders_kitchen',
      'shift_cash',
      'inventory',
      'procurement',
      'suppliers',
      'recipes_production',
      'production',
      'daily_expenses',
      'petty_cash',
      'finance_accounting',
      'investment_assets',
      'bank_reconciliation',
      'customers_loyalty',
      'employees_attendance',
      'backup_recovery',
      'reports',
    ] as const) {
      expect(NAVIGABLE_MODULES.has(retained)).toBe(true);
    }
  });

  it('preserves Ginger Tea ₹17 and Filter Coffee ₹20', () => {
    expect(fiveRecoveryPrices['Filter Coffee']).toBe(2000);
    const book: Book = {
      tab: 'HOT_BEVERAGES',
      gid: '499518696',
      organization: 'paanagam',
      outlet: 'branch_valayapatty',
      version: 21,
      digest: recoveredDigest,
      sugarNote: '',
      updatedBy: 'owner',
      updatedAt: '2026-12-22T00:00:00Z',
      gst: '0',
      openingInventoryPaise: 0,
      openingBalancePaise: 0,
      recipes: [
        {
          id: 'hot_ginger',
          name: 'Ginger Tea',
          category: 'Hot Beverages',
          lines: [],
          tracking: 'FIFO',
          pricePaise: 2000,
        },
      ],
    };
    const priced = outletPrices(book);
    expect(priced?.recipes[0]?.pricePaise).toBe(1700);
  });

  it('limits imported management modules to owners and super admins', () => {
    const excluded = [
      'ai_advisor',
      'marketing_intelligence',
      'google_analytics',
      'cctv_vision',
      'workforce_intelligence',
      'energy_management',
      'equipment_maintenance',
      'branch_management',
      'franchise_management',
    ] as const;
    const roles: UserRole[] = [
      'SUPER_ADMIN',
      'OWNER',
      'ADMIN',
      'FRANCHISE_OWNER',
      'BRANCH_MANAGER',
      'ACCOUNTANT',
      'INVENTORY_MANAGER',
      'PURCHASE_MANAGER',
      'MARKETING_MANAGER',
      'CASHIER',
      'KITCHEN_STAFF',
      'HOUSEKEEPING_STAFF',
      'MAINTENANCE_STAFF',
      'AUDITOR',
      'CUSTOMER',
    ];
    for (const role of roles) {
      const allowed = getAllowedModules(role);
      for (const mod of excluded) {
        const owner = role === 'OWNER' || role === 'SUPER_ADMIN';
        expect(NAVIGABLE_MODULES.has(mod)).toBe(true);
        expect(canAccessModule(role, mod)).toBe(owner);
        expect(allowed.includes(mod)).toBe(owner);
      }
    }
    // Operational staff, food safety, and transactional loyalty remain accessible.
    expect(canAccessModule('OWNER', 'employees_attendance')).toBe(true);
    expect(canAccessModule('OWNER', 'orders_kitchen')).toBe(true);
    expect(canAccessModule('OWNER', 'customers_loyalty')).toBe(true);
    expect(canAccessModule('MAINTENANCE_STAFF', 'employees_attendance')).toBe(true);
  });

  it('validates read-only recipeCosting requests in owner-admin', () => {
    expect(validRecipeCostingRequest(undefined)).toBe(true);
    expect(validRecipeCostingRequest(null)).toBe(true);
    expect(validRecipeCostingRequest({})).toBe(true);
    expect(validRecipeCostingRequest({ productId: 'hot_ginger' })).toBe(true);
    expect(validRecipeCostingRequest({ recipeId: 'rec_filter_coffee' })).toBe(true);
    expect(validRecipeCostingRequest({ productId: 'hot_ginger', pricePaise: 9999 })).toBe(false);
    expect(validRecipeCostingRequest({ productId: '../bad' })).toBe(false);
    expect(adminAllowed({ op: 'recipeCosting', input: null })).toBe(true);
    expect(adminAllowed({ op: 'recipeCosting', input: { productId: 'hot_ginger' } })).toBe(true);
    expect(adminAllowed({ op: 'recipeCosting', input: { mutate: true } })).toBe(false);
  });
});
