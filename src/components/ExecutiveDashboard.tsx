import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { buildProfitAndLoss, calculateInvestmentMetrics } from '../engines/accountingEngine';
import { computeInventoryPlanningMetrics } from '../engines/bomEngine';
import { formatINR, formatINRCompact } from '../utils/formatters';
import { canViewFinancialSecrets } from '../utils/rbac';

export const ExecutiveDashboard: React.FC = () => {
  const {
    language,
    sessionUser,
    selectedBranchId,
    setSelectedBranchId,
    branches,
    sales,
    dailyExpenses,
    assets,
    batches,
    recipes,
    ingredients,
    products,
    bankAccounts,
    pettyCashExpenses,
    shifts,
    investments,
    housekeepingTasks,
    licences,
    healthIncidents,
    offlineOutbox,
    setActiveModule,
  } = useBusinessOS();

  const [period, setPeriod] = useState<'TODAY' | 'MONTH' | 'YEAR'>('TODAY');
  const [aiBrief, setAiBrief] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const canSeeFinancials = sessionUser ? canViewFinancialSecrets(sessionUser.role) : false;

  const planning = useMemo(
    () =>
      computeInventoryPlanningMetrics({
        ingredients,
        batches,
        recipes,
        products,
        sales,
        branchId: selectedBranchId,
      }),
    [ingredients, batches, recipes, products, sales, selectedBranchId]
  );

  const scopedSales = useMemo(
    () =>
      sales.filter(
        (s) =>
          (selectedBranchId === 'ALL' || s.branchId === selectedBranchId) &&
          s.paymentStatus !== 'REFUNDED'
      ),
    [sales, selectedBranchId]
  );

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

  const invMetrics = useMemo(
    () => calculateInvestmentMetrics(investments, pnl.netProfitPaise * 12),
    [investments, pnl.netProfitPaise]
  );

  const todaySalesPaise = scopedSales.reduce((s, x) => s + x.totalPaise, 0);
  const totalOrders = scopedSales.length;
  const avgOrderValuePaise = totalOrders > 0 ? Math.round(todaySalesPaise / totalOrders) : 0;

  const bankBalancePaise = bankAccounts
    .filter((b) => selectedBranchId === 'ALL' || b.branchId === selectedBranchId)
    .reduce((s, b) => s + b.balancePaise, 0);

  const inventoryValuationPaise = batches
    .filter((b) => selectedBranchId === 'ALL' || b.branchId === selectedBranchId)
    .reduce((s, b) => s + Math.round(b.remainingQty * b.unitCostPaise), 0);

  const pendingPettyPaise = pettyCashExpenses
    .filter(
      (p) =>
        (selectedBranchId === 'ALL' || p.branchId === selectedBranchId) &&
        !p.postedToDailyExpense &&
        p.approvalStatus === 'APPROVED'
    )
    .reduce((s, p) => s + p.amountPaise, 0);

  const activeBranch =
    branches.find((b) => b.id === selectedBranchId) || branches[0];
  const pettyRemainingPaise = Math.max(
    0,
    activeBranch.pettyCashFloatPaise - pendingPettyPaise
  );

  const foodCostPct =
    pnl.netSalesExclGstPaise > 0
      ? Number(((pnl.cogsPaise / pnl.netSalesExclGstPaise) * 100).toFixed(1))
      : 0;

  const expiringLicences = licences.filter((l) => l.status !== 'ACTIVE').length;
  const openHousekeeping = housekeepingTasks.filter((h) => h.status !== 'COMPLETED').length;
  const completedHousekeeping = housekeepingTasks.filter((h) => h.status === 'COMPLETED').length;
  const housekeepingScore =
    housekeepingTasks.length > 0
      ? Math.round((completedHousekeeping / housekeepingTasks.length) * 100)
      : 100;

  const closedVariancePaise = shifts
    .filter((s) => s.status === 'CLOSED')
    .reduce((sum, s) => sum + (s.cashVariancePaise ?? 0), 0);

  if (!canSeeFinancials) {
    return (
      <div className="p-6 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
        <h2 className="text-lg font-semibold text-[#6B1D2F] dark:text-[#EAB344]">
          Executive Financial Metrics Restricted
        </h2>
        <p className="text-sm text-[#6B5D57] dark:text-[#B6A9A2]">
          Your active role ({sessionUser?.role}) does not have permission to view aggregate sales, bank balances, profit, or margin figures. Use POS & Billing or Blind Shift Closing.
        </p>
      </div>
    );
  }

  const handleGenerateAiSummary = async () => {
    setAiLoading(true);
    try {
      const resp = await fetch('/api/ai/advise', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'OWNER',
        },
        body: JSON.stringify({
          language,
          question:
            'Provide a concise 4-point executive management summary covering sales, gross margin, inventory/energy alerts, and top recommended action.',
          businessContext: {
            branch: selectedBranchId,
            todaySalesPaise,
            netSalesExclGstPaise: pnl.netSalesExclGstPaise,
            grossProfitPaise: pnl.grossProfitPaise,
            netProfitPaise: pnl.netProfitPaise,
            foodCostPct,
            inventoryValuationPaise,
            expiringLicences,
            openIncidents: healthIncidents.filter((i) => !i.resolved).length,
          },
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.answer) {
        setAiBrief(data.answer);
      } else {
        setAiBrief(
          `Rule-Based Summary (Cloud AI unavailable: ${
            data.error || 'Offline'
          }): Net Sales ${formatINR(pnl.netSalesExclGstPaise)} · Gross Margin ${
            pnl.grossMarginPct
          }% · Food Cost ${foodCostPct}% · ${expiringLicences} statutory licence(s) expiring soon · Check Deep Freezer 400L energy anomaly (+41% over baseline).`
        );
      }
    } catch {
      setAiBrief(
        `Offline Rule-Based Summary: Net Sales ${formatINR(
          pnl.netSalesExclGstPaise
        )} · Gross Profit ${formatINR(pnl.grossProfitPaise)} · ${expiringLicences} licence renewal(s) pending review.`
      );
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Workspace Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#231917] dark:text-[#F7F1E8]">
            {language === 'ta' ? 'நிர்வாக முகப்பு' : 'Executive Business Cockpit'}
          </h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] mt-0.5">
            Live authorized business records · Valayapatty, Salem & Madurai Pilot · IST
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#F3ECE1] dark:bg-[#261E1D] rounded-lg">
            {(['TODAY', 'MONTH', 'YEAR'] as const).map((p) => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition whitespace-nowrap ${
                  period === p
                    ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                    : 'text-[#6B5D57] dark:text-[#B6A9A2]'
                }`}
              >
                {p === 'TODAY' ? 'Today' : p === 'MONTH' ? 'Month' : 'FY 2026-27'}
              </button>
            ))}
          </div>

          <select
            value={selectedBranchId}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3 py-1.5 text-xs font-medium"
          >
            <option value="ALL">All Branches (Consolidated)</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <button
            onClick={handleGenerateAiSummary}
            disabled={aiLoading}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold hover:opacity-90 whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {aiLoading ? 'Analyzing...' : 'AI Executive Summary'}
          </button>
        </div>
      </div>

      {planning.summary.semiFinishedReorderAlertsCount > 0 && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 animate-pulse" />
            <span>
              <strong>Production Reorder Alert: </strong>{' '}
              {planning.summary.semiFinishedReorderAlertsCount} semi-finished product(s) have fallen below reorder level based on current daily consumption trends.
            </span>
          </div>
          <button
            onClick={() => setActiveModule('recipes_production')}
            className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold whitespace-nowrap"
          >
            Open Production Module
          </button>
        </div>
      )}

      {aiBrief && (
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#D99B26]/50 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#6B1D2F] dark:text-[#EAB344]">
              Paanagam AI Executive Brief
            </span>
            <button
              onClick={() => setAiBrief(null)}
              className="text-xs text-[#6B5D57] hover:underline"
            >
              Dismiss
            </button>
          </div>
          <p className="text-sm leading-relaxed whitespace-pre-line">{aiBrief}</p>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            {period === 'TODAY' ? "Today's Gross Sales" : period === 'MONTH' ? 'Monthly Run-Rate' : 'Annualized Sales'}
          </p>
          <p className="text-2xl font-bold font-mono-tabular mt-1">
            {formatINR(
              period === 'TODAY'
                ? todaySalesPaise
                : period === 'MONTH'
                ? todaySalesPaise * 28
                : todaySalesPaise * 335
            )}
          </p>
          <p className="text-xs text-[#1E4D3B] dark:text-[#6EE7B7] mt-1">
            {totalOrders} orders · AOV {formatINR(avgOrderValuePaise)}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">Gross Profit & Food Cost</p>
          <p className="text-2xl font-bold font-mono-tabular mt-1">
            {formatINR(pnl.grossProfitPaise)}
          </p>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] mt-1 font-mono-tabular">
            Margin {pnl.grossMarginPct}% · Food Cost {foodCostPct}%
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">Bank Balance & Petty Cash</p>
          <p className="text-2xl font-bold font-mono-tabular mt-1">
            {formatINRCompact(bankBalancePaise)}
          </p>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] mt-1 font-mono-tabular">
            Petty Float: {formatINR(pettyRemainingPaise)} / {formatINR(activeBranch.pettyCashFloatPaise)}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">FIFO Inventory & Recovery</p>
          <p className="text-2xl font-bold font-mono-tabular mt-1">
            {formatINR(inventoryValuationPaise)}
          </p>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] mt-1 font-mono-tabular">
            Capital Recovered: {formatINRCompact(invMetrics.totalRecoveredPaise)}
          </p>
        </div>
      </div>

      {/* Operational Health & Branch Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#6B1D2F]" />
              Branch Financial & Operational Matrix
            </h3>
            <button
              onClick={() => setActiveModule('finance_accounting')}
              className="text-xs font-medium text-[#6B1D2F] dark:text-[#EAB344] flex items-center gap-1 hover:underline"
            >
              Open P&L <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                  <th className="py-2 pr-3">Branch</th>
                  <th className="py-2 px-3">Model</th>
                  <th className="py-2 px-3 text-right">Petty Float</th>
                  <th className="py-2 px-3 text-right">Recorded Sales</th>
                  <th className="py-2 pl-3 text-right">Geofence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {branches.map((b) => {
                  const bSales = sales
                    .filter((s) => s.branchId === b.id)
                    .reduce((sum, s) => sum + s.totalPaise, 0);
                  return (
                    <tr key={b.id} className="hover:bg-[#FAF6F0]/60 dark:hover:bg-[#261E1D]/60">
                      <td className="py-2.5 pr-3">
                        <div className="font-medium">{b.name}</div>
                        <div className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">{b.city}</div>
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        {b.isFranchise ? `Franchise (${b.royaltyPercent}% Royalty)` : 'Company Owned'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular">
                        {formatINR(b.pettyCashFloatPaise)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold">
                        {formatINR(bSales)}
                      </td>
                      <td className="py-2.5 pl-3 text-right font-mono-tabular text-xs">
                        {b.geofenceRadiusMeters}m
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
          <h3 className="text-base font-semibold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#1E4D3B]" />
            Operational Readiness & Alerts
          </h3>
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between py-2 border-b border-[#E6DDD0]/60 dark:border-[#2E2422]">
              <span className="text-[#6B5D57] dark:text-[#B6A9A2]">Shift Cash Variance (Closed)</span>
              <span className="font-mono-tabular font-semibold">{formatINR(closedVariancePaise)}</span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-[#E6DDD0]/60 dark:border-[#2E2422]">
              <span className="text-[#6B5D57] dark:text-[#B6A9A2]">Housekeeping Hygiene Score</span>
              <span className="font-mono-tabular font-semibold">{housekeepingScore}% ({openHousekeeping} open)</span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-[#E6DDD0]/60 dark:border-[#2E2422]">
              <span className="text-[#6B5D57] dark:text-[#B6A9A2]">Statutory Compliance Alerts</span>
              <button
                onClick={() => setActiveModule('compliance_licences')}
                className="font-mono-tabular font-semibold text-amber-700 dark:text-amber-400 hover:underline"
              >
                {expiringLicences} Expiring Soon
              </button>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-[#E6DDD0]/60 dark:border-[#2E2422]">
              <span className="text-[#6B5D57] dark:text-[#B6A9A2]">Encrypted Sync Outbox</span>
              <span className="font-mono-tabular font-semibold">
                {offlineOutbox.filter((o) => o.status === 'QUEUED').length} Pending
              </span>
            </div>
            <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] flex items-start gap-2.5 text-xs">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">BlueStar Deep Freezer 400L Energy Anomaly</p>
                <p className="text-[#6B5D57] dark:text-[#B6A9A2] mt-0.5">
                  Consuming 5.8 kWh vs 4.1 kWh baseline. Protected cutoff lock active — inspection ticket queued.
                </p>
              </div>
            </div>
          </div>
          <div className="flex gap-2 pt-1">
            <button
              onClick={() => setActiveModule('pos_billing')}
              className="flex-1 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Wallet className="w-3.5 h-3.5" /> Open POS Terminal
            </button>
            <button
              onClick={() => setActiveModule('integration_control')}
              className="flex-1 py-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-semibold"
            >
              WhatsApp & Integrations
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
