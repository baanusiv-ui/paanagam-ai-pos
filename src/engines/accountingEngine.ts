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
  { code: '6500', name: 'Marketing & Delivery Commissions', type: 'EXPENSE' },
  { code: '6600', name: 'Depreciation Expense', type: 'EXPENSE' },
  { code: '6900', name: 'Cash Shortage / Variance', type: 'EXPENSE' },
];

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
}) {
  const { sales, expenses, assets, branchId } = params;
  const scopedSales = sales.filter(
    (s) => (!branchId || branchId === 'ALL' || s.branchId === branchId) && s.paymentStatus !== 'REFUNDED'
  );
  const scopedExpenses = expenses.filter(
    (e) => !branchId || branchId === 'ALL' || e.branchId === branchId
  );
  const scopedAssets = assets.filter(
    (a) => !branchId || branchId === 'ALL' || a.branchId === branchId
  );

  const grossSalesPaise = scopedSales.reduce(
    (s, x) => s + x.subtotalPaise + x.taxPaise,
    0
  );
  const discountsPaise = scopedSales.reduce((s, x) => s + x.discountPaise, 0);
  const gstCollectedPaise = scopedSales.reduce((s, x) => s + x.taxPaise, 0);
  const netSalesExclGstPaise = scopedSales.reduce(
    (s, x) => s + (x.totalPaise - x.taxPaise),
    0
  );

  const cogsPaise = scopedSales.reduce((s, x) => s + x.cogsPaise, 0);
  const grossProfitPaise = netSalesExclGstPaise - cogsPaise;

  const operatingExpensesPaise = scopedExpenses
    .filter((e) => e.category !== 'PETTY_CASH_TRANSFER')
    .reduce((s, x) => s + x.amountPaise, 0);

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
