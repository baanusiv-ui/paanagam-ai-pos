import { suggestBankReconciliationMatches } from '../engines/osBank';
import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import {
  buildCashFlowStatement,
  buildProfitAndLoss,
  calculateInvestmentMetrics,
  computeTrialBalance,
} from '../engines/accountingEngine';
import { Account, InvestmentRecord } from '../types/domain';
import { formatINR, formatISTDate } from '../utils/formatters';
import { DocumentScannerButton } from './DocumentScannerModal';

interface JournalDraftLine {
  accountCode: string;
  debitRupees: string;
  creditRupees: string;
}

export const FinanceAccountingModule: React.FC = () => {
  const {
    sessionUser,
    sales,
    dailyExpenses,
    assets,
    bankAccounts,
    chartOfAccounts,
    journalEntries,
    selectedBranchId,
    postManualJournalEntry,
    addChartAccount,
  } = useBusinessOS();
  const [tab, setTab] = useState<'PNL' | 'CASHFLOW' | 'TRIAL' | 'LEDGER' | 'COA'>('PNL');
  const canEdit = sessionUser?.role !== 'AUDITOR';

  // Manual Journal Entry Form
  const [showJournalForm, setShowJournalForm] = useState(false);
  const [jvRef, setJvRef] = useState('JV-001');
  const [jvDate, setJvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [jvNarration, setJvNarration] = useState('');
  const [jvLines, setJvLines] = useState<JournalDraftLine[]>([
    { accountCode: '6400', debitRupees: '', creditRupees: '' },
    { accountCode: '1030', debitRupees: '', creditRupees: '' },
  ]);
  const [jvFeedback, setJvFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // Add Accounting Head Form (Chart of Accounts)
  const [showCoaForm, setShowCoaForm] = useState(false);
  const [coaCode, setCoaCode] = useState('');
  const [coaName, setCoaName] = useState('');
  const [coaType, setCoaType] = useState<Account['type']>('EXPENSE');
  const [coaFeedback, setCoaFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const scopedJournals = useMemo(
    () =>
      selectedBranchId === 'ALL'
        ? journalEntries
        : journalEntries.filter((je) => je.branchId === selectedBranchId),
    [journalEntries, selectedBranchId]
  );

  const pnl = useMemo(
    () =>
      buildProfitAndLoss({
        sales,
        expenses: dailyExpenses,
        assets,
        branchId: selectedBranchId,
        journalEntries: scopedJournals,
        chartOfAccounts,
      }),
    [sales, dailyExpenses, assets, selectedBranchId, scopedJournals, chartOfAccounts]
  );

  const trial = useMemo(() => computeTrialBalance(scopedJournals), [scopedJournals]);

  const cashFlow = useMemo(
    () =>
      buildCashFlowStatement({
        journalEntries: scopedJournals,
        chartOfAccounts,
        bankAccounts,
        branchId: selectedBranchId,
      }),
    [scopedJournals, chartOfAccounts, bankAccounts, selectedBranchId]
  );

  const openCashPreset = (preset: 'BANK_DEPOSIT' | 'SUPPLIER_PAY' | 'DRAWINGS') => {
    setJvFeedback(null);
    if (preset === 'BANK_DEPOSIT') {
      setJvNarration('Cash Sales Deposited to Business Bank');
      setJvLines([
        { accountCode: '1030', debitRupees: '', creditRupees: '' },
        { accountCode: '1010', debitRupees: '', creditRupees: '' },
      ]);
    } else if (preset === 'SUPPLIER_PAY') {
      setJvNarration('Supplier Invoice Payment');
      setJvLines([
        { accountCode: '2200', debitRupees: '', creditRupees: '' },
        { accountCode: '1030', debitRupees: '', creditRupees: '' },
      ]);
    } else {
      setJvNarration('Owner Capital Drawings');
      setJvLines([
        { accountCode: '3000', debitRupees: '', creditRupees: '' },
        { accountCode: '1030', debitRupees: '', creditRupees: '' },
      ]);
    }
    setShowJournalForm(true);
  };

  const draftTotals = useMemo(() => {
    const debitPaise = jvLines.reduce(
      (s, l) => s + Math.max(0, Math.round((Number(l.debitRupees) || 0) * 100)),
      0
    );
    const creditPaise = jvLines.reduce(
      (s, l) => s + Math.max(0, Math.round((Number(l.creditRupees) || 0) * 100)),
      0
    );
    return {
      debitPaise,
      creditPaise,
      balanced: debitPaise > 0 && debitPaise === creditPaise,
    };
  }, [jvLines]);

  const handlePostJournal = (e: React.FormEvent) => {
    e.preventDefault();
    setJvFeedback(null);
    const lines = jvLines.map((l) => {
      const acc = chartOfAccounts.find((a: Account) => a.code === l.accountCode);
      return {
        accountCode: l.accountCode,
        accountName: acc?.name || l.accountCode,
        debitPaise: Math.max(0, Math.round((Number(l.debitRupees) || 0) * 100)),
        creditPaise: Math.max(0, Math.round((Number(l.creditRupees) || 0) * 100)),
      };
    });
    const res = postManualJournalEntry({
      referenceId: jvRef,
      narration: jvNarration,
      date: jvDate,
      lines,
    });
    if (!res.ok) {
      setJvFeedback({ ok: false, msg: res.error || 'Could not post journal entry.' });
      return;
    }
    const nextNum = scopedJournals.filter((j) => j.id.startsWith('je_manual_')).length + 2;
    setJvRef(`JV-${String(nextNum).padStart(3, '0')}`);
    setJvNarration('');
    setJvLines([
      { accountCode: chartOfAccounts[0]?.code || '1010', debitRupees: '', creditRupees: '' },
      { accountCode: '1030', debitRupees: '', creditRupees: '' },
    ]);
    setJvFeedback({
      ok: true,
      msg: `Posted ${res.entry?.referenceId} (${formatINR(res.entry?.totalDebitPaise || 0)}).`,
    });
    setTab('LEDGER');
  };

  const handleAddAccountHead = (e: React.FormEvent) => {
    e.preventDefault();
    setCoaFeedback(null);
    const res = addChartAccount({ code: coaCode, name: coaName, type: coaType });
    if (!res.ok) {
      setCoaFeedback({ ok: false, msg: res.error || 'Could not add account head.' });
      return;
    }
    setCoaCode('');
    setCoaName('');
    setCoaFeedback({
      ok: true,
      msg: `Added ${res.account?.code} · ${res.account?.name}.`,
    });
  };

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
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setJvFeedback(null);
                setShowJournalForm((v) => !v);
              }}
              className="px-3 py-1.5 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              {showJournalForm ? 'Close Journal Entry' : 'New Journal Entry'}
            </button>
          )}
          <div className="flex gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
            {(
              [
                { id: 'PNL', label: 'Profit & Loss' },
                { id: 'CASHFLOW', label: 'Cash Flow' },
                { id: 'TRIAL', label: 'Trial Balance' },
                { id: 'LEDGER', label: 'General Ledger' },
                { id: 'COA', label: 'Chart of Accounts' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                  tab === t.id
                    ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                    : ''
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Manual Double-Entry Journal Voucher Form */}
      {canEdit && showJournalForm && (
        <form
          onSubmit={handlePostJournal}
          className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#6B1D2F]/30 space-y-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#6B1D2F] dark:text-[#EAB344]">
                Post Double-Entry Journal Voucher
              </h2>
              <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">
                Select any accounting head from Chart of Accounts; total Debits must equal total Credits.
              </p>
            </div>
            <span
              className={`font-mono-tabular font-semibold px-2.5 py-1 rounded ${
                draftTotals.balanced
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
              }`}
            >
              Dr {formatINR(draftTotals.debitPaise)} · Cr {formatINR(draftTotals.creditPaise)}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[#6B5D57] mb-1">Voucher Ref</label>
              <input
                value={jvRef}
                onChange={(e) => setJvRef(e.target.value)}
                placeholder="JV-001"
                required
                className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-[#6B5D57] mb-1">Entry Date</label>
              <input
                type="date"
                value={jvDate}
                onChange={(e) => setJvDate(e.target.value)}
                required
                className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-[#6B5D57] mb-1">Narration</label>
              <input
                value={jvNarration}
                onChange={(e) => setJvNarration(e.target.value)}
                placeholder="e.g. Opening cash deposit / Utility adjustment"
                required
                className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
              />
            </div>
          </div>

          <div className="space-y-2">
            {jvLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                <select
                  value={line.accountCode}
                  onChange={(e) =>
                    setJvLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, accountCode: e.target.value } : row))
                    )
                  }
                  className="sm:col-span-6 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                >
                  {chartOfAccounts.map((acc: Account) => (
                    <option key={acc.code} value={acc.code}>
                      {acc.code} · {acc.name} ({acc.type})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder="Debit (₹)"
                  value={line.debitRupees}
                  onChange={(e) =>
                    setJvLines((prev) =>
                      prev.map((row, i) =>
                        i === idx
                          ? { ...row, debitRupees: e.target.value, creditRupees: e.target.value ? '' : row.creditRupees }
                          : row
                      )
                    )
                  }
                  className="sm:col-span-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular text-right"
                />
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder="Credit (₹)"
                  value={line.creditRupees}
                  onChange={(e) =>
                    setJvLines((prev) =>
                      prev.map((row, i) =>
                        i === idx
                          ? { ...row, creditRupees: e.target.value, debitRupees: e.target.value ? '' : row.debitRupees }
                          : row
                      )
                    )
                  }
                  className="sm:col-span-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular text-right"
                />
                <div className="sm:col-span-2 flex justify-end">
                  {jvLines.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setJvLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-red-600"
                      aria-label="Remove line"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {jvFeedback && (
            <p className={jvFeedback.ok ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-red-600 font-semibold'}>
              {jvFeedback.msg}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() =>
                setJvLines((prev) => [
                  ...prev,
                  { accountCode: chartOfAccounts[0]?.code || '1010', debitRupees: '', creditRupees: '' },
                ])
              }
              className="px-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] font-semibold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add Line
            </button>
            <button
              type="submit"
              disabled={!draftTotals.balanced}
              className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white font-semibold disabled:opacity-40"
            >
              Post Balanced Entry
            </button>
          </div>
        </form>
      )}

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

      {tab === 'CASHFLOW' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-xs text-[#6B5D57]">Operating Cash Flow (CFO)</p>
              <p
                className={`text-xl font-bold font-mono-tabular mt-1 ${
                  cashFlow.operatingCashFlowPaise >= 0
                    ? 'text-[#1E4D3B] dark:text-[#6EE7B7]'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {formatINR(cashFlow.operatingCashFlowPaise)}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-xs text-[#6B5D57]">Investing Cash Flow (CFI)</p>
              <p className="text-xl font-bold font-mono-tabular mt-1">
                {formatINR(cashFlow.investingCashFlowPaise)}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-xs text-[#6B5D57]">Financing Cash Flow (CFF)</p>
              <p className="text-xl font-bold font-mono-tabular mt-1">
                {formatINR(cashFlow.financingCashFlowPaise)}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-xs text-[#6B5D57]">Net Ledger Cash &amp; Bank</p>
              <p className="text-xl font-bold font-mono-tabular mt-1 text-[#6B1D2F] dark:text-[#EAB344]">
                {formatINR(cashFlow.closingLedgerCashPaise)}
              </p>
              <p className="text-[11px] text-[#6B5D57] font-mono-tabular mt-0.5">
                Bank Register: {formatINR(cashFlow.registeredBankBalancePaise)}
              </p>
            </div>
          </div>

          {canEdit && (
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="font-semibold text-[#6B5D57] dark:text-[#B6A9A2]">
                Quick Cash / Bank Voucher Entry:
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => openCashPreset('BANK_DEPOSIT')}
                  className="px-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] font-semibold hover:border-[#6B1D2F]"
                >
                  + Cash Deposit to Bank
                </button>
                <button
                  type="button"
                  onClick={() => openCashPreset('SUPPLIER_PAY')}
                  className="px-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] font-semibold hover:border-[#6B1D2F]"
                >
                  + Supplier Payment
                </button>
                <button
                  type="button"
                  onClick={() => openCashPreset('DRAWINGS')}
                  className="px-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] font-semibold hover:border-[#6B1D2F]"
                >
                  + Owner Drawings
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 p-6 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3 text-sm">
              <h2 className="text-base font-bold pb-2 border-b border-[#E6DDD0] dark:border-[#2E2422]">
                Statement of Cash Flows (Direct Method)
              </h2>

              <p className="text-xs font-bold uppercase tracking-wider text-[#6B1D2F] dark:text-[#EAB344] pt-1">
                A. Cash Flows from Operating Activities
              </p>
              <div className="flex justify-between">
                <span>Receipts from POS &amp; Digital Sales (incl. GST)</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.cashReceiptsFromSalesPaise)}</span>
              </div>
              <div className="flex justify-between text-[#6B5D57]">
                <span>Less: Operating Expenses Paid</span>
                <span className="font-mono-tabular">-{formatINR(cashFlow.operatingExpensesPaidPaise)}</span>
              </div>
              <div className="flex justify-between text-[#6B5D57]">
                <span>Less: Staff Payroll Paid</span>
                <span className="font-mono-tabular">-{formatINR(cashFlow.payrollPaidPaise)}</span>
              </div>
              <div className="flex justify-between text-[#6B5D57]">
                <span>Less: Suppliers &amp; Direct Inventory Paid</span>
                <span className="font-mono-tabular">-{formatINR(cashFlow.supplierAndInventoryPaidPaise)}</span>
              </div>
              {cashFlow.otherOperatingCashPaise !== 0 && (
                <div className="flex justify-between text-[#6B5D57]">
                  <span>Other Operating Cash Adjustments</span>
                  <span className="font-mono-tabular">{formatINR(cashFlow.otherOperatingCashPaise)}</span>
                </div>
              )}
              <div className="flex justify-between font-semibold pt-2 border-t border-[#E6DDD0]/60">
                <span>Net Cash from Operating Activities (CFO)</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.operatingCashFlowPaise)}</span>
              </div>

              <p className="text-xs font-bold uppercase tracking-wider text-[#6B1D2F] dark:text-[#EAB344] pt-2">
                B. Cash Flows from Investing Activities
              </p>
              <div className="flex justify-between text-[#6B5D57]">
                <span>Fixed Assets &amp; Equipment (1500)</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.fixedAssetsCashPaise)}</span>
              </div>
              <div className="flex justify-between text-[#6B5D57]">
                <span>Security &amp; Rental Deposits (1300)</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.securityDepositsCashPaise)}</span>
              </div>
              <div className="flex justify-between font-semibold pt-2 border-t border-[#E6DDD0]/60">
                <span>Net Cash from Investing Activities (CFI)</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.investingCashFlowPaise)}</span>
              </div>

              <p className="text-xs font-bold uppercase tracking-wider text-[#6B1D2F] dark:text-[#EAB344] pt-2">
                C. Cash Flows from Financing Activities
              </p>
              <div className="flex justify-between text-[#6B5D57]">
                <span>Owner &amp; Partner Capital (3000)</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.capitalInjectionsCashPaise)}</span>
              </div>
              <div className="flex justify-between text-[#6B5D57]">
                <span>Business Loans Received / (Repaid) (2300)</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.loansNetCashPaise)}</span>
              </div>
              <div className="flex justify-between font-semibold pt-2 border-t border-[#E6DDD0]/60">
                <span>Net Cash from Financing Activities (CFF)</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.financingCashFlowPaise)}</span>
              </div>

              <div className="flex justify-between text-base font-bold pt-3 border-t-2 border-[#6B1D2F]">
                <span>Net Increase / (Decrease) in Cash &amp; Equivalents</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.netCashChangePaise)}</span>
              </div>
            </div>

            <div className="lg:col-span-5 p-6 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3 text-sm">
              <h2 className="text-base font-bold pb-2 border-b border-[#E6DDD0] dark:border-[#2E2422]">
                Cash &amp; Equivalents Position
              </h2>
              <div className="flex justify-between">
                <span>1010 · Cash in Hand (Sales Drawer)</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.cashInHandLedgerPaise)}</span>
              </div>
              <div className="flex justify-between">
                <span>1020 · Petty Cash Imprest Float</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.pettyCashLedgerPaise)}</span>
              </div>
              <div className="flex justify-between">
                <span>1030 · Business Bank Ledger</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.bankLedgerPaise)}</span>
              </div>
              <div className="flex justify-between">
                <span>1040 · UPI &amp; Card Clearing</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.upiClearingLedgerPaise)}</span>
              </div>
              <div className="flex justify-between font-bold pt-2 border-t border-[#E6DDD0] dark:border-[#2E2422]">
                <span>Closing Ledger Cash &amp; Equivalents</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.closingLedgerCashPaise)}</span>
              </div>
              <div className="flex justify-between text-xs text-[#6B5D57] pt-1">
                <span>Internal Contra Transfers (Cash &harr; Bank)</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.internalTransfersPaise)}</span>
              </div>
              <div className="flex justify-between text-xs text-[#6B5D57]">
                <span>Registered Bank Accounts Balance</span>
                <span className="font-mono-tabular">{formatINR(cashFlow.registeredBankBalancePaise)}</span>
              </div>
            </div>
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto space-y-3">
            <h3 className="text-sm font-bold">Cash &amp; Bank Movements Register</h3>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57]">
                  <th className="py-2">Date &amp; Ref</th>
                  <th className="py-2">Narration</th>
                  <th className="py-2">Activity</th>
                  <th className="py-2 text-right">Cash Impact</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {cashFlow.movements.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-xs text-[#6B5D57]">
                      No cash or bank movements recorded yet. Record POS sales, expenses, capital/assets, or use a quick cash voucher above.
                    </td>
                  </tr>
                ) : (
                  cashFlow.movements.map((m) => (
                    <tr key={m.journalId}>
                      <td className="py-2 text-xs font-mono-tabular">
                        {formatISTDate(m.date)} · {m.referenceId}
                      </td>
                      <td className="py-2 text-xs">{m.narration}</td>
                      <td className="py-2 text-xs font-semibold">{m.category}</td>
                      <td
                        className={`py-2 text-right font-mono-tabular text-xs font-semibold ${
                          m.category === 'CONTRA'
                            ? 'text-[#6B5D57]'
                            : m.amountPaise >= 0
                            ? 'text-[#1E4D3B] dark:text-[#6EE7B7]'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {m.category === 'CONTRA'
                          ? `Transfer ${formatINR(m.transferAmountPaise || 0)}`
                          : `${m.amountPaise >= 0 ? '+' : ''}${formatINR(m.amountPaise)}`}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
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
              {trial.rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-xs text-[#6B5D57]">
                    No posted ledger balances yet. Use &quot;New Journal Entry&quot; or record POS sales/expenses.
                  </td>
                </tr>
              ) : (
                trial.rows.map((r) => (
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
                ))
              )}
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
          {scopedJournals.length === 0 ? (
            <div className="p-6 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs text-[#6B5D57] flex items-center justify-between">
              <span>No general ledger journal entries recorded yet.</span>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setShowJournalForm(true)}
                  className="px-3 py-1.5 rounded-lg bg-[#1E4D3B] text-white font-semibold"
                >
                  + Post First Journal Entry
                </button>
              )}
            </div>
          ) : (
            scopedJournals.map((je) => (
              <div
                key={je.id}
                className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs space-y-2"
              >
                <div className="flex flex-wrap justify-between gap-2 font-semibold">
                  <span>
                    {je.referenceId} · {je.narration}
                  </span>
                  <span className="font-mono-tabular text-[#6B5D57]">
                    {formatISTDate(je.date)} · Posted by {je.postedBy}
                  </span>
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
            ))
          )}
        </div>
      )}

      {tab === 'COA' && (
        <div className="space-y-4">
          {canEdit && (
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold">Accounting Heads (Chart of Accounts)</h2>
                  <p className="text-[11px] text-[#6B5D57]">
                    Add custom ledger heads for Assets, Liabilities, Equity, Revenue, COGS, or Expenses.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCoaFeedback(null);
                    setShowCoaForm((v) => !v);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#1E4D3B] text-white font-semibold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {showCoaForm ? 'Close' : 'Add Account Head'}
                </button>
              </div>

              {showCoaForm && (
                <form onSubmit={handleAddAccountHead} className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-[#E6DDD0] dark:border-[#2E2422]">
                  <input
                    value={coaCode}
                    onChange={(e) => setCoaCode(e.target.value)}
                    placeholder="4-digit Code (e.g. 6700)"
                    maxLength={4}
                    required
                    className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                  />
                  <input
                    value={coaName}
                    onChange={(e) => setCoaName(e.target.value)}
                    placeholder="Account Head Name"
                    required
                    className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
                  />
                  <select
                    value={coaType}
                    onChange={(e) => setCoaType(e.target.value as Account['type'])}
                    className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
                  >
                    <option value="ASSET">ASSET</option>
                    <option value="LIABILITY">LIABILITY</option>
                    <option value="EQUITY">EQUITY</option>
                    <option value="REVENUE">REVENUE</option>
                    <option value="COGS">COGS</option>
                    <option value="EXPENSE">EXPENSE</option>
                  </select>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#6B1D2F] text-white font-semibold px-3 py-2"
                  >
                    Save Account Head
                  </button>
                </form>
              )}

              {coaFeedback && (
                <p className={coaFeedback.ok ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-red-600 font-semibold'}>
                  {coaFeedback.msg}
                </p>
              )}
            </div>
          )}

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {chartOfAccounts.map((acc: Account) => {
              const tbRow = trial.rows.find((r) => r.code === acc.code);
              const bal = tbRow
                ? acc.type === 'ASSET' || acc.type === 'COGS' || acc.type === 'EXPENSE'
                  ? tbRow.debitPaise - tbRow.creditPaise
                  : tbRow.creditPaise - tbRow.debitPaise
                : 0;
              return (
                <div
                  key={acc.code}
                  className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] text-xs space-y-1"
                >
                  <div className="flex justify-between gap-2">
                    <span>
                      <strong className="font-mono-tabular">{acc.code}</strong> · {acc.name}
                    </span>
                    <span className="text-[#6B5D57] shrink-0">{acc.type}</span>
                  </div>
                  <p className="font-mono-tabular text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">
                    Net Balance: {formatINR(bal)}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export const InvestmentAssetsModule: React.FC = () => {
  const {
    sessionUser,
    investments,
    assets,
    sales,
    dailyExpenses,
    journalEntries,
    chartOfAccounts,
    selectedBranchId,
    addInvestmentRecord,
    addFixedAsset,
  } = useBusinessOS();
  const canEdit = sessionUser?.role !== 'AUDITOR';

  const pnl = buildProfitAndLoss({
    sales,
    expenses: dailyExpenses,
    assets,
    branchId: selectedBranchId,
    journalEntries,
    chartOfAccounts,
  });
  const metrics = calculateInvestmentMetrics(investments, pnl.netProfitPaise * 12);

  // Add Capital / Loan Form
  const [showInvForm, setShowInvForm] = useState(false);
  const [investorName, setInvestorName] = useState('');
  const [invType, setInvType] = useState<InvestmentRecord['type']>('OWNER_CAPITAL');
  const [ownershipPct, setOwnershipPct] = useState('100');
  const [principalRupees, setPrincipalRupees] = useState('');
  const [interestPct, setInterestPct] = useState('0');
  const [invFunding, setInvFunding] = useState<'1030' | '1010'>('1030');
  const [invMsg, setInvMsg] = useState('');

  // Add Fixed Asset Form
  const [showAssetForm, setShowAssetForm] = useState(false);
  const [assetName, setAssetName] = useState('');
  const [assetQr, setAssetQr] = useState('');
  const [assetCategory, setAssetCategory] = useState('Kitchen Equipment');
  const [assetDate, setAssetDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [assetCostRupees, setAssetCostRupees] = useState('');
  const [assetLifeYears, setAssetLifeYears] = useState('5');
  const [assetMethod, setAssetMethod] = useState<'SLM' | 'WDV'>('SLM');
  const [assetWarranty, setAssetWarranty] = useState(() => new Date().toISOString().slice(0, 10));
  const [assetFunding, setAssetFunding] = useState<'1030' | '1010' | '2200'>('1030');
  const [assetMsg, setAssetMsg] = useState('');

  const handleSaveInvestment = (e: React.FormEvent) => {
    e.preventDefault();
    setInvMsg('');
    const principalPaise = Math.round((Number(principalRupees) || 0) * 100);
    const res = addInvestmentRecord({
      investorName,
      type: invType,
      ownershipPercent: Number(ownershipPct) || 0,
      principalPaise,
      interestRatePercent: Number(interestPct) || 0,
      fundingAccountCode: invFunding,
    });
    if (!res.ok) {
      setInvMsg(res.error || 'Error saving record.');
      return;
    }
    setInvestorName('');
    setPrincipalRupees('');
    setShowInvForm(false);
  };

  const handleSaveAsset = (e: React.FormEvent) => {
    e.preventDefault();
    setAssetMsg('');
    const purchaseCostPaise = Math.round((Number(assetCostRupees) || 0) * 100);
    const res = addFixedAsset({
      name: assetName,
      qrLabel: assetQr,
      category: assetCategory,
      purchaseDate: assetDate,
      purchaseCostPaise,
      usefulLifeYears: Number(assetLifeYears) || 5,
      depreciationMethod: assetMethod,
      warrantyUntil: assetWarranty,
      fundingAccountCode: assetFunding,
    });
    if (!res.ok) {
      setAssetMsg(res.error || 'Error saving fixed asset.');
      return;
    }
    setAssetName('');
    setAssetQr('');
    setAssetCostRupees('');
    setShowAssetForm(false);
  };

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
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Capital & Loan Register</h2>
            {canEdit && (
              <button
                type="button"
                onClick={() => setShowInvForm((v) => !v)}
                className="px-2.5 py-1 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                {showInvForm ? 'Close' : 'Add Capital / Loan'}
              </button>
            )}
          </div>

          {canEdit && showInvForm && (
            <form onSubmit={handleSaveInvestment} className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] space-y-2 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={investorName}
                  onChange={(e) => setInvestorName(e.target.value)}
                  placeholder="Investor / Lender Name"
                  required
                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                />
                <select
                  value={invType}
                  onChange={(e) => setInvType(e.target.value as InvestmentRecord['type'])}
                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                >
                  <option value="OWNER_CAPITAL">Owner Capital</option>
                  <option value="PARTNER_CAPITAL">Partner Capital</option>
                  <option value="BUSINESS_LOAN">Business Loan</option>
                  <option value="RENTAL_DEPOSIT">Rental Deposit</option>
                </select>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={principalRupees}
                  onChange={(e) => setPrincipalRupees(e.target.value)}
                  placeholder="Principal Amount (₹)"
                  required
                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 font-mono-tabular"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={ownershipPct}
                    onChange={(e) => setOwnershipPct(e.target.value)}
                    placeholder="Share %"
                    className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1.5 font-mono-tabular"
                  />
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    value={interestPct}
                    onChange={(e) => setInterestPct(e.target.value)}
                    placeholder="Int %"
                    className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1.5 font-mono-tabular"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <select
                  value={invFunding}
                  onChange={(e) => setInvFunding(e.target.value as '1030' | '1010')}
                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                >
                  <option value="1030">
                    {invType === 'RENTAL_DEPOSIT' ? 'Paid from Bank (1030)' : 'Deposit to Bank (1030)'}
                  </option>
                  <option value="1010">
                    {invType === 'RENTAL_DEPOSIT' ? 'Paid from Cash (1010)' : 'Deposit to Cash (1010)'}
                  </option>
                </select>
                <button type="submit" className="px-3 py-1.5 rounded bg-[#1E4D3B] text-white font-semibold">
                  Save & Post Journal
                </button>
              </div>
              {invMsg && <p className="text-red-600">{invMsg}</p>}
            </form>
          )}

          {investments.length === 0 ? (
            <p className="text-xs text-[#6B5D57]">No capital or loan records added yet.</p>
          ) : (
            investments.map((inv) => (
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
            ))
          )}
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">QR Fixed Asset Register</h2>
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <DocumentScannerButton
                  defaultType="FIXED_ASSET_INVOICE"
                  buttonLabel="Scan Asset Invoice (PDF/Photo)"
                  onSuccessNotice={setAssetMsg}
                />
                <button
                  type="button"
                  onClick={() => setShowAssetForm((v) => !v)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {showAssetForm ? 'Close' : 'Add Fixed Asset'}
                </button>
              </div>
            )}
          </div>

          {canEdit && showAssetForm && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <span className="text-[#6B5D57] self-center font-medium">Quick Presets:</span>
                <button
                  type="button"
                  onClick={() => {
                    setAssetName('Teak Wood Café Table & Chairs Set');
                    setAssetCategory('Furniture & Seating');
                    setAssetLifeYears('7');
                  }}
                  className="px-2 py-1 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] hover:opacity-80"
                >
                  Furniture & Seating
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAssetName('Brass Filter & Extraction Instrument Set');
                    setAssetCategory('Bar & Brewing Instruments');
                    setAssetLifeYears('5');
                  }}
                  className="px-2 py-1 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] hover:opacity-80"
                >
                  Bar/Brewing Instruments
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAssetName('Commercial Espresso & Grinder Machine');
                    setAssetCategory('Kitchen Heavy Machinery');
                    setAssetLifeYears('5');
                  }}
                  className="px-2 py-1 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] hover:opacity-80"
                >
                  Kitchen Machinery
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAssetName('Touch POS Terminal & Receipt Printer');
                    setAssetCategory('IT & POS Electronics');
                    setAssetLifeYears('3');
                  }}
                  className="px-2 py-1 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] hover:opacity-80"
                >
                  POS Electronics
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAssetName('Electrical Wiring & Power Panel Installation');
                    setAssetCategory('Leasehold Improvements (Electrical)');
                    setAssetLifeYears('10');
                  }}
                  className="px-2 py-1 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] hover:opacity-80"
                >
                  Electricals & Power
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAssetName('Plumbing, Drainage & Water Supply Fitout');
                    setAssetCategory('Leasehold Improvements (Plumbing)');
                    setAssetLifeYears('10');
                  }}
                  className="px-2 py-1 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] hover:opacity-80"
                >
                  Plumbing & Drainage
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAssetName('Initial Setup Contractor & Installation Labor');
                    setAssetCategory('Capitalized Setup & Labor');
                    setAssetLifeYears('10');
                  }}
                  className="px-2 py-1 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] hover:opacity-80"
                >
                  Initial Setup Labor
                </button>
              </div>
            <form onSubmit={handleSaveAsset} className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] space-y-2 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={assetName}
                  onChange={(e) => setAssetName(e.target.value)}
                  placeholder="Asset Name (e.g. Brass Filter Unit)"
                  required
                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                />
                <input
                  value={assetQr}
                  onChange={(e) => setAssetQr(e.target.value)}
                  placeholder="QR Label (optional)"
                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 font-mono-tabular"
                />
                <input
                  value={assetCategory}
                  onChange={(e) => setAssetCategory(e.target.value)}
                  placeholder="Category"
                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                />
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={assetCostRupees}
                  onChange={(e) => setAssetCostRupees(e.target.value)}
                  placeholder="Purchase Cost (₹)"
                  required
                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 font-mono-tabular"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={assetMethod}
                    onChange={(e) => setAssetMethod(e.target.value as 'SLM' | 'WDV')}
                    className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1.5"
                  >
                    <option value="SLM">SLM</option>
                    <option value="WDV">WDV</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={assetLifeYears}
                    onChange={(e) => setAssetLifeYears(e.target.value)}
                    placeholder="Life (yrs)"
                    className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1.5 font-mono-tabular"
                  />
                </div>
                <input
                  type="date"
                  value={assetDate}
                  onChange={(e) => setAssetDate(e.target.value)}
                  title="Purchase Date"
                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 font-mono-tabular"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <select
                    value={assetFunding}
                    onChange={(e) => setAssetFunding(e.target.value as '1030' | '1010' | '2200')}
                    className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1.5"
                  >
                    <option value="1030">Paid via Bank (1030)</option>
                    <option value="1010">Paid via Cash (1010)</option>
                    <option value="2200">On Credit / Payable (2200)</option>
                  </select>
                  <input
                    type="date"
                    value={assetWarranty}
                    onChange={(e) => setAssetWarranty(e.target.value)}
                    title="Warranty Until"
                    className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1.5 font-mono-tabular"
                  />
                </div>
                <button type="submit" className="px-3 py-1.5 rounded bg-[#1E4D3B] text-white font-semibold">
                  Save Asset & Post
                </button>
              </div>
              {assetMsg && <p className="text-red-600">{assetMsg}</p>}
            </form>
            </div>
          )}

          {assets.length === 0 ? (
            <p className="text-xs text-[#6B5D57]">No fixed assets registered yet.</p>
          ) : (
            assets.map((a) => (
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
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export const BankReconciliationModule: React.FC = () => {
  const {
    sessionUser,
    bankAccounts,
    bankTransactions,
    matchBankTransaction, journalEntries,
    addBankAccount,
    addBankTransaction,
  } = useBusinessOS();
  const canEdit = sessionUser?.role !== 'AUDITOR';
  const references = useMemo(()=>bankTransactions.map(tx=>{
    const outlet=bankAccounts.find(a=>a.id===tx.bankAccountId)?.branchId;
    if(!outlet || tx.status==='MATCHED')return [];
    return suggestBankReconciliationMatches(tx,journalEntries.filter(j=>j.branchId===outlet && j.referenceId)
      .flatMap(j=>j.lines.filter(line=>line.accountCode==='1030').map(line=>({
        id:j.referenceId,reference:j.referenceId,date:j.date.slice(0,10),
        amountPaise:tx.direction==='CREDIT'?line.debitPaise:line.creditPaise
      })).filter(row=>row.amountPaise>0))).slice(0,3);
  }),[bankTransactions,bankAccounts,journalEntries]);
  const [refInputs, setRefInputs] = useState<Record<string, string>>({});

  // Add Bank Account Form
  const [showAcctForm, setShowAcctForm] = useState(false);
  const [bankName, setBankName] = useState('');
  const [acctMasked, setAcctMasked] = useState('');
  const [openingBalRupees, setOpeningBalRupees] = useState('');
  const [acctMsg, setAcctMsg] = useState('');

  // Record Bank Transaction Form
  const [showTxForm, setShowTxForm] = useState(false);
  const [txBankId, setTxBankId] = useState('');
  const [txDate, setTxDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [txUtr, setTxUtr] = useState('');
  const [txDesc, setTxDesc] = useState('');
  const [txAmountRupees, setTxAmountRupees] = useState('');
  const [txDir, setTxDir] = useState<'CREDIT' | 'DEBIT'>('CREDIT');
  const [txMsg, setTxMsg] = useState('');

  const handleAddAccount = (e: React.FormEvent) => {
    e.preventDefault();
    setAcctMsg('');
    const res = addBankAccount({
      bankName,
      accountMasked: acctMasked,
      openingBalancePaise: Math.round((Number(openingBalRupees) || 0) * 100),
    });
    if (!res.ok) {
      setAcctMsg(res.error || 'Could not add bank account.');
      return;
    }
    setBankName('');
    setAcctMasked('');
    setOpeningBalRupees('');
    setShowAcctForm(false);
    if (res.account) setTxBankId(res.account.id);
  };

  const handleAddTx = (e: React.FormEvent) => {
    e.preventDefault();
    setTxMsg('');
    const targetBankId = txBankId || bankAccounts[0]?.id || '';
    const res = addBankTransaction({
      bankAccountId: targetBankId,
      date: txDate,
      utr: txUtr,
      description: txDesc,
      amountPaise: Math.round((Number(txAmountRupees) || 0) * 100),
      direction: txDir,
    });
    if (!res.ok) {
      setTxMsg(res.error || 'Could not add bank transaction.');
      return;
    }
    setTxUtr('');
    setTxDesc('');
    setTxAmountRupees('');
    setShowTxForm(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Bank Reconciliation</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            UTR & settlement matching · Manual approval required for uncertain matches
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <DocumentScannerButton
              defaultType="BANK_STATEMENT"
              buttonLabel="Scan / Upload Statement (PDF/CSV)"
              onSuccessNotice={setTxMsg}
            />
            <button
              type="button"
              onClick={() => setShowAcctForm((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] text-xs font-semibold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add Bank Account
            </button>
            <button
              type="button"
              onClick={() => setShowTxForm((v) => !v)}
              disabled={bankAccounts.length === 0}
              className="px-3 py-1.5 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" /> Record Bank Transaction
            </button>
          </div>
        )}
      </div>

      {canEdit && showAcctForm && (
        <form onSubmit={handleAddAccount} className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <input
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            placeholder="Bank Name (e.g. HDFC Business)"
            required
            className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
          />
          <input
            value={acctMasked}
            onChange={(e) => setAcctMasked(e.target.value)}
            placeholder="Account No (e.g. XXXX-4821)"
            required
            className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
          />
          <input
            type="number"
            min={0}
            step="0.01"
            value={openingBalRupees}
            onChange={(e) => setOpeningBalRupees(e.target.value)}
            placeholder="Opening Balance (₹)"
            className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
          />
          <button type="submit" className="rounded-lg bg-[#1E4D3B] text-white font-semibold px-3 py-2">
            Save Bank Account
          </button>
          {acctMsg && <p className="sm:col-span-4 text-red-600">{acctMsg}</p>}
        </form>
      )}

      {canEdit && showTxForm && bankAccounts.length > 0 && (
        <form onSubmit={handleAddTx} className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <select
            value={txBankId || bankAccounts[0]?.id || ''}
            onChange={(e) => setTxBankId(e.target.value)}
            className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
          >
            {bankAccounts.map((b) => (
              <option key={b.id} value={b.id}>
                {b.bankName} ({b.accountMasked})
              </option>
            ))}
          </select>
          <input
            type="date"
            value={txDate}
            onChange={(e) => setTxDate(e.target.value)}
            required
            className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
          />
          <input
            value={txUtr}
            onChange={(e) => setTxUtr(e.target.value)}
            placeholder="UTR / Settlement Ref"
            required
            className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
          />
          <input
            value={txDesc}
            onChange={(e) => setTxDesc(e.target.value)}
            placeholder="Description"
            className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
          />
          <div className="flex gap-2">
            <select
              value={txDir}
              onChange={(e) => setTxDir(e.target.value as 'CREDIT' | 'DEBIT')}
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
            >
              <option value="CREDIT">CREDIT (+)</option>
              <option value="DEBIT">DEBIT (-)</option>
            </select>
            <input
              type="number"
              min={1}
              step="0.01"
              value={txAmountRupees}
              onChange={(e) => setTxAmountRupees(e.target.value)}
              placeholder="Amount (₹)"
              required
              className="flex-1 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
            />
          </div>
          <button type="submit" className="rounded-lg bg-[#1E4D3B] text-white font-semibold px-3 py-2">
            Record Statement Entry
          </button>
          {txMsg && <p className="sm:col-span-3 text-red-600">{txMsg}</p>}
        </form>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {bankAccounts.length === 0 ? (
          <div className="sm:col-span-2 p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs text-[#6B5D57]">
            No bank accounts added yet. Click &quot;Add Bank Account&quot; to begin statement reconciliation.
          </div>
        ) : (
          bankAccounts.map((b) => (
            <div key={b.id} className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-xs text-[#6B5D57]">{b.bankName} ({b.accountMasked})</p>
              <p className="text-2xl font-bold font-mono-tabular mt-1">{formatINR(b.balancePaise)}</p>
            </div>
          ))
        )}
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
            {bankTransactions.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-xs text-[#6B5D57]">
                  No bank transactions recorded yet.
                </td>
              </tr>
            ) : (
              bankTransactions.map((tx,index) => (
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
                          disabled={!canEdit}
                          list={'matches-'+index}
                          placeholder="Ledger Ref"
                          value={refInputs[tx.id] ?? ''}
                          onChange={(e) =>
                            setRefInputs((prev) => ({ ...prev, [tx.id]: e.target.value }))
                          }
                          className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-1 text-xs font-mono-tabular w-32"
                        />
                        <datalist id={'matches-'+index}>
                          {references[index].map(match=><option key={match.recordId} value={match.recordId}>{match.reason}</option>)}
                        </datalist>
                        <button disabled={!canEdit || !refInputs[tx.id]?.trim()}
                          onClick={() =>
                            matchBankTransaction(tx.id, refInputs[tx.id] || '')
                          }
                          className="px-2.5 py-1 rounded bg-[#1E4D3B] text-white text-xs font-semibold"
                        >
                          Approve Match
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
