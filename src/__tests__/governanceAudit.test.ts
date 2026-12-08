import { describe, expect, it } from 'vitest';
import {
  buildChainedAuditEntry,
  evaluateComplianceLicence,
  runGovernanceIntegrityAudit,
  verifyAuditLogChain,
} from '../engines/governanceAuditEngine';
import {
  canAccessModule,
  canConfigureWhatsApp,
  canManageCompliance,
  canRestoreBackups,
} from '../utils/rbac';
import {
  normalizeActionTypeForFirestore,
  normalizeDatasetForFirestore,
} from '../lib/intelligenceConnection';
import {
  AuditLog,
  ComplianceLicence,
  Ingredient,
  JournalEntry,
  Product,
  PurchaseBatch,
  Recipe,
  Sale,
} from '../types/domain';

describe('Governance & Integration Logic Audit', () => {
  it('evaluates statutory compliance thresholds (90/60/30/15/7/3/1-day & expired)', () => {
    const base: ComplianceLicence = {
      id: 'lic_1',
      branchId: 'branch_valayapatty',
      name: 'FSSAI Registration',
      licenceNumber: '12426001000999',
      authority: 'FSSAI TN',
      expiryDate: '2026-06-01',
      renewalFeePaise: 200000,
      applicable: true,
      status: 'ACTIVE',
    };

    expect(evaluateComplianceLicence(base, '2026-06-05').computedStatus).toBe('EXPIRED');
    expect(evaluateComplianceLicence(base, '2026-06-05').alertTier).toBe('EXPIRED');

    expect(evaluateComplianceLicence(base, '2026-05-31').alertTier).toBe('URGENT_1D');
    expect(evaluateComplianceLicence(base, '2026-05-25').alertTier).toBe('URGENT_7D');
    expect(evaluateComplianceLicence(base, '2026-05-18').alertTier).toBe('WARN_15D');
    expect(evaluateComplianceLicence(base, '2026-05-10').computedStatus).toBe('EXPIRING_SOON');
    expect(evaluateComplianceLicence(base, '2026-05-10').alertTier).toBe('WARN_30D');

    expect(evaluateComplianceLicence(base, '2026-04-10').alertTier).toBe('NOTICE_60D');
    expect(evaluateComplianceLicence(base, '2026-03-10').alertTier).toBe('NOTICE_90D');
    expect(evaluateComplianceLicence(base, '2026-01-01').alertTier).toBe('COMPLIANT');
  });

  it('builds a hash-chained audit trail and detects payload tampering', () => {
    const first = buildChainedAuditEntry({
      id: 'aud_1',
      actorUid: 'u_owner',
      actorName: 'Owner',
      actorRole: 'OWNER',
      branchId: 'branch_valayapatty',
      action: 'POS_SALE',
      details: 'Bill B-1001 finalized',
      createdAt: '2026-05-01T10:00:00.000Z',
    });

    const second = buildChainedAuditEntry({
      id: 'aud_2',
      actorUid: 'u_owner',
      actorName: 'Owner',
      actorRole: 'OWNER',
      branchId: 'branch_valayapatty',
      action: 'COMPLIANCE_UPDATED',
      details: 'FSSAI renewed',
      createdAt: '2026-05-01T10:05:00.000Z',
      previousEntry: first,
    });

    const newestFirst: AuditLog[] = [second, first];
    const cleanCheck = verifyAuditLogChain(newestFirst);
    expect(cleanCheck.intact).toBe(true);
    expect(cleanCheck.verifiedCount).toBe(2);

    // Tamper with first entry details without updating checksum
    const tampered: AuditLog[] = [
      second,
      { ...first, details: 'Bill B-1001 forged amount' },
    ];
    const tamperedCheck = verifyAuditLogChain(tampered);
    expect(tamperedCheck.intact).toBe(false);
    expect(tamperedCheck.brokenIds).toContain('aud_1');
  });

  it('executes 6-pillar integrity audit and quarantines expired batches non-destructively', () => {
    const ingredients: Ingredient[] = [
      {
        id: 'ing_jaggery',
        code: 'RM-JAG',
        name: 'Palm Jaggery',
        tamilName: 'பனை வெல்லம்',
        category: 'Sweeteners',
        unit: 'g',
        reorderLevel: 500,
        safetyStock: 250,
        perishable: false,
        pricePerStorageUnitPaise: 40,
        defaultClassification: 'RAW_MATERIAL',
        active: true,
      },
    ];
    const recipes: Recipe[] = [
      {
        id: 'rec_paanagam',
        productId: 'prod_paanagam',
        name: 'Traditional Paanagam',
        targetType: 'FINISHED_PRODUCT',
        version: 1,
        yieldPortions: 1,
        packagingCostPaise: 0,
        energyAllocationPaise: 0,
        approved: true,
        ingredients: [
          {
            ingredientId: 'ing_jaggery',
            qtyPerBatch: 30,
            unit: 'g',
            prepLossPercent: 0,
            cookLossPercent: 0,
            roleInRecipe: 'PRIMARY',
          },
        ],
      },
    ];
    const products: Product[] = [
      {
        id: 'prod_paanagam',
        sku: 'PAAN-01',
        barcode: '890123456001',
        name: 'Traditional Paanagam',
        tamilName: 'பானகம்',
        category: 'Paanagam',
        pricePaise: 5000,
        taxRatePercent: 5,
        taxInclusive: true,
        packagingCostPaise: 0,
        description: 'Classic jaggery cooler',
        allergens: [],
        isVeg: true,
        available: true,
        department: 'BEVERAGE',
        modifiers: [],
        recipeId: 'rec_paanagam',
      },
    ];
    const batches: PurchaseBatch[] = [
      {
        id: 'bat_expired',
        branchId: 'branch_valayapatty',
        ingredientId: 'ing_jaggery',
        supplierId: 'sup_1',
        batchCode: 'BATCH-OLD',
        initialQty: 1000,
        remainingQty: 400,
        unitCostPaise: 40,
        receivedAt: '2026-01-01',
        expiryDate: '2026-04-01',
        status: 'ACTIVE',
      },
      {
        id: 'bat_zero',
        branchId: 'branch_valayapatty',
        ingredientId: 'ing_jaggery',
        supplierId: 'sup_1',
        batchCode: 'BATCH-EMPTY',
        initialQty: 500,
        remainingQty: 0,
        unitCostPaise: 40,
        receivedAt: '2026-04-10',
        expiryDate: '2026-09-01',
        status: 'ACTIVE',
      },
    ];
    const journalEntries: JournalEntry[] = [
      {
        id: 'je_bad',
        date: '2026-05-01',
        branchId: 'branch_valayapatty',
        referenceId: 'sale_1',
        narration: 'Corrupt journal test',
        totalDebitPaise: 5000,
        totalCreditPaise: 4800,
        postedBy: 'system',
        createdAt: '2026-05-01T09:00:00Z',
        lines: [],
      },
    ];
    const sales: Sale[] = [
      {
        id: 'sale_1',
        billNumber: 'VLP-1',
        branchId: 'branch_valayapatty',
        shiftId: 'sh_1',
        cashierUid: 'u1',
        cashierName: 'Kavitha',
        orderType: 'DINE_IN',
        items: [],
        subtotalPaise: 4762,
        discountPaise: 0,
        taxPaise: 238,
        totalPaise: 5000,
        cogsPaise: 1200,
        paymentSplits: [{ method: 'CASH', amountPaise: 5000 }],
        paymentMethod: 'CASH',
        paymentStatus: 'PAID',
        kdsStatus: 'SERVED',
        createdAt: '2026-05-01T09:00:00Z',
        txId: 'tx_1',
      },
    ];

    const res = runGovernanceIntegrityAudit({
      branchId: 'branch_valayapatty',
      journalEntries,
      sales,
      recipes,
      ingredients,
      products,
      batches,
      licences: [],
      whatsappOutbox: [],
      intelligenceSyncQueue: [],
      sopVersionProposals: [],
      auditLogs: [],
      referenceDateIso: '2026-05-15T10:00:00Z',
    });

    expect(res.incidents).toHaveLength(6);
    expect(res.incidents[0].severity).toBe('CRITICAL'); // Unbalanced GL detected
    expect(res.expiredBatchIdsToQuarantine).toEqual(['bat_expired']);
    expect(res.zeroQtyBatchIdsToClose).toEqual(['bat_zero']);
    expect(res.overallScorePercent).toBeLessThan(100);
  });

  it('enforces RBAC access for Auditor vs Admin vs Cashier across Governance modules', () => {
    expect(canAccessModule('AUDITOR', 'system_admin')).toBe(true);
    expect(canAccessModule('AUDITOR', 'self_healing')).toBe(true);
    expect(canAccessModule('AUDITOR', 'backup_recovery')).toBe(true);
    expect(canAccessModule('AUDITOR', 'compliance_licences')).toBe(true);
    expect(canRestoreBackups('AUDITOR')).toBe(false);
    expect(canConfigureWhatsApp('AUDITOR')).toBe(false);
    expect(canManageCompliance('AUDITOR')).toBe(false);

    expect(canRestoreBackups('OWNER')).toBe(true);
    expect(canManageCompliance('BRANCH_MANAGER')).toBe(true);

    expect(canAccessModule('CASHIER', 'system_admin')).toBe(false);
    expect(canAccessModule('CASHIER', 'integration_control')).toBe(false);
    expect(canAccessModule('CASHIER', 'backup_recovery')).toBe(false);
  });

  it('normalizes hub sync dataset & action enums to match strict firestore.rules allowlists', () => {
    const allowedDatasets = new Set([
      'MENU_CATALOG',
      'ONLINE_ORDERS',
      'SOP_RECIPES',
      'RECIPE_IMAGES',
      'WHATSAPP_RECEIPTS',
    ]);
    const allowedActions = new Set([
      'MENU_CATALOG_PUSH',
      'ORDER_STATUS_PUSH',
      'ORDER_PULL',
      'SOP_PULL',
      'SOP_IMAGE_PROPOSAL_PUSH',
      'WHATSAPP_RECEIPT_DISPATCH',
    ]);

    for (const raw of [
      'POS_DAILY_SALES_SUMMARIES',
      'POS_FULL_ANALYSIS',
      'WEBSITE_ORDERS',
      'SOP_APPROVED_RECIPES',
      'WHATSAPP_OUTBOX',
      'RECIPE_IMAGES',
    ]) {
      expect(allowedDatasets.has(normalizeDatasetForFirestore(raw))).toBe(true);
    }

    for (const act of ['FULL', 'SOP_PULL', 'ORDER_PULL', 'WHATSAPP_RECEIPT_DISPATCH', 'CUSTOM']) {
      expect(allowedActions.has(normalizeActionTypeForFirestore(act))).toBe(true);
    }
  });
});
