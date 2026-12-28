import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGoogleOwnerAuthorization } from '../../supabase-runtime/google-owner-authorization.mjs';
import { enrichFinanceRows, signedAmountPaise, summarize, type FinanceRow } from '../services/ownerFinanceModel';
import { buildRecipeCostingSnapshot, recipeCostingReview } from '../../supabase-runtime/recipe-costing.mjs';
import { isPreviewReadOnlyAllowed } from '../../supabase-runtime/cors.mjs';
import { cashierCommand, permitsCommand } from '../services/expressCandidate';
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
  afterEach(() => vi.unstubAllEnvs());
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
    expect(coffee.isFullyCosted).toBe(false);
    expect(coffee.suggestedSellingPricePaise).toBeNull();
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

  it('returns reconciled active shift, opening cash, commercial bills, version, and closed history for authenticated Google owner workspace', async () => {
    const ownerUid = '11111111-1111-4111-8111-111111111111';
    const cashierUid = '22222222-2222-4222-8222-222222222222';
    const activeShiftId = '33333333-3333-4333-8333-333333333333';
    const closedShiftId = '44444444-4444-4444-8444-444444444444';
    const sessionId = '55555555-5555-4555-8555-555555555555';

    const docs = new Map<string, Array<{ document_id: string; body: Record<string, unknown> }>>([
      ['branches', [{ document_id: 'branch_valayapatty', body: { id: 'branch_valayapatty', active: true, pettyCashFloatPaise: 20000 } }]],
      ['users', [
        { document_id: ownerUid, body: { uid: ownerUid, name: 'Owner', role: 'OWNER', active: true, branchId: 'branch_valayapatty' } },
        { document_id: cashierUid, body: { uid: cashierUid, name: 'Morning Cashier', role: 'CASHIER', active: true, branchId: 'branch_valayapatty' } },
      ]],
      ['shifts', [
        {
          document_id: activeShiftId,
          body: {
            id: activeShiftId,
            branchId: 'branch_valayapatty',
            cashierUid,
            cashierName: 'Morning Cashier',
            deviceId: 'express',
            status: 'OPEN',
            openedAt: '2026-12-25T03:00:00Z',
            openingCashPaise: 50000,
            openingPettyCashPaise: 20000,
          },
        },
        {
          document_id: closedShiftId,
          body: {
            id: closedShiftId,
            branchId: 'branch_valayapatty',
            cashierUid,
            cashierName: 'Morning Cashier',
            deviceId: 'express',
            status: 'CLOSED',
            openedAt: '2026-12-24T03:00:00Z',
            closedAt: '2026-12-24T15:00:00Z',
            cashVariancePaise: -500,
            pettyCashVariancePaise: 0,
            reviewedByUid: ownerUid,
          },
        },
      ]],
      ['posInventory/branch_valayapatty/sales', [
        {
          document_id: 'sale_1',
          body: {
            id: 'sale_1',
            branchId: 'branch_valayapatty',
            shiftId: activeShiftId,
            cashierUid,
            paymentStatus: 'PAID',
            totalPaise: 1500,
            cogsPaise: 603,
            createdAt: '2026-12-25T00:32:24.000Z',
            billNumber: 'B1',
            offlinePendingSync: false,
            paymentSplits: [{ method: 'CASH', amountPaise: 1500 }],
          },
        },
        { document_id: 'trial_1', body: { id: 'trial_1', branchId: 'branch_valayapatty', shiftId: closedShiftId, cashierUid, createdAt: '2026-12-18T00:09:15.924Z', paymentStatus: 'PAID', totalPaise: 6000, cogsPaise: 1000 } },
        { document_id: 'trial_2', body: { id: 'trial_2', branchId: 'branch_valayapatty', shiftId: closedShiftId, cashierUid, createdAt: '2026-12-18T00:11:46.427Z', paymentStatus: 'PAID', totalPaise: 2000, cogsPaise: 500 } },
      ]],
      ['posInventory/branch_valayapatty/checkoutCommands', [
        { document_id: 'ack_1', body: { saleId: 'sale_1', actorUid: cashierUid, createdAt: '2026-12-25T00:32:24.000Z', financeMode: 'COMMERCIAL_V1' } },
      ]],
      ['posInventory/branch_valayapatty/journals', [
        { document_id: 'je_sale_sale_1', body: { id: 'je_sale_sale_1', referenceId: 'B1', totalDebitPaise: 1500, totalCreditPaise: 1500, lines: [{ accountCode: '1010', debitPaise: 1500, creditPaise: 0 }, { accountCode: '4000', debitPaise: 0, creditPaise: 1500 }] } },
      ]],
      ['posInventory/branch_valayapatty/heldBills', []],
      ['posInventory/branch_valayapatty/blindShiftCounts', [
        { document_id: closedShiftId, body: { id: closedShiftId } },
      ]],
    ]);

    const pool = {
      connect: async () => ({
        release: () => {},
        query: async (sql: string, args?: unknown[]) => {
          if (sql.startsWith('BEGIN') || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
          if (sql.includes('document_id=$4')) {
            const list = docs.get(String(args?.[2])) ?? [];
            const found = list.find(d => d.document_id === String(args?.[3]));
            return { rows: found ? [{ body: found.body }] : [] };
          }
          if (sql.includes('order by document_id limit $4')) {
            const list = docs.get(String(args?.[2])) ?? [];
            return { rows: list };
          }
          return { rows: [] };
        },
      }),
    };

    vi.stubEnv('RENDER', 'true');
    vi.stubEnv('POS_OWNER_AUTH_POLICY', 'google_only');
    vi.stubEnv('PAANAGAM_SUPABASE_CANDIDATE', '1');
    vi.stubEnv('POS_EXPRESS_CANDIDATE', '1');

    const nowSec = Math.floor(Date.now() / 1000);
    const authorize = (createGoogleOwnerAuthorization as any)({
      mode: 'google_only',
      requiredOwner: async () => ({ ok: false, status: 403 }),
      verifyClaims: async () => ({
        data: {
          claims: {
            iss: 'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',
            aud: 'authenticated',
            role: 'authenticated',
            is_anonymous: false,
            aal: 'aal1',
            sub: ownerUid,
            session_id: sessionId,
            exp: nowSec + 300,
          },
        },
      }),
      lookup: async () => 'OWNER',
      now: () => nowSec,
    });
    const access = await authorize({
      organizationId: 'paanagam',
      outletId: 'branch_valayapatty',
      authorization: 'Bearer aaa.bbb.ccc',
    });

    const result = (await cashierCommand(
      pool as any,
      access as any,
      { op: 'workspace' },
    )) as any;

    expect(result.overview.version).toMatch(/^[a-f0-9]{64}$/);
    expect(result.overview.bills).toBe(1);
    expect(result.overview.commercialBills).toBe(1);
    expect(result.overview.totalBills).toBe(3);
    expect(result.overview.excludedBills).toBe(2);
    expect(result.overview.unverifiedBills).toBe(0);
    expect(result.overview.commercialReviewRequired).toBe(false);
    expect(result.overview.revenue).toBe(1500);
    expect(result.overview.cost).toBe(603);
    expect(result.overview.refunds).toBe(0);
    expect(result.overview.totalRefunds).toBe(0);
    expect(result.overview.active).toEqual({
      id: activeShiftId,
      opened: '2026-12-25T03:00:00Z',
      name: 'Morning Cashier',
      own: false,
      cashier: true,
      openingCashPaise: 50000,
      openingPettyCashPaise: 20000,
      drawerCapitalPaise: 0,
      drawerCapitalEnabled: false,
    });
    expect(result.overview.active.cashierUid).toBeUndefined();
    expect(result.overview.history).toEqual([
      { closed: '2026-12-24T15:00:00Z', variance: -500, petty: 0, counted: true, reviewed: true },
    ]);
  });
});
