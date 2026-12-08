import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useBusinessOS } from '../store/BusinessOSContext';
import { getApiAuthHeaders } from '../lib/apiClient';
import {
  buildProfitAndLoss,
  buildYearOverYearRevenueSeries,
  calculateInvestmentMetrics,
  YoyRevenuePoint,
} from '../engines/accountingEngine';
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
    journalEntries,
    chartOfAccounts,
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
    alertTasks,
    acknowledgeAlertTask,
    resolveAlertTask,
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
        journalEntries,
        chartOfAccounts,
      }),
    [sales, dailyExpenses, assets, selectedBranchId, journalEntries, chartOfAccounts]
  );

  const invMetrics = useMemo(
    () => calculateInvestmentMetrics(investments, pnl.netProfitPaise * 12),
    [investments, pnl.netProfitPaise]
  );

  const yoySummary = useMemo(() => {
    if (sales.length === 0) {
      const months = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
      return {
        series: months.map((month, monthIndex) => ({
          month,
          monthIndex,
          priorYearPaise: 0,
          currentYearPaise: null,
          priorYearRupees: 0,
          currentYearRupees: null,
          yoyGrowthPct: null,
        })),
        priorYtdPaise: 0,
        currentYtdPaise: 0,
        overallYoYGrowthPct: 0,
        bestMonthLabel: '—',
        bestMonthGrowthPct: 0,
      };
    }
    return buildYearOverYearRevenueSeries({
      sales,
      branchIds: branches.map((b) => b.id),
      selectedBranchId,
    });
  }, [sales, branches, selectedBranchId]);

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
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'OWNER',
        }),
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
          }% · Food Cost ${foodCostPct}% · ${expiringLicences} statutory licence(s) expiring soon · ${alertTasks.length} open operational alert(s).`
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
            Live authorized business records · Valayapatty, Namakkal · IST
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

          {branches.length > 1 ? (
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
          ) : (
            <div className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3 py-1.5 text-xs font-medium">
              {branches[0]?.name || 'Valayapatty'}
            </div>
          )}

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

      {/* Primary KPI Grid (Clickable Deep-Links) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => setActiveModule('pos_billing')}
          className="text-left p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] hover:border-[#6B1D2F] transition"
        >
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] flex items-center justify-between">
            <span>{period === 'TODAY' ? "Today's Gross Sales" : period === 'MONTH' ? 'Monthly Run-Rate' : 'Annualized Sales'}</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-[#6B1D2F]" />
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
        </button>

        <button
          type="button"
          onClick={() => setActiveModule('recipes_production')}
          className="text-left p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] hover:border-[#6B1D2F] transition"
        >
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] flex items-center justify-between">
            <span>Gross Profit & Food Cost</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-[#6B1D2F]" />
          </p>
          <p className="text-2xl font-bold font-mono-tabular mt-1">
            {formatINR(pnl.grossProfitPaise)}
          </p>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] mt-1 font-mono-tabular">
            Margin {pnl.grossMarginPct}% · Food Cost {foodCostPct}%
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveModule('finance_accounting')}
          className="text-left p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] hover:border-[#6B1D2F] transition"
        >
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] flex items-center justify-between">
            <span>Bank Balance & Petty Cash</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-[#6B1D2F]" />
          </p>
          <p className="text-2xl font-bold font-mono-tabular mt-1">
            {formatINRCompact(bankBalancePaise)}
          </p>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] mt-1 font-mono-tabular">
            Petty Float: {formatINR(pettyRemainingPaise)} / {formatINR(activeBranch.pettyCashFloatPaise)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveModule('inventory')}
          className="text-left p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] hover:border-[#6B1D2F] transition"
        >
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] flex items-center justify-between">
            <span>FIFO Inventory & Recovery</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-[#6B1D2F]" />
          </p>
          <p className="text-2xl font-bold font-mono-tabular mt-1">
            {formatINR(inventoryValuationPaise)}
          </p>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] mt-1 font-mono-tabular">
            Capital Recovered: {formatINRCompact(invMetrics.totalRecoveredPaise)}
          </p>
        </button>
      </div>

      {/* Year-over-Year Revenue Growth Trend */}
      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold flex items-center gap-2 text-[#231917] dark:text-[#F7F1E8]">
              <TrendingUp className="w-4 h-4 text-[#6B1D2F] dark:text-[#EAB344]" />
              {language === 'ta'
                ? 'ஆண்டுக்கு ஆண்டு வருவாய் வளர்ச்சி (FY 2025-26 vs FY 2026-27)'
                : 'Year-over-Year Revenue Growth (FY 2025-26 vs FY 2026-27)'}
            </h3>
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] mt-0.5">
              Net revenue excl. GST · {branches.length > 1 && selectedBranchId === 'ALL' ? 'All Branches Consolidated' : activeBranch.name} · Live POS linked
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#6B5D57] dark:text-[#B6A9A2]">
                FY 2026-27 YTD
              </p>
              <p className="text-lg font-bold font-mono-tabular text-[#231917] dark:text-[#F7F1E8]">
                {formatINRCompact(yoySummary.currentYtdPaise)}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#6B5D57] dark:text-[#B6A9A2]">
                Prior YTD
              </p>
              <p className="text-lg font-bold font-mono-tabular text-[#6B5D57] dark:text-[#B6A9A2]">
                {formatINRCompact(yoySummary.priorYtdPaise)}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#6B5D57] dark:text-[#B6A9A2]">
                YoY Growth
              </p>
              <p
                className={`text-lg font-bold font-mono-tabular ${
                  yoySummary.overallYoYGrowthPct >= 0
                    ? 'text-[#1E4D3B] dark:text-[#6EE7B7]'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {yoySummary.overallYoYGrowthPct >= 0 ? '+' : ''}
                {yoySummary.overallYoYGrowthPct}%
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#6B5D57] dark:text-[#B6A9A2]">
                Peak Month
              </p>
              <p className="text-lg font-bold font-mono-tabular text-[#6B1D2F] dark:text-[#EAB344]">
                {yoySummary.bestMonthLabel} (+{yoySummary.bestMonthGrowthPct}%)
              </p>
            </div>
          </div>
        </div>

        <div className="h-72 w-full pt-2">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={yoySummary.series}
              margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E6DDD0" vertical={false} opacity={0.45} />
              <XAxis
                dataKey="month"
                tick={{ fontSize: 11, fill: '#6B5D57' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                yAxisId="rev"
                tickFormatter={(val: number) =>
                  val >= 100000 ? `₹${(val / 100000).toFixed(1)}L` : `₹${Math.round(val / 1000)}k`
                }
                tick={{ fontSize: 11, fill: '#6B5D57' }}
                axisLine={false}
                tickLine={false}
                width={54}
              />
              <YAxis
                yAxisId="growth"
                orientation="right"
                tickFormatter={(val: number) => `${val}%`}
                tick={{ fontSize: 11, fill: '#D99B26' }}
                axisLine={false}
                tickLine={false}
                width={42}
              />
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const point = payload[0]?.payload as YoyRevenuePoint | undefined;
                  if (!point) return null;
                  return (
                    <div className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#1D1716] px-3 py-2.5 text-xs shadow-sm space-y-1">
                      <p className="font-semibold text-[#231917] dark:text-[#F7F1E8]">{label}</p>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-[#6B5D57] dark:text-[#B6A9A2]">FY 2025-26:</span>
                        <span className="font-mono-tabular font-semibold">
                          {formatINR(point.priorYearPaise)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-[#6B1D2F] dark:text-[#EAB344]">FY 2026-27:</span>
                        <span className="font-mono-tabular font-semibold">
                          {point.currentYearPaise !== null ? formatINR(point.currentYearPaise) : 'Pending'}
                        </span>
                      </div>
                      {point.yoyGrowthPct !== null && (
                        <div className="flex items-center justify-between gap-4 border-t border-[#E6DDD0] dark:border-[#2E2422] pt-1">
                          <span className="text-[#1E4D3B] dark:text-[#6EE7B7]">YoY Δ:</span>
                          <span className="font-mono-tabular font-bold text-[#1E4D3B] dark:text-[#6EE7B7]">
                            {point.yoyGrowthPct >= 0 ? '+' : ''}
                            {point.yoyGrowthPct}%
                          </span>
                        </div>
                      )}
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
              <Bar
                yAxisId="rev"
                dataKey="priorYearRupees"
                name="FY 2025-26 (Prior)"
                fill="#D6C8B8"
                radius={[4, 4, 0, 0]}
                maxBarSize={22}
              />
              <Bar
                yAxisId="rev"
                dataKey="currentYearRupees"
                name="FY 2026-27 (Current)"
                fill="#6B1D2F"
                radius={[4, 4, 0, 0]}
                maxBarSize={22}
              />
              <Line
                yAxisId="growth"
                type="monotone"
                dataKey="yoyGrowthPct"
                name="YoY Growth (%)"
                stroke="#1E4D3B"
                strokeWidth={2.5}
                dot={{ r: 3.5, fill: '#D99B26', stroke: '#1E4D3B', strokeWidth: 1.5 }}
                activeDot={{ r: 5, fill: '#D99B26', stroke: '#1E4D3B', strokeWidth: 2 }}
                connectNulls={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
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
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {alertTasks.length === 0 ? (
                <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] text-xs text-[#1E4D3B] dark:text-[#6EE7B7]">
                  All operational checks clear — zero open alerts.
                </div>
              ) : (
                alertTasks.slice(0, 5).map((task) => (
                  <div
                    key={task.id}
                    className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] flex items-start justify-between gap-2.5 text-xs"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          task.severity === 'CRITICAL'
                            ? 'text-red-600'
                            : task.severity === 'WARNING'
                            ? 'text-amber-600'
                            : 'text-[#6B1D2F]'
                        }`}
                      />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setActiveModule(task.targetModule)}
                          className="font-semibold text-left hover:underline"
                        >
                          {task.title}
                        </button>
                        <p className="text-[#6B5D57] dark:text-[#B6A9A2] mt-0.5">{task.detail}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {task.status === 'OPEN' && (
                        <button
                          type="button"
                          onClick={() => acknowledgeAlertTask(task.id)}
                          className="px-2 py-1 rounded border border-[#E6DDD0] dark:border-[#2E2422] text-[10px] font-semibold"
                        >
                          Ack
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => resolveAlertTask(task.id)}
                        className="px-2 py-1 rounded bg-[#1E4D3B] text-white text-[10px] font-semibold"
                      >
                        Resolve
                      </button>
                    </div>
                  </div>
                ))
              )}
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
