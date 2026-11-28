import { describe, expect, it } from 'vitest';
import {
  buildJournalEntriesForSale,
  buildYearOverYearRevenueSeries,
  computeTrialBalance,
  createBalancedJournalEntry,
} from '../engines/accountingEngine';
import { calculateRecipeCostBreakdown, consumeIngredientFIFO } from '../engines/fifoEngine';
import { computeMenuEngineeringMatrix } from '../engines/menuEngineeringEngine';
import {
  buildReceiptPdfDocument,
  calculatePosTotals,
  formatWhatsAppReceiptText,
  isDuplicateSaleTx,
  validateSplitPayments,
} from '../engines/posEngine';
import { closeShiftBlind, sumDenominationsPaise, toCashierShiftView } from '../engines/shiftEngine';
import {
  buildWhatsAppIdempotencyKey,
  canAutoRetryOutboxItem,
  createDefaultWhatsAppConfig,
  validateWhatsAppDispatchCompliance,
} from '../engines/whatsappEngine';
import {
  SEED_BATCHES,
  SEED_BRANCHES,
  SEED_CUSTOMERS,
  SEED_PRODUCTS,
  SEED_RECIPES,
  SEED_SALES,
} from '../data/seedData';
import { DenominationCount, PettyCashExpense, PurchaseBatch, Shift, WhatsAppOutboxItem } from '../types/domain';
import { formatINR, normalizeIndianPhone } from '../utils/formatters';
import {
  canAccessModule,
  canConfigureWhatsApp,
  canViewFinancialSecrets,
  sanitizeBusinessSnapshotForRole,
} from '../utils/rbac';

describe('Paanagam Business OS — Core Financial & POS Engines', () => {
  it('computes GST inclusive totals, split payment validation, and duplicate txId rejection', () => {
    const p1 = SEED_PRODUCTS[0]; // ₹60 tax-inclusive 5%
    const calc = calculatePosTotals([{ product: p1, qty: 2, selectedModifiers: [] }], 0, 0);
    expect(calc.totalPaise).toBe(12000);
    expect(calc.subtotalPaise + calc.taxPaise).toBe(calc.totalPaise);

    const splitOk = validateSplitPayments(12000, [
      { method: 'CASH', amountPaise: 5000 },
      { method: 'UPI', amountPaise: 7000 },
    ]);
    expect(splitOk.valid).toBe(true);
    expect(splitOk.paymentMethod).toBe('SPLIT');

    const splitShort = validateSplitPayments(12000, [{ method: 'CASH', amountPaise: 5000 }]);
    expect(splitShort.valid).toBe(false);

    expect(isDuplicateSaleTx(SEED_SALES, SEED_SALES[0].txId)).toBe(true);
    expect(isDuplicateSaleTx(SEED_SALES, 'unique_tx_999')).toBe(false);
    expect(formatINR(125000)).toBe('₹1,250.00');
  });

  it('allocates FIFO inventory batches accurately across multiple GRN layers and costs recipes', () => {
    const batches: PurchaseBatch[] = [
      {
        id: 'b_old',
        branchId: 'branch_valayapatty',
        ingredientId: 'ing_coffee',
        supplierId: 'sup_2',
        batchCode: 'OLD-1',
        initialQty: 100,
        remainingQty: 40,
        unitCostPaise: 50,
        receivedAt: '2026-11-01T08:00:00Z',
      },
      {
        id: 'b_new',
        branchId: 'branch_valayapatty',
        ingredientId: 'ing_coffee',
        supplierId: 'sup_2',
        batchCode: 'NEW-2',
        initialQty: 100,
        remainingQty: 100,
        unitCostPaise: 70,
        receivedAt: '2026-11-10T08:00:00Z',
      },
    ];

    const consumed = consumeIngredientFIFO(batches, 'branch_valayapatty', 'ing_coffee', 60, 'BILL-1', false);
    // 40 * 50 + 20 * 70 = 2000 + 1400 = 3400 paise
    expect(consumed.totalCostPaise).toBe(3400);
    expect(consumed.shortfallQty).toBe(0);
    expect(consumed.updatedBatches.find((b) => b.id === 'b_old')?.remainingQty).toBe(0);
    expect(consumed.updatedBatches.find((b) => b.id === 'b_new')?.remainingQty).toBe(80);

    const breakdown = calculateRecipeCostBreakdown(SEED_RECIPES[0], SEED_BATCHES, 'branch_valayapatty', 5714);
    expect(breakdown.ingredientCostPerPortionPaise).toBeGreaterThan(0);
    expect(breakdown.contributionMarginPaise).toBeGreaterThan(0);
  });

  it('enforces blind shift closing and fixed ₹2,000 petty cash imprest replenishment & shortage separation', () => {
    const shift: Shift = {
      id: 'shift_test',
      branchId: 'branch_valayapatty',
      cashierUid: 'u_cashier',
      cashierName: 'Kavitha',
      deviceId: 'POS-1',
      status: 'OPEN',
      openingCashPaise: 300000, // ₹3,000
      openingPettyCashPaise: 200000, // Fixed ₹2,000 float
      openedAt: '2026-11-25T07:00:00Z',
    };

    const cashSale = {
      ...SEED_SALES[0],
      id: 'sale_cash_only',
      shiftId: 'shift_test',
      paymentMethod: 'CASH' as const,
      paymentSplits: [{ method: 'CASH' as const, amountPaise: 100000 }], // ₹1,000 cash sales
      totalPaise: 100000,
    };

    const pettyExpenses: PettyCashExpense[] = [
      {
        id: 'pc_1',
        branchId: 'branch_valayapatty',
        shiftId: 'shift_test',
        voucherNumber: 'PCV-001',
        category: 'Milk & Herbs',
        payee: 'Local Dairy',
        description: 'Emergency milk',
        amountPaise: 65000, // ₹650 spent
        createdByUid: 'u_cashier',
        createdByName: 'Kavitha',
        approvalStatus: 'APPROVED',
        postedToDailyExpense: false,
        createdAt: '2026-11-25T09:00:00Z',
      },
    ];

    const denominations: DenominationCount = {
      500: 8, // 4000
      200: 0,
      100: 0,
      50: 0,
      20: 0,
      10: 0,
      coinsPaise: 0,
    };
    expect(sumDenominationsPaise(denominations)).toBe(400000); // ₹4,000 counted (matches ₹3,000 + ₹1,000)

    const result = closeShiftBlind({
      shift,
      salesInShift: [cashSale],
      pettyExpensesInShift: pettyExpenses,
      configuredPettyFloatPaise: 200000, // ₹2,000 float
      denominations,
      countedPettyCashPaise: 130000, // ₹1,300 counted vs ₹1,350 expected => -₹50 shortage!
    });

    expect(result.cashVariancePaise).toBe(0);
    expect(result.closedShift.expectedPettyCashPaise).toBe(135000); // ₹1,350
    expect(result.pettyCashVariancePaise).toBe(-5000); // -₹50 shortage tracked separately
    expect(result.replenishmentPaise).toBe(65000); // Only approved ₹650 expenditure replenished, NOT ₹700!
    expect(result.pendingReplenishmentPaise).toBe(0);

    // Cashier projection must NEVER contain expected balances
    const cashierView = toCashierShiftView(result.closedShift) as Record<string, unknown>;
    expect('expectedSalesCashPaise' in cashierView).toBe(false);
    expect('expectedPettyCashPaise' in cashierView).toBe(false);
    expect(cashierView.cashVariancePaise).toBe(0);
    expect(cashierView.pettyCashVariancePaise).toBe(-5000);
  });

  it('maintains balanced double-entry accounting & Menu Engineering 4-quadrant classification', () => {
    const entries = buildJournalEntriesForSale(SEED_SALES[0]);
    const tb = computeTrialBalance(entries);
    expect(tb.balanced).toBe(true);
    expect(tb.totalDebitPaise).toBe(tb.totalCreditPaise);

    expect(() =>
      createBalancedJournalEntry({
        id: 'bad_je',
        branchId: 'branch_valayapatty',
        referenceId: 'BAD',
        narration: 'Unbalanced test',
        lines: [{ accountCode: '1010', accountName: 'Cash', debitPaise: 1000, creditPaise: 0 }],
        postedBy: 'Tester',
      })
    ).toThrow();

    const matrix = computeMenuEngineeringMatrix({
      products: SEED_PRODUCTS,
      recipes: SEED_RECIPES,
      batches: SEED_BATCHES,
      sales: SEED_SALES,
      branchId: 'branch_valayapatty',
    });
    expect(matrix.items.length).toBe(SEED_PRODUCTS.length);
    expect(matrix.items.every((i) => ['STAR', 'PLOUGH_HORSE', 'PUZZLE', 'DOG'].includes(i.quadrant))).toBe(true);

    const allYoy = buildYearOverYearRevenueSeries({
      sales: SEED_SALES,
      branchIds: SEED_BRANCHES.map((b) => b.id),
      selectedBranchId: 'ALL',
    });
    const branchYoy = buildYearOverYearRevenueSeries({
      sales: SEED_SALES,
      branchIds: SEED_BRANCHES.map((b) => b.id),
      selectedBranchId: 'branch_valayapatty',
    });
    expect(allYoy.series).toHaveLength(12);
    expect(allYoy.currentYtdPaise).toBeGreaterThan(allYoy.priorYtdPaise);
    expect(allYoy.overallYoYGrowthPct).toBeGreaterThan(0);
    expect(branchYoy.currentYtdPaise).toBeLessThan(allYoy.currentYtdPaise);
    expect(
      validateSplitPayments(15000, [{ method: 'CASH', amountPaise: 15000 }])
    ).toEqual({
      valid: true,
      paidPaise: 15000,
      paymentMethod: 'CASH',
    });
  });

  it('enforces Cashier financial & credential isolation across RBAC helpers', () => {
    expect(canViewFinancialSecrets('CASHIER')).toBe(false);
    expect(canViewFinancialSecrets('OWNER')).toBe(true);
    expect(canConfigureWhatsApp('CASHIER')).toBe(false);
    expect(canConfigureWhatsApp('OWNER')).toBe(true);
    expect(canAccessModule('CASHIER', 'finance_accounting')).toBe(false);
    expect(canAccessModule('CASHIER', 'integration_control')).toBe(false);
    expect(canAccessModule('CASHIER', 'pos_billing')).toBe(true);

    const sanitized = sanitizeBusinessSnapshotForRole('CASHIER', {
      todaySalesPaise: 500000,
      netProfitPaise: 120000,
      branchName: 'Valayapatty Flagship',
    });
    expect(sanitized.todaySalesPaise).toBeUndefined();
    expect(sanitized.netProfitPaise).toBeUndefined();
    expect(sanitized.branchName).toBe('Valayapatty Flagship');
  });
});

describe('Paanagam POS — WhatsApp Business Integration & Compliance Suite', () => {
  it('defaults to DISABLED with all 17 automation toggles OFF, pre-populated IDs, and zero client secrets', () => {
    const cfg = createDefaultWhatsAppConfig();
    expect(cfg.enabled).toBe(false);
    expect(cfg.gatewayProjectId).toBe('paanagam-intelligence');
    expect(cfg.routingChannel).toBe('PAANAGAM_INTELLIGENCE_META_CLOUD');
    expect(Object.keys(cfg.automations)).toHaveLength(17);
    expect(Object.values(cfg.automations).every((a) => a.enabled === false)).toBe(true);

    // Ensure client config object never contains API keys, client secrets, or excluded CRM URLs
    const serialized = JSON.stringify(cfg);
    expect(serialized).not.toContain('clientSecret');
    expect(serialized).not.toContain('apiKey');
    expect(serialized).not.toContain('appSecret');
    expect(serialized).not.toContain('render.com');
    expect(serialized).not.toContain('auth0');

    // Only authorized administrators can configure WhatsApp settings
    expect(canConfigureWhatsApp('OWNER')).toBe(true);
    expect(canConfigureWhatsApp('ADMIN')).toBe(true);
    expect(canConfigureWhatsApp('SUPER_ADMIN')).toBe(true);
    expect(canConfigureWhatsApp('BRANCH_MANAGER')).toBe(false);
    expect(canConfigureWhatsApp('CASHIER')).toBe(false);
    expect(canConfigureWhatsApp('CUSTOMER')).toBe(false);
  });

  it('normalizes Indian mobile numbers to +91 and rejects invalid formats', () => {
    expect(normalizeIndianPhone('9842211001')).toEqual({
      valid: true,
      e164: '+919842211001',
      display: '+91 98422 11001',
    });
    expect(normalizeIndianPhone('098422 11001').e164).toBe('+919842211001');
    expect(normalizeIndianPhone('+91 7871797171').e164).toBe('+917871797171');
    expect(normalizeIndianPhone('12345').valid).toBe(false);
    expect(normalizeIndianPhone('5123456789').valid).toBe(false);
  });

  it('requires customer consent, honors opt-out, enforces 24h/template rules, and blocks duplicates', () => {
    const cfg = createDefaultWhatsAppConfig();
    const sale = SEED_SALES[0];

    const noConsent = validateWhatsAppDispatchCompliance({
      config: cfg,
      phoneInput: '9842211001',
      consentGiven: false,
      format: 'TEXT',
      language: 'bilingual',
      purposeCategory: 'TRANSACTIONAL',
    });
    expect(noConsent.allowed).toBe(false);

    const optedOutCustomer = { ...SEED_CUSTOMERS[0], optedOut: true };
    const optedOutRes = validateWhatsAppDispatchCompliance({
      config: cfg,
      phoneInput: optedOutCustomer.phone,
      consentGiven: true,
      customer: optedOutCustomer,
      format: 'TEXT',
      language: 'en',
      purposeCategory: 'TRANSACTIONAL',
    });
    expect(optedOutRes.allowed).toBe(false);

    const key = buildWhatsAppIdempotencyKey({
      storeId: sale.branchId,
      billId: sale.id,
      recipientE164: '+919842211001',
      purpose: 'pos_receipt',
    });

    const existing: WhatsAppOutboxItem[] = [
      {
        id: 'wa_1',
        idempotencyKey: key,
        branchId: sale.branchId,
        billId: sale.id,
        billNumber: sale.billNumber,
        recipientPhone: '+919842211001',
        purpose: 'pos_receipt',
        category: 'TRANSACTIONAL',
        format: 'TEXT',
        language: 'bilingual',
        messageBody: 'test',
        status: 'SENT',
        consentVerified: true,
        within24hWindow: false,
        retryCount: 0,
        createdByUid: 'u1',
        createdByRole: 'CASHIER',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    const dupCheck = validateWhatsAppDispatchCompliance({
      config: cfg,
      phoneInput: '9842211001',
      consentGiven: true,
      format: 'TEXT',
      language: 'bilingual',
      purposeCategory: 'TRANSACTIONAL',
      existingOutbox: existing,
      idempotencyKey: key,
    });
    expect(dupCheck.allowed).toBe(false);
    expect(dupCheck.reason).toContain('Duplicate');

    // Never auto-retry UNKNOWN ambiguous provider states
    expect(
      canAutoRetryOutboxItem({ ...existing[0], status: 'UNKNOWN' })
    ).toBe(false);
    expect(
      canAutoRetryOutboxItem({ ...existing[0], status: 'FAILED' })
    ).toBe(true);
  });

  it('generates exact Tamil, English, and bilingual receipts and PDF output from real POS totals', () => {
    const sale = SEED_SALES[0];
    const bilingual = formatWhatsAppReceiptText(sale, 'bilingual');
    expect(bilingual).toContain('பானகம் | PAANAGAM CAFÉ');
    expect(bilingual).toContain('காபியும் கதையும்');
    expect(bilingual).toContain('Valayapatty, Namakkal');
    expect(bilingual).toContain(sale.billNumber);
    expect(bilingual).toContain('நன்றி! மீண்டும் வருக ☕');

    const ta = formatWhatsAppReceiptText(sale, 'ta');
    expect(ta).toContain('பில் எண்:');
    expect(ta).toContain('மொத்தம்:');

    const pdf = buildReceiptPdfDocument(sale);
    expect(pdf.getNumberOfPages()).toBe(1);
  });

  it('validates Gemini chatbot reply dispatch to WhatsApp with +91 normalization and Cashier context isolation', () => {
    const cfg = createDefaultWhatsAppConfig();
    const idemp = buildWhatsAppIdempotencyKey({
      storeId: 'branch_valayapatty',
      billId: 'turn_m_1234',
      recipientE164: '+919842211001',
      purpose: 'whatsapp_gemini_reply',
    });

    const allowed = validateWhatsAppDispatchCompliance({
      config: cfg,
      phoneInput: '9842211001',
      consentGiven: true,
      customer: { ...SEED_CUSTOMERS[0], optedOut: false, lastInboundAt: new Date().toISOString() },
      format: 'TEXT',
      language: 'bilingual',
      purposeCategory: 'TRANSACTIONAL',
      existingOutbox: [],
      idempotencyKey: idemp,
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.normalizedPhone).toBe('+919842211001');
    expect(allowed.within24h).toBe(true);

    const cashierCtx = sanitizeBusinessSnapshotForRole('CASHIER', {
      todaySalesPaise: 900000,
      menuHighlights: [{ name: 'Filter Coffee', priceINR: '60.00' }],
    });
    expect(cashierCtx.todaySalesPaise).toBeUndefined();
    expect(cashierCtx.menuHighlights).toHaveLength(1);
  });
});
