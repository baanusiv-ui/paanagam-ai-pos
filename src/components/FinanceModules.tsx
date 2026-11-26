import React, { useMemo, useState } from 'react';
import { useBusinessOS } from '../store/BusinessOSContext';
import {
  buildProfitAndLoss,
  calculateInvestmentMetrics,
  computeTrialBalance,
  DEFAULT_CHART_OF_ACCOUNTS,
} from '../engines/accountingEngine';
import { formatINR } from '../utils/formatters';

export const FinanceAccountingModule: React.FC = () => {
  const { sales, dailyExpenses, assets, journalEntries, selectedBranchId } = useBusinessOS();
  const [tab, setTab] = useState<'PNL' | 'TRIAL' | 'LEDGER' | 'COA'>('PNL');

  const pnl = useMemo(
    () =>
      buildProfitAndLoss({
        sales,
        expenses: dailyExpenses,
        assets,
        branchId: selectedBranchId,
      }),
    [sales, dailyExpenses, assets, selectedBranchId]
  );

  const trial = useMemo(() => computeTrialBalance(journalEntries), [journalEntries]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Double-Entry Accounting & Profit & Loss</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Deterministic paise arithmetic · Trial Balance Verified:{' '}
            {trial.balanced ? 'Balanced (Debits = Credits)' : 'Out of Balance'}
          </p>
        </div>
        <div className="flex gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
          {(
            [
              { id: 'PNL', label: 'Profit & Loss' },
              { id: 'TRIAL', label: 'Trial Balance' },
              { id: 'LEDGER', label: 'General Ledger' },
              { id: 'COA', label: 'Chart of Accounts' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                tab === t.id ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm' : ''
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'PNL' && (
        <div className="p-6 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] max-w-3xl space-y-3 text-sm">
          <h2 className="text-base font-bold pb-2 border-b border-[#E6DDD0] dark:border-[#2E2422]">
            Income Statement (P&L) — Excl. Petty Cash Replenishment Transfers
          </h2>
          <div className="flex justify-between">
            <span>Gross Sales (Incl. GST)</span>
            <span className="font-mono-tabular">{formatINR(pnl.grossSalesPaise)}</span>
          </div>
          <div className="flex justify-between text-[#6B5D57]">
            <span>Less: Discounts</span>
            <span className="font-mono-tabular">-{formatINR(pnl.discountsPaise)}</span>
          </div>
          <div className="flex justify-between text-[#6B5D57]">
            <span>Less: GST Output Liability</span>
            <span className="font-mono-tabular">-{formatINR(pnl.gstCollectedPaise)}</span>
          </div>
          <div className="flex justify-between font-semibold pt-2 border-t border-[#E6DDD0]/60">
            <span>Net Revenue (Excl. GST)</span>
            <span className="font-mono-tabular">{formatINR(pnl.netSalesExclGstPaise)}</span>
          </div>
          <div className="flex justify-between text-[#6B5D57]">
            <span>Less: Cost of Goods Sold (FIFO)</span>
            <span className="font-mono-tabular">-{formatINR(pnl.cogsPaise)}</span>
          </div>
          <div className="flex justify-between font-semibold text-[#1E4D3B] dark:text-[#6EE7B7] pt-2 border-t border-[#E6DDD0]/60">
            <span>Gross Profit ({pnl.grossMarginPct}%)</span>
            <span className="font-mono-tabular">{formatINR(pnl.grossProfitPaise)}</span>
          </div>
          <div className="flex justify-between text-[#6B5D57]">
            <span>Less: Operating Expenses</span>
            <span className="font-mono-tabular">-{formatINR(pnl.operatingExpensesPaise)}</span>
          </div>
          <div className="flex justify-between font-semibold">
            <span>EBITDA</span>
            <span className="font-mono-tabular">{formatINR(pnl.ebitdaPaise)}</span>
          </div>
          <div className="flex justify-between text-[#6B5D57]">
            <span>Less: Monthly Asset Depreciation (SLM/WDV)</span>
            <span className="font-mono-tabular">-{formatINR(pnl.monthlyDepreciationPaise)}</span>
          </div>
          <div className="flex justify-between text-base font-bold pt-2 border-t border-[#E6DDD0] dark:border-[#2E2422]">
            <span>Net Profit ({pnl.netMarginPct}%)</span>
            <span className="font-mono-tabular">{formatINR(pnl.netProfitPaise)}</span>
          </div>
        </div>
      )}

      {tab === 'TRIAL' && (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57]">
                <th className="py-2">Code</th>
                <th className="py-2">Account</th>
                <th className="py-2 text-right">Debit</th>
                <th className="py-2 text-right">Credit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
              {trial.rows.map((r) => (
                <tr key={r.code}>
                  <td className="py-2 font-mono-tabular text-xs">{r.code}</td>
                  <td className="py-2 text-xs">{r.name}</td>
                  <td className="py-2 text-right font-mono-tabular text-xs">
                    {formatINR(r.debitPaise)}
                  </td>
                  <td className="py-2 text-right font-mono-tabular text-xs">
                    {formatINR(r.creditPaise)}
                  </td>
                </tr>
              ))}
              <tr className="font-bold border-t-2 border-[#6B1D2F]">
                <td className="py-2.5" colSpan={2}>
                  Total ({trial.balanced ? 'Balanced' : 'Mismatch'})
                </td>
                <td className="py-2.5 text-right font-mono-tabular">
                  {formatINR(trial.totalDebitPaise)}
                </td>
                <td className="py-2.5 text-right font-mono-tabular">
                  {formatINR(trial.totalCreditPaise)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {tab === 'LEDGER' && (
        <div className="space-y-3">
          {journalEntries.map((je) => (
            <div
              key={je.id}
              className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs space-y-2"
            >
              <div className="flex justify-between font-semibold">
                <span>
                  {je.referenceId} · {je.narration}
                </span>
                <span className="font-mono-tabular">Posted by {je.postedBy}</span>
              </div>
              {je.lines.map((l, idx) => (
                <div key={idx} className="flex justify-between text-[#6B5D57] dark:text-[#B6A9A2]">
                  <span>
                    {l.accountCode} {l.accountName}
                  </span>
                  <span className="font-mono-tabular">
                    Dr {formatINR(l.debitPaise)} / Cr {formatINR(l.creditPaise)}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {tab === 'COA' && (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {DEFAULT_CHART_OF_ACCOUNTS.map((acc) => (
            <div
              key={acc.code}
              className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] text-xs flex justify-between"
            >
              <span>
                <strong className="font-mono-tabular">{acc.code}</strong> · {acc.name}
              </span>
              <span className="text-[#6B5D57]">{acc.type}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const InvestmentAssetsModule: React.FC = () => {
  const { investments, assets, sales, dailyExpenses } = useBusinessOS();
  const pnl = buildProfitAndLoss({ sales, expenses: dailyExpenses, assets });
  const metrics = calculateInvestmentMetrics(investments, Math.max(12000000, Math.abs(pnl.netProfitPaise) * 12));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Investments, Capital & Fixed Assets Register</h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Owner/Partner equity, business loans, ROI/ROE/Payback analytics & SLM/WDV asset depreciation
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57]">Equity Capital</p>
          <p className="text-xl font-bold font-mono-tabular mt-1">{formatINR(metrics.equityCapitalPaise)}</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57]">Loan Liabilities</p>
          <p className="text-xl font-bold font-mono-tabular mt-1">{formatINR(metrics.loanDebtPaise)}</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57]">Estimated Annualized ROI / ROE</p>
          <p className="text-xl font-bold font-mono-tabular mt-1">{metrics.roiPercent}% / {metrics.roePercent}%</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57]">Debt-to-Equity Ratio</p>
          <p className="text-xl font-bold font-mono-tabular mt-1">{metrics.debtToEquity}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
          <h2 className="text-sm font-semibold">Capital & Loan Register</h2>
          {investments.map((inv) => (
            <div key={inv.id} className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] flex justify-between text-xs">
              <div>
                <p className="font-semibold">{inv.investorName}</p>
                <p className="text-[#6B5D57]">{inv.type} · Share {inv.ownershipPercent}%</p>
              </div>
              <div className="text-right font-mono-tabular">
                <p className="font-semibold">{formatINR(inv.principalPaise)}</p>
                <p className="text-[#1E4D3B]">Recovered {formatINR(inv.recoveredPaise)}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
          <h2 className="text-sm font-semibold">QR Fixed Asset Register</h2>
          {assets.map((a) => (
            <div key={a.id} className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] flex justify-between text-xs">
              <div>
                <p className="font-semibold">{a.name}</p>
                <p className="text-[#6B5D57]">
                  {a.qrLabel} · {a.depreciationMethod} ({a.usefulLifeYears}y) · Warranty {a.warrantyUntil}
                </p>
              </div>
              <div className="text-right font-mono-tabular">
                <p className="font-semibold">
                  Book: {formatINR(a.purchaseCostPaise - a.accumulatedDepreciationPaise)}
                </p>
                <p className="text-[#6B5D57]">{a.status}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const BankReconciliationModule: React.FC = () => {
  const { bankAccounts, bankTransactions, matchBankTransaction } = useBusinessOS();
  const [refInputs, setRefInputs] = useState<Record<string, string>>({});

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Bank Reconciliation</h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          UTR & settlement matching · Manual approval required for uncertain matches
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {bankAccounts.map((b) => (
          <div key={b.id} className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
            <p className="text-xs text-[#6B5D57]">{b.bankName} ({b.accountMasked})</p>
            <p className="text-2xl font-bold font-mono-tabular mt-1">{formatINR(b.balancePaise)}</p>
          </div>
        ))}
      </div>

      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57]">
              <th className="py-2">Date & UTR</th>
              <th className="py-2">Description</th>
              <th className="py-2 text-right">Amount</th>
              <th className="py-2">Status</th>
              <th className="py-2">Ledger Match</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
            {bankTransactions.map((tx) => (
              <tr key={tx.id}>
                <td className="py-2.5 text-xs font-mono-tabular">
                  {tx.date} · {tx.utr}
                </td>
                <td className="py-2.5 text-xs">{tx.description}</td>
                <td className="py-2.5 text-right font-mono-tabular text-xs font-semibold">
                  {tx.direction === 'CREDIT' ? '+' : '-'}
                  {formatINR(tx.amountPaise)}
                </td>
                <td className="py-2.5 text-xs font-semibold">{tx.status}</td>
                <td className="py-2.5 text-xs">
                  {tx.status === 'MATCHED' ? (
                    <span className="font-mono-tabular">{tx.matchedLedgerRef}</span>
                  ) : (
                    <div className="flex gap-1.5">
                      <input
                        placeholder="Ledger Ref"
                        value={refInputs[tx.id] ?? 'SWG-SETTLE-NOV'}
                        onChange={(e) =>
                          setRefInputs((prev) => ({ ...prev, [tx.id]: e.target.value }))
                        }
                        className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-1 text-xs font-mono-tabular w-32"
                      />
                      <button
                        onClick={() =>
                          matchBankTransaction(tx.id, refInputs[tx.id] || 'SWG-SETTLE-NOV')
                        }
                        className="px-2.5 py-1 rounded bg-[#1E4D3B] text-white text-xs font-semibold"
                      >
                        Approve Match
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
