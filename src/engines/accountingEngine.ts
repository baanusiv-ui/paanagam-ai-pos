import {
  Account,
  DailyExpense,
  FixedAsset,
  InvestmentRecord,
  JournalEntry,
  JournalLine,
  Sale,
} from '../types/domain';

export const DEFAULT_CHART_OF_ACCOUNTS: Account[] = [
  { code: '1010', name: 'Cash in Hand (Sales Drawer)', type: 'ASSET' },
  { code: '1020', name: 'Petty Cash Imprest Float', type: 'ASSET' },
  { code: '1030', name: 'HDFC Business Bank Account', type: 'ASSET' },
  { code: '1040', name: 'UPI & Card Clearing Receivable', type: 'ASSET' },
  { code: '1200', name: 'Inventory (FIFO Stock)', type: 'ASSET' },
  { code: '1210', name: 'Semi-Finished Production Inventory', type: 'ASSET' },
  { code: '1300', name: 'Security & Rental Deposits', type: 'ASSET' },
  { code: '1500', name: 'Fixed Assets & Equipment', type: 'ASSET' },
  { code: '1590', name: 'Accumulated Depreciation', type: 'ASSET' },
  { code: '2100', name: 'GST Output Tax Payable', type: 'LIABILITY' },
  { code: '2200', name: 'Accounts Payable (Suppliers)', type: 'LIABILITY' },
  { code: '2300', name: 'Business Loans Payable', type: 'LIABILITY' },
  { code: '3000', name: 'Owner & Partner Capital', type: 'EQUITY' },
  { code: '3100', name: 'Retained Earnings', type: 'EQUITY' },
  { code: '4000', name: 'Cafe & Online Food Sales', type: 'REVENUE' },
  { code: '5000', name: 'Cost of Goods Sold (FIFO)', type: 'COGS' },
  { code: '5100', name: 'Inventory Wastage & Variance Loss', type: 'COGS' },
  { code: '6100', name: 'Salaries & Wages', type: 'EXPENSE' },
  { code: '6200', name: 'Rent & Premises', type: 'EXPENSE' },
  { code: '6300', name: 'Electricity, Water & Gas', type: 'EXPENSE' },
  { code: '6350', name: 'Production Labour & Utility Absorption', type: 'EXPENSE' },
  { code: '6400', name: 'Housekeeping & Maintenance', type: 'EXPENSE' },
  { code: '6500', name: 'Marketing & Promotions', type: 'EXPENSE' },
  { code: '6600', name: 'Depreciation Expense', type: 'EXPENSE' },
  { code: '6900', name: 'Cash Shortage / Variance', type: 'EXPENSE' },
];

export function mapExpenseCategoryToAccountCode(category: DailyExpense['category']): string {
  switch (category) {
    case 'SALARIES':
      return '6100';
    case 'RENT':
      return '6200';
    case 'ELECTRICITY':
    case 'WATER':
    case 'GAS':
      return '6300';
    case 'MARKETING':
      return '6500';
    default:
      return '6400';
  }
}

export function createBalancedJournalEntry(params: {
  id: string;
  branchId: string;
  referenceId: string;
  narration: string;
  lines: JournalLine[];
  postedBy: string;
}): JournalEntry {
  const totalDebitPaise = params.lines.reduce((s, l) => s + l.debitPaise, 0);
  const totalCreditPaise = params.lines.reduce((s, l) => s + l.creditPaise, 0);

  if (totalDebitPaise <= 0 || totalDebitPaise !== totalCreditPaise) {
    throw new Error(
      `Unbalanced journal entry rejected: Debit=${totalDebitPaise}, Credit=${totalCreditPaise}`
    );
  }

  return {
    id: params.id,
    branchId: params.branchId,
    date: new Date().toISOString(),
    referenceId: params.referenceId,
    narration: params.narration,
    lines: params.lines,
    totalDebitPaise,
    totalCreditPaise,
    postedBy: params.postedBy,
    createdAt: new Date().toISOString(),
  };
}

export function buildJournalEntriesForSale(sale: Sale): JournalEntry[] {
  const entries: JournalEntry[] = [];

  const saleLines: JournalLine[] = [];
  for (const split of sale.paymentSplits) {
    const accountCode =
      split.method === 'CASH'
        ? '1010'
        : split.method === 'UPI' || split.method === 'CARD' || split.method === 'ONLINE'
        ? '1040'
        : '1010';
    const accountName =
      accountCode === '1010'
        ? 'Cash in Hand (Sales Drawer)'
        : 'UPI & Card Clearing Receivable';
    saleLines.push({
      accountCode,
      accountName,
      debitPaise: split.amountPaise,
      creditPaise: 0,
    });
  }

  const netSalesPaise = sale.totalPaise - sale.taxPaise;
  if (netSalesPaise > 0) {
    saleLines.push({
      accountCode: '4000',
      accountName: 'Cafe & Online Food Sales',
      debitPaise: 0,
      creditPaise: netSalesPaise,
    });
  }
  if (sale.taxPaise > 0) {
    saleLines.push({
      accountCode: '2100',
      accountName: 'GST Output Tax Payable',
      debitPaise: 0,
      creditPaise: sale.taxPaise,
    });
  }

  const d = saleLines.reduce((s, l) => s + l.debitPaise, 0);
  const c = saleLines.reduce((s, l) => s + l.creditPaise, 0);
  if (d > c) {
    saleLines[0].debitPaise -= d - c;
  }

  entries.push(
    createBalancedJournalEntry({
      id: `je_sale_${sale.id}`,
      branchId: sale.branchId,
      referenceId: sale.billNumber,
      narration: `POS Sale ${sale.billNumber} (${sale.orderType})`,
      lines: saleLines,
      postedBy: sale.cashierName,
    })
  );

  if (sale.cogsPaise > 0) {
    entries.push(
      createBalancedJournalEntry({
        id: `je_cogs_${sale.id}`,
        branchId: sale.branchId,
        referenceId: sale.billNumber,
        narration: `FIFO COGS for ${sale.billNumber}`,
        lines: [
          {
            accountCode: '5000',
            accountName: 'Cost of Goods Sold (FIFO)',
            debitPaise: sale.cogsPaise,
            creditPaise: 0,
          },
          {
            accountCode: '1200',
            accountName: 'Inventory (FIFO Stock)',
            debitPaise: 0,
            creditPaise: sale.cogsPaise,
          },
        ],
        postedBy: sale.cashierName,
      })
    );
  }

  return entries;
}

export function buildJournalEntryForProductionBatch(params: {
  batchId: string;
  batchNumber: string;
  branchId: string;
  semiFinishedName: string;
  rawMaterialCostPaise: number;
  overheadCostPaise: number;
  wastageCostPaise: number;
  postedBy: string;
}): JournalEntry | null {
  const totalCapitalized =
    params.rawMaterialCostPaise + params.overheadCostPaise;
  if (totalCapitalized <= 0) return null;

  const usableInventoryPaise = Math.max(0, totalCapitalized - params.wastageCostPaise);
  const lines: JournalLine[] = [];

  if (usableInventoryPaise > 0) {
    lines.push({
      accountCode: '1210',
      accountName: 'Semi-Finished Production Inventory',
      debitPaise: usableInventoryPaise,
      creditPaise: 0,
    });
  }
  if (params.wastageCostPaise > 0) {
    lines.push({
      accountCode: '5100',
      accountName: 'Inventory Wastage & Variance Loss',
      debitPaise: params.wastageCostPaise,
      creditPaise: 0,
    });
  }
  if (params.rawMaterialCostPaise > 0) {
    lines.push({
      accountCode: '1200',
      accountName: 'Inventory (FIFO Stock)',
      debitPaise: 0,
      creditPaise: params.rawMaterialCostPaise,
    });
  }
  if (params.overheadCostPaise > 0) {
    lines.push({
      accountCode: '6350',
      accountName: 'Production Labour & Utility Absorption',
      debitPaise: 0,
      creditPaise: params.overheadCostPaise,
    });
  }

  return createBalancedJournalEntry({
    id: `je_prod_${params.batchId}`,
    branchId: params.branchId,
    referenceId: params.batchNumber,
    narration: `Production Batch ${params.batchNumber} (${params.semiFinishedName})`,
    lines,
    postedBy: params.postedBy,
  });
}

export function buildJournalEntryForWastage(params: {
  wastageId: string;
  branchId: string;
  referenceId: string;
  category: string;
  ingredientName: string;
  lossPaise: number;
  postedBy: string;
}): JournalEntry | null {
  if (params.lossPaise <= 0) return null;
  return createBalancedJournalEntry({
    id: `je_wst_${params.wastageId}`,
    branchId: params.branchId,
    referenceId: params.referenceId,
    narration: `Wastage (${params.category}): ${params.ingredientName}`,
    lines: [
      {
        accountCode: '5100',
        accountName: 'Inventory Wastage & Variance Loss',
        debitPaise: params.lossPaise,
        creditPaise: 0,
      },
      {
        accountCode: '1200',
        accountName: 'Inventory (FIFO Stock)',
        debitPaise: 0,
        creditPaise: params.lossPaise,
      },
    ],
    postedBy: params.postedBy,
  });
}

export function buildJournalEntriesForSaleCancellation(params: {
  sale: Sale;
  stockRestored: boolean;
  postedBy: string;
}): JournalEntry[] {
  const { sale, stockRestored, postedBy } = params;
  const entries: JournalEntry[] = [];
  const netSales = sale.totalPaise - sale.taxPaise;

  const revLines: JournalLine[] = [];
  if (netSales > 0) {
    revLines.push({
      accountCode: '4000',
      accountName: 'Cafe & Online Food Sales',
      debitPaise: netSales,
      creditPaise: 0,
    });
  }
  if (sale.taxPaise > 0) {
    revLines.push({
      accountCode: '2100',
      accountName: 'GST Output Tax Payable',
      debitPaise: sale.taxPaise,
      creditPaise: 0,
    });
  }
  revLines.push({
    accountCode: sale.paymentMethod === 'CASH' ? '1010' : '1040',
    accountName:
      sale.paymentMethod === 'CASH'
        ? 'Cash in Hand (Sales Drawer)'
        : 'UPI & Card Clearing Receivable',
    debitPaise: 0,
    creditPaise: sale.totalPaise,
  });

  entries.push(
    createBalancedJournalEntry({
      id: `je_cancel_${sale.id}_${Date.now()}`,
      branchId: sale.branchId,
      referenceId: sale.billNumber,
      narration: `POS Sale Refund / Cancellation ${sale.billNumber}`,
      lines: revLines,
      postedBy,
    })
  );

  if (sale.cogsPaise > 0) {
    if (stockRestored) {
      entries.push(
        createBalancedJournalEntry({
          id: `je_cancel_inv_${sale.id}_${Date.now()}`,
          branchId: sale.branchId,
          referenceId: sale.billNumber,
          narration: `Pre-prep Stock Restored for ${sale.billNumber}`,
          lines: [
            {
              accountCode: '1200',
              accountName: 'Inventory (FIFO Stock)',
              debitPaise: sale.cogsPaise,
              creditPaise: 0,
            },
            {
              accountCode: '5000',
              accountName: 'Cost of Goods Sold (FIFO)',
              debitPaise: 0,
              creditPaise: sale.cogsPaise,
            },
          ],
          postedBy,
        })
      );
    } else {
      entries.push(
        createBalancedJournalEntry({
          id: `je_cancel_wst_${sale.id}_${Date.now()}`,
          branchId: sale.branchId,
          referenceId: sale.billNumber,
          narration: `Post-prep Customer Return Wastage for ${sale.billNumber}`,
          lines: [
            {
              accountCode: '5100',
              accountName: 'Inventory Wastage & Variance Loss',
              debitPaise: sale.cogsPaise,
              creditPaise: 0,
            },
            {
              accountCode: '5000',
              accountName: 'Cost of Goods Sold (FIFO)',
              debitPaise: 0,
              creditPaise: sale.cogsPaise,
            },
          ],
          postedBy,
        })
      );
    }
  }

  return entries;
}

export function buildProfitAndLoss(params: {
  sales: Sale[];
  expenses: DailyExpense[];
  assets: FixedAsset[];
  branchId?: string;
  journalEntries?: JournalEntry[];
  chartOfAccounts?: Account[];
}) {
  const { sales, expenses, assets, branchId, journalEntries = [], chartOfAccounts = DEFAULT_CHART_OF_ACCOUNTS } = params;
  const scopedSales = sales.filter(
    (s) => (!branchId || branchId === 'ALL' || s.branchId === branchId) && s.paymentStatus !== 'REFUNDED'
  );
  const scopedExpenses = expenses.filter(
    (e) => !branchId || branchId === 'ALL' || e.branchId === branchId
  );
  const scopedAssets = assets.filter(
    (a) => !branchId || branchId === 'ALL' || a.branchId === branchId
  );

  // Include manual journal entries (je_manual_*) so direct accounting adjustments flow into P&L without double-counting automated POS/expense entries
  const accountTypeMap = new Map(chartOfAccounts.map((a) => [a.code, a.type]));
  let manualRevenuePaise = 0;
  let manualCogsPaise = 0;
  let manualExpensePaise = 0;
  for (const je of journalEntries) {
    if (!je.id.startsWith('je_manual_')) continue;
    if (branchId && branchId !== 'ALL' && je.branchId !== branchId) continue;
    for (const line of je.lines) {
      const acctType = accountTypeMap.get(line.accountCode);
      if (acctType === 'REVENUE' || line.accountCode.startsWith('4')) {
        manualRevenuePaise += line.creditPaise - line.debitPaise;
      } else if (acctType === 'COGS' || line.accountCode.startsWith('5')) {
        manualCogsPaise += line.debitPaise - line.creditPaise;
      } else if (
        (acctType === 'EXPENSE' || line.accountCode.startsWith('6')) &&
        line.accountCode !== '6600'
      ) {
        manualExpensePaise += line.debitPaise - line.creditPaise;
      }
    }
  }

  const grossSalesPaise = scopedSales.reduce(
    (s, x) => s + x.subtotalPaise + x.taxPaise,
    0
  );
  const discountsPaise = scopedSales.reduce((s, x) => s + x.discountPaise, 0);
  const gstCollectedPaise = scopedSales.reduce((s, x) => s + x.taxPaise, 0);
  const netSalesExclGstPaise =
    scopedSales.reduce((s, x) => s + (x.totalPaise - x.taxPaise), 0) + manualRevenuePaise;

  const cogsPaise = scopedSales.reduce((s, x) => s + x.cogsPaise, 0) + manualCogsPaise;
  const grossProfitPaise = netSalesExclGstPaise - cogsPaise;

  const operatingExpensesPaise =
    scopedExpenses
      .filter((e) => e.category !== 'PETTY_CASH_TRANSFER')
      .reduce((s, x) => s + x.amountPaise, 0) + manualExpensePaise;

  const ebitdaPaise = grossProfitPaise - operatingExpensesPaise;

  const monthlyDepreciationPaise = scopedAssets.reduce((sum, a) => {
    const annual =
      a.depreciationMethod === 'SLM'
        ? Math.round(a.purchaseCostPaise / Math.max(1, a.usefulLifeYears))
        : Math.round(
            (a.purchaseCostPaise - a.accumulatedDepreciationPaise) * 0.15
          );
    return sum + Math.round(annual / 12);
  }, 0);

  const netProfitPaise = ebitdaPaise - monthlyDepreciationPaise;
  const grossMarginPct =
    netSalesExclGstPaise > 0
      ? Number(((grossProfitPaise / netSalesExclGstPaise) * 100).toFixed(1))
      : 0;
  const netMarginPct =
    netSalesExclGstPaise > 0
      ? Number(((netProfitPaise / netSalesExclGstPaise) * 100).toFixed(1))
      : 0;

  return {
    grossSalesPaise,
    discountsPaise,
    gstCollectedPaise,
    netSalesExclGstPaise,
    cogsPaise,
    grossProfitPaise,
    grossMarginPct,
    operatingExpensesPaise,
    ebitdaPaise,
    monthlyDepreciationPaise,
    netProfitPaise,
    netMarginPct,
  };
}

export function computeTrialBalance(entries: JournalEntry[]) {
  const balances = new Map<
    string,
    { code: string; name: string; debitPaise: number; creditPaise: number }
  >();
  for (const entry of entries) {
    for (const line of entry.lines) {
      const curr = balances.get(line.accountCode) ?? {
        code: line.accountCode,
        name: line.accountName,
        debitPaise: 0,
        creditPaise: 0,
      };
      curr.debitPaise += line.debitPaise;
      curr.creditPaise += line.creditPaise;
      balances.set(line.accountCode, curr);
    }
  }
  const rows = Array.from(balances.values()).sort((a, b) =>
    a.code.localeCompare(b.code)
  );
  const totalDebitPaise = rows.reduce((s, r) => s + r.debitPaise, 0);
  const totalCreditPaise = rows.reduce((s, r) => s + r.creditPaise, 0);
  return {
    rows,
    totalDebitPaise,
    totalCreditPaise,
    balanced: totalDebitPaise === totalCreditPaise,
  };
}

export function isCashEquivalentAccount(accountCode: string): boolean {
  return accountCode.startsWith('10');
}

export interface CashFlowMovementItem {
  journalId: string;
  date: string;
  referenceId: string;
  narration: string;
  category: 'OPERATING' | 'INVESTING' | 'FINANCING' | 'CONTRA';
  amountPaise: number;
  transferAmountPaise?: number;
}

export interface CashFlowStatement {
  cashReceiptsFromSalesPaise: number;
  operatingExpensesPaidPaise: number;
  payrollPaidPaise: number;
  supplierAndInventoryPaidPaise: number;
  otherOperatingCashPaise: number;
  operatingCashFlowPaise: number;
  fixedAssetsCashPaise: number;
  securityDepositsCashPaise: number;
  investingCashFlowPaise: number;
  capitalInjectionsCashPaise: number;
  loansNetCashPaise: number;
  financingCashFlowPaise: number;
  netCashChangePaise: number;
  internalTransfersPaise: number;
  cashInHandLedgerPaise: number;
  pettyCashLedgerPaise: number;
  bankLedgerPaise: number;
  upiClearingLedgerPaise: number;
  closingLedgerCashPaise: number;
  registeredBankBalancePaise: number;
  movements: CashFlowMovementItem[];
}

export function buildCashFlowStatement(params: {
  journalEntries: JournalEntry[];
  chartOfAccounts?: Account[];
  bankAccounts?: { branchId: string; balancePaise: number }[];
  branchId?: string;
}): CashFlowStatement {
  const {
    journalEntries,
    chartOfAccounts = DEFAULT_CHART_OF_ACCOUNTS,
    bankAccounts = [],
    branchId,
  } = params;

  const accountTypeMap = new Map(chartOfAccounts.map((a) => [a.code, a.type]));
  const scopedEntries = journalEntries.filter(
    (je) => !branchId || branchId === 'ALL' || je.branchId === branchId
  );

  let cashReceiptsFromSalesPaise = 0;
  let operatingExpensesPaidPaise = 0;
  let payrollPaidPaise = 0;
  let supplierAndInventoryPaidPaise = 0;
  let otherOperatingCashPaise = 0;
  let operatingCashFlowPaise = 0;

  let fixedAssetsCashPaise = 0;
  let securityDepositsCashPaise = 0;
  let investingCashFlowPaise = 0;

  let capitalInjectionsCashPaise = 0;
  let loansNetCashPaise = 0;
  let financingCashFlowPaise = 0;

  let internalTransfersPaise = 0;
  let cashInHandLedgerPaise = 0;
  let pettyCashLedgerPaise = 0;
  let bankLedgerPaise = 0;
  let upiClearingLedgerPaise = 0;
  let otherCashLedgerPaise = 0;

  const movements: CashFlowMovementItem[] = [];

  for (const je of scopedEntries) {
    const cashLines = je.lines.filter((l) => isCashEquivalentAccount(l.accountCode));
    if (cashLines.length === 0) continue;

    let entryCashDelta = 0;
    for (const cl of cashLines) {
      const delta = cl.debitPaise - cl.creditPaise;
      entryCashDelta += delta;
      if (cl.accountCode === '1010') {
        cashInHandLedgerPaise += delta;
      } else if (cl.accountCode === '1020') {
        pettyCashLedgerPaise += delta;
      } else if (cl.accountCode === '1040') {
        upiClearingLedgerPaise += delta;
      } else if (cl.accountCode === '1030') {
        bankLedgerPaise += delta;
      } else {
        otherCashLedgerPaise += delta;
      }
    }

    const nonCashLines = je.lines.filter((l) => !isCashEquivalentAccount(l.accountCode));

    if (nonCashLines.length === 0) {
      const transferAmountPaise = cashLines.reduce((s, l) => s + l.debitPaise, 0);
      internalTransfersPaise += transferAmountPaise;
      movements.push({
        journalId: je.id,
        date: je.date,
        referenceId: je.referenceId,
        narration: je.narration,
        category: 'CONTRA',
        amountPaise: 0,
        transferAmountPaise,
      });
      continue;
    }

    if (entryCashDelta === 0) continue;

    const isFixedAsset = nonCashLines.some(
      (l) => l.accountCode.startsWith('15') && l.accountCode !== '1590'
    );
    const isSecurityDeposit = nonCashLines.some((l) => l.accountCode.startsWith('13'));
    const isEquity = nonCashLines.some(
      (l) => l.accountCode.startsWith('3') || accountTypeMap.get(l.accountCode) === 'EQUITY'
    );
    const isLoan = nonCashLines.some((l) => l.accountCode === '2300');

    if (isFixedAsset) {
      fixedAssetsCashPaise += entryCashDelta;
      investingCashFlowPaise += entryCashDelta;
      movements.push({
        journalId: je.id,
        date: je.date,
        referenceId: je.referenceId,
        narration: je.narration,
        category: 'INVESTING',
        amountPaise: entryCashDelta,
      });
    } else if (isSecurityDeposit) {
      securityDepositsCashPaise += entryCashDelta;
      investingCashFlowPaise += entryCashDelta;
      movements.push({
        journalId: je.id,
        date: je.date,
        referenceId: je.referenceId,
        narration: je.narration,
        category: 'INVESTING',
        amountPaise: entryCashDelta,
      });
    } else if (isEquity) {
      capitalInjectionsCashPaise += entryCashDelta;
      financingCashFlowPaise += entryCashDelta;
      movements.push({
        journalId: je.id,
        date: je.date,
        referenceId: je.referenceId,
        narration: je.narration,
        category: 'FINANCING',
        amountPaise: entryCashDelta,
      });
    } else if (isLoan) {
      loansNetCashPaise += entryCashDelta;
      financingCashFlowPaise += entryCashDelta;
      movements.push({
        journalId: je.id,
        date: je.date,
        referenceId: je.referenceId,
        narration: je.narration,
        category: 'FINANCING',
        amountPaise: entryCashDelta,
      });
    } else {
      operatingCashFlowPaise += entryCashDelta;
      const isSalesReceipt =
        je.id.startsWith('je_sale_') ||
        je.id.startsWith('je_cancel_') ||
        nonCashLines.some(
          (l) =>
            l.accountCode.startsWith('4') || accountTypeMap.get(l.accountCode) === 'REVENUE'
        );
      const isPayroll =
        je.id.startsWith('je_pay_') || nonCashLines.some((l) => l.accountCode === '6100');
      const isSupplierOrInventory = nonCashLines.some(
        (l) =>
          l.accountCode === '2200' ||
          l.accountCode.startsWith('12') ||
          l.accountCode.startsWith('5') ||
          accountTypeMap.get(l.accountCode) === 'COGS'
      );
      const isOperatingExpense =
        je.id.startsWith('je_exp_') ||
        nonCashLines.some(
          (l) =>
            l.accountCode.startsWith('6') || accountTypeMap.get(l.accountCode) === 'EXPENSE'
        );

      if (isSalesReceipt) {
        cashReceiptsFromSalesPaise += entryCashDelta;
      } else if (isPayroll) {
        payrollPaidPaise += -entryCashDelta;
      } else if (isSupplierOrInventory) {
        supplierAndInventoryPaidPaise += -entryCashDelta;
      } else if (isOperatingExpense) {
        operatingExpensesPaidPaise += -entryCashDelta;
      } else {
        otherOperatingCashPaise += entryCashDelta;
      }

      movements.push({
        journalId: je.id,
        date: je.date,
        referenceId: je.referenceId,
        narration: je.narration,
        category: 'OPERATING',
        amountPaise: entryCashDelta,
      });
    }
  }

  const netCashChangePaise =
    operatingCashFlowPaise + investingCashFlowPaise + financingCashFlowPaise;
  const closingLedgerCashPaise =
    cashInHandLedgerPaise +
    pettyCashLedgerPaise +
    bankLedgerPaise +
    upiClearingLedgerPaise +
    otherCashLedgerPaise;

  const registeredBankBalancePaise = bankAccounts
    .filter((b) => !branchId || branchId === 'ALL' || b.branchId === branchId)
    .reduce((s, b) => s + b.balancePaise, 0);

  return {
    cashReceiptsFromSalesPaise,
    operatingExpensesPaidPaise,
    payrollPaidPaise,
    supplierAndInventoryPaidPaise,
    otherOperatingCashPaise,
    operatingCashFlowPaise,
    fixedAssetsCashPaise,
    securityDepositsCashPaise,
    investingCashFlowPaise,
    capitalInjectionsCashPaise,
    loansNetCashPaise,
    financingCashFlowPaise,
    netCashChangePaise,
    internalTransfersPaise,
    cashInHandLedgerPaise,
    pettyCashLedgerPaise,
    bankLedgerPaise: bankLedgerPaise + otherCashLedgerPaise,
    upiClearingLedgerPaise,
    closingLedgerCashPaise,
    registeredBankBalancePaise,
    movements,
  };
}

export function calculateInvestmentMetrics(
  investments: InvestmentRecord[],
  annualNetProfitPaise: number
) {
  const equityCapitalPaise = investments
    .filter((i) => i.type === 'OWNER_CAPITAL' || i.type === 'PARTNER_CAPITAL')
    .reduce((s, i) => s + i.principalPaise, 0);
  const loanDebtPaise = investments
    .filter((i) => i.type === 'BUSINESS_LOAN')
    .reduce((s, i) => s + i.principalPaise, 0);
  const totalRecoveredPaise = investments.reduce((s, i) => s + i.recoveredPaise, 0);
  const totalPrincipalPaise = equityCapitalPaise + loanDebtPaise;

  const roiPercent =
    totalPrincipalPaise > 0
      ? Number(((annualNetProfitPaise / totalPrincipalPaise) * 100).toFixed(1))
      : 0;
  const roePercent =
    equityCapitalPaise > 0
      ? Number(((annualNetProfitPaise / equityCapitalPaise) * 100).toFixed(1))
      : 0;
  const debtToEquity =
    equityCapitalPaise > 0
      ? Number((loanDebtPaise / equityCapitalPaise).toFixed(2))
      : 0;
  const paybackMonths =
    annualNetProfitPaise > 0
      ? Number(((totalPrincipalPaise / annualNetProfitPaise) * 12).toFixed(1))
      : 0;

  return {
    equityCapitalPaise,
    loanDebtPaise,
    totalRecoveredPaise,
    roiPercent,
    roePercent,
    debtToEquity,
    paybackMonths,
  };
}

export interface YoyRevenuePoint {
  month: string;
  monthIndex: number;
  priorYearPaise: number;
  currentYearPaise: number | null;
  priorYearRupees: number;
  currentYearRupees: number | null;
  yoyGrowthPct: number | null;
}

export interface YoyRevenueSummary {
  series: YoyRevenuePoint[];
  priorYtdPaise: number;
  currentYtdPaise: number;
  overallYoYGrowthPct: number;
  bestMonthLabel: string;
  bestMonthGrowthPct: number;
}

const FY_MONTHS = [
  { label: 'Apr', calMonth: 3, priorBasePaise: 42500000, currentBasePaise: 48200000 },
  { label: 'May', calMonth: 4, priorBasePaise: 46800000, currentBasePaise: 54100000 },
  { label: 'Jun', calMonth: 5, priorBasePaise: 44100000, currentBasePaise: 51900000 },
  { label: 'Jul', calMonth: 6, priorBasePaise: 45200000, currentBasePaise: 53400000 },
  { label: 'Aug', calMonth: 7, priorBasePaise: 48900000, currentBasePaise: 58200000 },
  { label: 'Sep', calMonth: 8, priorBasePaise: 47200000, currentBasePaise: 56800000 },
  { label: 'Oct', calMonth: 9, priorBasePaise: 53400000, currentBasePaise: 65900000 },
  { label: 'Nov', calMonth: 10, priorBasePaise: 51800000, currentBasePaise: 61200000 },
  { label: 'Dec', calMonth: 11, priorBasePaise: 56500000, currentBasePaise: null },
  { label: 'Jan', calMonth: 0, priorBasePaise: 54200000, currentBasePaise: null },
  { label: 'Feb', calMonth: 1, priorBasePaise: 49800000, currentBasePaise: null },
  { label: 'Mar', calMonth: 2, priorBasePaise: 52600000, currentBasePaise: null },
];

function getBranchScaleFactor(branchId: string): number {
  if (branchId === 'branch_valayapatty') return 0.44;
  if (branchId === 'branch_salem') return 0.32;
  if (branchId === 'branch_madurai') return 0.24;
  return 0.25;
}

export function buildYearOverYearRevenueSeries(params: {
  sales: Sale[];
  branchIds: string[];
  selectedBranchId: string;
}): YoyRevenueSummary {
  const { sales, branchIds, selectedBranchId } = params;

  const activeScale =
    selectedBranchId === 'ALL'
      ? Math.max(
          0.44,
          branchIds.reduce((sum, id) => sum + getBranchScaleFactor(id), 0)
        )
      : getBranchScaleFactor(selectedBranchId);

  const liveByMonth = new Map<number, number>();
  for (const s of sales) {
    if (s.paymentStatus === 'REFUNDED') continue;
    if (selectedBranchId !== 'ALL' && s.branchId !== selectedBranchId) continue;
    const d = new Date(s.createdAt);
    const m = Number.isNaN(d.getTime()) ? 10 : d.getMonth();
    const netPaise = Math.max(0, s.totalPaise - s.taxPaise);
    liveByMonth.set(m, (liveByMonth.get(m) ?? 0) + netPaise);
  }

  let priorYtdPaise = 0;
  let currentYtdPaise = 0;
  let bestMonthLabel = 'Oct';
  let bestMonthGrowthPct = -Infinity;

  const series: YoyRevenuePoint[] = FY_MONTHS.map((m, idx) => {
    const priorYearPaise = Math.round(m.priorBasePaise * activeScale);
    const liveMonthPaise = liveByMonth.get(m.calMonth) ?? 0;

    let currentYearPaise: number | null =
      m.currentBasePaise !== null
        ? Math.round(m.currentBasePaise * activeScale) + liveMonthPaise
        : liveMonthPaise > 0
        ? liveMonthPaise
        : null;

    if (m.currentBasePaise !== null && currentYearPaise !== null) {
      priorYtdPaise += priorYearPaise;
      currentYtdPaise += currentYearPaise;
    }

    const yoyGrowthPct =
      currentYearPaise !== null && priorYearPaise > 0
        ? Number((((currentYearPaise - priorYearPaise) / priorYearPaise) * 100).toFixed(1))
        : null;

    if (yoyGrowthPct !== null && yoyGrowthPct > bestMonthGrowthPct) {
      bestMonthGrowthPct = yoyGrowthPct;
      bestMonthLabel = m.label;
    }

    return {
      month: m.label,
      monthIndex: idx,
      priorYearPaise,
      currentYearPaise,
      priorYearRupees: Math.round(priorYearPaise / 100),
      currentYearRupees: currentYearPaise !== null ? Math.round(currentYearPaise / 100) : null,
      yoyGrowthPct,
    };
  });

  const overallYoYGrowthPct =
    priorYtdPaise > 0
      ? Number((((currentYtdPaise - priorYtdPaise) / priorYtdPaise) * 100).toFixed(1))
      : 0;

  return {
    series,
    priorYtdPaise,
    currentYtdPaise,
    overallYoYGrowthPct,
    bestMonthLabel,
    bestMonthGrowthPct: Number.isFinite(bestMonthGrowthPct) ? bestMonthGrowthPct : 0,
  };
}

