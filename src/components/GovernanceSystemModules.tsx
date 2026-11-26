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
  Trash2,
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
    auth0ClientIdConfigured: boolean;
    auth0ClientIdMask?: string;
    auth0ClientSecretConfigured: boolean;
    whatsappApiKeyConfigured: boolean;
    metaAppSecretConfigured: boolean;
    webhookVerifyTokenConfigured: boolean;
  };
}

export const IntegrationControlModule: React.FC = () => {
  const {
    sessionUser,
    whatsappConfig,
    whatsappOutbox,
    branches,
    updateWhatsAppConfig,
    toggleWhatsAppAutomation,
    disableAllWhatsAppAutomations,
    appendWhatsAppOutboxItem,
    retryWhatsAppMessage,
    reconcileUnknownWhatsApp,
  } = useBusinessOS();

  const [activeTab, setActiveTab] = useState<
    'WHATSAPP_CONFIG' | 'WHATSAPP_DASHBOARD' | 'WHATSAPP_CHATBOT' | 'OTHER_INTEGRATIONS'
  >('WHATSAPP_CONFIG');
  const [testResult, setTestResult] = useState<string | null>(null);
  const [serverStatus, setServerStatus] = useState<ServerVaultStatus | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | WhatsAppOutboxStatus>('ALL');
  const [billFilter, setBillFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');

  // Write-only API Key / Credential Vault Inputs (never stored in browser storage or echoed back)
  const [auth0ClientIdInput, setAuth0ClientIdInput] = useState('');
  const [auth0ClientSecretInput, setAuth0ClientSecretInput] = useState('');
  const [whatsappApiKeyInput, setWhatsappApiKeyInput] = useState('');
  const [metaAppSecretInput, setMetaAppSecretInput] = useState('');
  const [webhookVerifyTokenInput, setWebhookVerifyTokenInput] = useState('');
  const [vaultFeedback, setVaultFeedback] = useState<string | null>(null);
  const [vaultSaving, setVaultSaving] = useState(false);

  // Send Approved Test Message state
  const [testPhoneInput, setTestPhoneInput] = useState('+91 7871797171');
  const [testConsentChecked, setTestConsentChecked] = useState(false);
  const [testSendFeedback, setTestSendFeedback] = useState<string | null>(null);

  const isAdmin = sessionUser ? canConfigureWhatsApp(sessionUser.role) : false;

  const refreshServerStatus = async () => {
    try {
      const resp = await fetch('/api/integrations/whatsapp/status', {
        headers: { 'x-paanagam-role': sessionUser?.role || 'CASHIER' },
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
        headers: {
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
        },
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
    setTestResult('Refreshing Auth0 M2M authorization...');
    try {
      const resp = await fetch('/api/integrations/whatsapp/reconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
        },
      });
      const data = await resp.json();
      setTestResult(data.ok ? data.message : data.error || 'Authorization refresh failed.');
      await refreshServerStatus();
    } catch {
      setTestResult('Unable to reach server for authorization refresh.');
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setVaultSaving(true);
    setVaultFeedback(null);
    try {
      const resp = await fetch('/api/integrations/whatsapp/credentials', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
        },
        body: JSON.stringify({
          auth0ClientId: auth0ClientIdInput,
          auth0ClientSecret: auth0ClientSecretInput,
          whatsappApiKey: whatsappApiKeyInput,
          metaAppSecret: metaAppSecretInput,
          webhookVerifyToken: webhookVerifyTokenInput,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setVaultFeedback(data.error || 'Could not update credentials.');
      } else {
        setAuth0ClientIdInput('');
        setAuth0ClientSecretInput('');
        setWhatsappApiKeyInput('');
        setMetaAppSecretInput('');
        setWebhookVerifyTokenInput('');
        setVaultFeedback('API keys sealed in server-side AES-256-GCM vault (never stored in browser).');
        await refreshServerStatus();
      }
    } catch {
      setVaultFeedback('Server unavailable while saving encrypted credentials.');
    } finally {
      setVaultSaving(false);
    }
  };

  const handleClearVault = async () => {
    if (!isAdmin) return;
    try {
      const resp = await fetch('/api/integrations/whatsapp/credentials', {
        method: 'DELETE',
        headers: { 'x-paanagam-role': sessionUser?.role || 'CASHIER' },
      });
      if (resp.ok) {
        setVaultFeedback('Vaulted runtime credentials cleared from server memory.');
        await refreshServerStatus();
      }
    } catch {
      setVaultFeedback('Could not clear server credential vault.');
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
        headers: {
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
          'x-paanagam-uid': sessionUser?.uid || 'admin',
        },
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
            Settings → Integrations → WhatsApp Business
          </h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Official Meta Cloud API via authenticated Render MCP backend · Disabled by default · Zero client-side secret exposure
          </p>
        </div>
        <div className="flex gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
          <button
            onClick={() => setActiveTab('WHATSAPP_CONFIG')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${
              activeTab === 'WHATSAPP_CONFIG'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : ''
            }`}
          >
            WhatsApp Settings ({enabledSwitchCount}/17 ON)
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
            Cloud, AI & Hardware
          </button>
        </div>
      </div>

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
                    WhatsApp Business Account & Business IDs ({whatsappConfig.displayNumber})
                  </h2>
                  <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                    {whatsappConfig.mockMode ? 'Sandbox Safe Mode Active' : 'Live Render MCP Mode'} · GitHub Ref: {whatsappConfig.backendBranch}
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
                <label className="block text-[#6B5D57] mb-1">Render Backend URL</label>
                <input
                  disabled={!isAdmin}
                  value={whatsappConfig.backendUrl}
                  onChange={(e) => updateWhatsAppConfig({ backendUrl: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">MCP Endpoint</label>
                <input
                  disabled={!isAdmin}
                  value={whatsappConfig.mcpEndpoint}
                  onChange={(e) => updateWhatsAppConfig({ mcpEndpoint: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Meta Graph API Version</label>
                <input
                  disabled={!isAdmin}
                  value={whatsappConfig.apiVersion}
                  onChange={(e) => updateWhatsAppConfig({ apiVersion: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">WhatsApp Phone Number ID</label>
                <input
                  disabled={!isAdmin}
                  value={whatsappConfig.phoneNumberId}
                  onChange={(e) => updateWhatsAppConfig({ phoneNumberId: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">WhatsApp Business Account ID (WABA)</label>
                <input
                  disabled={!isAdmin}
                  value={whatsappConfig.wabaId}
                  onChange={(e) => updateWhatsAppConfig({ wabaId: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Meta Business ID</label>
                <input
                  disabled={!isAdmin}
                  value={whatsappConfig.metaBusinessId}
                  onChange={(e) => updateWhatsAppConfig({ metaBusinessId: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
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
                <label className="block text-[#6B5D57] mb-1">Auth0 Issuer</label>
                <input
                  disabled={!isAdmin}
                  value={whatsappConfig.auth0Issuer}
                  onChange={(e) => updateWhatsAppConfig({ auth0Issuer: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">OAuth Resource / Audience</label>
                <input
                  disabled={!isAdmin}
                  value={whatsappConfig.oauthResource}
                  onChange={(e) => updateWhatsAppConfig({ oauthResource: e.target.value })}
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

          {/* 2. Secure Server-Side API Keys & OAuth Credentials Vault */}
          <form
            onSubmit={handleSaveCredentials}
            className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E6DDD0] dark:border-[#2E2422]">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-[#6B1D2F] dark:text-[#EAB344]" />
                <div>
                  <h3 className="text-base font-bold">
                    Secure API Keys & OAuth Credentials (Server-Side Vault Only)
                  </h3>
                  <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                    Write-only inputs sealed with AES-256-GCM on the server (`process.env` overrides). Never written to browser storage, Firestore, or client logs.
                  </p>
                </div>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={handleClearVault}
                  className="px-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium flex items-center gap-1.5 hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clear Runtime Vault
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="flex justify-between text-[#6B5D57] mb-1">
                  <span>Auth0 POS Client ID</span>
                  <span className="font-mono-tabular">
                    {serverStatus?.vaultFlags?.auth0ClientIdConfigured
                      ? `Configured (${serverStatus.vaultFlags.auth0ClientIdMask || 'Masked'})`
                      : 'Not Configured'}
                  </span>
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  disabled={!isAdmin}
                  value={auth0ClientIdInput}
                  onChange={(e) => setAuth0ClientIdInput(e.target.value)}
                  placeholder="Enter AUTH0_POS_CLIENT_ID to update"
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>

              <div>
                <label className="flex justify-between text-[#6B5D57] mb-1">
                  <span>Auth0 POS Client Secret</span>
                  <span className="font-mono-tabular">
                    {serverStatus?.vaultFlags?.auth0ClientSecretConfigured
                      ? 'Configured'
                      : 'Not Configured'}
                  </span>
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  disabled={!isAdmin}
                  value={auth0ClientSecretInput}
                  onChange={(e) => setAuth0ClientSecretInput(e.target.value)}
                  placeholder="Enter AUTH0_POS_CLIENT_SECRET"
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>

              <div>
                <label className="flex justify-between text-[#6B5D57] mb-1">
                  <span>Meta WhatsApp Cloud API Key / Token</span>
                  <span className="font-mono-tabular">
                    {serverStatus?.vaultFlags?.whatsappApiKeyConfigured
                      ? 'Configured'
                      : 'Not Configured'}
                  </span>
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  disabled={!isAdmin}
                  value={whatsappApiKeyInput}
                  onChange={(e) => setWhatsappApiKeyInput(e.target.value)}
                  placeholder="Enter WHATSAPP_CLOUD_API_KEY"
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>

              <div>
                <label className="flex justify-between text-[#6B5D57] mb-1">
                  <span>Meta App Secret (Webhook HMAC)</span>
                  <span className="font-mono-tabular">
                    {serverStatus?.vaultFlags?.metaAppSecretConfigured
                      ? 'Configured'
                      : 'Not Configured'}
                  </span>
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  disabled={!isAdmin}
                  value={metaAppSecretInput}
                  onChange={(e) => setMetaAppSecretInput(e.target.value)}
                  placeholder="Enter META_APP_SECRET"
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>

              <div>
                <label className="flex justify-between text-[#6B5D57] mb-1">
                  <span>Webhook Verify Token</span>
                  <span className="font-mono-tabular">
                    {serverStatus?.vaultFlags?.webhookVerifyTokenConfigured
                      ? 'Configured'
                      : 'Not Configured'}
                  </span>
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  disabled={!isAdmin}
                  value={webhookVerifyTokenInput}
                  onChange={(e) => setWebhookVerifyTokenInput(e.target.value)}
                  placeholder="Enter WHATSAPP_WEBHOOK_VERIFY_TOKEN"
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={!isAdmin || vaultSaving}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#6B1D2F] text-white font-semibold disabled:opacity-50"
                >
                  {vaultSaving ? 'Encrypting & Sealing...' : 'Save API Keys to Server Vault'}
                </button>
              </div>
            </div>
            {vaultFeedback && (
              <p className="text-xs text-[#1E4D3B] dark:text-[#6EE7B7] font-medium">
                {vaultFeedback}
              </p>
            )}
          </form>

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
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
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
      )}
    </div>
  );
};

export const BackupSelfHealingAdminModule: React.FC<{
  mode: 'backup_recovery' | 'self_healing' | 'system_admin';
}> = ({ mode }) => {
  const { healthIncidents, auditLogs, offlineOutbox, runSelfHealingCheck, syncOfflineOutboxNow } =
    useBusinessOS();

  if (mode === 'backup_recovery') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-[#1E4D3B]" />
            Independent Encrypted Backup & Disaster Recovery
          </h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            3-tier architecture: Encrypted Local Cache · Independent Physical SSD/NAS Gateway · Versioned Cloud Firestore
          </p>
        </div>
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
            <p className="font-semibold text-sm">2. Physical External SSD / NAS</p>
            <p className="text-amber-700 dark:text-amber-400 font-semibold">
              Requires Local Backup Gateway
            </p>
            <p className="text-[#6B5D57]">5-min incremental + daily full encrypted snapshot target.</p>
          </div>
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-1">
            <p className="font-semibold text-sm">3. Cloud Firestore Backup</p>
            <p className="text-[#1E4D3B] font-semibold">Online Persistence Active</p>
            <p className="text-[#6B5D57]">Supports hardware-independent restore.</p>
          </div>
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
      <div>
        <h1 className="text-xl font-bold">System Administration & Immutable Audit Trail</h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Role governance, financial year settings (Apr–Mar · INR · Asia/Kolkata) & append-only audit log
        </p>
      </div>
      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
              <th className="py-2">Time (IST)</th>
              <th className="py-2">Actor</th>
              <th className="py-2">Action</th>
              <th className="py-2">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
            {auditLogs.map((a) => (
              <tr key={a.id}>
                <td className="py-2 font-mono-tabular">{formatISTTime(a.createdAt)}</td>
                <td className="py-2">
                  {a.actorName} ({a.actorRole})
                </td>
                <td className="py-2 font-mono-tabular font-semibold">{a.action}</td>
                <td className="py-2 text-[#6B5D57]">{a.details}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
