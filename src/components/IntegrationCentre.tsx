import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Link2,
  Lock,
  PlugZap,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { IntelligenceHubStatus, IntelligenceSyncDataset } from '../types/domain';
import {
  exportDatasetToText,
  getExportableMenuDatasetSummary,
  PAANAGAM_ECOSYSTEM_APPS,
} from '../lib/intelligenceConnection';
import { getApiAuthHeaders } from '../lib/apiClient';
import {
  getOwnFirebaseConfigSnapshot,
  OwnFirebaseConfigInput,
  parseAndValidateFirebaseConfigJson,
} from '../services/supabaseCompat';
import { formatISTTime } from '../utils/formatters';
import { canConfigureWhatsApp } from '../utils/rbac';
import {
  buildPosDailySalesSummaries,
  buildPosMenuItemSalesMix,
  buildPosCashUpiReconciliation,
  buildPosFifoPurchaseLots,
  buildPosStockMovementsWastage,
  buildPosOperatingExpensesSummary,
  buildPosPublicMenuStock,
} from '../engines/intelligenceTelemetryEngine';

export type IntegrationSubTab =
  | 'OVERVIEW'
  | 'DATA_EXCHANGE'
  | 'SYNC_QUEUE'
  | 'FIREBASE';

function hubStatusBadgeClass(status: IntelligenceHubStatus): string {
  switch (status) {
    case 'CONNECTED':
      return 'bg-[#1E4D3B]/10 text-[#1E4D3B] dark:bg-[#1E4D3B]/30 dark:text-[#6EE7B7] border border-[#1E4D3B]/30';
    case 'PENDING_VERIFICATION':
      return 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/30';
    case 'ERROR':
      return 'bg-red-500/10 text-red-700 dark:text-red-400 border border-red-500/30';
    default:
      return 'bg-[#FAF6F0] dark:bg-[#261E1D] text-[#6B5D57] dark:text-[#B6A9A2] border border-[#E6DDD0] dark:border-[#2E2422]';
  }
}

export const IntegrationCentre: React.FC<{
  initialTab?: IntegrationSubTab;
}> = ({ initialTab = 'OVERVIEW' }) => {
  const {
    language,
    isOnline,
    sessionUser,
    intelligenceConnection,
    intelligenceSyncQueue,
    intelligenceLogs,
    ownFirebaseStatus,
    whatsappConfig,
    products,
    recipes,
    sales,
    shifts,
    batches,
    stockMovements,
    wastageRecords,
    dailyExpenses,
    whatsappOutbox,
    onlineOrderRequests,
    syncedSopRecipes,
    realtimeSyncState,
    retryRealtimeAnalysisSync,
    retryRealtimeAnalysisEvent,
    triggerAnalysisSyncEvent,
    sync101SopRecipes,
    connectToIntelligence,
    testIntelligenceConnection,
    reconnectIntelligenceOnStartup,
    disconnectIntelligence,
    syncWithIntelligence,
    retryFailedIntelligenceSync,
    refreshPosOrigin,
    syncRemoteSops,
    testOwnFirebaseConnection,
    saveOwnFirebaseConfig,
    resetOwnFirebaseConfig,
    runFirebaseDiagnostics,
  } = useBusinessOS();

  const isAdmin = sessionUser ? canConfigureWhatsApp(sessionUser.role) : false;
  const isTamil = language === 'ta';

  const [activeTab, setActiveTab] = useState<IntegrationSubTab>(initialTab);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Hub connection setup form state (hidden whenever CONNECTED unless Reconfigure clicked)
  const [reconfigureHub, setReconfigureHub] = useState<boolean>(false);
  const [hubInputMode, setHubInputMode] = useState<'CODE_OR_QR' | 'MANUAL_URL'>('CODE_OR_QR');
  const [hubPayloadInput, setHubPayloadInput] = useState<string>('');
  const [hubUrlInput, setHubUrlInput] = useState<string>(intelligenceConnection.endpointUrl || '');
  const [hubSecretInput, setHubSecretInput] = useState<string>('');

  // Own Firebase config form state (hidden whenever connected unless Reconfigure clicked)
  const [reconfigureFirebase, setReconfigureFirebase] = useState<boolean>(
    !ownFirebaseStatus.connected
  );
  const [fbForm, setFbForm] = useState<OwnFirebaseConfigInput>(() =>
    getOwnFirebaseConfigSnapshot()
  );
  const [fbJsonInput, setFbJsonInput] = useState('');
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  // Mediated Data Explorer state
  const [selectedDataset, setSelectedDataset] = useState<IntelligenceSyncDataset>('MENU_CATALOG');
  const [datasetSearch, setDatasetSearch] = useState('');
  const [showDataPreview, setShowDataPreview] = useState(false);

  const hubIsConnected = intelligenceConnection.status === 'CONNECTED';
  const showHubConfigForm = !hubIsConnected || reconfigureHub;

  const pendingAnalysisEvents = useMemo(
    () => realtimeSyncState.pendingEvents || [],
    [realtimeSyncState.pendingEvents]
  );
  const failedQueueItems = useMemo(
    () => intelligenceSyncQueue.filter((item) => item.status === 'FAILED'),
    [intelligenceSyncQueue]
  );
  const unresolvedHubQueueItems = useMemo(
    () => intelligenceSyncQueue.filter((item) => item.status !== 'SYNCED'),
    [intelligenceSyncQueue]
  );
  const queuedOrFailedCount = unresolvedHubQueueItems.length;
  const totalFailedSyncCount = pendingAnalysisEvents.length + queuedOrFailedCount;
  const manualAttentionItems = useMemo(
    () =>
      intelligenceSyncQueue.filter(
        (item) => item.requiresManualAction || (item.status === 'FAILED' && item.attempts >= item.maxAttempts)
      ),
    [intelligenceSyncQueue]
  );

  const handleRetryAllFailedSyncs = async () => {
    setBusyKey('retry_all_syncs');
    const [rtRes, hubRes] = await Promise.all([
      retryRealtimeAnalysisSync(),
      retryFailedIntelligenceSync(),
    ]);
    setBusyKey(null);
    const ackTotal = (rtRes?.successCount || 0) + (hubRes?.retriedCount || 0);
    const remainingTotal =
      (rtRes?.failedCount ?? realtimeSyncState.pendingQueueLength) +
      Math.max(0, queuedOrFailedCount - (hubRes?.retriedCount || 0));
    setFeedback(
      `Retry All completed: ${ackTotal} sync item(s) processed/acknowledged, ${remainingTotal} remaining in queue.`
    );
  };

  // Dataset rows prepared for view/download (read-only sanitized views)
  const activeDatasetRows = useMemo<Record<string, unknown>[]>(() => {
    switch (selectedDataset) {
      case 'POS_DAILY_SALES_SUMMARIES':
        return buildPosDailySalesSummaries(sales, 'ALL') as unknown as Record<string, unknown>[];
      case 'POS_MENU_ITEM_SALES_MIX':
        return buildPosMenuItemSalesMix(sales, products, 'ALL') as unknown as Record<string, unknown>[];
      case 'POS_CASH_UPI_RECONCILIATION':
        return buildPosCashUpiReconciliation(sales, shifts, 'ALL') as unknown as Record<string, unknown>[];
      case 'POS_FIFO_PURCHASE_LOTS':
        return buildPosFifoPurchaseLots(batches, 'ALL') as unknown as Record<string, unknown>[];
      case 'POS_STOCK_MOVEMENTS_WASTAGE':
        return buildPosStockMovementsWastage(stockMovements, wastageRecords, 'ALL') as unknown as Record<string, unknown>[];
      case 'POS_OPERATING_LABOUR_LPG_EXPENSES':
        return buildPosOperatingExpensesSummary(dailyExpenses, 'ALL') as unknown as Record<string, unknown>[];
      case 'POS_PUBLIC_MENU_STOCK':
        return buildPosPublicMenuStock(products, recipes) as unknown as Record<string, unknown>[];
      case 'WHATSAPP_RECEIPTS':
      case 'WHATSAPP_OUTBOX':
        return whatsappOutbox.map((w) => ({
          id: w.id,
          idempotencyKey: w.idempotencyKey,
          billNumber: w.billNumber || '',
          recipientPhone: w.recipientPhone,
          purpose: w.purpose,
          status: w.status,
          category: w.category,
          retryCount: w.retryCount,
          createdAt: w.createdAt,
        }));
      case 'ONLINE_ORDERS':
      case 'WEBSITE_ORDERS':
        return onlineOrderRequests.map((o) => ({
          id: o.id,
          externalOrderId: o.externalOrderId,
          channel: o.channel,
          orderType: o.orderType,
          branchId: o.branchId,
          totalInr: Number((o.totalPaise / 100).toFixed(2)),
          status: o.status,
          itemCount: o.items.length,
          createdAt: o.createdAt,
        }));
      case 'SOP_RECIPES':
      case 'SOP_APPROVED_RECIPES':
        return syncedSopRecipes.map((r) => ({
          id: r.id,
          sku: r.sku || '',
          titleEn: r.titleEn,
          titleTa: r.titleTa || '',
          category: r.category || '',
          yield: `${r.yieldValue ?? ''} ${r.yieldUnit ?? ''}`.trim(),
          contentHash: r.contentHash || '',
          ingredientsCount: (r.ingredients || []).length,
          imageUrl: r.imageUrl || '',
          createdAt: r.createdAt || '',
        }));
      case 'MENU_CATALOG':
      default:
        return getExportableMenuDatasetSummary(products, 'MENU_CATALOG');
    }
  }, [
    selectedDataset,
    products,
    recipes,
    sales,
    shifts,
    batches,
    stockMovements,
    wastageRecords,
    dailyExpenses,
    whatsappOutbox,
    onlineOrderRequests,
    syncedSopRecipes,
  ]);

  const filteredDatasetRows = useMemo(() => {
    const q = datasetSearch.trim().toLowerCase();
    if (!q) return activeDatasetRows;
    return activeDatasetRows.filter((row) => JSON.stringify(row).toLowerCase().includes(q));
  }, [activeDatasetRows, datasetSearch]);

  const handleConnectHub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setBusyKey('connect_hub');
    const rawInput =
      hubInputMode === 'MANUAL_URL' ? hubUrlInput.trim() : hubPayloadInput.trim();
    const res = await connectToIntelligence({
      rawInput,
      fallbackUrl: hubUrlInput.trim() || intelligenceConnection.endpointUrl,
      connectionSecret: hubSecretInput.trim() || undefined,
      verifyRemote: true,
    });
    setBusyKey(null);
    if (res.ok) {
      setHubSecretInput('');
      setHubPayloadInput('');
      if (res.verified) {
        setReconfigureHub(false);
      }
      setFeedback(res.message || 'Paanagam Intelligence connection updated.');
    } else {
      setFeedback(`Connection Error: ${res.error || 'Could not connect to Paanagam Intelligence.'}`);
    }
  };

  const handleTestHub = async () => {
    setBusyKey('test_hub');
    const res = await testIntelligenceConnection();
    setBusyKey(null);
    setFeedback(res.message);
  };

  const handleSyncNow = async (dataset?: IntelligenceSyncDataset) => {
    const targetDataset = dataset || selectedDataset;
    setBusyKey(`sync_${targetDataset}`);
    if (targetDataset === 'SOP_RECIPES' || targetDataset === 'SOP_APPROVED_RECIPES') {
      const sopRes = await syncRemoteSops();
      setBusyKey(null);
      setFeedback(sopRes.statusMessage);
      return;
    }
    const actionMap: Partial<Record<IntelligenceSyncDataset, 'MENU_CATALOG_PUSH' | 'ORDER_PULL' | 'SOP_PULL' | 'SOP_IMAGE_PROPOSAL_PUSH' | 'WHATSAPP_RECEIPT_DISPATCH'>> = {
      MENU_CATALOG: 'MENU_CATALOG_PUSH',
      ONLINE_ORDERS: 'ORDER_PULL',
      WEBSITE_ORDERS: 'ORDER_PULL',
      SOP_RECIPES: 'SOP_PULL',
      SOP_APPROVED_RECIPES: 'SOP_PULL',
      RECIPE_IMAGES: 'SOP_IMAGE_PROPOSAL_PUSH',
      WHATSAPP_RECEIPTS: 'WHATSAPP_RECEIPT_DISPATCH',
      WHATSAPP_OUTBOX: 'WHATSAPP_RECEIPT_DISPATCH',
      POS_DAILY_SALES_SUMMARIES: 'MENU_CATALOG_PUSH',
      POS_MENU_ITEM_SALES_MIX: 'MENU_CATALOG_PUSH',
      POS_CASH_UPI_RECONCILIATION: 'MENU_CATALOG_PUSH',
      POS_FIFO_PURCHASE_LOTS: 'MENU_CATALOG_PUSH',
      POS_STOCK_MOVEMENTS_WASTAGE: 'MENU_CATALOG_PUSH',
      POS_OPERATING_LABOUR_LPG_EXPENSES: 'MENU_CATALOG_PUSH',
      POS_PUBLIC_MENU_STOCK: 'MENU_CATALOG_PUSH',
    };
    const actionType = actionMap[targetDataset] || 'MENU_CATALOG_PUSH';
    const res = await syncWithIntelligence({
      actionType,
      dataset: targetDataset,
    });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? res.message || `Synced ${targetDataset} through Paanagam Intelligence.`
        : res.error || `Queued ${targetDataset} for automatic retry.`
    );
  };

  const handleFullReconnect = async () => {
    setBusyKey('reconnect_hub');
    const res = await reconnectIntelligenceOnStartup(
      hubUrlInput.trim() || intelligenceConnection.endpointUrl || undefined
    );
    setBusyKey(null);
    if (res.ok) {
      setReconfigureHub(false);
    }
    setFeedback(res.message);
  };

  const handleDisconnectHub = async () => {
    if (!isAdmin) return;
    setBusyKey('disconnect_hub');
    const res = await disconnectIntelligence();
    setBusyKey(null);
    if (res.error) {
      setFeedback(`Disconnect Error: ${res.error}`);
    } else {
      setReconfigureHub(false);
      setHubUrlInput('');
      setHubPayloadInput('');
      setHubSecretInput('');
      setFeedback('Disconnected from Paanagam Intelligence. Local POS billing & records preserved.');
    }
  };

  const handleDownloadDataset = async (format: 'json' | 'csv') => {
    setBusyKey(`dl_${format}`);
    try {
      // First push latest non-PII summary to server snapshot route for verified checksum download
      await fetch('/api/intelligence/data/snapshot', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
        }),
        body: JSON.stringify({
          [selectedDataset]: filteredDatasetRows,
        }),
      });
      const resp = await fetch('/api/intelligence/data/download', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
        }),
        body: JSON.stringify({
          datasetName: selectedDataset,
          format,
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          content: string;
          mimeType: string;
          filename: string;
          checksum: string;
          rowCount: number;
        };
        const blob = new Blob([data.content], { type: data.mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = data.filename;
        a.click();
        URL.revokeObjectURL(url);
        setBusyKey(null);
        setFeedback(
          `Downloaded ${data.rowCount} ${selectedDataset} row(s) (${format.toUpperCase()} · SHA-256 ${data.checksum.slice(0, 10)}…).`
        );
        return;
      }
    } catch {
      // Offline local export fallback
    }
    const exported = exportDatasetToText({ rows: filteredDatasetRows, format });
    const blob = new Blob([exported.content], { type: exported.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `paanagam_${selectedDataset.toLowerCase()}_${new Date().toISOString().slice(0, 10)}.${exported.extension}`;
    a.click();
    URL.revokeObjectURL(url);
    setBusyKey(null);
    setFeedback(
      `Downloaded ${filteredDatasetRows.length} ${selectedDataset} row(s) offline (${format.toUpperCase()}).`
    );
  };

  const handleOwnFirebaseTest = async () => {
    setBusyKey('own_fb_test');
    const res = await testOwnFirebaseConnection();
    setShowDiagnostics(true);
    setBusyKey(null);
    setFeedback(res.diagnosticSummary);
  };

  const handleOwnFirebaseSave = () => {
    const res = saveOwnFirebaseConfig(fbForm);
    if (!res.ok) {
      setFeedback(`Error: ${res.error}`);
      return;
    }
    setReconfigureFirebase(false);
    setFeedback('Saved Own Firebase configuration. Run Test Connection to verify live connectivity.');
  };

  const handleImportFirebaseJson = () => {
    const res = parseAndValidateFirebaseConfigJson(fbJsonInput);
    if (!res.ok) {
      setFeedback(`JSON Import Error: ${res.error}`);
      return;
    }
    setFbForm((prev) => ({ ...prev, ...res.config }));
    setFbJsonInput('');
    setFeedback('Parsed Firebase JSON fields into editor. Review and click Save Configuration.');
  };

  const subTabs: { id: IntegrationSubTab; en: string; ta: string; count?: number }[] = [
    { id: 'OVERVIEW', en: 'Intelligence Connection', ta: 'இன்டெலிஜென்ஸ் இணைப்பு' },
    { id: 'DATA_EXCHANGE', en: 'Mediated Data', ta: 'தரவு பரிமாற்றம்' },
    {
      id: 'SYNC_QUEUE',
      en: 'Sync Queue & Logs',
      ta: 'வரிசை & பதிவுகள்',
      count: queuedOrFailedCount,
    },
    { id: 'FIREBASE', en: 'Own Firebase Backend', ta: 'சொந்த Firebase' },
  ];

  return (
    <div className="space-y-6">
      {/* Top Operational Summary Grid (Flat 1px Surface) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">Application Identity</p>
          <p className="text-sm font-bold font-mono-tabular mt-1">paanagam-pos</p>
          <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] truncate mt-0.5">
            {intelligenceConnection.posOriginUri}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">Real-Time Connectivity</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-block px-2 py-0.5 rounded text-[11px] font-mono font-semibold ${
                !isOnline
                  ? 'bg-red-500/10 text-red-700 dark:text-red-400 border border-red-500/30'
                  : hubStatusBadgeClass(intelligenceConnection.status)
              }`}
            >
              {!isOnline ? 'OFFLINE' : intelligenceConnection.status}
            </span>
          </div>
          <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] mt-1 font-mono-tabular">
            Sync Service: {realtimeSyncState.isRetrying ? 'RETRYING' : realtimeSyncState.status}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">Last Update & Sync</p>
          <p className="text-sm font-bold font-mono-tabular mt-1">
            {realtimeSyncState.lastSuccessfulTransferAt
              ? formatISTTime(realtimeSyncState.lastSuccessfulTransferAt)
              : intelligenceConnection.lastSyncedAt
              ? formatISTTime(intelligenceConnection.lastSyncedAt)
              : 'Not synced yet'}
          </p>
          <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] mt-0.5">
            SOP Cache: {syncedSopRecipes.length} recipes
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">Failed / Queued Sync Events</p>
          <p className="text-xl font-bold font-mono-tabular mt-1">
            {totalFailedSyncCount}
            {(pendingAnalysisEvents.length > 0 || failedQueueItems.length > 0) && (
              <span className="text-xs text-red-600 dark:text-red-400 ml-1.5">
                ({pendingAnalysisEvents.length + failedQueueItems.length} failed)
              </span>
            )}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">WhatsApp Routing</p>
          <p className="text-sm font-bold mt-1">
            {whatsappConfig.mockMode ? 'MOCK (Safe)' : 'LIVE'} via Intelligence
          </p>
          <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] mt-0.5">
            Standalone CRM Excluded
          </p>
        </div>
      </div>

      {/* Feedback Strip */}
      {feedback && (
        <div className="p-3.5 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium flex items-center justify-between gap-3">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[#6B5D57] hover:text-[#231917] dark:hover:text-white px-2 py-1 whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Manual Attention Banner for Failed Retries */}
      {manualAttentionItems.length > 0 && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-amber-900 dark:text-amber-200">
                {manualAttentionItems.length} Intelligence sync item(s) need attention
              </p>
              <p className="text-amber-800 dark:text-amber-300">
                Offline POS billing continues uninterrupted. Verify Paanagam Intelligence reachability or retry queued items.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busyKey === 'retry_all'}
            onClick={async () => {
              setBusyKey('retry_all');
              const res = await retryFailedIntelligenceSync();
              setBusyKey(null);
              setFeedback(
                res.ok
                  ? `Retried ${res.retriedCount} queued Intelligence sync item(s).`
                  : res.error || 'Retry failed.'
              );
            }}
            className="px-3.5 py-2 rounded-lg bg-[#6B1D2F] text-white font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            Retry All Queued
          </button>
        </div>
      )}

      {/* Subtab Navigation */}
      <nav
        aria-label="Paanagam Intelligence Connection Sections"
        className="flex items-center gap-1.5 overflow-x-auto border-b border-[#E6DDD0] dark:border-[#2E2422] pb-2.5"
      >
        {subTabs.map((t) => {
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3.5 py-2 min-h-[40px] rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                isActive
                  ? 'bg-[#6B1D2F] text-white'
                  : 'bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-[#6B5D57] dark:text-[#B6A9A2] hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]'
              }`}
            >
              <span>{isTamil ? t.ta : t.en}</span>
              {typeof t.count === 'number' && t.count > 0 && (
                <span
                  className={`font-mono-tabular text-[11px] ${
                    isActive ? 'text-white/90' : 'text-amber-700 dark:text-amber-300'
                  }`}
                >
                  ({t.count})
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* ===================================================================== */}
      {/* TAB 1: CONNECT TO PAANAGAM INTELLIGENCE (CENTRAL HUB ONLY)            */}
      {/* ===================================================================== */}
      {activeTab === 'OVERVIEW' && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E6DDD0] dark:border-[#2E2422]">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <PlugZap className="w-5 h-5 text-[#6B1D2F] dark:text-[#EAB344] shrink-0" />
                  <h2 className="text-base font-bold">Connect to Paanagam Intelligence</h2>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold ${hubStatusBadgeClass(
                      intelligenceConnection.status
                    )}`}
                  >
                    {intelligenceConnection.status}
                  </span>
                </div>
                <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                  Central Hub Architecture: Paanagam AI POS connects solely to Paanagam Intelligence, which mediates SOP updates, Website/WhatsApp orders, menu sync, and Meta WhatsApp delivery.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyKey === 'test_hub'}
                  onClick={handleTestHub}
                  className="px-3.5 py-2 min-h-[40px] rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {busyKey === 'test_hub' ? 'Testing...' : 'Test Connection'}
                </button>
                {hubIsConnected && (
                  <button
                    type="button"
                    disabled={busyKey === 'sync_MENU_CATALOG'}
                    onClick={() => handleSyncNow('MENU_CATALOG')}
                    className="px-3.5 py-2 min-h-[40px] rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${busyKey === 'sync_MENU_CATALOG' ? 'animate-spin' : ''}`}
                    />
                    Sync Now
                  </button>
                )}
                {isAdmin && hubIsConnected && (
                  <button
                    type="button"
                    onClick={() => {
                      setHubUrlInput(intelligenceConnection.endpointUrl || '');
                      setReconfigureHub((s) => !s);
                    }}
                    className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    {reconfigureHub ? 'Hide Setup' : 'Reconfigure'}
                  </button>
                )}
                {isAdmin && intelligenceConnection.status !== 'DISCONNECTED' && (
                  <button
                    type="button"
                    disabled={busyKey === 'disconnect_hub'}
                    onClick={handleDisconnectHub}
                    className="px-3.5 py-2 min-h-[40px] rounded-lg border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Unplug className="w-3.5 h-3.5" /> Disconnect
                  </button>
                )}
              </div>
            </div>

            {/* CONNECTED STATE SUMMARY (Configuration fields strictly hidden unless Reconfigure clicked) */}
            {!showHubConfigForm && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                <div className="p-3.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                  <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">Central Hub</p>
                  <p className="font-semibold mt-1">{intelligenceConnection.hubName}</p>
                  <p className="font-mono text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] mt-0.5">
                    Ref: {intelligenceConnection.hubAiStudioAppId}
                  </p>
                </div>

                <div className="p-3.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                  <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">Verified Hub URL</p>
                  <p className="font-mono text-[11px] font-semibold mt-1 break-all">
                    {intelligenceConnection.endpointUrl}
                  </p>
                  <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] mt-0.5">
                    Method: {intelligenceConnection.connectionMethod}
                  </p>
                </div>

                <div className="p-3.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                  <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">Active POS Address</p>
                  <p className="font-mono text-[11px] font-semibold mt-1 break-all">
                    {intelligenceConnection.posOriginUri}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const res = refreshPosOrigin();
                      setFeedback(`Updated local POS hosting origin to ${res.currentOrigin}.`);
                    }}
                    className="text-[11px] text-[#6B1D2F] dark:text-[#EAB344] font-semibold mt-1 hover:underline"
                  >
                    Detect Hosting Change
                  </button>
                </div>

                <div className="p-3.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                  <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">Health & Verification</p>
                  <p className="font-semibold font-mono-tabular mt-1">
                    {intelligenceConnection.lastVerifiedAt
                      ? formatISTTime(intelligenceConnection.lastVerifiedAt)
                      : 'Pending'}
                  </p>
                  <p className="text-[11px] text-[#1E4D3B] dark:text-[#6EE7B7] mt-0.5">
                    Auto-reconnect active
                  </p>
                </div>
              </div>
            )}

            {/* SETUP / RECONFIGURE FORM (Visible only when Disconnected / Pending / Reconfigure clicked) */}
            {showHubConfigForm && (
              <form onSubmit={handleConnectHub} className="space-y-4">
                {!isAdmin && (
                  <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs flex items-center gap-2">
                    <Lock className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
                    <span>Administrator access required to configure or modify the Paanagam Intelligence connection.</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex gap-1.5 p-1 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] text-xs">
                    <button
                      type="button"
                      onClick={() => setHubInputMode('CODE_OR_QR')}
                      className={`px-3 py-1.5 rounded-md font-semibold transition ${
                        hubInputMode === 'CODE_OR_QR'
                          ? 'bg-[#6B1D2F] text-white'
                          : 'text-[#6B5D57] dark:text-[#B6A9A2]'
                      }`}
                    >
                      Connection Code / QR JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => setHubInputMode('MANUAL_URL')}
                      className={`px-3 py-1.5 rounded-md font-semibold transition ${
                        hubInputMode === 'MANUAL_URL'
                          ? 'bg-[#6B1D2F] text-white'
                          : 'text-[#6B5D57] dark:text-[#B6A9A2]'
                      }`}
                    >
                      Manual Hub URL
                    </button>
                  </div>

                  <span className="text-[11px] font-mono text-[#6B5D57] dark:text-[#B6A9A2]">
                    Hub ID: {PAANAGAM_ECOSYSTEM_APPS['paanagam-intelligence'].aiStudioAppId}
                  </span>
                </div>

                {hubInputMode === 'CODE_OR_QR' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label className="block font-semibold mb-1">
                        Connection Code or QR Payload from Paanagam Intelligence
                      </label>
                      <textarea
                        rows={3}
                        disabled={!isAdmin}
                        value={hubPayloadInput}
                        onChange={(e) => setHubPayloadInput(e.target.value)}
                        placeholder='Paste PNG-INT-XXXX or Intelligence QR JSON {"hubProjectId":"paanagam-intelligence","endpointUrl":"https://...run.app"}'
                        className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-3">
                      <div>
                        <label className="block font-semibold mb-1">
                          Intelligence Backend HTTPS URL (if using short code)
                        </label>
                        <input
                          type="url"
                          disabled={!isAdmin}
                          value={hubUrlInput}
                          onChange={(e) => setHubUrlInput(e.target.value)}
                          placeholder="https://paanagam-intelligence-....run.app"
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">
                          Connection Secret (Write-Only, Server AES-256-GCM Sealed)
                        </label>
                        <input
                          type="password"
                          autoComplete="new-password"
                          disabled={!isAdmin}
                          value={hubSecretInput}
                          onChange={(e) => setHubSecretInput(e.target.value)}
                          placeholder="Optional hub shared secret"
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono text-xs"
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label className="block font-semibold mb-1">
                        Paanagam Intelligence Backend HTTPS URL
                      </label>
                      <input
                        type="url"
                        required
                        disabled={!isAdmin}
                        value={hubUrlInput}
                        onChange={(e) => setHubUrlInput(e.target.value)}
                        placeholder="https://paanagam-intelligence-....run.app"
                        className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">
                        Connection Secret (Write-Only, Server Vault Only)
                      </label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        disabled={!isAdmin}
                        value={hubSecretInput}
                        onChange={(e) => setHubSecretInput(e.target.value)}
                        placeholder="Enter shared secret from Paanagam Intelligence"
                        className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono text-xs"
                      />
                    </div>
                  </div>
                )}

                {intelligenceConnection.lastError && (
                  <p className="text-xs text-red-700 dark:text-red-400 font-medium">
                    Last check: {intelligenceConnection.lastError}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="submit"
                      disabled={!isAdmin || busyKey === 'connect_hub'}
                      className="px-4 py-2 min-h-[40px] rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      {busyKey === 'connect_hub' ? 'Connecting...' : 'Connect & Verify'}
                    </button>
                    {intelligenceConnection.endpointUrl && (
                      <button
                        type="button"
                        disabled={busyKey === 'reconnect_hub'}
                        onClick={handleFullReconnect}
                        className="px-4 py-2 min-h-[40px] rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> Reconnect Stored Hub
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const res = refreshPosOrigin();
                        setFeedback(`POS address refreshed to ${res.currentOrigin}.`);
                      }}
                      className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium whitespace-nowrap"
                    >
                      Update POS Address
                    </button>
                    {reconfigureHub && (
                      <button
                        type="button"
                        onClick={() => setReconfigureHub(false)}
                        className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                  <span className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">
                    AI Studio editor links are validated as project identifiers only, never HTTP API targets.
                  </span>
                </div>
              </form>
            )}
          </div>

          {/* Real-Time Intelligence Synchronization Service Monitor */}
          <div className="p-5 rounded-xl bg-[#FFF8E7] dark:bg-[#1D1716] border border-[#3478C9]/30 text-[#3E2723] dark:text-[#F5EFEA] space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b border-[#3478C9]/20">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Activity className="w-5 h-5 text-[#3478C9] shrink-0" />
                  <h3 className="text-base font-bold text-[#3E2723] dark:text-[#FFF8E7]">
                    Intelligence Synchronization Service Status
                  </h3>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold ${
                      !isOnline
                        ? 'bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/30'
                        : totalFailedSyncCount > 0 || realtimeSyncState.status === 'ERROR'
                        ? 'bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/30'
                        : 'bg-[#1E4D3B]/15 text-[#1E4D3B] dark:text-[#6EE7B7] border border-[#1E4D3B]/30'
                    }`}
                  >
                    {!isOnline
                      ? 'NETWORK OFFLINE'
                      : realtimeSyncState.isRetrying
                      ? 'RETRYING SYNC'
                      : totalFailedSyncCount > 0
                      ? `DEGRADED · ${totalFailedSyncCount} FAILED/QUEUED`
                      : `REAL-TIME CONNECTED (${intelligenceConnection.status})`}
                  </span>
                </div>
                <p className="text-xs text-[#3E2723]/80 dark:text-[#B6A9A2]">
                  Live connectivity status, update timestamps, and automatic failed event recovery to Paanagam Intelligence without blocking checkout.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyKey === 'sync_101_sop'}
                  onClick={async () => {
                    setBusyKey('sync_101_sop');
                    const res = await sync101SopRecipes();
                    setBusyKey(null);
                    setFeedback(`Sync SOP Recipes (101): ${res.count} recipes synced & auto-matched by SKU/dish name.`);
                  }}
                  className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#3E2723]/25 dark:border-[#FFF8E7]/25 bg-white dark:bg-[#261E1D] text-[#3E2723] dark:text-[#FFF8E7] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  <Database className="w-3.5 h-3.5 text-[#3478C9]" />
                  {busyKey === 'sync_101_sop'
                    ? 'Syncing 101 Recipes...'
                    : `Sync SOP Recipes (101) · ${syncedSopRecipes.length}`}
                </button>

                <button
                  type="button"
                  disabled={busyKey === 'push_analysis_snap'}
                  onClick={async () => {
                    setBusyKey('push_analysis_snap');
                    const res = await triggerAnalysisSyncEvent({
                      eventType: 'pos.analysis.updated',
                      datasetName: 'POS_FULL_ANALYSIS',
                      recordId: `manual_snap_${Date.now()}`,
                      operationType: 'UPDATE',
                    });
                    setBusyKey(null);
                    setFeedback(
                      res?.ok
                        ? `Dispatched comprehensive analysis snapshot (${res.eventId}).`
                        : `Queued analysis snapshot locally (${res?.error || 'offline'}).`
                    );
                  }}
                  className="px-3.5 py-2 min-h-[40px] rounded-lg bg-[#3478C9] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyKey === 'push_analysis_snap' ? 'animate-spin' : ''}`} />
                  Sync Analysis Snapshot
                </button>

                <button
                  type="button"
                  disabled={busyKey === 'retry_all_syncs' || totalFailedSyncCount === 0}
                  onClick={handleRetryAllFailedSyncs}
                  className={`px-3.5 py-2 min-h-[40px] rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 ${
                    totalFailedSyncCount > 0
                      ? 'bg-red-600 text-white hover:bg-red-700'
                      : 'border border-[#3E2723]/25 dark:border-[#FFF8E7]/25 bg-white dark:bg-[#261E1D] text-[#3E2723] dark:text-[#FFF8E7]'
                  }`}
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${busyKey === 'retry_all_syncs' ? 'animate-spin' : ''}`} />
                  Retry All ({totalFailedSyncCount})
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-white/80 dark:bg-[#261E1D] border border-[#3E2723]/10 dark:border-[#2E2422]">
                <p className="text-[11px] text-[#3E2723]/70 dark:text-[#B6A9A2]">Connectivity & Heartbeat</p>
                <p className="font-mono-tabular font-semibold mt-1">
                  {isOnline ? 'Online' : 'Offline'} · Hub {intelligenceConnection.status}
                </p>
                <p className="text-[10px] text-[#3E2723]/60 dark:text-[#B6A9A2] mt-0.5">
                  Verified:{' '}
                  {intelligenceConnection.lastVerifiedAt
                    ? formatISTTime(intelligenceConnection.lastVerifiedAt)
                    : 'Pending check'}
                </p>
              </div>
              <div className="p-3 rounded-lg bg-white/80 dark:bg-[#261E1D] border border-[#3E2723]/10 dark:border-[#2E2422]">
                <p className="text-[11px] text-[#3E2723]/70 dark:text-[#B6A9A2]">Last Business Update</p>
                <p className="font-mono-tabular font-semibold mt-1">
                  {realtimeSyncState.lastBusinessUpdateAt
                    ? formatISTTime(realtimeSyncState.lastBusinessUpdateAt)
                    : 'Awaiting POS event'}
                </p>
                <p className="text-[10px] text-[#3E2723]/60 dark:text-[#B6A9A2] mt-0.5">
                  Hub sync:{' '}
                  {intelligenceConnection.lastSyncedAt
                    ? formatISTTime(intelligenceConnection.lastSyncedAt)
                    : 'Never'}
                </p>
              </div>
              <div className="p-3 rounded-lg bg-white/80 dark:bg-[#261E1D] border border-[#3E2723]/10 dark:border-[#2E2422]">
                <p className="text-[11px] text-[#3E2723]/70 dark:text-[#B6A9A2]">Last Successful Transfer</p>
                <p className="font-mono-tabular font-semibold mt-1 text-[#3478C9]">
                  {realtimeSyncState.lastSuccessfulTransferAt
                    ? formatISTTime(realtimeSyncState.lastSuccessfulTransferAt)
                    : 'Not transferred yet'}
                </p>
                <p className="font-mono text-[10px] text-[#3E2723]/60 dark:text-[#B6A9A2] truncate mt-0.5">
                  Ack: {realtimeSyncState.latestAcknowledgedEventType || 'None'}
                </p>
              </div>
              <div className="p-3 rounded-lg bg-white/80 dark:bg-[#261E1D] border border-[#3E2723]/10 dark:border-[#2E2422]">
                <p className="text-[11px] text-[#3E2723]/70 dark:text-[#B6A9A2]">Failed Sync Events</p>
                <p className="font-mono-tabular font-bold text-sm mt-1">
                  {pendingAnalysisEvents.length} analysis · {queuedOrFailedCount} hub queue
                </p>
                {realtimeSyncState.lastError ? (
                  <p className="text-[10px] text-red-600 dark:text-red-400 truncate mt-0.5">
                    {realtimeSyncState.lastError}
                  </p>
                ) : (
                  <p className="text-[10px] text-[#1E4D3B] dark:text-[#6EE7B7] mt-0.5">
                    Zero sync errors
                  </p>
                )}
              </div>
            </div>

            {/* Failed Sync Events List with Per-Event Retry & Retry All */}
            <div className="rounded-lg bg-white/90 dark:bg-[#261E1D] border border-[#3E2723]/15 dark:border-[#2E2422] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {totalFailedSyncCount > 0 ? (
                    <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-[#1E4D3B] dark:text-[#6EE7B7] shrink-0" />
                  )}
                  <h4 className="text-xs font-bold">
                    Failed & Pending Sync Events ({totalFailedSyncCount})
                  </h4>
                </div>
                {totalFailedSyncCount > 0 && (
                  <button
                    type="button"
                    disabled={busyKey === 'retry_all_syncs'}
                    onClick={handleRetryAllFailedSyncs}
                    className="px-3 py-1.5 rounded-md bg-[#6B1D2F] text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Retry All Failed Events
                  </button>
                )}
              </div>

              {totalFailedSyncCount === 0 ? (
                <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                  No failed sync events. All real-time analysis events and Intelligence transfers are up to date.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57] dark:text-[#B6A9A2]">
                        <th className="py-1.5 pr-3">Channel</th>
                        <th className="py-1.5 pr-3">Event / Action</th>
                        <th className="py-1.5 pr-3">Dataset & Record</th>
                        <th className="py-1.5 pr-3">Timestamp</th>
                        <th className="py-1.5 pr-3">Error / Reason</th>
                        <th className="py-1.5 text-right">Retry</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                      {pendingAnalysisEvents.map((evt) => (
                        <tr key={evt.eventId}>
                          <td className="py-2 pr-3 font-mono text-[11px] text-[#3478C9] font-semibold whitespace-nowrap">
                            REALTIME_EVENT
                          </td>
                          <td className="py-2 pr-3 font-mono font-semibold whitespace-nowrap">
                            {evt.eventType}
                          </td>
                          <td className="py-2 pr-3 font-mono text-[11px]">
                            {evt.datasetName} · {evt.recordId}
                          </td>
                          <td className="py-2 pr-3 font-mono-tabular whitespace-nowrap">
                            {formatISTTime(evt.lastAttemptAt || evt.changedAt)}
                          </td>
                          <td className="py-2 pr-3 text-red-700 dark:text-red-400 max-w-xs truncate">
                            {evt.lastError || realtimeSyncState.lastError || 'Pending hub dispatch'}
                            {evt.retryAttempts ? ` (attempt ${evt.retryAttempts})` : ''}
                          </td>
                          <td className="py-2 text-right">
                            <button
                              type="button"
                              disabled={busyKey === `retry_evt_${evt.eventId}`}
                              onClick={async () => {
                                setBusyKey(`retry_evt_${evt.eventId}`);
                                const res = await retryRealtimeAnalysisEvent(evt.eventId);
                                setBusyKey(null);
                                setFeedback(
                                  res.ok
                                    ? `Acknowledged analysis event ${evt.eventType} (${evt.eventId}).`
                                    : `Retry queued for ${evt.eventType}: ${res.error || 'hub unreachable'}.`
                                );
                              }}
                              className="px-2.5 py-1 rounded border border-[#E6DDD0] dark:border-[#2E2422] text-[11px] font-semibold hover:bg-[#FAF6F0] dark:hover:bg-[#1D1716] disabled:opacity-50"
                            >
                              Retry
                            </button>
                          </td>
                        </tr>
                      ))}
                      {unresolvedHubQueueItems.map((item) => (
                        <tr key={item.id}>
                          <td className="py-2 pr-3 font-mono text-[11px] text-[#6B1D2F] dark:text-[#EAB344] font-semibold whitespace-nowrap">
                            HUB_QUEUE
                          </td>
                          <td className="py-2 pr-3 font-mono font-semibold whitespace-nowrap">
                            {item.actionType}
                          </td>
                          <td className="py-2 pr-3 font-mono text-[11px]">
                            {item.dataset} · {item.payloadSummary}
                          </td>
                          <td className="py-2 pr-3 font-mono-tabular whitespace-nowrap">
                            {formatISTTime(item.updatedAt || item.createdAt)}
                          </td>
                          <td className="py-2 pr-3 text-red-700 dark:text-red-400 max-w-xs truncate">
                            {item.lastError || `${item.status} (${item.attempts}/${item.maxAttempts})`}
                          </td>
                          <td className="py-2 text-right">
                            <button
                              type="button"
                              disabled={busyKey === `retry_hub_${item.id}`}
                              onClick={async () => {
                                setBusyKey(`retry_hub_${item.id}`);
                                const res = await retryFailedIntelligenceSync(item.id);
                                setBusyKey(null);
                                setFeedback(
                                  res.ok
                                    ? `Retry completed for ${item.actionType}.`
                                    : res.error || 'Retry queued.'
                                );
                              }}
                              className="px-2.5 py-1 rounded border border-[#E6DDD0] dark:border-[#2E2422] text-[11px] font-semibold hover:bg-[#FAF6F0] dark:hover:bg-[#1D1716] disabled:opacity-50"
                            >
                              Retry
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Ecosystem Mediated Routing Map (Informational — Zero Direct P2P Links) */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
            <h3 className="text-sm font-bold">Paanagam Ecosystem Hub-and-Spoke Mediation</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              {[
                {
                  title: 'Paanagam SOP → via Intelligence → POS',
                  detail:
                    'Recipes, preparation steps, quality checks & approved images pull read-only through Intelligence. Local POS edits & pricing are protected.',
                },
                {
                  title: 'Paanagam Website → via Intelligence → POS',
                  detail:
                    'Menu catalog publishes from POS to Intelligence; website & WhatsApp orders arrive into POS Kitchen Review without bypassing KDS/stock.',
                },
                {
                  title: 'POS WhatsApp → Paanagam Intelligence',
                  detail:
                    'Meta Cloud API secrets live exclusively inside Paanagam Intelligence. Standalone WhatsApp CRM & Auth0 are permanently blocked.',
                },
              ].map((flow) => (
                <div
                  key={flow.title}
                  className="p-3.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] space-y-1"
                >
                  <p className="font-semibold text-[#6B1D2F] dark:text-[#EAB344]">{flow.title}</p>
                  <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">{flow.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: MEDIATED DATA EXPLORER (VIEW & DOWNLOAD JSON/CSV)              */}
      {/* ===================================================================== */}
      {activeTab === 'DATA_EXCHANGE' && (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E6DDD0] dark:border-[#2E2422]">
            <div>
              <h2 className="text-base font-bold">Intelligence Mediated Data Exchange</h2>
              <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                View, sync, and download sanitized non-PII datasets exchanged through Paanagam Intelligence. Source databases remain independent.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyKey === `sync_${selectedDataset}`}
                onClick={() => handleSyncNow(selectedDataset)}
                className="px-3.5 py-2 min-h-[40px] rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${busyKey === `sync_${selectedDataset}` ? 'animate-spin' : ''}`}
                />
                Sync Now
              </button>
              <button
                type="button"
                onClick={() => setShowDataPreview((s) => !s)}
                className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
              >
                {showDataPreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                {showDataPreview ? 'Hide Data' : 'View Data'}
              </button>
              <button
                type="button"
                disabled={busyKey === 'dl_json'}
                onClick={() => handleDownloadDataset('json')}
                className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> Download JSON
              </button>
              <button
                type="button"
                disabled={busyKey === 'dl_csv'}
                onClick={() => handleDownloadDataset('csv')}
                className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> Download CSV
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'POS_DAILY_SALES_SUMMARIES', label: '1. Daily & Hourly Sales' },
                  { id: 'POS_MENU_ITEM_SALES_MIX', label: '2. Menu Item Mix' },
                  { id: 'POS_CASH_UPI_RECONCILIATION', label: '3. Cash/UPI Shift Recon' },
                  { id: 'POS_FIFO_PURCHASE_LOTS', label: '4. FIFO Purchase Lots' },
                  { id: 'POS_STOCK_MOVEMENTS_WASTAGE', label: '5. Stock & Wastage' },
                  { id: 'POS_OPERATING_LABOUR_LPG_EXPENSES', label: '6. Operating Expenses' },
                  { id: 'POS_PUBLIC_MENU_STOCK', label: 'Live Public Menu Stock (Web)' },
                  { id: 'SOP_RECIPES', label: `SOP Approved Recipes (${syncedSopRecipes.length})` },
                  { id: 'ONLINE_ORDERS', label: `Website Orders (${onlineOrderRequests.length})` },
                  { id: 'WHATSAPP_OUTBOX', label: `WhatsApp Outbox (${whatsappOutbox.length})` },
                ] as { id: IntelligenceSyncDataset; label: string }[]
              ).map((ds) => (
                <button
                  key={ds.id}
                  type="button"
                  onClick={() => setSelectedDataset(ds.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    selectedDataset === ds.id
                      ? 'bg-[#6B1D2F] text-white'
                      : 'bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]'
                  }`}
                >
                  {ds.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#6B5D57]" />
              <input
                value={datasetSearch}
                onChange={(e) => setDatasetSearch(e.target.value)}
                placeholder="Filter records..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] text-xs"
              />
            </div>
          </div>

          {!showDataPreview ? (
            <div className="p-6 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] text-center text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              Ready: <span className="font-mono-tabular font-semibold">{filteredDatasetRows.length}</span> record(s) in <span className="font-mono">{selectedDataset}</span>. Click <span className="font-semibold">View Data</span> to inspect rows or download JSON/CSV.
            </div>
          ) : (
            <div className="overflow-x-auto border border-[#E6DDD0] dark:border-[#2E2422] rounded-lg">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#FAF6F0] dark:bg-[#261E1D] border-b border-[#E6DDD0] dark:border-[#2E2422] text-left">
                    {filteredDatasetRows[0] ? (
                      Object.keys(filteredDatasetRows[0]).map((col) => (
                        <th key={col} className="py-2 px-3 font-semibold whitespace-nowrap">
                          {col}
                        </th>
                      ))
                    ) : (
                      <th className="py-2 px-3">Dataset</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422] font-mono-tabular">
                  {filteredDatasetRows.length === 0 ? (
                    <tr>
                      <td className="py-6 px-3 text-center text-[#6B5D57]">
                        No records match this filter yet.
                      </td>
                    </tr>
                  ) : (
                    filteredDatasetRows.slice(0, 25).map((row, idx) => (
                      <tr key={idx}>
                        {Object.keys(filteredDatasetRows[0]).map((col) => (
                          <td key={col} className="py-2 px-3 max-w-[220px] truncate">
                            {typeof row[col] === 'object'
                              ? JSON.stringify(row[col])
                              : String(row[col] ?? '')}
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
      )}

      {/* ===================================================================== */}
      {/* TAB 3: SYNC QUEUE & ACTIVITY LOG                                      */}
      {/* ===================================================================== */}
      {activeTab === 'SYNC_QUEUE' && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold">Offline-Safe Intelligence Sync Queue</h2>
                <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                  Failed or offline transfers queue idempotently with exponential backoff and never block POS billing.
                </p>
              </div>
              {totalFailedSyncCount > 0 && (
                <button
                  type="button"
                  disabled={busyKey === 'retry_all_syncs'}
                  onClick={handleRetryAllFailedSyncs}
                  className="px-3.5 py-2 min-h-[40px] rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyKey === 'retry_all_syncs' ? 'animate-spin' : ''}`} />
                  Retry All ({totalFailedSyncCount})
                </button>
              )}
            </div>

            {intelligenceSyncQueue.length === 0 ? (
              <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] py-4">
                Queue is clean. All Intelligence transfers are up to date.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57] dark:text-[#B6A9A2]">
                      <th className="py-2 pr-3">Action</th>
                      <th className="py-2 pr-3">Dataset</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Attempts</th>
                      <th className="py-2 pr-3">Summary</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                    {intelligenceSyncQueue.slice(0, 30).map((item) => (
                      <tr key={item.id}>
                        <td className="py-2 pr-3 font-mono font-semibold">{item.actionType}</td>
                        <td className="py-2 pr-3 font-mono">{item.dataset}</td>
                        <td className="py-2 pr-3 font-mono font-semibold">
                          <span
                            className={
                              item.status === 'SYNCED'
                                ? 'text-[#1E4D3B] dark:text-[#6EE7B7]'
                                : item.status === 'FAILED'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-300'
                            }
                          >
                            {item.status}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono-tabular">
                          {item.attempts}/{item.maxAttempts}
                        </td>
                        <td className="py-2 pr-3 max-w-xs truncate">
                          {item.lastError || item.payloadSummary}
                        </td>
                        <td className="py-2 text-right">
                          {item.status !== 'SYNCED' && (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await retryFailedIntelligenceSync(item.id);
                                setFeedback(
                                  res.ok
                                    ? `Retry completed for ${item.actionType}.`
                                    : res.error || 'Retry queued.'
                                );
                              }}
                              className="px-2.5 py-1 rounded border border-[#E6DDD0] dark:border-[#2E2422] text-[11px] font-semibold hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]"
                            >
                              Retry
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <History className="w-4 h-4 text-[#6B1D2F] dark:text-[#EAB344]" />
              Central Intelligence Activity Log ({intelligenceLogs.length})
            </h3>
            {intelligenceLogs.length === 0 ? (
              <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                No hub synchronization events logged yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
                {intelligenceLogs.slice(0, 40).map((entry) => (
                  <div
                    key={entry.id}
                    className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-semibold mr-2">{entry.action}</span>
                      <span className="text-[#6B5D57] dark:text-[#B6A9A2]">{entry.details}</span>
                    </div>
                    <div className="flex items-center gap-2 font-mono-tabular text-[11px] shrink-0">
                      <span
                        className={
                          entry.outcome === 'SUCCESS'
                            ? 'text-[#1E4D3B] dark:text-[#6EE7B7]'
                            : entry.outcome === 'FAILED' || entry.outcome === 'BLOCKED'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-300'
                        }
                      >
                        {entry.outcome}
                      </span>
                      <span className="text-[#6B5D57] dark:text-[#B6A9A2]">
                        {formatISTTime(entry.createdAt)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: OWN INDEPENDENT FIREBASE BACKEND (ADMIN ONLY CONFIG)           */}
      {/* ===================================================================== */}
      {activeTab === 'FIREBASE' && (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5 flex-wrap">
                <Database className="w-5 h-5 text-[#1E4D3B] dark:text-[#6EE7B7] shrink-0" />
                <h2 className="text-base font-bold">Own Independent Firebase Backend</h2>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold ${
                    ownFirebaseStatus.connected
                      ? 'bg-[#1E4D3B]/10 text-[#1E4D3B] dark:bg-[#1E4D3B]/30 dark:text-[#6EE7B7] border border-[#1E4D3B]/30'
                      : 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/30'
                  }`}
                >
                  {ownFirebaseStatus.connected ? 'CONNECTED' : 'CONFIGURATION NEEDED'}
                </span>
              </div>
              <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] font-mono-tabular">
                Project: {ownFirebaseStatus.projectId} · DB: {ownFirebaseStatus.firestoreDatabaseId}
                {ownFirebaseStatus.lastVerifiedAt
                  ? ` · Verified ${formatISTTime(ownFirebaseStatus.lastVerifiedAt)}`
                  : ''}
              </p>
              <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">
                Paanagam AI POS retains its own independent Firebase backend, authentication, Firestore collections, and backups. Databases are never merged.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busyKey === 'own_fb_test'}
                onClick={handleOwnFirebaseTest}
                className="px-3.5 py-2 min-h-[40px] rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {busyKey === 'own_fb_test' ? 'Testing...' : 'Test Connection'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await runFirebaseDiagnostics();
                  setShowDiagnostics((s) => !s);
                }}
                className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Activity className="w-3.5 h-3.5" /> Diagnostics
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setFbForm(getOwnFirebaseConfigSnapshot());
                    setReconfigureFirebase((s) => !s);
                  }}
                  className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Settings className="w-3.5 h-3.5" />
                  {reconfigureFirebase ? 'Hide Config' : 'Reconfigure'}
                </button>
              )}
              {isAdmin && !ownFirebaseStatus.isDefaultManaged && (
                <button
                  type="button"
                  onClick={() => {
                    resetOwnFirebaseConfig();
                    setFbForm(getOwnFirebaseConfigSnapshot());
                    setReconfigureFirebase(false);
                    setFeedback('Reset Own Firebase configuration to default project settings.');
                  }}
                  className="px-3.5 py-2 min-h-[40px] rounded-lg border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset
                </button>
              )}
            </div>
          </div>

          {showDiagnostics && (
            <div className="pt-3 border-t border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {ownFirebaseStatus.checks.map((chk) => (
                <div
                  key={chk.name}
                  className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] flex items-start gap-2"
                >
                  {chk.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-[#1E4D3B] shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold">{chk.name}</p>
                    <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] break-words">
                      {chk.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Configuration fields hidden when connected unless Reconfigure clicked */}
          {(reconfigureFirebase || !ownFirebaseStatus.connected) && isAdmin && (
            <div className="pt-4 border-t border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#6B1D2F] dark:text-[#EAB344]" /> Own Firebase Configuration (Administrator-Only)
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                {[
                  { key: 'projectId', label: 'Firebase Project ID' },
                  { key: 'firestoreDatabaseId', label: 'Firestore Database ID' },
                  { key: 'authorizedBackendUrl', label: 'Authorized Backend URL' },
                  { key: 'apiKey', label: 'Web API Key' },
                  { key: 'authDomain', label: 'Auth Domain' },
                  { key: 'storageBucket', label: 'Storage Bucket' },
                  { key: 'messagingSenderId', label: 'Messaging Sender ID' },
                  { key: 'appId', label: 'App ID' },
                  { key: 'measurementId', label: 'Measurement ID (Optional)' },
                ].map((field) => (
                  <div key={field.key}>
                    <label className="block text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] mb-1">
                      {field.label}
                    </label>
                    <input
                      value={String(fbForm[field.key as keyof OwnFirebaseConfigInput] || '')}
                      onChange={(e) =>
                        setFbForm((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono text-xs"
                    />
                  </div>
                ))}
              </div>

              <div className="p-3.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] space-y-2 text-xs">
                <label className="block font-semibold">Import Firebase Configuration JSON</label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <textarea
                    rows={2}
                    value={fbJsonInput}
                    onChange={(e) => setFbJsonInput(e.target.value)}
                    placeholder='Paste {"projectId":"...","apiKey":"...","authDomain":"...","appId":"..."}'
                    className="flex-1 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3 py-2 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleImportFirebaseJson}
                    className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] font-semibold whitespace-nowrap shrink-0"
                  >
                    Parse JSON Config
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleOwnFirebaseSave}
                  className="px-4 py-2 min-h-[40px] rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold whitespace-nowrap"
                >
                  Save Configuration
                </button>
                <button
                  type="button"
                  onClick={() => setReconfigureFirebase(false)}
                  className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default IntegrationCentre;
