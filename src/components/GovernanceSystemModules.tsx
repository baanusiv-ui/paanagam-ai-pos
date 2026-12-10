import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  HardDrive,
  KeyRound,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { BomReportKey, buildAll13BomReports } from '../engines/bomEngine';
import { evaluateComplianceLicence, verifyAuditLogChain } from '../engines/governanceAuditEngine';
import { DEFAULT_WHATSAPP_TEMPLATES } from '../engines/whatsappEngine';
import {
  ReceiptLanguage,
  WhatsAppAutomationKey,
  WhatsAppOutboxItem,
  WhatsAppOutboxStatus,
} from '../types/domain';
import { formatINR, formatISTDate, formatISTTime, normalizeIndianPhone } from '../utils/formatters';
import {
  canAccessModule,
  canConfigureWhatsApp,
  canManageBomAndCosting,
  canManageCompliance,
  canRestoreBackups,
  canSendOperationalWhatsApp,
  canViewFinancialSecrets,
} from '../utils/rbac';
import { WhatsAppGeminiChatbot } from './WhatsAppGeminiChatbot';
import { BrandLoyaltyConfigModule } from './BrandLoyaltyConfigModule';
import { IntegrationCentre } from './IntegrationCentre';
import { BackupRestorePreview } from '../services/backupRecoveryService';
import { getApiAuthHeaders } from '../lib/apiClient';
import { DocumentScannerButton } from './DocumentScannerModal';

const LICENCE_PRESETS = [
  { name: 'FSSAI Food Business Licence', authority: 'FSSAI Tamil Nadu', defaultFeeInr: 2000 },
  { name: 'GSTIN Registration Certificate', authority: 'CBIC / GST Council', defaultFeeInr: 0 },
  { name: 'TN Shops & Establishments Registration', authority: 'Labour Dept, Govt of TN', defaultFeeInr: 500 },
  { name: 'Fire & Rescue Safety NOC', authority: 'TN Fire & Rescue Services', defaultFeeInr: 1500 },
  { name: 'Panchayat / Municipal Trade Licence', authority: 'Local Body · Valayapatty', defaultFeeInr: 2500 },
  { name: 'Legal Metrology Weighing Scale Stamping', authority: 'TN Labour & Weights Dept', defaultFeeInr: 800 },
];

export const ComplianceBranchesFranchiseModule: React.FC<{
  mode: 'compliance_licences' | 'branch_management' | 'franchise_management';
}> = ({ mode }) => {
  const {
    sessionUser,
    licences,
    branches,
    sales,
    addComplianceLicence,
    renewComplianceLicence,
    removeComplianceLicence,
  } = useBusinessOS();

  const canManage = sessionUser ? canManageCompliance(sessionUser.role) : false;
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState(LICENCE_PRESETS[0].name);
  const [newNumber, setNewNumber] = useState('');
  const [newAuthority, setNewAuthority] = useState(LICENCE_PRESETS[0].authority);
  const [newExpiry, setNewExpiry] = useState(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 1);
    return d.toISOString().slice(0, 10);
  });
  const [newFeeInr, setNewFeeInr] = useState('2000');
  const [complianceNotice, setComplianceNotice] = useState<string | null>(null);

  if (mode === 'compliance_licences') {
    const evaluated = licences.map((l) => ({
      licence: l,
      evalResult: evaluateComplianceLicence(l),
    }));
    const expiredCount = evaluated.filter((x) => x.evalResult.computedStatus === 'EXPIRED').length;
    const expiringCount = evaluated.filter((x) => x.evalResult.computedStatus === 'EXPIRING_SOON').length;
    const activeCount = evaluated.filter((x) => x.evalResult.computedStatus === 'ACTIVE').length;
    const totalFeePaise = licences.reduce((s, l) => s + (l.renewalFeePaise || 0), 0);

    const handleRegisterLicence = (e: React.FormEvent) => {
      e.preventDefault();
      const feePaise = Math.round((Number(newFeeInr) || 0) * 100);
      const res = addComplianceLicence({
        name: newName,
        licenceNumber: newNumber,
        authority: newAuthority,
        expiryDate: newExpiry,
        renewalFeePaise: feePaise,
      });
      if (!res.ok) {
        setComplianceNotice(`Error: ${res.error}`);
        return;
      }
      setComplianceNotice(`Registered ${res.licence?.name} (${res.licence?.licenceNumber}).`);
      setNewNumber('');
      setShowAddForm(false);
    };

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">Statutory Compliance &amp; Licences Register</h1>
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              India &amp; Tamil Nadu regulatory tracker · 90/60/30/15/7/3/1-day automated countdown alerts
            </p>
          </div>
          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <DocumentScannerButton
                defaultType="COMPLIANCE_LICENCE"
                buttonLabel="Scan / Upload Licence (PDF/Photo)"
                onSuccessNotice={setComplianceNotice}
              />
              <button
                type="button"
                onClick={() => setShowAddForm((s) => !s)}
                className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                {showAddForm ? 'Cancel' : 'Register Statutory Licence'}
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
            <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Expired</p>
            <p className={`text-xl font-bold font-mono-tabular mt-0.5 ${expiredCount > 0 ? 'text-red-600' : ''}`}>
              {expiredCount}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
            <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Expiring &le; 30 Days</p>
            <p className={`text-xl font-bold font-mono-tabular mt-0.5 ${expiringCount > 0 ? 'text-amber-600' : ''}`}>
              {expiringCount}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
            <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Active / Compliant</p>
            <p className="text-xl font-bold font-mono-tabular mt-0.5 text-[#1E4D3B] dark:text-[#6EE7B7]">
              {activeCount}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
            <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Annual Renewal Budget</p>
            <p className="text-xl font-bold font-mono-tabular mt-0.5">{formatINR(totalFeePaise)}</p>
          </div>
        </div>

        {complianceNotice && (
          <div className="p-3 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium">
            {complianceNotice}
          </div>
        )}

        {showAddForm && canManage && (
          <form
            onSubmit={handleRegisterLicence}
            className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-sm">Add Statutory Licence / Registration</h2>
              <div className="flex flex-wrap gap-1.5">
                {LICENCE_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => {
                      setNewName(p.name);
                      setNewAuthority(p.authority);
                      setNewFeeInr(String(p.defaultFeeInr));
                    }}
                    className="px-2 py-1 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] hover:border-[#6B1D2F] text-[11px]"
                  >
                    {p.name.split(' ')[0]}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              <div className="md:col-span-2">
                <label className="block text-[#6B5D57] mb-1">Licence / Registration Name</label>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="FSSAI Food Business Licence"
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Registration Number</label>
                <input
                  required
                  value={newNumber}
                  onChange={(e) => setNewNumber(e.target.value)}
                  placeholder="12426001000123"
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Issuing Authority</label>
                <input
                  required
                  value={newAuthority}
                  onChange={(e) => setNewAuthority(e.target.value)}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Expiry Date &amp; Fee (INR)</label>
                <div className="flex gap-2">
                  <input
                    required
                    type="date"
                    value={newExpiry}
                    onChange={(e) => setNewExpiry(e.target.value)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-2 font-mono-tabular"
                  />
                  <input
                    type="number"
                    min="0"
                    value={newFeeInr}
                    onChange={(e) => setNewFeeInr(e.target.value)}
                    placeholder="Fee ₹"
                    className="w-24 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-2 font-mono-tabular"
                  />
                </div>
              </div>
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white font-semibold"
            >
              Save Licence to Register
            </button>
          </form>
        )}

        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
          {evaluated.length === 0 ? (
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] py-6 text-center">
              No statutory licences registered yet. Click &ldquo;Register Statutory Licence&rdquo; to track FSSAI, GSTIN, TN Shops &amp; Establishments, Fire NOC, and Weighing Scale renewals.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57]">
                  <th className="py-2">Licence / Registration</th>
                  <th className="py-2">Number</th>
                  <th className="py-2">Authority</th>
                  <th className="py-2">Expiry</th>
                  <th className="py-2 text-right">Renewal Fee</th>
                  <th className="py-2">Countdown &amp; Status</th>
                  {canManage && <th className="py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {evaluated.map(({ licence: l, evalResult }) => {
                  const statusColor =
                    evalResult.computedStatus === 'EXPIRED'
                      ? 'text-red-600 dark:text-red-400'
                      : evalResult.computedStatus === 'EXPIRING_SOON'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-[#1E4D3B] dark:text-[#6EE7B7]';
                  return (
                    <tr key={l.id}>
                      <td className="py-2.5 text-xs font-semibold">{l.name}</td>
                      <td className="py-2.5 font-mono-tabular text-xs">{l.licenceNumber}</td>
                      <td className="py-2.5 text-xs text-[#6B5D57]">{l.authority}</td>
                      <td className="py-2.5 font-mono-tabular text-xs">{l.expiryDate}</td>
                      <td className="py-2.5 text-right font-mono-tabular text-xs">
                        {formatINR(l.renewalFeePaise)}
                      </td>
                      <td className={`py-2.5 text-xs font-semibold ${statusColor}`}>
                        {evalResult.computedStatus} · {evalResult.alertLabel}
                      </td>
                      {canManage && (
                        <td className="py-2.5 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => {
                              const base = Date.parse(`${l.expiryDate}T00:00:00Z`);
                              const anchor = !Number.isNaN(base) && base > Date.now() ? new Date(base) : new Date();
                              anchor.setFullYear(anchor.getFullYear() + 1);
                              const nextExp = anchor.toISOString().slice(0, 10);
                              const res = renewComplianceLicence({ licenceId: l.id, newExpiryDate: nextExp });
                              setComplianceNotice(
                                res.ok
                                  ? `Renewed ${l.name} through ${nextExp}.`
                                  : `Error: ${res.error}`
                              );
                            }}
                            className="px-2.5 py-1 rounded bg-[#1E4D3B] text-white text-[11px] font-semibold"
                          >
                            Renew +1 Yr
                          </button>
                          <button
                            type="button"
                            onClick={() => removeComplianceLicence(l.id)}
                            aria-label={`Remove ${l.name}`}
                            className="p-1.5 rounded border border-[#E6DDD0] dark:border-[#2E2422] text-[#6B5D57] hover:text-red-600 align-middle"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  }

  const visibleBranches =
    mode === 'franchise_management' ? branches.filter((b) => b.isFranchise) : branches;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">
          {mode === 'franchise_management'
            ? 'Franchise Governance & Royalty Engine'
            : 'Branch Network & Geofencing (Valayapatty)'}
        </h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Tenant-isolated branch accounts, 50m GPS store coordinates &amp; franchise royalty benchmarking
        </p>
      </div>
      {visibleBranches.length === 0 ? (
        <div className="p-6 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Only company-owned outlet ({branches[0]?.name || 'Paanagam · Valayapatty'}) is active; no third-party franchise outlets onboarded yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {visibleBranches.map((b) => {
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
                  <p>Cumulative Outlet Sales: {formatINR(bSales)}</p>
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
      )}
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

interface SystemHealthProbe {
  status: string;
  environment?: string;
  firebaseProjectId?: string;
  firestoreDatabaseId?: string;
  hubStatus?: string;
  geminiConfigured?: boolean;
  whatsappEnabled?: boolean;
  whatsappMockMode?: boolean;
  intelligenceGatewayConfigured?: boolean;
  timestampIST?: string;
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
    ownFirebaseStatus,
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
  const [healthProbe, setHealthProbe] = useState<SystemHealthProbe | null>(null);
  const [probingHealth, setProbingHealth] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ALL' | WhatsAppOutboxStatus>('ALL');
  const [billFilter, setBillFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');

  // Send Approved Test Message state
  const [testPhoneInput, setTestPhoneInput] = useState('+91 7871797171');
  const [testConsentChecked, setTestConsentChecked] = useState(false);
  const [testSendFeedback, setTestSendFeedback] = useState<string | null>(null);

  const isAdmin = sessionUser ? canConfigureWhatsApp(sessionUser.role) : false;
  const canSendOps = sessionUser ? canSendOperationalWhatsApp(sessionUser.role) : false;

  const refreshServerStatus = async () => {
    setProbingHealth(true);
    try {
      const [waResp, healthResp] = await Promise.all([
        fetch('/api/integrations/whatsapp/status', {
          headers: getApiAuthHeaders({ 'x-paanagam-role': sessionUser?.role || 'CASHIER' }),
        }),
        fetch('/api/health'),
      ]);
      if (waResp.ok) {
        const data = (await waResp.json()) as ServerVaultStatus;
        setServerStatus(data);
      }
      if (healthResp.ok) {
        const h = (await healthResp.json()) as SystemHealthProbe;
        setHealthProbe(h);
      }
    } catch {
      // Offline / unreachable
    } finally {
      setProbingHealth(false);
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
            {branches.length > 1 && (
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
            )}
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
                        {m.status === 'FAILED' && canSendOps && (
                          <button
                            type="button"
                            onClick={() => retryWhatsAppMessage(m.id)}
                            className="px-2.5 py-1 rounded bg-[#6B1D2F] text-white font-semibold"
                          >
                            Retry
                          </button>
                        )}
                        {m.status === 'UNKNOWN' && canSendOps && (
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => reconcileUnknownWhatsApp(m.id, 'DELIVERED')}
                              className="px-2 py-1 rounded bg-[#1E4D3B] text-white"
                            >
                              Confirm Delivered
                            </button>
                            <button
                              type="button"
                              onClick={() => reconcileUnknownWhatsApp(m.id, 'FAILED')}
                              className="px-2 py-1 rounded bg-red-700 text-white"
                            >
                              Mark Failed
                            </button>
                          </div>
                        )}
                        {(m.status === 'FAILED' || m.status === 'UNKNOWN') && !canSendOps && (
                          <span className="text-[11px] text-[#6B5D57]">Manager/Admin required</span>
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
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                onClick={() => refreshServerStatus()}
                disabled={probingHealth}
                className="px-3.5 py-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-semibold flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${probingHealth ? 'animate-spin' : ''}`} />
                Probe Health
              </button>
              <button
                type="button"
                onClick={() => syncRemoteSops()}
                disabled={isSyncingSops}
                className="px-4 py-2 rounded-lg bg-[#6B1D2F] hover:bg-[#521523] text-white text-xs font-semibold transition disabled:opacity-50"
              >
                {isSyncingSops ? 'Fetching from server...' : 'Sync SOPs Now'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              {
                name: 'Firebase Auth & Cloud Firestore',
                ok: ownFirebaseStatus.connected,
                status: ownFirebaseStatus.connected
                  ? `Connected · Project ${ownFirebaseStatus.projectId} · DB ${ownFirebaseStatus.firestoreDatabaseId}`
                  : ownFirebaseStatus.diagnosticSummary,
              },
              {
                name: 'Google Gemini AI Server Proxy',
                ok: Boolean(healthProbe?.geminiConfigured),
                status: !healthProbe
                  ? 'Probing /api/health...'
                  : healthProbe.geminiConfigured
                  ? `Active Server-Side Key (${healthProbe.environment || 'runtime'}) · SOP & Advisor AI Ready`
                  : 'GEMINI_API_KEY not set in runtime environment (SOP fallback heuristics active)',
              },
              {
                name: 'Central Hub & WhatsApp Outbox Gateway',
                ok: Boolean(healthProbe?.intelligenceGatewayConfigured) || intelligenceConnection.status === 'CONNECTED',
                status: !healthProbe
                  ? 'Probing /api/health...'
                  : `Hub: ${intelligenceConnection.status} · Gateway Vault: ${
                      healthProbe.intelligenceGatewayConfigured ? 'Sealed & Ready' : healthProbe.whatsappMockMode ? 'Sandbox Mock Mode' : 'Awaiting Pairing'
                    }`,
              },
              {
                name: 'Local POS Peripherals (Thermal Printer / Scale / Drawer)',
                ok: false,
                status: 'Browser WebPrint active · Hardware ESC/POS serial bridge requires local agent',
              },
            ].map((item) => (
              <div
                key={item.name}
                className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-sm">{item.name}</p>
                  <span
                    className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold ${
                      item.ok
                        ? 'bg-[#1E4D3B]/10 text-[#1E4D3B] dark:text-[#6EE7B7]'
                        : 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {item.ok ? 'LIVE' : 'CONFIG / STANDBY'}
                  </span>
                </div>
                <p className="text-[#6B5D57] dark:text-[#B6A9A2]">{item.status}</p>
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
    sessionUser,
    setActiveModule,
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
  const [adminView, setAdminView] = useState<'AUDIT_TRAIL' | 'GOVERNANCE_POLICY' | 'INTEGRATION_CENTRE'>('AUDIT_TRAIL');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditRoleFilter, setAuditRoleFilter] = useState('ALL');

  const canRestore = sessionUser ? canRestoreBackups(sessionUser.role) : false;
  const canIntegrate = sessionUser ? canConfigureWhatsApp(sessionUser.role) : false;

  if (mode === 'backup_recovery') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-[#1E4D3B]" />
              Independent Encrypted Backup &amp; Disaster Recovery
            </h1>
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              Pre-upgrade recovery guard · Checksummed JSON snapshots · Non-destructive restore preview
            </p>
          </div>
          <button
            type="button"
            disabled={!canRestore}
            onClick={() => {
              const snap = createBackupSnapshotNow('Manual Enterprise Recovery Checkpoint');
              setBackupNotice(`Created verified snapshot ${snap.backupId} (checksum: ${snap.checksum})`);
            }}
            className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <HardDrive className="w-3.5 h-3.5" /> Create Backup Snapshot Now
          </button>
        </div>

        {!canRestore && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
            <span>
              Read-Only Auditor Access: You can inspect checksums, preview snapshot deltas, and export recovery archives. Only Owner, Admin, or Super Admin can execute a restore.
            </span>
          </div>
        )}

        {backupNotice && (
          <div className="p-3 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium">
            {backupNotice}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-1">
            <p className="font-semibold text-sm">1. Legacy local outbox — reconciliation required</p>
            <p className="text-[#6B5D57]">Legacy storage · {offlineOutbox.length} event(s) · not verified for secure replay</p>
            <button
              type="button"
              onClick={() => syncOfflineOutboxNow()}
              disabled
              className="mt-2 px-3 py-1.5 rounded border opacity-50 font-semibold"
            >
              Sync unavailable — server acknowledgement required
            </button>
          </div>
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-1">
            <p className="font-semibold text-sm">2. Versioned Workspace Snapshots</p>
            <p className="text-[#1E4D3B] font-semibold">
              {backupSnapshots.length} Snapshot(s) Stored
            </p>
            <p className="text-[#6B5D57]">Pre-upgrade &amp; manual snapshots with FNV-1a verification.</p>
          </div>
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-1">
            <p className="font-semibold text-sm">3. Cloud Firestore Persistence</p>
            <p className="font-semibold">Shared transaction replay unverified</p>
            <p className="text-[#6B5D57]">Queued events are retained until authoritative acknowledgement; do not assume hardware-independent restore.</p>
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
                    {snap.checksum} · Products: {snap.recordCounts.products} · Ingredients: {snap.recordCounts.ingredients} · Recipes: {snap.recordCounts.recipes} · Batches: {snap.recordCounts.batches} · Sales: {snap.recordCounts.sales}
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
                        {d.currentCount} &rarr; {d.backupCount} ({delta >= 0 ? `+${delta}` : delta})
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
                disabled={!canRestore || !restorePreview.valid || !restorePreview.snapshot}
                onClick={() => {
                  if (!restorePreview.snapshot) return;
                  const res = applyApprovedBackupRestore(restorePreview.snapshot.backupId);
                  setBackupNotice(
                    res.ok
                      ? 'Approved snapshot restored cleanly (Products, Ingredients, Recipes, FIFO Batches, Customers) while preserving live POS sales.'
                      : `Error: ${res.error}`
                  );
                  setRestorePreview(null);
                }}
                className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white font-semibold disabled:opacity-50"
              >
                {canRestore
                  ? 'Apply Approved Non-Destructive Restore'
                  : 'Admin Required to Apply Restore'}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'self_healing') {
    const totalChecks = healthIncidents.length;
    const passedChecks = healthIncidents.filter((h) => h.resolved).length;
    const score = totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 100) : null;

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <Activity className="w-5 h-5 text-[#6B1D2F]" />
              Paanagam Self-Healing &amp; 6-Pillar Integrity Diagnostics
            </h1>
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              Never alters approved financial records, submitted cash counts, or protected equipment power
            </p>
          </div>
          <button
            type="button"
            onClick={runSelfHealingCheck}
            className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Run Integrity Diagnostics
          </button>
        </div>

        {totalChecks > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Integrity Health Score</p>
              <p
                className={`text-xl font-bold font-mono-tabular mt-0.5 ${
                  score === 100
                    ? 'text-[#1E4D3B] dark:text-[#6EE7B7]'
                    : (score || 0) >= 70
                    ? 'text-amber-600'
                    : 'text-red-600'
                }`}
              >
                {score}%
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Pillars Passed</p>
              <p className="text-xl font-bold font-mono-tabular mt-0.5">
                {passedChecks} / {totalChecks}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Attention Required</p>
              <p className="text-xl font-bold font-mono-tabular mt-0.5 text-amber-700 dark:text-amber-400">
                {totalChecks - passedChecks}
              </p>
            </div>
          </div>
        )}

        <div className="space-y-3">
          {healthIncidents.length === 0 ? (
            <div className="p-6 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              Click &ldquo;Run Integrity Diagnostics&rdquo; to audit Double-Entry Journals, Multi-Level BOM Graphs, FIFO Batches, Statutory Licences, Integration Queues, and Audit Checksums.
            </div>
          ) : (
            healthIncidents.map((inc) => {
              const canJump =
                inc.recommendedModule &&
                sessionUser &&
                canAccessModule(sessionUser.role, inc.recommendedModule);
              return (
                <div
                  key={inc.id}
                  className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-wrap items-start justify-between gap-4 text-xs"
                >
                  <div className="space-y-1 flex-1 min-w-[240px]">
                    <div className="flex items-center gap-2 font-semibold">
                      {inc.severity === 'CRITICAL' ? (
                        <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                      ) : inc.resolved ? (
                        <CheckCircle2 className="w-4 h-4 text-[#1E4D3B] shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      )}
                      <span>{inc.component}</span>
                    </div>
                    <p>{inc.message}</p>
                    <p className="text-[#6B5D57] dark:text-[#B6A9A2]">Action: {inc.autoActionTaken}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {canJump && inc.recommendedModule && (
                      <button
                        type="button"
                        onClick={() => setActiveModule(inc.recommendedModule!)}
                        className="px-2.5 py-1 rounded border border-[#E6DDD0] dark:border-[#2E2422] font-semibold flex items-center gap-1 hover:border-[#6B1D2F]"
                      >
                        Inspect <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                    <span className="font-mono-tabular text-[#6B5D57] whitespace-nowrap">
                      {formatISTTime(inc.createdAt)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  const chainVerification = useMemo(() => verifyAuditLogChain(auditLogs), [auditLogs]);

  const distinctRoles = useMemo(
    () => Array.from(new Set(auditLogs.map((a) => a.actorRole))),
    [auditLogs]
  );

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((a) => {
      const roleOk = auditRoleFilter === 'ALL' || a.actorRole === auditRoleFilter;
      const queryOk =
        !q ||
        a.action.toLowerCase().includes(q) ||
        a.details.toLowerCase().includes(q) ||
        a.actorName.toLowerCase().includes(q);
      return roleOk && queryOk;
    });
  }, [auditLogs, auditSearch, auditRoleFilter]);

  const exportAuditCsv = () => {
    const rows = [
      ['Sequence', 'Timestamp', 'Actor', 'Role', 'Action', 'Details', 'Checksum'],
      ...filteredAuditLogs.map((a) => [
        String(a.sequenceNumber ?? ''),
        a.createdAt,
        a.actorName,
        a.actorRole,
        a.action,
        a.details,
        a.checksum ?? 'LEGACY',
      ]),
    ];
    const csv = rows
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `paanagam_audit_trail_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">System Administration &amp; Ecosystem Control</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Role governance, financial year settings (Apr&ndash;Mar &middot; INR &middot; Asia/Kolkata), hash-chained audit trail &amp; Integration Centre
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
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
            onClick={() => setAdminView('GOVERNANCE_POLICY')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
              adminView === 'GOVERNANCE_POLICY'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : 'text-[#6B5D57] dark:text-[#B6A9A2]'
            }`}
          >
            Governance Policies &amp; RBAC
          </button>
          {canIntegrate && (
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
          )}
        </div>
      </div>

      {adminView === 'INTEGRATION_CENTRE' && canIntegrate ? (
        <IntegrationCentre />
      ) : adminView === 'GOVERNANCE_POLICY' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2.5">
            <h2 className="font-bold text-sm">India Statutory &amp; Accounting Defaults</h2>
            <ul className="space-y-1.5 text-[#6B5D57] dark:text-[#B6A9A2]">
              <li><strong className="text-[#231917] dark:text-[#F5EFEA]">Fiscal Year:</strong> April 1 &ndash; March 31 (Asia/Kolkata IST)</li>
              <li><strong className="text-[#231917] dark:text-[#F5EFEA]">Base Currency:</strong> INR (&rupee;) &middot; Integer Paise precision (0 floating rounding error)</li>
              <li><strong className="text-[#231917] dark:text-[#F5EFEA]">Outlet Scope:</strong> Paanagam · Valayapatty (Single Active Store)</li>
              <li><strong className="text-[#231917] dark:text-[#F5EFEA]">POS Modes:</strong> Dine-In &amp; Takeaway only (Mixed payment splits allowed)</li>
              <li><strong className="text-[#231917] dark:text-[#F5EFEA]">Financial Ledger Rule:</strong> Double-entry vouchers &amp; blind shift cash counts are append-only &amp; protected against self-healing overwrite.</li>
            </ul>
          </div>
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2.5">
            <h2 className="font-bold text-sm">Role-Based Access Control (RBAC) Enforcement</h2>
            <ul className="space-y-1.5 text-[#6B5D57] dark:text-[#B6A9A2]">
              <li><strong className="text-[#231917] dark:text-[#F5EFEA]">Owner / Super Admin / Admin:</strong> Full ERP, BOM Costing, Backup Restore, WhatsApp/Hub Credentials</li>
              <li><strong className="text-[#231917] dark:text-[#F5EFEA]">Auditor:</strong> Read-only access to Financial Ledgers, Compliance, Backup Previews, Diagnostics &amp; Chained Audit Trail</li>
              <li><strong className="text-[#231917] dark:text-[#F5EFEA]">Branch Manager / Accountant:</strong> Operational Compliance Register, Shifts, Expenses, Financial Registers</li>
              <li><strong className="text-[#231917] dark:text-[#F5EFEA]">Cashier:</strong> 50m GPS Geofence + Store QR required · Recipe costs, P&amp;L, and margins redacted server &amp; client-side</li>
            </ul>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`px-2.5 py-1 rounded font-mono font-semibold text-[11px] flex items-center gap-1.5 ${
                  chainVerification.intact
                    ? 'bg-[#1E4D3B]/10 text-[#1E4D3B] dark:text-[#6EE7B7]'
                    : 'bg-red-500/15 text-red-700 dark:text-red-300'
                }`}
              >
                {chainVerification.intact ? (
                  <ShieldCheck className="w-3.5 h-3.5" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5" />
                )}
                {chainVerification.intact
                  ? `Chain Verified (${chainVerification.verifiedCount}/${chainVerification.totalChecked} signed)`
                  : `Tamper Alert (${chainVerification.brokenIds.length} mismatch)`}
              </span>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6B5D57] absolute left-2.5 top-2" />
                <input
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Filter action, actor, or details..."
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D]"
                />
              </div>
              <select
                value={auditRoleFilter}
                onChange={(e) => setAuditRoleFilter(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D]"
              >
                <option value="ALL">All Roles</option>
                {distinctRoles.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={exportAuditCsv}
              className="px-3.5 py-1.5 rounded-lg bg-[#1E4D3B] text-white font-semibold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Export Audit CSV
            </button>
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
            {filteredAuditLogs.length === 0 ? (
              <p className="text-xs text-[#6B5D57] py-6 text-center">
                No audit log entries match your filter yet. Governance, compliance, BOM, and POS events are automatically hash-chained here.
              </p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57] dark:text-[#B6A9A2]">
                    <th className="py-2">Seq</th>
                    <th className="py-2">Time (IST)</th>
                    <th className="py-2">Actor</th>
                    <th className="py-2">Action</th>
                    <th className="py-2">Details</th>
                    <th className="py-2">Checksum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                  {filteredAuditLogs.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2 font-mono-tabular text-[#6B5D57]">
                        {a.sequenceNumber ? `#${a.sequenceNumber}` : '-'}
                      </td>
                      <td className="py-2 font-mono-tabular whitespace-nowrap">
                        {formatISTTime(a.createdAt)}
                      </td>
                      <td className="py-2">
                        {a.actorName} ({a.actorRole})
                      </td>
                      <td className="py-2 font-mono-tabular font-semibold">{a.action}</td>
                      <td className="py-2 text-[#6B5D57] dark:text-[#B6A9A2]">{a.details}</td>
                      <td className="py-2 font-mono-tabular text-[11px] text-[#6B5D57]">
                        {a.checksum || 'LEGACY'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
