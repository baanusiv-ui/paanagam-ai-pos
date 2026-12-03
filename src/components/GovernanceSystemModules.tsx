import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Download,
  HardDrive,
  KeyRound,
  Lock,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { BomReportKey, buildAll13BomReports } from '../engines/bomEngine';
import { DEFAULT_WHATSAPP_TEMPLATES } from '../engines/whatsappEngine';
import {
  ReceiptLanguage,
  WhatsAppAutomationKey,
  WhatsAppOutboxItem,
  WhatsAppOutboxStatus,
} from '../types/domain';
import { formatINR, formatISTDate, formatISTTime, normalizeIndianPhone } from '../utils/formatters';
import {
  canConfigureWhatsApp,
  canManageBomAndCosting,
  canViewFinancialSecrets,
} from '../utils/rbac';
import { WhatsAppGeminiChatbot } from './WhatsAppGeminiChatbot';
import { BrandLoyaltyConfigModule } from './BrandLoyaltyConfigModule';
import { IntegrationCentre } from './IntegrationCentre';
import { BackupRestorePreview } from '../services/backupRecoveryService';
import { getApiAuthHeaders } from '../lib/apiClient';

export const ComplianceBranchesFranchiseModule: React.FC<{
  mode: 'compliance_licences' | 'branch_management' | 'franchise_management';
}> = ({ mode }) => {
  const { licences, branches, sales } = useBusinessOS();

  if (mode === 'compliance_licences') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold">Statutory Compliance & Licences Register</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            India & Tamil Nadu regulatory tracker · 90/60/30/15/7/3/1-day automated alerts
          </p>
        </div>
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57]">
                <th className="py-2">Licence / Registration</th>
                <th className="py-2">Number</th>
                <th className="py-2">Authority</th>
                <th className="py-2">Expiry</th>
                <th className="py-2 text-right">Renewal Fee</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
              {licences.map((l) => (
                <tr key={l.id}>
                  <td className="py-2.5 text-xs font-semibold">{l.name}</td>
                  <td className="py-2.5 font-mono-tabular text-xs">{l.licenceNumber}</td>
                  <td className="py-2.5 text-xs text-[#6B5D57]">{l.authority}</td>
                  <td className="py-2.5 font-mono-tabular text-xs">{l.expiryDate}</td>
                  <td className="py-2.5 text-right font-mono-tabular text-xs">
                    {formatINR(l.renewalFeePaise)}
                  </td>
                  <td className="py-2.5 text-xs font-semibold">{l.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">
          {mode === 'franchise_management'
            ? 'Franchise Governance & Royalty Engine'
            : 'Multi-Branch Network & Geofencing'}
        </h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Tenant-isolated branch accounts, 50m GPS store coordinates & franchise royalty benchmarking
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {branches.map((b) => {
          const bSales = sales
            .filter((s) => s.branchId === b.id)
            .reduce((sum, s) => sum + s.totalPaise, 0);
          const royaltyDue = b.isFranchise ? Math.round((bSales * b.royaltyPercent) / 100) : 0;
          return (
            <div
              key={b.id}
              className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2"
            >
              <div className="flex justify-between text-xs text-[#6B5D57]">
                <span className="font-mono-tabular">{b.code}</span>
                <span>{b.isFranchise ? 'Franchise' : 'Owned'}</span>
              </div>
              <h3 className="font-bold text-base">{b.name}</h3>
              <p className="text-xs text-[#6B5D57]">{b.address}</p>
              <div className="pt-2 border-t border-[#E6DDD0]/60 dark:border-[#2E2422] text-xs space-y-1 font-mono-tabular">
                <p>GPS: {b.lat}, {b.lng} ({b.geofenceRadiusMeters}m)</p>
                <p>Petty Float: {formatINR(b.pettyCashFloatPaise)}</p>
                {b.isFranchise && (
                  <p className="text-[#6B1D2F] dark:text-[#EAB344]">
                    Royalty ({b.royaltyPercent}%): {formatINR(royaltyDue)}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ReportsModule: React.FC = () => {
  const {
    sessionUser,
    sales,
    dailyExpenses,
    batches,
    products,
    recipes,
    ingredients,
    productionBatches,
    stockMovements,
    wastageRecords,
    physicalCounts,
    selectedBranchId,
  } = useBusinessOS();
  const canFinancial = sessionUser ? canViewFinancialSecrets(sessionUser.role) : false;
  const canBomReports = sessionUser
    ? canManageBomAndCosting(sessionUser.role) || canFinancial
    : false;
  const [selectedReportKey, setSelectedReportKey] = useState<BomReportKey>('product_bom');

  const bomReports = useMemo(
    () =>
      buildAll13BomReports({
        products,
        recipes,
        ingredients,
        batches,
        sales,
        productionBatches,
        stockMovements,
        wastageRecords,
        physicalCounts,
        branchId: selectedBranchId,
        canViewFinancials: canFinancial,
      }),
    [
      products,
      recipes,
      ingredients,
      batches,
      sales,
      productionBatches,
      stockMovements,
      wastageRecords,
      physicalCounts,
      selectedBranchId,
      canFinancial,
    ]
  );

  const visibleBomReports = useMemo(
    () =>
      canBomReports
        ? bomReports
        : bomReports.filter((r) => !r.financialRestricted),
    [bomReports, canBomReports]
  );

  const activeReport =
    visibleBomReports.find((r) => r.key === selectedReportKey) ||
    visibleBomReports[0];

  const downloadCsv = (filename: string, rows: (string | number)[][]) => {
    const csv = rows
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Enterprise Reports & Exports (13 BOM + ERP Registers)</h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Role-enforced CSV exports · Restricted recipe costing, wastage variance & profitability reports hidden from Cashiers
        </p>
      </div>

      {/* Legacy Financial & FIFO Registers */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
          <h3 className="font-semibold text-sm">FIFO Inventory Valuation CSV</h3>
          <p className="text-xs text-[#6B5D57]">Batch quantities, unit cost & expiry schedule.</p>
          <button
            onClick={() =>
              downloadCsv('paanagam_fifo_inventory.csv', [
                ['Batch', 'IngredientId', 'RemainingQty', 'UnitCostPaise', 'Expiry'],
                ...batches.map((b) => [
                  b.batchCode,
                  b.ingredientId,
                  String(b.remainingQty),
                  canFinancial ? String(b.unitCostPaise) : 'Restricted',
                  b.expiryDate || '',
                ]),
              ])
            }
            className="px-3.5 py-2 rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
        </div>

        {canFinancial ? (
          <>
            <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
              <h3 className="font-semibold text-sm">Sales & GST Register CSV</h3>
              <p className="text-xs text-[#6B5D57]">Bill numbers, GST, COGS & payment methods.</p>
              <button
                onClick={() =>
                  downloadCsv('paanagam_sales_gst.csv', [
                    ['BillNo', 'Branch', 'OrderType', 'SubtotalINR', 'GST_INR', 'TotalINR', 'Payment'],
                    ...sales.map((s) => [
                      s.billNumber,
                      s.branchId,
                      s.orderType,
                      (s.subtotalPaise / 100).toFixed(2),
                      (s.taxPaise / 100).toFixed(2),
                      (s.totalPaise / 100).toFixed(2),
                      s.paymentMethod,
                    ]),
                  ])
                }
                className="px-3.5 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
            </div>
            <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
              <h3 className="font-semibold text-sm">Daily Expenses CSV</h3>
              <p className="text-xs text-[#6B5D57]">Approved operating expenses by category.</p>
              <button
                onClick={() =>
                  downloadCsv('paanagam_expenses.csv', [
                    ['Category', 'Payee', 'Description', 'AmountINR'],
                    ...dailyExpenses.map((e) => [
                      e.category,
                      e.payee,
                      e.description,
                      (e.amountPaise / 100).toFixed(2),
                    ]),
                  ])
                }
                className="px-3.5 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
            </div>
          </>
        ) : (
          <div className="md:col-span-2 p-5 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] text-xs text-[#6B5D57] flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0 text-[#6B1D2F]" />
            <span>
              Financial, Recipe Costing, Wastage Loss & Margin Reports are restricted for your role ({sessionUser?.role}).
            </span>
          </div>
        )}
      </div>

      {/* All 13 BOM, Costing, Production & Variance Reports */}
      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">
              Multi-Level BOM, Production & Costing Intelligence ({visibleBomReports.length}/13 Reports)
            </h2>
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              Select any report below to preview live branch metrics and export CSV
            </p>
          </div>
          {activeReport && (
            <button
              type="button"
              onClick={() =>
                downloadCsv(`paanagam_${activeReport.key}.csv`, [
                  activeReport.headers,
                  ...activeReport.rows,
                ])
              }
              className="px-3.5 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Export {activeReport.key}.csv
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {visibleBomReports.map((rep) => (
            <button
              key={rep.key}
              type="button"
              onClick={() => setSelectedReportKey(rep.key)}
              className={`p-2.5 rounded-lg border text-left text-xs transition ${
                activeReport?.key === rep.key
                  ? 'border-[#6B1D2F] bg-[#6B1D2F]/10 font-semibold text-[#6B1D2F] dark:text-[#EAB344]'
                  : 'border-[#E6DDD0] dark:border-[#2E2422] hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]'
              }`}
            >
              <div className="truncate">{rep.title}</div>
              <div className="text-[11px] text-[#6B5D57] mt-0.5 font-mono-tabular">
                {rep.rows.length} rows {rep.financialRestricted ? '· Restricted Financial' : ''}
              </div>
            </button>
          ))}
        </div>

        {activeReport && (
          <div className="overflow-x-auto border border-[#E6DDD0] dark:border-[#2E2422] rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-[#FAF6F0] dark:bg-[#261E1D]">
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                  {activeReport.headers.map((h) => (
                    <th key={h} className="py-2.5 px-3 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {activeReport.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={activeReport.headers.length}
                      className="py-6 text-center text-[#6B5D57]"
                    >
                      No records for this branch yet.
                    </td>
                  </tr>
                ) : (
                  activeReport.rows.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="py-2 px-3 font-mono-tabular">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

interface ServerVaultStatus {
  credentialsConfigured: boolean;
  readPermissionReady: boolean;
  sendPermissionReady: boolean;
  tokenStatus: 'NOT_CONFIGURED' | 'VALID' | 'EXPIRED' | 'MOCK';
  backendReachable: boolean;
  lastHealthCheckAt: string | null;
  vaultFlags?: {
    intelligenceSharedSecretConfigured: boolean;
  };
}

export const IntegrationControlModule: React.FC = () => {
  const {
    isOnline,
    sessionUser,
    whatsappConfig,
    whatsappOutbox,
    branches,
    intelligenceConnection,
    intelligenceSyncQueue,
    realtimeSyncState,
    retryRealtimeAnalysisSync,
    retryFailedIntelligenceSync,
    updateWhatsAppConfig,
    toggleWhatsAppAutomation,
    disableAllWhatsAppAutomations,
    appendWhatsAppOutboxItem,
    retryWhatsAppMessage,
    reconcileUnknownWhatsApp,
    syncedSopRecipes,
    lastSyncedSopAt,
    sopSyncStatus,
    isSyncingSops,
    syncRemoteSops,
  } = useBusinessOS();
  const [retryingAllBanner, setRetryingAllBanner] = useState(false);

  const [activeTab, setActiveTab] = useState<
    'ECOSYSTEM_HUB' | 'WHATSAPP_CONFIG' | 'BRAND_LOYALTY' | 'WHATSAPP_DASHBOARD' | 'WHATSAPP_CHATBOT' | 'OTHER_INTEGRATIONS'
  >('ECOSYSTEM_HUB');
  const [testResult, setTestResult] = useState<string | null>(null);
  const [serverStatus, setServerStatus] = useState<ServerVaultStatus | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | WhatsAppOutboxStatus>('ALL');
  const [billFilter, setBillFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');

  // Send Approved Test Message state
  const [testPhoneInput, setTestPhoneInput] = useState('+91 7871797171');
  const [testConsentChecked, setTestConsentChecked] = useState(false);
  const [testSendFeedback, setTestSendFeedback] = useState<string | null>(null);

  const isAdmin = sessionUser ? canConfigureWhatsApp(sessionUser.role) : false;

  const refreshServerStatus = async () => {
    try {
      const resp = await fetch('/api/integrations/whatsapp/status', {
        headers: getApiAuthHeaders({ 'x-paanagam-role': sessionUser?.role || 'CASHIER' }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as ServerVaultStatus;
        setServerStatus(data);
      }
    } catch {
      // Offline / unreachable
    }
  };

  useEffect(() => {
    refreshServerStatus();
  }, [sessionUser?.role]);

  const filteredOutbox = useMemo(() => {
    return whatsappOutbox.filter((m) => {
      const sOk = statusFilter === 'ALL' || m.status === statusFilter;
      const bOk = branchFilter === 'ALL' || m.branchId === branchFilter;
      const billOk =
        !billFilter.trim() ||
        (m.billNumber || '').toLowerCase().includes(billFilter.trim().toLowerCase()) ||
        m.recipientPhone.includes(billFilter.trim());
      return sOk && bOk && billOk;
    });
  }, [whatsappOutbox, statusFilter, branchFilter, billFilter]);

  const counts = useMemo(() => {
    const c = { QUEUED: 0, SENT: 0, DELIVERED: 0, READ: 0, FAILED: 0, PENDING: 0, UNKNOWN: 0 };
    for (const m of whatsappOutbox) {
      if (m.status in c) c[m.status as keyof typeof c] += 1;
    }
    return c;
  }, [whatsappOutbox]);

  const estimatedCostPaise = useMemo(() => {
    return whatsappOutbox
      .filter((m) => ['SENT', 'DELIVERED', 'READ'].includes(m.status))
      .reduce(
        (sum, m) =>
          sum +
          (m.category === 'MARKETING'
            ? whatsappConfig.estimatedMarketingCostPaise
            : whatsappConfig.estimatedUtilityCostPaise),
        0
      );
  }, [whatsappOutbox, whatsappConfig]);

  const enabledSwitchCount = useMemo(
    () => Object.values(whatsappConfig.automations).filter((a) => a.enabled).length,
    [whatsappConfig.automations]
  );

  const handleTestBackend = async () => {
    setTestResult('Running authenticated health check...');
    try {
      const resp = await fetch('/api/integrations/whatsapp/test', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
        }),
      });
      const data = await resp.json();
      setTestResult(
        data.ok
          ? `Success (${data.mode}): ${data.message}`
          : `Check Result: ${data.error || 'Unable to verify'}`
      );
      await refreshServerStatus();
    } catch {
      setTestResult('Offline or backend unreachable.');
    }
  };

  const handleReconnectAuth = async () => {
    setTestResult('Refreshing Paanagam Intelligence gateway authorization...');
    try {
      const resp = await fetch('/api/integrations/whatsapp/reconnect', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
        }),
      });
      const data = await resp.json();
      setTestResult(data.ok ? data.message : data.error || 'Authorization refresh failed.');
      await refreshServerStatus();
    } catch {
      setTestResult('Unable to reach server for authorization refresh.');
    }
  };

  const handleSendApprovedTest = async () => {
    if (!isAdmin) return;
    const phoneCheck = normalizeIndianPhone(testPhoneInput);
    if (!phoneCheck.valid) {
      setTestSendFeedback(phoneCheck.error || 'Invalid Indian mobile number.');
      return;
    }
    if (!testConsentChecked) {
      setTestSendFeedback('Check recipient consent before dispatching a test template message.');
      return;
    }
    try {
      const resp = await fetch('/api/integrations/whatsapp/send-test', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
          'x-paanagam-uid': sessionUser?.uid || 'admin',
        }),
        body: JSON.stringify({
          recipientPhone: phoneCheck.e164,
          consentVerified: true,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setTestSendFeedback(data.error || 'Test dispatch failed.');
        return;
      }
      if (data.message) {
        appendWhatsAppOutboxItem(data.message as WhatsAppOutboxItem);
        setTestSendFeedback(
          `Logged test dispatch as ${data.message.status} to ${phoneCheck.display}.`
        );
      }
    } catch {
      setTestSendFeedback('Offline or server unavailable.');
    }
  };

  const allAutomations = Object.values(whatsappConfig.automations);
  const customerTransactional = allAutomations.filter(
    (a) => a.recipientType === 'CUSTOMER' && a.category === 'TRANSACTIONAL'
  );
  const customerMarketing = allAutomations.filter(
    (a) => a.recipientType === 'CUSTOMER' && a.category === 'MARKETING'
  );
  const adminAlerts = allAutomations.filter((a) => a.recipientType !== 'CUSTOMER');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">
            Ecosystem Integration Hub & Communications Gateway
          </h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Paanagam Intelligence Central Connection · Official Meta WhatsApp Cloud API delegated exclusively to Paanagam Intelligence · Zero client-side secret exposure
          </p>
        </div>
        <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
          <button
            onClick={() => setActiveTab('ECOSYSTEM_HUB')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${
              activeTab === 'ECOSYSTEM_HUB'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : ''
            }`}
          >
            Ecosystem Hub
          </button>
          <button
            onClick={() => setActiveTab('WHATSAPP_CONFIG')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${
              activeTab === 'WHATSAPP_CONFIG'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : ''
            }`}
          >
            WhatsApp Gateway ({enabledSwitchCount}/17 ON)
          </button>
          <button
            onClick={() => setActiveTab('BRAND_LOYALTY')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${
              activeTab === 'BRAND_LOYALTY'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : ''
            }`}
          >
            Brand & Loyalty Config
          </button>
          <button
            onClick={() => setActiveTab('WHATSAPP_DASHBOARD')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${
              activeTab === 'WHATSAPP_DASHBOARD'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : ''
            }`}
          >
            Delivery Logs ({whatsappOutbox.length})
          </button>
          <button
            onClick={() => setActiveTab('WHATSAPP_CHATBOT')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${
              activeTab === 'WHATSAPP_CHATBOT'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : ''
            }`}
          >
            Gemini Chatbot
          </button>
          <button
            onClick={() => setActiveTab('OTHER_INTEGRATIONS')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${
              activeTab === 'OTHER_INTEGRATIONS'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : ''
            }`}
          >
            Cloud, SOP & Hardware
          </button>
        </div>
      </div>

      {/* Live Intelligence Synchronization Status Strip (Visible across all Integration Control tabs) */}
      {(() => {
        const failedRealtime = realtimeSyncState.pendingEvents?.length ?? realtimeSyncState.pendingQueueLength;
        const failedHub = intelligenceSyncQueue.filter((q) => q.status !== 'SYNCED').length;
        const totalFailed = failedRealtime + failedHub;
        const lastUpdateTs =
          realtimeSyncState.lastSuccessfulTransferAt ||
          realtimeSyncState.lastBusinessUpdateAt ||
          intelligenceConnection.lastSyncedAt;

        return (
          <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`px-2.5 py-1 rounded font-mono font-semibold text-[11px] ${
                  !isOnline
                    ? 'bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/30'
                    : totalFailed > 0 || realtimeSyncState.status === 'ERROR'
                    ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30'
                    : 'bg-[#1E4D3B]/10 text-[#1E4D3B] dark:bg-[#1E4D3B]/30 dark:text-[#6EE7B7] border border-[#1E4D3B]/30'
                }`}
              >
                {!isOnline
                  ? 'OFFLINE'
                  : realtimeSyncState.isRetrying
                  ? 'SYNC RETRYING'
                  : totalFailed > 0
                  ? `SYNC DEGRADED (${totalFailed} FAILED/QUEUED)`
                  : `SYNC CONNECTED (${intelligenceConnection.status})`}
              </span>
              <span className="text-[#6B5D57] dark:text-[#B6A9A2] font-mono-tabular">
                Last Update:{' '}
                <strong className="text-[#231917] dark:text-[#F5EFEA]">
                  {lastUpdateTs ? formatISTTime(lastUpdateTs) : 'Awaiting POS event'}
                </strong>
              </span>
              <span className="text-[#6B5D57] dark:text-[#B6A9A2] font-mono-tabular">
                Failed Events:{' '}
                <strong className={totalFailed > 0 ? 'text-red-600 dark:text-red-400' : 'text-[#1E4D3B] dark:text-[#6EE7B7]'}>
                  {totalFailed}
                </strong>
              </span>
            </div>

            {totalFailed > 0 && (
              <button
                type="button"
                disabled={retryingAllBanner}
                onClick={async () => {
                  setRetryingAllBanner(true);
                  await Promise.all([retryRealtimeAnalysisSync(), retryFailedIntelligenceSync()]);
                  setRetryingAllBanner(false);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#6B1D2F] text-white font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retryingAllBanner ? 'animate-spin' : ''}`} />
                Retry All ({totalFailed})
              </button>
            )}
          </div>
        );
      })()}

      {activeTab === 'ECOSYSTEM_HUB' && <IntegrationCentre />}

      {activeTab === 'WHATSAPP_CONFIG' && (
        <div className="space-y-6">
          {!isAdmin && (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
              <span>
                Administrator Access Required: Only Owner, Admin, or Super Admin roles can modify WhatsApp API credentials, Business IDs, or automation switches.
              </span>
            </div>
          )}

          {/* Live Connection & Permission Status Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Integration State</p>
              <p className="font-bold text-sm mt-1">
                {whatsappConfig.enabled ? 'ENABLED' : 'DISABLED (Default)'}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Connection & Token</p>
              <p className="font-bold text-sm mt-1 font-mono-tabular">
                {serverStatus?.tokenStatus || (whatsappConfig.mockMode ? 'MOCK' : 'NOT_CONFIGURED')}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Read Scope (whatsapp:read)</p>
              <p className="font-bold text-sm mt-1">
                {serverStatus?.readPermissionReady ? 'Ready' : 'Needs Credentials'}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Send Scope (whatsapp:send)</p>
              <p className="font-bold text-sm mt-1">
                {serverStatus?.sendPermissionReady ? 'Ready' : 'Needs Credentials'}
              </p>
            </div>
          </div>

          {/* 1. Business IDs, Backend Endpoints & Receipt Defaults */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E6DDD0] dark:border-[#2E2422]">
              <div className="flex items-center gap-3">
                <MessageSquare className="w-6 h-6 text-[#1E4D3B]" />
                <div>
                  <h2 className="text-base font-bold">
                    Paanagam Intelligence — Official Meta WhatsApp Cloud API ({whatsappConfig.displayNumber})
                  </h2>
                  <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                    {whatsappConfig.mockMode ? 'Sandbox Safe Mode Active' : 'Live Paanagam Intelligence Gateway'} · Routing: {whatsappConfig.routingChannel}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={whatsappConfig.mockMode}
                    onChange={(e) => updateWhatsAppConfig({ mockMode: e.target.checked })}
                  />
                  Mock Safe Mode
                </label>
                <button
                  disabled={!isAdmin}
                  onClick={() => updateWhatsAppConfig({ enabled: !whatsappConfig.enabled })}
                  className={`px-4 py-2 rounded-lg text-xs font-semibold text-white disabled:opacity-50 ${
                    whatsappConfig.enabled ? 'bg-red-700' : 'bg-[#1E4D3B]'
                  }`}
                >
                  {whatsappConfig.enabled ? 'Disable Integration' : 'Enable Integration'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block text-[#6B5D57] mb-1">Central Intelligence Hub Status</label>
                <div className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular flex items-center justify-between gap-2">
                  <span>{intelligenceConnection.status}</span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('ECOSYSTEM_HUB')}
                    className="text-[#6B1D2F] dark:text-[#EAB344] font-semibold hover:underline"
                  >
                    Manage Hub
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Active Gateway Endpoint</label>
                <input
                  disabled
                  value={intelligenceConnection.endpointUrl || whatsappConfig.gatewayBaseUrl || 'Connect in Ecosystem Hub'}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular opacity-80"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Display Phone Number</label>
                <input
                  disabled={!isAdmin}
                  value={whatsappConfig.displayNumber}
                  onChange={(e) => updateWhatsAppConfig({ displayNumber: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Approved Receipt Template</label>
                <select
                  disabled={!isAdmin}
                  value={whatsappConfig.selectedReceiptTemplate}
                  onChange={(e) =>
                    updateWhatsAppConfig({ selectedReceiptTemplate: e.target.value })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
                >
                  {DEFAULT_WHATSAPP_TEMPLATES.map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.name} ({t.category})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Default Receipt Format</label>
                <select
                  disabled={!isAdmin}
                  value={whatsappConfig.defaultReceiptFormat}
                  onChange={(e) =>
                    updateWhatsAppConfig({
                      defaultReceiptFormat: e.target.value as 'TEXT' | 'PDF' | 'LINK' | 'TEMPLATE',
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
                >
                  <option value="TEXT">Formatted Text</option>
                  <option value="TEMPLATE">Approved Utility Template</option>
                  <option value="LINK">Secure Digital Receipt Link</option>
                  <option value="PDF">PDF Document (Requires Backend Ext)</option>
                </select>
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Default Receipt Language</label>
                <select
                  disabled={!isAdmin}
                  value={whatsappConfig.defaultLanguage}
                  onChange={(e) =>
                    updateWhatsAppConfig({
                      defaultLanguage: e.target.value as ReceiptLanguage,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
                >
                  <option value="bilingual">Bilingual (தமிழ் + English)</option>
                  <option value="ta">தமிழ் (Tamil)</option>
                  <option value="en">English</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                onClick={handleTestBackend}
                disabled={!isAdmin}
                className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold disabled:opacity-50"
              >
                Test Connection & MCP Readiness
              </button>
              <button
                onClick={handleReconnectAuth}
                disabled={!isAdmin}
                className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Reconnect Authorization
              </button>
              <button
                onClick={() => updateWhatsAppConfig({ enabled: false })}
                disabled={!isAdmin || !whatsappConfig.enabled}
                className="px-4 py-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-semibold disabled:opacity-40"
              >
                Disconnect Integration
              </button>
              {testResult && (
                <span className="text-xs text-[#1E4D3B] dark:text-[#6EE7B7]">{testResult}</span>
              )}
            </div>
          </div>

          {/* 2. Centralized Meta Cloud API Delegation Notice */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-2.5 max-w-2xl">
              <KeyRound className="w-5 h-5 text-[#6B1D2F] dark:text-[#EAB344] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-sm font-bold">
                  Meta WhatsApp Cloud API Credentials Managed by Paanagam Intelligence
                </h3>
                <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                  WABA IDs, Meta Business secrets, and Webhook tokens reside solely inside Paanagam Intelligence. POS stores only your receipt preferences and delivery outbox status (Hub Secret Vault: {serverStatus?.vaultFlags?.intelligenceSharedSecretConfigured ? 'Sealed' : 'Managed via Hub'}).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('ECOSYSTEM_HUB')}
              className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Open Intelligence Connection
            </button>
          </div>

          {/* 3. Send Approved Test Message */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
            <h3 className="text-base font-bold">Send Approved Test Message</h3>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center text-xs">
              <div className="md:col-span-4">
                <input
                  disabled={!isAdmin}
                  value={testPhoneInput}
                  onChange={(e) => setTestPhoneInput(e.target.value)}
                  placeholder="+91 9842211001"
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>
              <label className="md:col-span-5 flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={testConsentChecked}
                  onChange={(e) => setTestConsentChecked(e.target.checked)}
                />
                <span>Recipient opted in for test template ({whatsappConfig.selectedReceiptTemplate})</span>
              </label>
              <div className="md:col-span-3">
                <button
                  type="button"
                  disabled={!isAdmin}
                  onClick={handleSendApprovedTest}
                  className="w-full py-2 px-3 rounded-lg bg-[#1E4D3B] text-white font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" /> Send Test Template
                </button>
              </div>
            </div>
            {testSendFeedback && (
              <p className="text-xs text-[#6B1D2F] dark:text-[#EAB344]">{testSendFeedback}</p>
            )}
          </div>

          {/* 4. 17 Independent Automation Switches (ALL OFF BY DEFAULT) */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold">
                  Configurable Notification Automation (All 17 Switches OFF by Default)
                </h3>
                <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                  Every switch controls its workflow independently. Transactional utility notifications are strictly isolated from consent-gated marketing messages.
                </p>
              </div>
              {isAdmin && enabledSwitchCount > 0 && (
                <button
                  type="button"
                  onClick={() => disableAllWhatsAppAutomations()}
                  className="px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-semibold"
                >
                  Disable All 17 Automations
                </button>
              )}
            </div>

            {[
              { title: 'Customer Transactional Receipts & Orders', items: customerTransactional },
              { title: 'Customer Loyalty & Marketing (Consent + Opt-Out Enforced)', items: customerMarketing },
              { title: 'Administrator & Branch Operations Alerts', items: adminAlerts },
            ].map((section) => (
              <div key={section.title} className="space-y-2.5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6B5D57] dark:text-[#B6A9A2]">
                  {section.title} ({section.items.length})
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {section.items.map((pol) => (
                    <div
                      key={pol.key}
                      className="p-3.5 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{pol.label}</p>
                        <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] truncate">
                          {pol.category} · {pol.recipientType} · {pol.schedule} · {pol.templateName}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={pol.enabled}
                        aria-label={pol.label}
                        disabled={!isAdmin}
                        onClick={() =>
                          toggleWhatsAppAutomation(pol.key as WhatsAppAutomationKey, !pol.enabled)
                        }
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50 transition ${
                          pol.enabled
                            ? 'bg-[#1E4D3B] text-white'
                            : 'bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]'
                        }`}
                      >
                        {pol.enabled ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'BRAND_LOYALTY' && <BrandLoyaltyConfigModule />}

      {activeTab === 'WHATSAPP_DASHBOARD' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              { label: 'Queued', val: counts.QUEUED },
              { label: 'Pending', val: counts.PENDING },
              { label: 'Sent', val: counts.SENT },
              { label: 'Delivered', val: counts.DELIVERED },
              { label: 'Read', val: counts.READ },
              { label: 'Failed', val: counts.FAILED },
              { label: 'Est. Cost', val: formatINR(estimatedCostPaise) },
            ].map((k) => (
              <div
                key={k.label}
                className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]"
              >
                <p className="text-[11px] text-[#6B5D57]">{k.label}</p>
                <p className="text-lg font-bold font-mono-tabular mt-0.5">{k.val}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-3">
            <input
              value={billFilter}
              onChange={(e) => setBillFilter(e.target.value)}
              placeholder="Filter by Bill No or +91 phone..."
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3 py-2 text-xs"
            />
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3 py-2 text-xs"
            >
              <option value="ALL">All Branches</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'ALL' | WhatsAppOutboxStatus)
              }
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3 py-2 text-xs"
            >
              <option value="ALL">All Statuses</option>
              {(
                [
                  'DISABLED',
                  'PENDING',
                  'QUEUED',
                  'SENDING',
                  'SENT',
                  'DELIVERED',
                  'READ',
                  'FAILED',
                  'UNKNOWN',
                  'CANCELLED',
                ] as WhatsAppOutboxStatus[]
              ).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
            {filteredOutbox.length === 0 ? (
              <p className="text-sm text-[#6B5D57] py-6 text-center">
                No WhatsApp outbox records yet. Complete a POS sale and select "Send WhatsApp Receipt" to test delivery logging.
              </p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                    <th className="py-2">Bill & Time</th>
                    <th className="py-2">Recipient</th>
                    <th className="py-2">Format & Lang</th>
                    <th className="py-2">Status</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                  {filteredOutbox.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5">
                        <div className="font-mono-tabular font-semibold">{m.billNumber || m.purpose}</div>
                        <div className="text-[#6B5D57]">
                          {formatISTDate(m.createdAt)} {formatISTTime(m.createdAt)}
                        </div>
                      </td>
                      <td className="py-2.5 font-mono-tabular">{m.recipientPhone}</td>
                      <td className="py-2.5">
                        {m.format} · {m.language}
                      </td>
                      <td className="py-2.5 font-semibold">{m.status}</td>
                      <td className="py-2.5">
                        {m.status === 'FAILED' && (
                          <button
                            onClick={() => retryWhatsAppMessage(m.id)}
                            className="px-2.5 py-1 rounded bg-[#6B1D2F] text-white font-semibold"
                          >
                            Retry
                          </button>
                        )}
                        {m.status === 'UNKNOWN' && (
                          <div className="flex gap-1.5">
                            <button
                              onClick={() => reconcileUnknownWhatsApp(m.id, 'DELIVERED')}
                              className="px-2 py-1 rounded bg-[#1E4D3B] text-white"
                            >
                              Confirm Delivered
                            </button>
                            <button
                              onClick={() => reconcileUnknownWhatsApp(m.id, 'FAILED')}
                              className="px-2 py-1 rounded bg-red-700 text-white"
                            >
                              Mark Failed
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {activeTab === 'WHATSAPP_CHATBOT' && (
        <WhatsAppGeminiChatbot
          defaultPreset="WHATSAPP_CONCIERGE"
          onOpenWhatsAppSettings={() => setActiveTab('WHATSAPP_CONFIG')}
          onOpenDeliveryLogs={() => setActiveTab('WHATSAPP_DASHBOARD')}
        />
      )}

      {activeTab === 'OTHER_INTEGRATIONS' && (
        <div className="space-y-4 text-xs">
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <p className="font-semibold text-sm">Paanagam Intelligence SOP Mediation (Read-Only)</p>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                  {syncedSopRecipes.length} Cached Recipes
                </span>
              </div>
              <p className="text-[#6B5D57] dark:text-[#B6A9A2]">
                Hub: <code className="font-mono">paanagam-intelligence</code> · Route: <code className="font-mono">/api/intelligence/sop-recipes</code>
              </p>
              <p className="text-[11px] font-mono text-[#6B5D57] dark:text-[#B6A9A2]">
                Last Synced: {lastSyncedSopAt ? new Date(lastSyncedSopAt).toLocaleString() : 'Never synced'}
              </p>
              {sopSyncStatus && (
                <p
                  className={`text-[11px] font-mono ${
                    sopSyncStatus.startsWith('Error:')
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {sopSyncStatus}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => syncRemoteSops()}
              disabled={isSyncingSops}
              className="px-4 py-2 rounded-lg bg-[#6B1D2F] hover:bg-[#521523] text-white text-xs font-semibold transition disabled:opacity-50 shrink-0"
            >
              {isSyncingSops ? 'Fetching from server...' : 'Sync SOPs Now'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              { name: 'Firebase Auth & Cloud Firestore', status: 'Provisioned & Connected (Enterprise Edition)' },
              { name: 'Google Gemini AI (gemini-4-hydrogen)', status: 'Server-side Express Proxy Active (process.env.GEMINI_API_KEY)' },
              { name: 'Thermal Printer / Cash Drawer / Weighing Scale', status: 'Requires Authenticated Local Hardware Gateway' },
              { name: 'External SSD / NAS Physical Backup', status: 'Requires Local Backup Gateway Mounting' },
            ].map((item) => (
              <div
                key={item.name}
                className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-1"
              >
                <p className="font-semibold text-sm">{item.name}</p>
                <p className="text-[#6B5D57]">{item.status}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const BackupSelfHealingAdminModule: React.FC<{
  mode: 'backup_recovery' | 'self_healing' | 'system_admin';
}> = ({ mode }) => {
  const {
    healthIncidents,
    auditLogs,
    offlineOutbox,
    backupSnapshots,
    runSelfHealingCheck,
    syncOfflineOutboxNow,
    createBackupSnapshotNow,
    previewRestoreFromSnapshot,
    applyApprovedBackupRestore,
  } = useBusinessOS();

  const [restorePreview, setRestorePreview] = useState<BackupRestorePreview | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [adminView, setAdminView] = useState<'AUDIT_TRAIL' | 'INTEGRATION_CENTRE'>('AUDIT_TRAIL');

  if (mode === 'backup_recovery') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-[#1E4D3B]" />
              Independent Encrypted Backup & Disaster Recovery
            </h1>
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              Pre-upgrade recovery guard · Checksummed JSON snapshots · Non-destructive restore preview
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const snap = createBackupSnapshotNow('Manual Enterprise Recovery Checkpoint');
              setBackupNotice(`Created verified snapshot ${snap.backupId} (checksum: ${snap.checksum})`);
            }}
            className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <HardDrive className="w-3.5 h-3.5" /> Create Backup Snapshot Now
          </button>
        </div>

        {backupNotice && (
          <div className="p-3 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium">
            {backupNotice}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-1">
            <p className="font-semibold text-sm">1. Browser Encrypted Local Outbox</p>
            <p className="text-[#6B5D57]">AES-GCM 256 encrypted · {offlineOutbox.length} event(s)</p>
            <button
              onClick={() => syncOfflineOutboxNow()}
              className="mt-2 px-3 py-1.5 rounded bg-[#1E4D3B] text-white font-semibold"
            >
              Verify & Sync Outbox
            </button>
          </div>
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-1">
            <p className="font-semibold text-sm">2. Versioned Workspace Snapshots</p>
            <p className="text-[#1E4D3B] font-semibold">
              {backupSnapshots.length} Snapshot(s) Stored
            </p>
            <p className="text-[#6B5D57]">Pre-upgrade & manual snapshots with FNV-1a verification.</p>
          </div>
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-1">
            <p className="font-semibold text-sm">3. Cloud Firestore Persistence</p>
            <p className="text-[#1E4D3B] font-semibold">Online Persistence Active</p>
            <p className="text-[#6B5D57]">Supports hardware-independent restore.</p>
          </div>
        </div>

        {/* Saved Snapshots Table & Restore Preview */}
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
          <h2 className="text-base font-bold">Saved Workspace Recovery Snapshots</h2>
          <div className="space-y-2 text-xs">
            {backupSnapshots.map((snap) => (
              <div
                key={snap.backupId}
                className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <p className="font-semibold">
                    {snap.label} · v{snap.version}
                  </p>
                  <p className="text-[11px] font-mono text-[#6B5D57]">
                    {snap.checksum} · Products: {snap.recordCounts.products} · Ingredients: {snap.recordCounts.ingredients} · Recipes: {snap.recordCounts.recipes} · Sales: {snap.recordCounts.sales}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setRestorePreview(previewRestoreFromSnapshot(snap.backupId))}
                    className="px-3 py-1.5 rounded bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] font-semibold"
                  >
                    Preview Restore
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const json = JSON.stringify(snap, null, 2);
                      const blob = new Blob([json], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `${snap.backupId}.json`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="px-3 py-1.5 rounded bg-[#1E4D3B] text-white font-semibold"
                  >
                    Download JSON
                  </button>
                </div>
              </div>
            ))}
          </div>

          {restorePreview && (
            <div className="p-4 rounded-xl border border-[#6B1D2F]/40 bg-[#FAF6F0] dark:bg-[#261E1D] space-y-3 text-xs">
              <div className="flex justify-between items-center">
                <h3 className="font-bold">
                  Non-Destructive Restore Preview ({restorePreview.snapshot?.backupId || 'Unknown'})
                </h3>
                <button type="button" onClick={() => setRestorePreview(null)}>
                  Close
                </button>
              </div>
              <p className="font-mono">
                Checksum Valid: {restorePreview.valid ? 'YES' : 'NO'} · Target Time: {restorePreview.snapshot?.createdAt || 'N/A'}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {restorePreview.countsDelta.map((d) => {
                  const delta = d.backupCount - d.currentCount;
                  return (
                    <div key={d.entity} className="p-2 rounded bg-white dark:bg-[#1D1716]">
                      <p className="font-semibold capitalize">{d.entity}</p>
                      <p className="font-mono text-[11px]">
                        {d.currentCount} → {d.backupCount} ({delta >= 0 ? `+${delta}` : delta})
                      </p>
                    </div>
                  );
                })}
              </div>
              {restorePreview.conflictsDetected.length > 0 && (
                <p className="text-amber-700 dark:text-amber-400">
                  {restorePreview.conflictsDetected.join(' ')}
                </p>
              )}
              <button
                type="button"
                disabled={!restorePreview.valid || !restorePreview.snapshot}
                onClick={() => {
                  if (!restorePreview.snapshot) return;
                  const res = applyApprovedBackupRestore(restorePreview.snapshot.backupId);
                  setBackupNotice(
                    res.ok
                      ? 'Approved snapshot restored cleanly while preserving live POS sales.'
                      : `Error: ${res.error}`
                  );
                  setRestorePreview(null);
                }}
                className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white font-semibold disabled:opacity-50"
              >
                Apply Approved Non-Destructive Restore
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'self_healing') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <Activity className="w-5 h-5 text-[#6B1D2F]" />
              Paanagam Self-Healing AI Centre
            </h1>
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              Never alters approved financial records, submitted cash counts, or protected equipment power
            </p>
          </div>
          <button
            onClick={runSelfHealingCheck}
            className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Run Integrity Diagnostics
          </button>
        </div>

        <div className="space-y-3">
          {healthIncidents.map((inc) => (
            <div
              key={inc.id}
              className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex items-start justify-between gap-4 text-xs"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-semibold">
                  {inc.severity === 'CRITICAL' ? (
                    <ShieldAlert className="w-4 h-4 text-red-600" />
                  ) : inc.resolved ? (
                    <CheckCircle2 className="w-4 h-4 text-[#1E4D3B]" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-amber-600" />
                  )}
                  <span>{inc.component}</span>
                </div>
                <p>{inc.message}</p>
                <p className="text-[#6B5D57]">Action: {inc.autoActionTaken}</p>
              </div>
              <span className="font-mono-tabular text-[#6B5D57] whitespace-nowrap">
                {formatISTTime(inc.createdAt)}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">System Administration &amp; Ecosystem Control</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Role governance, financial year settings (Apr–Mar · INR · Asia/Kolkata), audit trail &amp; Integration Centre
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
          <button
            type="button"
            onClick={() => setAdminView('AUDIT_TRAIL')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
              adminView === 'AUDIT_TRAIL'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : 'text-[#6B5D57] dark:text-[#B6A9A2]'
            }`}
          >
            Immutable Audit Trail
          </button>
          <button
            type="button"
            onClick={() => setAdminView('INTEGRATION_CENTRE')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
              adminView === 'INTEGRATION_CENTRE'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : 'text-[#6B5D57] dark:text-[#B6A9A2]'
            }`}
          >
            Integration Centre
          </button>
        </div>
      </div>

      {adminView === 'INTEGRATION_CENTRE' ? (
        <IntegrationCentre />
      ) : (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57] dark:text-[#B6A9A2]">
                <th className="py-2">Time (IST)</th>
                <th className="py-2">Actor</th>
                <th className="py-2">Action</th>
                <th className="py-2">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
              {auditLogs.map((a) => (
                <tr key={a.id}>
                  <td className="py-2 font-mono-tabular whitespace-nowrap">
                    {formatISTTime(a.createdAt)}
                  </td>
                  <td className="py-2">
                    {a.actorName} ({a.actorRole})
                  </td>
                  <td className="py-2 font-mono-tabular font-semibold">{a.action}</td>
                  <td className="py-2 text-[#6B5D57] dark:text-[#B6A9A2]">{a.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
