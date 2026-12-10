import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Ban,
  Check,
  CheckCircle2,
  ChefHat,
  ClipboardCheck,
  Copy,
  Download,
  Factory,
  History,
  Layers,
  Package,
  PackagePlus,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { MasterSopImporterPanel } from './MasterSopImporterPanel';
import { DocumentScannerButton } from './DocumentScannerModal';
import { BarChart, Bar, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import {
  calculateMultiLevelRecipeCosting,
  computeInventoryPlanningMetrics,
  computeTheoreticalVsActualVariance,
} from '../engines/bomEngine';
import {
  getBatchRemainingValuePaise,
  getIngredientUnitCostInfoFIFO,
  isBatchEligibleForConsumption,
  isBatchExpired,
} from '../engines/fifoEngine';
import { computeMenuEngineeringMatrix } from '../engines/menuEngineeringEngine';
import {
  SUPPORTED_UNITS,
  convertUnitQty,
  getUnitDimension,
  normalizeUnit,
  parseUnitOfMeasure,
} from '../engines/unitConversionEngine';
import {
  BatchStatus,
  Ingredient,
  IngredientClassification,
  OrderType,
  ProductSizeVariant,
  Recipe,
  RecipeIngredientLine,
  UnitOfMeasure,
  WastageCategory,
} from '../types/domain';
import { formatINR, formatISTDate } from '../utils/formatters';
import {
  canApproveAiBomChanges,
  canExecuteProduction,
  canManageBomAndCosting,
  canManageWastageAndStock,
  canViewFinancialSecrets,
} from '../utils/rbac';

const CLASSIFICATIONS: { value: IngredientClassification; label: string }[] = [
  { value: 'RAW_MATERIAL', label: 'Raw Material' },
  { value: 'SEMI_FINISHED', label: 'Semi-Finished Ingredient' },
  { value: 'PURCHASED_FINISHED', label: 'Purchased Finished Product' },
  { value: 'PRODUCED_FINISHED', label: 'Internally Produced Finished' },
  { value: 'FINISHED_PRODUCT', label: 'Finished Product (Legacy)' },
  { value: 'PACKAGING', label: 'Packaging Material' },
  { value: 'CONSUMABLE', label: 'Consumable' },
  { value: 'CLEANING_HOUSEKEEPING', label: 'Cleaning & Housekeeping' },
  { value: 'PRIMARY', label: 'Primary Ingredient (Recipe)' },
  { value: 'SECONDARY', label: 'Secondary Ingredient (Recipe)' },
  { value: 'OPTIONAL', label: 'Optional Ingredient (Recipe)' },
];

const WASTAGE_CATEGORIES: { value: WastageCategory; label: string }[] = [
  { value: 'PREPARATION', label: 'Preparation Wastage' },
  { value: 'PRODUCTION', label: 'Production Wastage' },
  { value: 'SPOILAGE', label: 'Spoilage' },
  { value: 'EXPIRED', label: 'Expired Stock' },
  { value: 'CUSTOMER_RETURNS', label: 'Customer Returns' },
  { value: 'EXCESS_SERVING', label: 'Excess Serving' },
  { value: 'SPILLAGE', label: 'Spillage' },
  { value: 'MISSING_STOCK', label: 'Missing Stock' },
];

type InventoryTab =
  | 'overview'
  | 'master'
  | 'batches'
  | 'semi_finished'
  | 'finished'
  | 'audit'
  | 'ledger'
  | 'exceptions';

export const InventoryModule: React.FC = () => {
  const {
    sessionUser,
    ingredients,
    costSnapshots,
    batches,
    productionBatches,
    finishedGoodsBatches,
    stockMovements,
    physicalCounts,
    suppliers,
    selectedBranchId,
    mappingExceptions,
    migrationReport,
    receiveIngredientBatch,
    saveIngredient,
    softDeactivateIngredient,
    updateBatchStatus,
    expireBatchToWastage,
    recordPhysicalStockCount,
    resolveMappingException,
    runDryRunMigration,
    applyInventoryMigration,
  } = useBusinessOS();

  const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
  const canFinancial = sessionUser ? canViewFinancialSecrets(sessionUser.role) : false;
  const canEditStock = sessionUser ? canManageWastageAndStock(sessionUser.role) : false;

  const [tab, setTab] = useState<InventoryTab>('overview');
  const [classFilter, setClassFilter] = useState<'ALL' | IngredientClassification>('ALL');
  const [unitFilter, setUnitFilter] = useState<'ALL' | UnitOfMeasure>('ALL');
  const [activeFilter, setActiveFilter] = useState<'ACTIVE' | 'INACTIVE' | 'ALL'>('ACTIVE');
  const [costStatusFilter, setCostStatusFilter] = useState<
    'ALL' | 'VERIFIED_GRN' | 'ESTIMATED_FROM_SOP' | 'UNCOSTED'
  >('ALL');
  const [batchStatusFilter, setBatchStatusFilter] = useState<'ALL' | BatchStatus | 'EXPIRED_DATE'>('ALL');
  const [search, setSearch] = useState('');

  // GRN Form State — NO hardcoded 5 / 18000 / 2027-06-30 defaults
  const [ingId, setIngId] = useState(ingredients[0]?.id || '');
  const [supId, setSupId] = useState(suppliers[0]?.id || '');
  const [grnQty, setGrnQty] = useState('');
  const [grnUnit, setGrnUnit] = useState<UnitOfMeasure>(
    normalizeUnit(ingredients[0]?.purchaseUnit || ingredients[0]?.unit || 'kg')
  );
  const [unitCostPaise, setUnitCostPaise] = useState('');
  const [invoiceTotalPaise, setInvoiceTotalPaise] = useState('');
  const [customBatchCode, setCustomBatchCode] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [grnMsg, setGrnMsg] = useState('');

  // Ingredient Master Modal & Bulk State
  const [editingIng, setEditingIng] = useState<Ingredient | null>(null);
  const [ingMsg, setIngMsg] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkClassTarget, setBulkClassTarget] = useState<IngredientClassification>('RAW_MATERIAL');
  const [masterFeedback, setMasterFeedback] = useState('');

  // Exception Resolution UI State
  const [exceptionMapTargets, setExceptionMapTargets] = useState<Record<string, string>>({});
  const [exceptionFeedback, setExceptionFeedback] = useState('');

  // Migration UI State
  const [confirmMarkExpired, setConfirmMarkExpired] = useState(true);
  const [migrationStatusMsg, setMigrationStatusMsg] = useState('');

  // Physical Audit State
  const [auditIngId, setAuditIngId] = useState(ingredients[0]?.id || '');
  const [countedQty, setCountedQty] = useState('');
  const [auditFeedback, setAuditFeedback] = useState('');

  const referenceDateIso = useMemo(() => new Date().toISOString(), []);

  const stockByIngredient = useMemo(() => {
    const map = new Map<string, number>();
    batches
      .filter(
        (b) =>
          b.branchId === branchId &&
          b.remainingQty > 0 &&
          isBatchEligibleForConsumption(b, branchId, referenceDateIso)
      )
      .forEach((b) => map.set(b.ingredientId, (map.get(b.ingredientId) ?? 0) + b.remainingQty));
    return map;
  }, [batches, branchId, referenceDateIso]);

  const overviewStats = useMemo(() => {
    const branchBatches = batches.filter((b) => b.branchId === branchId);
    const eligibleStockValuePaise = branchBatches
      .filter((b) => b.remainingQty > 0 && isBatchEligibleForConsumption(b, branchId, referenceDateIso))
      .reduce((sum, b) => sum + getBatchRemainingValuePaise(b), 0);

    const expiredOrExpiringCount = branchBatches.filter((b) => {
      if (b.remainingQty <= 0) return false;
      if (isBatchExpired(b, referenceDateIso) || b.status === 'EXPIRED') return true;
      if (!b.expiryDate) return false;
      const expMs = Date.parse(`${b.expiryDate.slice(0, 10)}T00:00:00Z`);
      const nowMs = Date.parse(`${referenceDateIso.slice(0, 10)}T00:00:00Z`);
      const diffDays = (expMs - nowMs) / (1000 * 60 * 60 * 24);
      return diffDays >= 0 && diffDays <= 7;
    }).length;

    const activeIngredients = ingredients.filter((i) => i.active !== false);
    const lowStockCount = activeIngredients.filter(
      (i) => (stockByIngredient.get(i.id) ?? 0) <= i.reorderLevel
    ).length;

    const uncostedCount = activeIngredients.filter((i) => {
      const info = getIngredientUnitCostInfoFIFO(
        batches,
        branchId,
        i.id,
        referenceDateIso,
        i
      );
      return !info.costed || i.costStatus === 'UNCOSTED';
    }).length;

    const openExceptionsCount = mappingExceptions.filter((e) => e.status === 'OPEN').length;

    return {
      eligibleStockValuePaise,
      expiredOrExpiringCount,
      lowStockCount,
      uncostedCount,
      openExceptionsCount,
      activeCount: activeIngredients.length,
    };
  }, [batches, branchId, ingredients, mappingExceptions, referenceDateIso, stockByIngredient]);

  const filteredIngredients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ingredients.filter((i) => {
      const isActive = i.active !== false;
      const activeMatch =
        activeFilter === 'ALL' ||
        (activeFilter === 'ACTIVE' && isActive) ||
        (activeFilter === 'INACTIVE' && !isActive);
      const clsMatch =
        classFilter === 'ALL' || (i.defaultClassification || 'RAW_MATERIAL') === classFilter;
      const storageU = normalizeUnit(i.storageUnit || i.unit);
      const unitMatch = unitFilter === 'ALL' || storageU === unitFilter;
      const info = getIngredientUnitCostInfoFIFO(batches, branchId, i.id, referenceDateIso, i);
      const resolvedCostStatus = info.costed ? info.costStatus : 'UNCOSTED';
      const costMatch = costStatusFilter === 'ALL' || resolvedCostStatus === costStatusFilter;
      const aliasBlob = (i.aliases || []).join(' ').toLowerCase();
      const qMatch =
        !q ||
        i.name.toLowerCase().includes(q) ||
        i.tamilName.toLowerCase().includes(q) ||
        (i.code || '').toLowerCase().includes(q) ||
        aliasBlob.includes(q);
      return activeMatch && clsMatch && unitMatch && costMatch && qMatch;
    });
  }, [
    ingredients,
    activeFilter,
    classFilter,
    unitFilter,
    costStatusFilter,
    search,
    branchId,
    batches,
    referenceDateIso,
  ]);

  const selectedGrnIngredient = useMemo(
    () => ingredients.find((i) => i.id === ingId),
    [ingredients, ingId]
  );

  const grnConversionPreview = useMemo(() => {
    if (!selectedGrnIngredient) return null;
    const q = Number(grnQty);
    const cost = Number(unitCostPaise);
    const storageU = normalizeUnit(selectedGrnIngredient.storageUnit || selectedGrnIngredient.unit);
    if (!Number.isFinite(q) || q <= 0) return null;
    try {
      const converted = convertUnitQty({
        qty: q,
        fromUnit: grnUnit,
        toUnit: storageU,
        ingredient: selectedGrnIngredient,
      });
      const totalInvoice =
        invoiceTotalPaise.trim() && Number(invoiceTotalPaise) > 0
          ? Number(invoiceTotalPaise)
          : Number.isFinite(cost) && cost > 0
          ? Math.round(q * cost)
          : 0;
      const perStoragePaise =
        converted > 0 && totalInvoice > 0 ? Number((totalInvoice / converted).toFixed(4)) : 0;
      return { converted, storageU, totalInvoice, perStoragePaise };
    } catch (err) {
      return {
        converted: 0,
        storageU,
        totalInvoice: 0,
        perStoragePaise: 0,
        error: err instanceof Error ? err.message : 'Incompatible unit dimension.',
      };
    }
  }, [selectedGrnIngredient, grnQty, grnUnit, unitCostPaise, invoiceTotalPaise]);

  const handleGrn = (e: React.FormEvent) => {
    e.preventDefault();
    setGrnMsg('');
    if (!ingId) {
      setGrnMsg('Select an active ingredient.');
      return;
    }
    const q = Number(grnQty);
    const cost = Number(unitCostPaise);
    const invTotal = invoiceTotalPaise.trim() ? Number(invoiceTotalPaise) : undefined;
    if (!Number.isFinite(q) || q <= 0) {
      setGrnMsg('Enter a valid positive received quantity.');
      return;
    }
    if ((!Number.isFinite(cost) || cost <= 0) && (!invTotal || invTotal <= 0)) {
      setGrnMsg('Enter a positive unit cost or invoice total (paise).');
      return;
    }
    if (selectedGrnIngredient?.perishable && !expiryDate.trim()) {
      setGrnMsg(`Expiry date is mandatory for perishable ingredient "${selectedGrnIngredient.name}".`);
      return;
    }
    const res = receiveIngredientBatch({
      ingredientId: ingId,
      supplierId: supId,
      qty: q,
      unit: grnUnit,
      unitCostPaise: Number.isFinite(cost) && cost > 0 ? cost : Math.round((invTotal || 0) / q),
      expiryDate: expiryDate.trim() || undefined,
      customBatchCode: customBatchCode.trim() || undefined,
      invoiceTotalPaise: invTotal,
    });
    if (!res.ok) {
      setGrnMsg(res.error || 'Could not receive GRN.');
      return;
    }
    setGrnMsg(`Received ${q} ${grnUnit} into FEFO/FIFO stock (${grnConversionPreview?.converted ?? q} ${grnConversionPreview?.storageU || grnUnit}).`);
    setGrnQty('');
    setUnitCostPaise('');
    setInvoiceTotalPaise('');
    setCustomBatchCode('');
    setExpiryDate('');
  };

  const openNewIngredient = () => {
    setIngMsg('');
    setEditingIng({
      id: `ing_${Date.now()}`,
      code: `ING-${(ingredients.length + 1).toString().padStart(3, '0')}`,
      name: '',
      tamilName: '',
      unit: 'g',
      purchaseUnit: 'kg',
      storageUnit: 'g',
      consumptionUnit: 'g',
      purchaseToStorageFactor: 1000,
      storageToConsumptionFactor: 1,
      defaultClassification: 'RAW_MATERIAL',
      costStatus: 'UNCOSTED',
      supplierId: suppliers[0]?.id || '',
      purchasePricePaise: 0,
      storageLocation: 'Dry Pantry',
      expiryDate: '',
      minStock: 0,
      reorderLevel: 0,
      safetyStock: 0,
      category: 'General',
      perishable: false,
      active: true,
    });
  };

  const handleSaveIngredient = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingIng) return;
    const res = saveIngredient({
      ...editingIng,
      unit: editingIng.storageUnit || editingIng.unit,
    });
    if (!res.ok) {
      setIngMsg(res.error || 'Could not save ingredient.');
      return;
    }
    setEditingIng(null);
  };

  const handleBulkUpdateClassification = () => {
    if (selectedIds.length === 0) return;
    let updated = 0;
    let failed = 0;
    selectedIds.forEach((id) => {
      const target = ingredients.find((i) => i.id === id);
      if (!target) return;
      const res = saveIngredient({ ...target, defaultClassification: bulkClassTarget });
      if (res.ok) updated++;
      else failed++;
    });
    setMasterFeedback(`Bulk classification updated: ${updated} succeeded, ${failed} skipped.`);
    setSelectedIds([]);
  };

  const handleExportCsv = () => {
    const headers = [
      'id',
      'code',
      'name',
      'tamilName',
      'defaultClassification',
      'purchaseUnit',
      'storageUnit',
      'consumptionUnit',
      'purchaseToStorageFactor',
      'storageToConsumptionFactor',
      'reorderLevel',
      'safetyStock',
      'perishable',
      'costStatus',
      'active',
    ];
    const rows = filteredIngredients.map((i) =>
      [
        i.id,
        i.code || '',
        `"${(i.name || '').replace(/"/g, '""')}"`,
        `"${(i.tamilName || '').replace(/"/g, '""')}"`,
        i.defaultClassification || 'RAW_MATERIAL',
        i.purchaseUnit || i.unit,
        i.storageUnit || i.unit,
        i.consumptionUnit || i.unit,
        i.purchaseToStorageFactor ?? 1,
        i.storageToConsumptionFactor ?? 1,
        i.reorderLevel,
        i.safetyStock ?? 0,
        i.perishable ? 'true' : 'false',
        i.costStatus || 'UNCOSTED',
        i.active !== false ? 'true' : 'false',
      ].join(',')
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `paanagam-ingredient-master-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCsvImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) {
      setMasterFeedback('CSV file has no data rows.');
      return;
    }
    let imported = 0;
    const errors: string[] = [];
    for (let idx = 1; idx < lines.length; idx++) {
      const cols = lines[idx].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      const [code, name, tamilName, cls, pUnit, sUnit, cUnit, factorStr, reorderStr, perishableStr] = cols;
      if (!name || !sUnit) {
        errors.push(`Row ${idx + 1}: Missing name or storage unit.`);
        continue;
      }
      const parsedS = parseUnitOfMeasure(sUnit);
      const parsedP = parseUnitOfMeasure(pUnit || sUnit);
      const parsedC = parseUnitOfMeasure(cUnit || sUnit);
      if (!parsedS || !parsedP || !parsedC) {
        errors.push(`Row ${idx + 1} (${name}): Invalid unit (${pUnit}/${sUnit}/${cUnit}).`);
        continue;
      }
      const res = saveIngredient({
        id: `ing_csv_${Date.now()}_${idx}`,
        code: code || `CSV-${idx}`,
        name,
        tamilName: tamilName || name,
        category: 'General',
        unit: parsedS,
        purchaseUnit: parsedP,
        storageUnit: parsedS,
        consumptionUnit: parsedC,
        purchaseToStorageFactor: Math.max(0.0001, Number(factorStr) || 1),
        storageToConsumptionFactor: 1,
        defaultClassification: (cls as IngredientClassification) || 'RAW_MATERIAL',
        reorderLevel: Math.max(0, Number(reorderStr) || 0),
        safetyStock: 0,
        perishable: perishableStr === 'true',
        costStatus: 'UNCOSTED',
        active: true,
      });
      if (res.ok) imported++;
      else errors.push(`Row ${idx + 1} (${name}): ${res.error}`);
    }
    setMasterFeedback(
      `CSV import completed: ${imported} added.${errors.length > 0 ? ` ${errors.length} rejected: ${errors.slice(0, 3).join(' | ')}` : ''}`
    );
    e.target.value = '';
  };

  const handleAuditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(countedQty);
    if (Number.isNaN(val) || val < 0) return;
    const res = recordPhysicalStockCount({ ingredientId: auditIngId, countedQtyBase: val });
    if (!res.ok) {
      setAuditFeedback(res.error || 'Failed to record count.');
      return;
    }
    setAuditFeedback(
      `Audit logged. Variance: ${res.record?.varianceQtyBase} units (${
        canFinancial ? formatINR(res.record?.varianceCostPaise || 0) : 'Recorded'
      }).`
    );
    setCountedQty('');
  };

  const filteredBatches = useMemo(() => {
    return batches.filter((b) => {
      if (batchStatusFilter === 'ALL') return true;
      if (batchStatusFilter === 'EXPIRED_DATE') {
        return b.status === 'EXPIRED' || isBatchExpired(b, referenceDateIso);
      }
      return (b.status || 'ACTIVE') === batchStatusFilter;
    });
  }, [batches, batchStatusFilter, referenceDateIso]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Ingredient Master & FIFO/FEFO Inventory</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Canonical inventory master · Multi-unit & density guard · FEFO expiry enforcement · Safe non-destructive migration
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'master', label: 'Ingredient Master' },
              { id: 'batches', label: 'Purchase & GRN (FIFO)' },
              { id: 'semi_finished', label: 'Semi-Finished Lots' },
              { id: 'finished', label: 'Finished Stock' },
              { id: 'audit', label: 'Stock Audit' },
              { id: 'ledger', label: 'Movements' },
              {
                id: 'exceptions',
                label: `Exceptions (${overviewStats.openExceptionsCount})`,
              },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium ${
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

      {/* 1. OVERVIEW + SAFE DRY-RUN / APPLY MIGRATION */}
      {tab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[11px] uppercase tracking-wider text-[#6B5D57]">Eligible Stock Value</p>
              <p className="text-lg font-bold font-mono-tabular mt-1 text-[#1E4D3B] dark:text-[#6EE7B7]">
                {canFinancial ? formatINR(overviewStats.eligibleStockValuePaise) : 'Restricted'}
              </p>
              <p className="text-[11px] text-[#6B5D57] mt-0.5">
                Active canonical SKUs: {overviewStats.activeCount}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[11px] uppercase tracking-wider text-[#6B5D57]">Low Stock Items</p>
              <p className="text-lg font-bold font-mono-tabular mt-1 text-amber-700 dark:text-amber-400">
                {overviewStats.lowStockCount}
              </p>
              <p className="text-[11px] text-[#6B5D57] mt-0.5">At or below reorder threshold</p>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[11px] uppercase tracking-wider text-[#6B5D57]">Expired / Expiring ≤7d</p>
              <p className="text-lg font-bold font-mono-tabular mt-1 text-red-700 dark:text-red-400">
                {overviewStats.expiredOrExpiringCount}
              </p>
              <p className="text-[11px] text-[#6B5D57] mt-0.5">Blocked or FEFO-prioritized</p>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[11px] uppercase tracking-wider text-[#6B5D57]">Uncosted Ingredients</p>
              <p className="text-lg font-bold font-mono-tabular mt-1 text-[#6B1D2F] dark:text-[#EAB344]">
                {overviewStats.uncostedCount}
              </p>
              <p className="text-[11px] text-[#6B5D57] mt-0.5">Distinct from ₹0.00 cost</p>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <p className="text-[11px] uppercase tracking-wider text-[#6B5D57]">Mapping Exceptions</p>
              <p className="text-lg font-bold font-mono-tabular mt-1">
                {overviewStats.openExceptionsCount}
              </p>
              <button
                onClick={() => setTab('exceptions')}
                className="text-[11px] underline text-[#6B1D2F] dark:text-[#EAB344] mt-0.5"
              >
                Review Exceptions Queue
              </button>
            </div>
          </div>

          <MasterSopImporterPanel defaultExpanded={false} />

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-[#6B1D2F] dark:text-[#EAB344]" />
                  Safe Non-Destructive Ingredient & Inventory Migration Audit
                </h3>
                <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                  Audits canonical duplicates, combined descriptions, unit mismatches, uncosted items, and expired batches. Creates an encrypted backup before applying non-destructive normalization.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const report = runDryRunMigration();
                    setMigrationStatusMsg(
                      `Dry-run complete (${formatISTDate(report.generatedAt)}): ${report.duplicateCandidates.length} duplicate group(s), ${report.combinedDescriptions.length} combined description(s), ${report.expiredBatches.length} expired batch(es), ${report.uncostedIngredients.length} uncosted.`
                    );
                  }}
                  className="px-3 py-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] text-xs font-semibold"
                >
                  Run Dry-Run Audit
                </button>
                {canEditStock && (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await applyInventoryMigration({
                        confirmMarkExpiredBatches: confirmMarkExpired,
                      });
                      setMigrationStatusMsg(
                        res.ok
                          ? `Safe migration applied. Encrypted backup saved (${res.backupId}). Stock valuation preserved: ${res.report?.stockValuationPreserved ? 'YES' : 'CHECK'}.`
                          : res.error || 'Migration failed.'
                      );
                    }}
                    className="px-3.5 py-2 rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold"
                  >
                    Backup & Apply Safe Migration
                  </button>
                )}
              </div>
            </div>

            {canEditStock && (
              <label className="flex items-center gap-2 text-xs text-[#6B5D57]">
                <input
                  type="checkbox"
                  checked={confirmMarkExpired}
                  onChange={(e) => setConfirmMarkExpired(e.target.checked)}
                />
                Flag past-expiry purchase/finished batches as EXPIRED (non-destructive; stock history preserved)
              </label>
            )}

            {migrationStatusMsg && (
              <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#D99B26]/40 text-xs">
                {migrationStatusMsg}
              </div>
            )}

            {migrationReport && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-2 border-t border-[#E6DDD0] dark:border-[#2E2422]">
                <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] space-y-1">
                  <div className="font-bold">Master & Duplicate Findings</div>
                  <div>Total Ingredients: {migrationReport.beforeCounts.ingredients}</div>
                  <div>Duplicate Candidates: {migrationReport.duplicateCandidates.length}</div>
                  <div>Combined Descriptions: {migrationReport.combinedDescriptions.length}</div>
                  <div>Invalid / Missing Units: {migrationReport.invalidUnitIngredients.length}</div>
                </div>
                <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] space-y-1">
                  <div className="font-bold">Costing & Expiry Health</div>
                  <div>Uncosted Ingredients: {migrationReport.uncostedIngredients.length}</div>
                  <div>SOP Rate Estimated: {migrationReport.estimatedCostIngredients.length}</div>
                  <div>Expired Lots (Raw+FG): {migrationReport.expiredBatches.length}</div>
                  <div>Broken BOM Links: {migrationReport.missingOrBrokenBomIngredients.length}</div>
                </div>
                <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] space-y-1">
                  <div className="font-bold">Valuation & Backup Integrity</div>
                  <div>
                    Valuation Before: {canFinancial ? formatINR(migrationReport.beforeCounts.totalStockValuePaise) : 'Restricted'}
                  </div>
                  <div>
                    Valuation After: {canFinancial ? formatINR(migrationReport.afterCounts.totalStockValuePaise) : 'Restricted'}
                  </div>
                  <div>Valuation Preserved: {migrationReport.stockValuationPreserved ? 'YES' : 'NO'}</div>
                  <div>Open Exceptions: {migrationReport.beforeCounts.mappingExceptions}</div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. INGREDIENT MASTER */}
      {tab === 'master' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code, EN/TA name, alias..."
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3 py-2 text-xs min-w-[210px]"
              />
              <select
                value={classFilter}
                onChange={(e) =>
                  setClassFilter(e.target.value as 'ALL' | IngredientClassification)
                }
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-2 text-xs"
              >
                <option value="ALL">All Classifications</option>
                {CLASSIFICATIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                value={unitFilter}
                onChange={(e) => setUnitFilter(e.target.value as 'ALL' | UnitOfMeasure)}
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-2 text-xs"
              >
                <option value="ALL">All Units</option>
                {SUPPORTED_UNITS.map((u) => (
                  <option key={u.code} value={u.code}>
                    {u.code}
                  </option>
                ))}
              </select>
              <select
                value={costStatusFilter}
                onChange={(e) =>
                  setCostStatusFilter(
                    e.target.value as 'ALL' | 'VERIFIED_GRN' | 'ESTIMATED_FROM_SOP' | 'UNCOSTED'
                  )
                }
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-2 text-xs"
              >
                <option value="ALL">All Cost States</option>
                <option value="VERIFIED_GRN">Verified GRN/Lot</option>
                <option value="ESTIMATED_FROM_SOP">Estimated from SOP</option>
                <option value="UNCOSTED">Uncosted</option>
              </select>
              <select
                value={activeFilter}
                onChange={(e) => setActiveFilter(e.target.value as 'ACTIVE' | 'INACTIVE' | 'ALL')}
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-2 text-xs"
              >
                <option value="ACTIVE">Active Only</option>
                <option value="INACTIVE">Inactive Only</option>
                <option value="ALL">All Statuses</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportCsv}
                className="px-3 py-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] text-xs font-medium flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> CSV Export
              </button>
              {canEditStock && (
                <label className="px-3 py-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] text-xs font-medium flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> CSV Import
                  <input type="file" accept=".csv" onChange={handleCsvImport} className="hidden" />
                </label>
              )}
              {canEditStock && (
                <button
                  onClick={openNewIngredient}
                  className="px-3.5 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Ingredient
                </button>
              )}
            </div>
          </div>

          {canEditStock && selectedIds.length > 0 && (
            <div className="p-3 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#D99B26]/50 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="font-semibold">{selectedIds.length} ingredient(s) selected</span>
              <div className="flex items-center gap-2">
                <select
                  value={bulkClassTarget}
                  onChange={(e) => setBulkClassTarget(e.target.value as IngredientClassification)}
                  className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 text-xs"
                >
                  {CLASSIFICATIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleBulkUpdateClassification}
                  className="px-3 py-1.5 rounded-lg bg-[#1E4D3B] text-white font-semibold"
                >
                  Apply Bulk Classification
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422]"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {masterFeedback && (
            <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] text-xs">
              {masterFeedback}
            </div>
          )}

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                  {canEditStock && <th className="py-2 pr-2">Sel</th>}
                  <th className="py-2">Code</th>
                  <th className="py-2">Ingredient · தமிழ்</th>
                  <th className="py-2">Classification</th>
                  <th className="py-2">Units (Buy / Store / Use)</th>
                  <th className="py-2 text-right">Eligible Stock</th>
                  <th className="py-2 text-right">Reorder / Safety</th>
                  {canFinancial && <th className="py-2 text-right">FIFO Unit Cost</th>}
                  <th className="py-2">Status & Perishable</th>
                  {canEditStock && <th className="py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {filteredIngredients.map((i) => {
                  const stock = stockByIngredient.get(i.id) ?? 0;
                  const storageU = normalizeUnit(i.storageUnit || i.unit);
                  const purchaseU = normalizeUnit(i.purchaseUnit || storageU);
                  const consU = normalizeUnit(i.consumptionUnit || storageU);
                  const low = stock <= i.reorderLevel;
                  const costInfo = getIngredientUnitCostInfoFIFO(
                    batches,
                    branchId,
                    i.id,
                    referenceDateIso,
                    i
                  );
                  const isChecked = selectedIds.includes(i.id);
                  return (
                    <tr key={i.id} className={i.active === false ? 'opacity-55' : ''}>
                      {canEditStock && (
                        <td className="py-2.5 pr-2">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) =>
                              setSelectedIds((prev) =>
                                e.target.checked ? [...prev, i.id] : prev.filter((x) => x !== i.id)
                              )
                            }
                          />
                        </td>
                      )}
                      <td className="py-2.5 font-mono-tabular font-semibold">{i.code || i.id}</td>
                      <td className="py-2.5">
                        <div className="font-semibold">
                          {i.name}
                          {i.compositionOrGrade && (
                            <span className="ml-1.5 text-[10px] font-mono text-[#6B1D2F] dark:text-[#EAB344]">
                              [{i.compositionOrGrade}]
                            </span>
                          )}
                        </div>
                        <div className="text-[#6B5D57]">{i.tamilName}</div>
                      </td>
                      <td className="py-2.5 font-mono-tabular">
                        {(i.defaultClassification || 'RAW_MATERIAL').replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 font-mono-tabular text-[#6B5D57]">
                        {purchaseU} · {storageU} · {consU}
                        {i.purchaseToStorageFactor && i.purchaseToStorageFactor !== 1
                          ? ` (1 ${purchaseU}=${i.purchaseToStorageFactor} ${storageU})`
                          : ''}
                      </td>
                      <td className="py-2.5 text-right font-mono-tabular font-semibold">
                        <span className={low ? 'text-red-600 dark:text-red-400' : ''}>
                          {Number(stock.toFixed(2)).toLocaleString('en-IN')} {storageU}
                        </span>
                      </td>
                      <td className="py-2.5 text-right font-mono-tabular text-[#6B5D57]">
                        {i.reorderLevel} / {i.safetyStock ?? 0}
                      </td>
                      {canFinancial && (
                        <td className="py-2.5 text-right font-mono-tabular">
                          {costInfo.costed && costInfo.unitCostPaise !== null ? (
                            <div>
                              <span>{formatINR(Math.round(costInfo.unitCostPaise))}</span>
                              <span className="block text-[10px] text-[#6B5D57]">
                                {costInfo.costStatus === 'ESTIMATED_FROM_SOP' || costInfo.costStatus === 'ESTIMATED_SOP'
                                  ? 'SOP Est.'
                                  : 'Verified'}{' '}
                                / {storageU}
                              </span>
                            </div>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 font-semibold">
                              UNCOSTED
                            </span>
                          )}
                        </td>
                      )}
                      <td className="py-2.5 text-[#6B5D57]">
                        <div>{i.active === false ? 'INACTIVE' : 'ACTIVE'} · {i.perishable ? 'Perishable' : 'Ambient'}</div>
                        <div className="font-mono-tabular text-[11px]">{i.storageLocation || 'Main Store'}</div>
                      </td>
                      {canEditStock && (
                        <td className="py-2.5 text-right space-x-2">
                          <button
                            onClick={() => {
                              setIngMsg('');
                              setEditingIng(i);
                            }}
                            className="underline text-[#6B1D2F] dark:text-[#EAB344]"
                          >
                            Edit
                          </button>
                          {i.active !== false && (
                            <button
                              onClick={() => {
                                const res = softDeactivateIngredient(i.id);
                                setMasterFeedback(res.ok ? `Deactivated ${i.name}.` : res.error || 'Blocked.');
                              }}
                              className="underline text-red-700 dark:text-red-400"
                            >
                              Deactivate
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {canFinancial && costSnapshots.length > 0 && (
            <div className="p-4 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2">
              <h3 className="text-xs font-semibold">Historical Ingredient Cost Snapshots</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                {costSnapshots.slice(0, 6).map((cs) => {
                  const ing = ingredients.find((i) => i.id === cs.ingredientId);
                  return (
                    <div
                      key={cs.id}
                      className="p-2.5 rounded-lg bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex justify-between"
                    >
                      <span>
                        {ing?.name} · {cs.source}
                      </span>
                      <span className="font-mono-tabular font-semibold">
                        {formatINR(cs.purchasePricePaise)}/{cs.purchaseUnit}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. PURCHASE & GRN (FIFO/FEFO BATCHES) */}
      {tab === 'batches' && (
        <div className="space-y-5">
          {canEditStock && (
            <form
              onSubmit={handleGrn}
              className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E6DDD0]/70 dark:border-[#2E2422]">
                <div>
                  <h2 className="text-sm font-semibold">Record FIFO Goods Receipt (GRN)</h2>
                  <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">
                    Enter batch manually or scan/upload a supplier GST tax invoice to auto-match SKUs
                  </p>
                </div>
                <DocumentScannerButton
                  defaultType="SUPPLIER_INVOICE_GRN"
                  buttonLabel="Scan Supplier Invoice / Tax Bill (PDF/Photo)"
                  onSuccessNotice={setGrnMsg}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 lg:grid-cols-8 gap-3 items-end">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#6B5D57] mb-1">Active Ingredient (GRN)</label>
                  <select
                    value={ingId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setIngId(nextId);
                      const nextIng = ingredients.find((i) => i.id === nextId);
                      if (nextIng) {
                        setGrnUnit(normalizeUnit(nextIng.purchaseUnit || nextIng.unit));
                      }
                    }}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs"
                  >
                    {ingredients
                      .filter((i) => i.active !== false)
                      .map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} (store: {normalizeUnit(i.storageUnit || i.unit)})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#6B5D57] mb-1">Supplier</label>
                  <select
                    value={supId}
                    onChange={(e) => setSupId(e.target.value)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#6B5D57] mb-1">Qty</label>
                  <input
                    type="number"
                    min="0.0001"
                    step="any"
                    placeholder="e.g. 5"
                    value={grnQty}
                    onChange={(e) => setGrnQty(e.target.value)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#6B5D57] mb-1">Purchase Unit</label>
                  <select
                    value={grnUnit}
                    onChange={(e) => setGrnUnit(e.target.value as UnitOfMeasure)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs"
                  >
                    {SUPPORTED_UNITS.map((u) => (
                      <option key={u.code} value={u.code}>
                        {u.code}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#6B5D57] mb-1">Cost / Unit (Paise)</label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    placeholder="e.g. 18000"
                    value={unitCostPaise}
                    onChange={(e) => setUnitCostPaise(e.target.value)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#6B5D57] mb-1">
                    Expiry {selectedGrnIngredient?.perishable ? '(Required)' : '(Optional)'}
                  </label>
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs font-mono-tabular"
                  />
                </div>
                <button
                  type="submit"
                  className="py-2 px-3 rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold flex items-center justify-center gap-1"
                >
                  <PackagePlus className="w-3.5 h-3.5" /> Receive GRN
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-[#6B5D57] mb-1">Batch Code (Optional)</label>
                  <input
                    value={customBatchCode}
                    onChange={(e) => setCustomBatchCode(e.target.value)}
                    placeholder="Auto-generated if blank"
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[#6B5D57] mb-1">Invoice Total (Paise, Optional)</label>
                  <input
                    type="number"
                    min="1"
                    value={invoiceTotalPaise}
                    onChange={(e) => setInvoiceTotalPaise(e.target.value)}
                    placeholder="Exact supplier bill total in paise"
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div className="flex items-end pb-1 font-mono-tabular text-[#6B5D57]">
                  {grnConversionPreview?.error ? (
                    <span className="text-red-600">{grnConversionPreview.error}</span>
                  ) : grnConversionPreview ? (
                    <span>
                      Preview: +{grnConversionPreview.converted} {grnConversionPreview.storageU}
                      {grnConversionPreview.totalInvoice > 0
                        ? ` · Invoice ${formatINR(grnConversionPreview.totalInvoice)} (${grnConversionPreview.perStoragePaise} p/${grnConversionPreview.storageU})`
                        : ''}
                    </span>
                  ) : (
                    <span>Enter quantity & cost to preview storage unit conversion</span>
                  )}
                </div>
              </div>
              {grnMsg && (
                <div className="text-xs text-[#6B1D2F] dark:text-[#EAB344] font-medium">
                  {grnMsg}
                </div>
              )}
            </form>
          )}

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3 overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">FIFO / FEFO Purchase & Production Lots</h3>
              <select
                value={batchStatusFilter}
                onChange={(e) =>
                  setBatchStatusFilter(e.target.value as 'ALL' | BatchStatus | 'EXPIRED_DATE')
                }
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Batch States</option>
                <option value="ACTIVE">Active</option>
                <option value="EXPIRED_DATE">Expired / Past Expiry</option>
                <option value="QUARANTINED">Quarantined</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                  <th className="py-2">Batch Code</th>
                  <th className="py-2">Source</th>
                  <th className="py-2">Ingredient</th>
                  <th className="py-2 text-right">Remaining / Initial</th>
                  {canFinancial && <th className="py-2 text-right">Storage Unit Rate</th>}
                  {canFinancial && <th className="py-2 text-right">Remaining Value</th>}
                  <th className="py-2">Expiry & Status</th>
                  {canEditStock && <th className="py-2 text-right">Controls</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {filteredBatches.map((b) => {
                  const ing = ingredients.find((i) => i.id === b.ingredientId);
                  const val = getBatchRemainingValuePaise(b);
                  const pastExpiry = isBatchExpired(b, referenceDateIso);
                  const eligible = isBatchEligibleForConsumption(b, branchId, referenceDateIso);
                  const statusLabel = pastExpiry && (b.status || 'ACTIVE') === 'ACTIVE'
                    ? 'EXPIRED (Date)'
                    : b.status || 'ACTIVE';
                  return (
                    <tr key={b.id} className={!eligible ? 'opacity-70 bg-red-500/5' : ''}>
                      <td className="py-2.5 font-mono-tabular font-semibold">{b.batchCode}</td>
                      <td className="py-2.5 text-[#6B5D57]">
                        {b.sourceType === 'PRODUCTION' ? 'Semi-Finished Prod' : 'Supplier GRN'}
                      </td>
                      <td className="py-2.5">
                        {ing?.name} <span className="text-[#6B5D57]">· {ing?.tamilName}</span>
                      </td>
                      <td className="py-2.5 text-right font-mono-tabular">
                        {Number(b.remainingQty.toFixed(2)).toLocaleString('en-IN')} /{' '}
                        {Number(b.initialQty.toFixed(2)).toLocaleString('en-IN')}{' '}
                        {normalizeUnit(ing?.storageUnit || ing?.unit)}
                      </td>
                      {canFinancial && (
                        <td className="py-2.5 text-right font-mono-tabular">
                          {b.unitCostPaise < 100
                            ? `${b.unitCostPaise.toFixed(2)} p`
                            : formatINR(Math.round(b.unitCostPaise))}
                        </td>
                      )}
                      {canFinancial && (
                        <td className="py-2.5 text-right font-mono-tabular font-semibold">
                          {formatINR(val)}
                        </td>
                      )}
                      <td className="py-2.5 font-mono-tabular">
                        <span>{b.expiryDate || 'Undated'}</span>
                        <span
                          className={`ml-2 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            !eligible
                              ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {statusLabel}
                        </span>
                      </td>
                      {canEditStock && (
                        <td className="py-2.5 text-right space-x-2">
                          {b.remainingQty > 0 && (b.status || 'ACTIVE') === 'ACTIVE' && (
                            <button
                              type="button"
                              onClick={() => updateBatchStatus(b.id, 'QUARANTINED')}
                              className="underline text-amber-700 dark:text-amber-300"
                            >
                              Quarantine
                            </button>
                          )}
                          {b.remainingQty > 0 && b.status === 'QUARANTINED' && (
                            <button
                              type="button"
                              onClick={() => updateBatchStatus(b.id, 'ACTIVE')}
                              className="underline text-[#1E4D3B] dark:text-[#6EE7B7]"
                            >
                              Release
                            </button>
                          )}
                          {b.remainingQty > 0 && pastExpiry && (
                            <button
                              type="button"
                              onClick={() => expireBatchToWastage({ batchId: b.id, reason: 'FEFO Expired Write-off' })}
                              className="underline text-red-700 dark:text-red-400"
                            >
                              Write-off Expired
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. SEMI-FINISHED LOTS */}
      {tab === 'semi_finished' && (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4 overflow-x-auto">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Factory className="w-4 h-4 text-[#6B1D2F] dark:text-[#EAB344]" />
                Semi-Finished Production Runs & Active Buffer Lots
              </h3>
              <p className="text-xs text-[#6B5D57]">
                Active stocked semi-finished lots (decoction, syrup, batter, sambar) are consumed via FEFO before falling back to raw materials.
              </p>
            </div>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                <th className="py-2">Production Batch</th>
                <th className="py-2">Semi-Finished Item</th>
                <th className="py-2 text-right">Planned / Actual Yield</th>
                <th className="py-2 text-right">Wastage</th>
                {canFinancial && <th className="py-2 text-right">Batch Cost</th>}
                <th className="py-2">Produced At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
              {productionBatches.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[#6B5D57]">
                    No semi-finished production lots logged yet.
                  </td>
                </tr>
              ) : (
                productionBatches.map((pb) => {
                  const sfIng = ingredients.find((i) => i.id === pb.semiFinishedIngredientId);
                  return (
                    <tr key={pb.id}>
                      <td className="py-2.5 font-mono-tabular font-semibold">{pb.batchNumber}</td>
                      <td className="py-2.5">{sfIng?.name || pb.semiFinishedIngredientId}</td>
                      <td className="py-2.5 text-right font-mono-tabular">
                        {pb.plannedQtyBase} → {pb.actualYieldQtyBase}{' '}
                        {normalizeUnit(sfIng?.storageUnit || sfIng?.unit || 'ml')}
                      </td>
                      <td className="py-2.5 text-right font-mono-tabular text-[#6B5D57]">
                        {pb.wastageQtyBase}
                      </td>
                      {canFinancial && (
                        <td className="py-2.5 text-right font-mono-tabular font-semibold">
                          {formatINR(pb.actualTotalCostPaise)}
                        </td>
                      )}
                      <td className="py-2.5 font-mono-tabular">{formatISTDate(pb.createdAt)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 5. FINISHED GOODS STOCK */}
      {tab === 'finished' && (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4 overflow-x-auto">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Package className="w-4 h-4 text-[#1E4D3B] dark:text-[#6EE7B7]" />
              Finished Goods Batch Stock (Pre-Prepared / Packaged Retail Lots)
            </h3>
            <p className="text-xs text-[#6B5D57]">
              Only active, non-expired finished goods lots contribute to live availability and Website `pos_public_menu_stock`.
            </p>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                <th className="py-2">Batch Number</th>
                <th className="py-2">Product</th>
                <th className="py-2 text-right">Available / Initial</th>
                {canFinancial && <th className="py-2 text-right">Unit Cost</th>}
                <th className="py-2">Expiry & Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
              {finishedGoodsBatches.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-[#6B5D57]">
                    No finished goods batch stock lots logged.
                  </td>
                </tr>
              ) : (
                finishedGoodsBatches.map((fg) => {
                  const eligible = isBatchEligibleForConsumption(fg, fg.branchId, referenceDateIso);
                  return (
                    <tr key={fg.id} className={!eligible ? 'opacity-65 bg-red-500/5' : ''}>
                      <td className="py-2.5 font-mono-tabular font-semibold">{fg.batchNumber}</td>
                      <td className="py-2.5">{fg.productId}</td>
                      <td className="py-2.5 text-right font-mono-tabular">
                        {fg.qtyAvailable} / {fg.qtyProduced ?? fg.initialQty}
                      </td>
                      {canFinancial && (
                        <td className="py-2.5 text-right font-mono-tabular">
                          {formatINR(Math.round(fg.unitCostPaise))}
                        </td>
                      )}
                      <td className="py-2.5 font-mono-tabular">
                        {fg.expiryDate || 'Undated'}{' '}
                        <span
                          className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            eligible
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-red-500/15 text-red-700 dark:text-red-300'
                          }`}
                        >
                          {eligible ? 'ACTIVE' : fg.status || 'EXPIRED'}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 6. PHYSICAL AUDIT */}
      {tab === 'audit' && (
        <div className="space-y-5">
          {canEditStock && (
            <form
              onSubmit={handleAuditSubmit}
              className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
            >
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#6B5D57] mb-1">Ingredient to Count</label>
                <select
                  value={auditIngId}
                  onChange={(e) => setAuditIngId(e.target.value)}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs"
                >
                  {ingredients
                    .filter((i) => i.active !== false)
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} (Eligible System: {stockByIngredient.get(i.id) ?? 0}{' '}
                        {normalizeUnit(i.storageUnit || i.unit)})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#6B5D57] mb-1">Physical Count (Storage Unit)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={countedQty}
                  onChange={(e) => setCountedQty(e.target.value)}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs font-mono-tabular"
                />
              </div>
              <button
                type="submit"
                className="py-2 px-3 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center justify-center gap-1"
              >
                <ClipboardCheck className="w-3.5 h-3.5" /> Record Physical Audit
              </button>
              {auditFeedback && (
                <div className="sm:col-span-4 text-xs text-[#1E4D3B] dark:text-[#6EE7B7]">
                  {auditFeedback}
                </div>
              )}
            </form>
          )}

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
            <h3 className="text-sm font-semibold mb-3">Physical Closing Stock Audit Log</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                  <th className="py-2">Date</th>
                  <th className="py-2">Ingredient</th>
                  <th className="py-2 text-right">System</th>
                  <th className="py-2 text-right">Counted</th>
                  <th className="py-2 text-right">Variance</th>
                  {canFinancial && <th className="py-2 text-right">Financial Impact</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {physicalCounts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[#6B5D57]">
                      No physical counts recorded yet for this shift.
                    </td>
                  </tr>
                ) : (
                  physicalCounts.map((c) => {
                    const ing = ingredients.find((i) => i.id === c.ingredientId);
                    return (
                      <tr key={c.id}>
                        <td className="py-2 font-mono-tabular">{formatISTDate(c.countedAt)}</td>
                        <td className="py-2">{ing?.name || c.ingredientId}</td>
                        <td className="py-2 text-right font-mono-tabular">{c.systemQtyBase}</td>
                        <td className="py-2 text-right font-mono-tabular">{c.countedQtyBase}</td>
                        <td className="py-2 text-right font-mono-tabular font-semibold">
                          {c.varianceQtyBase}
                        </td>
                        {canFinancial && (
                          <td className="py-2 text-right font-mono-tabular">
                            {formatINR(c.varianceCostPaise)}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 7. LEDGER */}
      {tab === 'ledger' && (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
          <h3 className="text-sm font-semibold mb-3">
            Atomic Stock Movement Audit Ledger (Idempotent Keys)
          </h3>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                <th className="py-2">Movement Type</th>
                <th className="py-2">Ingredient</th>
                <th className="py-2">Reference</th>
                <th className="py-2 text-right">Qty Delta</th>
                {canFinancial && <th className="py-2 text-right">Cost Value</th>}
                <th className="py-2">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
              {stockMovements.slice(0, 60).map((m) => {
                const ing = ingredients.find((i) => i.id === m.ingredientId);
                return (
                  <tr key={m.id}>
                    <td className="py-2 font-mono-tabular font-semibold">{m.movementType}</td>
                    <td className="py-2">{ing?.name || m.ingredientId}</td>
                    <td className="py-2 font-mono-tabular">{m.referenceId}</td>
                    <td
                      className={`py-2 text-right font-mono-tabular font-semibold ${
                        m.qtyDeltaBase >= 0 ? 'text-[#1E4D3B] dark:text-[#6EE7B7]' : 'text-[#6B1D2F] dark:text-[#EAB344]'
                      }`}
                    >
                      {m.qtyDeltaBase >= 0 ? '+' : ''}
                      {Number(m.qtyDeltaBase.toFixed(2))} {normalizeUnit(ing?.storageUnit || ing?.unit)}
                    </td>
                    {canFinancial && (
                      <td className="py-2 text-right font-mono-tabular">
                        {formatINR(m.totalCostPaise)}
                      </td>
                    )}
                    <td className="py-2 text-[#6B5D57]">{m.notes || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 8. MAPPING EXCEPTIONS QUEUE */}
      {tab === 'exceptions' && (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                SOP & Ingredient Mapping Exceptions Queue
              </h3>
              <p className="text-xs text-[#6B5D57]">
                Combined ingredient descriptions, grade/composition conflicts, incompatible unit dimensions, and invalid source units are quarantined here instead of auto-merging or corrupting units.
              </p>
            </div>
          </div>

          {exceptionFeedback && (
            <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#D99B26]/40 text-xs">
              {exceptionFeedback}
            </div>
          )}

          {mappingExceptions.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6B5D57]">
              No mapping exceptions recorded. All canonical ingredients synced cleanly.
            </div>
          ) : (
            <div className="space-y-3">
              {mappingExceptions.map((ex) => (
                <div
                  key={ex.id}
                  className={`p-4 rounded-xl border text-xs space-y-2 ${
                    ex.status === 'OPEN'
                      ? 'bg-[#FAF6F0] dark:bg-[#261E1D] border-amber-500/40'
                      : 'bg-white dark:bg-[#1D1716] border-[#E6DDD0] dark:border-[#2E2422] opacity-75'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 font-mono text-[10px] font-bold">
                        {ex.reason}
                      </span>
                      <span className="font-bold">
                        {ex.sourceIngredientNameEn}
                        {ex.sourceIngredientNameTa ? ` · ${ex.sourceIngredientNameTa}` : ''}
                      </span>
                      <span className="font-mono text-[#6B5D57]">
                        ({ex.sourceQty ?? ex.rawQty ?? 0} {ex.sourceUnit || ex.rawUnit || '?'})
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[#6B5D57]">
                      Recipe: {ex.sourceRecipeTitle || ex.sourceRecipeId} · Status: {ex.status}
                    </span>
                  </div>
                  <p className="text-[#6B5D57] dark:text-[#B6A9A2]">{ex.detail}</p>

                  {ex.status === 'OPEN' && canEditStock && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <select
                        value={exceptionMapTargets[ex.id] ?? ex.candidateIngredientIds?.[0] ?? ''}
                        onChange={(e) =>
                          setExceptionMapTargets((prev) => ({ ...prev, [ex.id]: e.target.value }))
                        }
                        className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 text-xs min-w-[200px]"
                      >
                        <option value="">-- Select Canonical Target --</option>
                        {ingredients
                          .filter((i) => i.active !== false)
                          .map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name} ({normalizeUnit(i.storageUnit || i.unit)})
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          const targetId =
                            exceptionMapTargets[ex.id] ?? ex.candidateIngredientIds?.[0];
                          const res = resolveMappingException({
                            exceptionId: ex.id,
                            action: 'MAP_EXISTING',
                            targetIngredientId: targetId,
                          });
                          setExceptionFeedback(
                            res.ok
                              ? `Mapped "${ex.sourceIngredientNameEn}" as alias on target canonical SKU.`
                              : res.error || 'Failed to map.'
                          );
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#1E4D3B] text-white font-semibold"
                      >
                        Map to Existing
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const res = resolveMappingException({
                            exceptionId: ex.id,
                            action: 'KEEP_AS_PREMIX',
                          });
                          setExceptionFeedback(
                            res.ok
                              ? `Created dedicated Premix / Semi-Finished SKU for "${ex.sourceIngredientNameEn}".`
                              : res.error || 'Error'
                          );
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#6B1D2F] text-white font-semibold"
                      >
                        Keep as Premix SKU
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const res = resolveMappingException({
                            exceptionId: ex.id,
                            action: 'CREATE_SEPARATE',
                          });
                          setExceptionFeedback(
                            res.ok
                              ? `Created separate canonical SKU for "${ex.sourceIngredientNameEn}".`
                              : res.error || 'Error'
                          );
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] font-semibold"
                      >
                        Create Separate SKU
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          resolveMappingException({ exceptionId: ex.id, action: 'DISMISS' })
                        }
                        className="px-2.5 py-1.5 rounded-lg text-[#6B5D57] underline"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Ingredient Create/Edit Modal */}
      {editingIng && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveIngredient}
            className="max-w-3xl w-full rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Ingredient Master Record</h3>
              <button type="button" onClick={() => setEditingIng(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-[#6B5D57] mb-1">Code</label>
                <input
                  value={editingIng.code || ''}
                  onChange={(e) => setEditingIng({ ...editingIng, code: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">English Name *</label>
                <input
                  required
                  value={editingIng.name}
                  onChange={(e) => setEditingIng({ ...editingIng, name: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Tamil Name (தமிழ்)</label>
                <input
                  value={editingIng.tamilName}
                  onChange={(e) => setEditingIng({ ...editingIng, tamilName: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                />
              </div>

              <div>
                <label className="block text-[#6B5D57] mb-1">Classification</label>
                <select
                  value={editingIng.defaultClassification || 'RAW_MATERIAL'}
                  onChange={(e) =>
                    setEditingIng({
                      ...editingIng,
                      defaultClassification: e.target.value as IngredientClassification,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                >
                  {CLASSIFICATIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Composition / Grade</label>
                <input
                  value={editingIng.compositionOrGrade || ''}
                  placeholder="e.g. A2_FARM_FRESH / 80:20"
                  onChange={(e) =>
                    setEditingIng({ ...editingIng, compositionOrGrade: e.target.value })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Approved Aliases (comma-sep)</label>
                <input
                  value={(editingIng.aliases || []).join(', ')}
                  onChange={(e) =>
                    setEditingIng({
                      ...editingIng,
                      aliases: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                />
              </div>

              <div>
                <label className="block text-[#6B5D57] mb-1">Purchase Unit</label>
                <select
                  value={editingIng.purchaseUnit || 'kg'}
                  onChange={(e) =>
                    setEditingIng({ ...editingIng, purchaseUnit: e.target.value as UnitOfMeasure })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                >
                  {SUPPORTED_UNITS.map((u) => (
                    <option key={u.code} value={u.code}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Storage Unit</label>
                <select
                  value={editingIng.storageUnit || 'g'}
                  onChange={(e) =>
                    setEditingIng({
                      ...editingIng,
                      storageUnit: e.target.value as UnitOfMeasure,
                      unit: e.target.value as UnitOfMeasure,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                >
                  {SUPPORTED_UNITS.map((u) => (
                    <option key={u.code} value={u.code}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Consumption Unit</label>
                <select
                  value={editingIng.consumptionUnit || editingIng.storageUnit || 'g'}
                  onChange={(e) =>
                    setEditingIng({
                      ...editingIng,
                      consumptionUnit: e.target.value as UnitOfMeasure,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                >
                  {SUPPORTED_UNITS.map((u) => (
                    <option key={u.code} value={u.code}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[#6B5D57] mb-1">1 Buy Unit = X Storage</label>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  value={editingIng.purchaseToStorageFactor || 1}
                  onChange={(e) =>
                    setEditingIng({
                      ...editingIng,
                      purchaseToStorageFactor: Number(e.target.value) || 1,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">1 Storage = X Consumption</label>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  value={editingIng.storageToConsumptionFactor || 1}
                  onChange={(e) =>
                    setEditingIng({
                      ...editingIng,
                      storageToConsumptionFactor: Number(e.target.value) || 1,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Density g/ml (wt↔vol)</label>
                <input
                  type="number"
                  step="0.01"
                  placeholder="Required for wt↔vol"
                  value={editingIng.weightToVolumeFactorGramsPerMl ?? ''}
                  onChange={(e) =>
                    setEditingIng({
                      ...editingIng,
                      weightToVolumeFactorGramsPerMl: e.target.value
                        ? Number(e.target.value)
                        : undefined,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-[#6B5D57] mb-1">Reorder Level (Storage Unit)</label>
                <input
                  type="number"
                  min={0}
                  value={editingIng.reorderLevel}
                  onChange={(e) =>
                    setEditingIng({
                      ...editingIng,
                      reorderLevel: Number(e.target.value) || 0,
                      minStock: Number(e.target.value) || 0,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Safety Stock</label>
                <input
                  type="number"
                  min={0}
                  value={editingIng.safetyStock ?? 0}
                  onChange={(e) =>
                    setEditingIng({ ...editingIng, safetyStock: Number(e.target.value) || 0 })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Lead Time (Days) / Shelf Life</label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
                    placeholder="Lead"
                    value={editingIng.leadTimeDays ?? 1}
                    onChange={(e) =>
                      setEditingIng({ ...editingIng, leadTimeDays: Number(e.target.value) || 0 })
                    }
                    className="w-1/2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-2 font-mono-tabular"
                  />
                  <input
                    type="number"
                    min={0}
                    placeholder="Shelf d"
                    value={editingIng.shelfLifeDays ?? ''}
                    onChange={(e) =>
                      setEditingIng({
                        ...editingIng,
                        shelfLifeDays: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                    className="w-1/2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-2 font-mono-tabular"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[#6B5D57] mb-1">Storage Location</label>
                <input
                  value={editingIng.storageLocation || ''}
                  onChange={(e) =>
                    setEditingIng({ ...editingIng, storageLocation: e.target.value })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                />
              </div>
              <div className="flex items-end gap-4 pb-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editingIng.perishable)}
                    onChange={(e) => setEditingIng({ ...editingIng, perishable: e.target.checked })}
                  />
                  <span>Perishable (Expiry mandatory on GRN)</span>
                </label>
              </div>
              <div className="flex items-end gap-4 pb-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingIng.active !== false}
                    onChange={(e) => setEditingIng({ ...editingIng, active: e.target.checked })}
                  />
                  <span>Active in Master</span>
                </label>
              </div>
            </div>

            {ingMsg && <p className="text-xs text-red-600">{ingMsg}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingIng(null)}
                className="px-4 py-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold"
              >
                Save Ingredient Master
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const ProcurementSuppliersModule: React.FC<{ mode: 'procurement' | 'suppliers' }> = ({
  mode,
}) => {
  const { suppliers, purchaseOrders, ingredients } = useBusinessOS();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">
          {mode === 'procurement' ? 'Procurement & Purchase Orders' : 'Supplier Master & Quality'}
        </h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Supplier credit terms, GSTIN validation, delivery ratings & BOM-driven reorder tracking
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
          <h2 className="text-sm font-semibold">Approved Tamil Nadu Suppliers</h2>
          <div className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
            {suppliers.map((s) => (
              <div key={s.id} className="py-3 flex items-center justify-between text-xs">
                <div>
                  <p className="font-semibold text-sm">{s.name}</p>
                  <p className="text-[#6B5D57]">
                    GSTIN: {s.gstin} · Credit {s.creditDays}d · On-Time {s.onTimePercent}%
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono-tabular font-bold">{formatINR(s.outstandingPaise)}</p>
                  <p className="text-[#6B5D57]">Rating {s.qualityRating}/5</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
          <h2 className="text-sm font-semibold">Purchase Orders (Supplier + Auto BOM Drafts)</h2>
          <div className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
            {purchaseOrders.map((po) => {
              const sup = suppliers.find((s) => s.id === po.supplierId);
              return (
                <div key={po.id} className="py-3 space-y-1 text-xs">
                  <div className="flex justify-between font-semibold">
                    <span className="font-mono-tabular">{po.poNumber}</span>
                    <span>{po.status}</span>
                  </div>
                  <p className="text-[#6B5D57]">{sup?.name || po.supplierId}</p>
                  <p className="font-mono-tabular">
                    {po.items
                      .map(
                        (i) =>
                          `${ingredients.find((x) => x.id === i.ingredientId)?.name || i.ingredientId}: ${i.qty}`
                      )
                      .join(', ')}{' '}
                    · Total {formatINR(po.totalPaise)}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

export const RecipesProductionModule: React.FC<{ workspace?: 'recipes' | 'production' }> = ({ workspace = 'recipes' }) => {
  const {
    sessionUser,
    recipes,
    products,
    ingredients,
    batches,
    sales,
    productionBatches,
    wastageRecords,
    stockMovements,
    physicalCounts,
    costSnapshots,
    suppliers,
    bomAiRecommendations,
    selectedBranchId,
    saveRecipeWithBomCheck,
    duplicateRecipe,
    completeProductionBatch,
    recordWastage,
    createDraftPurchaseOrder,
    runBomAiAnalysis,
    resolveBomAiRecommendation,
    restoreRecipeVersion,
    syncedSopRecipes,
    lastSyncedSopAt,
    sopSyncStatus,
    isSyncingSops,
    syncRemoteSops,
    sopVersionProposals,
    approveSopVersionProposal,
    rejectSopVersionProposal,
    recipeImageAssets,
    recipeImageProposals,
    approveRecipeImageProposal,
    rejectRecipeImageProposal,
    setRecipeManualImage,
    generateMissingRecipeImages,
    resolveRecipeImage,
  } = useBusinessOS();

  const [forceReapplySop, setForceReapplySop] = useState(false);

  const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
  const canFinancial = sessionUser ? canViewFinancialSecrets(sessionUser.role) : false;
  const canEditBom = sessionUser ? canManageBomAndCosting(sessionUser.role) : false;
  const canProduce = sessionUser ? canExecuteProduction(sessionUser.role) : false;
  const canWaste = sessionUser ? canManageWastageAndStock(sessionUser.role) : false;
  const canApproveAi = sessionUser ? canApproveAiBomChanges(sessionUser.role) : false;

  const [subTab, setSubTab] = useState<
    'bom' | 'production' | 'planning' | 'wastage' | 'ai' | 'unit_audit' | 'sop_diff' | 'images_allergens'
  >(workspace === 'production' ? 'production' : 'bom');
  const [sopApprovalMsg, setSopApprovalMsg] = useState('');
  const [imageFilter, setImageFilter] = useState<'ALL' | 'MISSING'>('ALL');
  const [manualImageInputs, setManualImageInputs] = useState<Record<string, string>>({});
  const [imageActionMsg, setImageActionMsg] = useState('');
  const [generatingAiImages, setGeneratingAiImages] = useState(false);
  const [historyError, setHistoryError] = useState('');

  const unitAuditRows = useMemo(() => {
    return ingredients.map((ing) => {
      const storageU = normalizeUnit(ing.storageUnit || ing.unit);
      const recipeLinesUsingIng = recipes
        .flatMap((r) => r.ingredients)
        .filter((l) => l.ingredientId === ing.id);
      const recipeUnits = Array.from(
        new Set(recipeLinesUsingIng.map((l) => normalizeUnit(l.unit || storageU)))
      );

      let flag = 'OK';
      let issue = 'Conversion factors correctly configured';

      if (
        ['box', 'pkt', 'tin', 'crate'].includes(storageU) &&
        (!ing.purchaseToStorageFactor || ing.purchaseToStorageFactor <= 1)
      ) {
        flag = 'FLAGGED';
        issue = `Purchased in ${storageU} but missing purchaseToStorageFactor for inventory conversion`;
      } else if (recipeUnits.length > 1) {
        flag = 'WARNING';
        issue = `Multiple consumption units across recipes: ${recipeUnits.join(', ')}`;
      }

      return {
        ingredientId: ing.id,
        name: ing.name,
        storageUnit: storageU,
        recipeUnits,
        conversionFactor: ing.purchaseToStorageFactor ?? 1,
        flag,
        issue,
      };
    });
  }, [ingredients, recipes]);
  const [selectedRecipeId, setSelectedRecipeId] = useState(recipes[5]?.id || recipes[0]?.id || '');
  const [previewOrderType, setPreviewOrderType] = useState<OrderType>('TAKEAWAY');
  const [previewSize, setPreviewSize] = useState<ProductSizeVariant>('REGULAR');
  const [includeOptional, setIncludeOptional] = useState(false);

  // Recipe Editor Modal State
  const [editingRecipe, setEditingRecipe] = useState<Recipe | null>(null);
  const [versionNotes, setVersionNotes] = useState('Updated recipe BOM & yield');
  const [editorError, setEditorError] = useState('');
  const [showHistoryId, setShowHistoryId] = useState<string | null>(null);

  // Production Batch Form
  const semiRecipes = useMemo(
    () => recipes.filter((r) => r.targetType === 'SEMI_FINISHED'),
    [recipes]
  );
  const [prodRecipeId, setProdRecipeId] = useState(semiRecipes[0]?.id || '');
  const [plannedQty, setPlannedQty] = useState('2000');
  const [actualYieldQty, setActualYieldQty] = useState('1940');
  const [prodExpiry, setProdExpiry] = useState('2026-11-28');
  const [prodNotes, setProdNotes] = useState('');
  const [prodMsg, setProdMsg] = useState('');

  // Wastage Form
  const [wasteIngId, setWasteIngId] = useState(ingredients[0]?.id || '');
  const [wasteCat, setWasteCat] = useState<WastageCategory>('PREPARATION');
  const [wasteQty, setWasteQty] = useState('100');
  const [wasteUnit, setWasteUnit] = useState<UnitOfMeasure>('g');
  const [wasteReason, setWasteReason] = useState('');
  const [wasteMsg, setWasteMsg] = useState('');

  // Planning & PO Feedback
  const [poFeedback, setPoFeedback] = useState('');
  const [aiStatusMsg, setAiStatusMsg] = useState('');

  const activeRecipe = useMemo(
    () => recipes.find((r) => r.id === selectedRecipeId) || recipes[0],
    [recipes, selectedRecipeId]
  );

  const activeCosting = useMemo(() => {
    if (!activeRecipe) return null;
    const prod = products.find((p) => p.id === activeRecipe.productId);
    const sizeOption = prod?.sizeOptions?.find((s) => s.variant === previewSize);
    const grossPrice =
      sizeOption?.pricePaise ??
      prod?.pricePaise ??
      (activeRecipe.sopDetails?.sellingPrice
        ? Math.round(activeRecipe.sopDetails.sellingPrice * 100)
        : 0);
    const netPrice = prod
      ? prod.taxInclusive
        ? Math.round((grossPrice * 100) / (100 + prod.taxRatePercent))
        : grossPrice
      : grossPrice;
    return calculateMultiLevelRecipeCosting({
      recipe: activeRecipe,
      recipes,
      ingredients,
      batches,
      branchId,
      netSellingPricePaise: netPrice,
      orderType: previewOrderType,
      sizeVariant: previewSize,
      includeOptional,
    });
  }, [activeRecipe, recipes, products, ingredients, batches, branchId, previewOrderType, previewSize, includeOptional]);

  const planning = useMemo(
    () =>
      computeInventoryPlanningMetrics({
        ingredients,
        batches,
        recipes,
        products,
        sales,
        branchId,
      }),
    [ingredients, batches, recipes, products, sales, branchId]
  );

  const top10ProductCosts = useMemo(() => {
    const prodSalesMap = new Map<string, number>();
    sales.forEach((s) => {
      if (s.branchId === branchId && s.paymentStatus !== 'REFUNDED') {
        s.items.forEach((item) => {
          prodSalesMap.set(item.productId, (prodSalesMap.get(item.productId) ?? 0) + item.qty);
        });
      }
    });

    const sortedProds = [...products]
      .sort((a, b) => {
        const qA = prodSalesMap.get(a.id) ?? 0;
        const qB = prodSalesMap.get(b.id) ?? 0;
        return qB - qA;
      })
      .slice(0, 10);

    return sortedProds.map((prod) => {
      const rec = recipes.find((r) => r.productId === prod.id);
      if (!rec) {
        return {
          productId: prod.id,
          name: prod.name,
          ingredientCost: 0,
          labourCost: 0,
          overheadCost: 0,
          totalCost: 0,
        };
      }
      const netPrice = prod.taxInclusive
        ? Math.round((prod.pricePaise * 100) / (100 + prod.taxRatePercent))
        : prod.pricePaise;
      const costing = calculateMultiLevelRecipeCosting({
        recipe: rec,
        recipes,
        ingredients,
        batches,
        branchId,
        netSellingPricePaise: netPrice,
      });

      const ingredientCost =
        costing.primaryCostPerServingPaise +
        costing.secondaryCostPerServingPaise +
        costing.semiFinishedCostPerServingPaise +
        costing.packagingCostPerServingPaise +
        costing.wastageCostPerServingPaise;
      const labourCost = costing.labourAllocationPerServingPaise;
      const overheadCost = costing.electricityFuelAllocationPerServingPaise;
      const totalCost = costing.totalProductionCostPerServingPaise;

      return {
        productId: prod.id,
        name: prod.name,
        ingredientCost,
        labourCost,
        overheadCost,
        totalCost,
      };
    });
  }, [products, recipes, ingredients, batches, sales, branchId]);

  const variance = useMemo(
    () =>
      computeTheoreticalVsActualVariance({
        ingredients,
        recipes,
        sales,
        productionBatches,
        stockMovements,
        wastageRecords,
        physicalCounts,
        batches,
        branchId,
      }),
    [
      ingredients,
      recipes,
      sales,
      productionBatches,
      stockMovements,
      wastageRecords,
      physicalCounts,
      batches,
      branchId,
    ]
  );

  const handleSaveRecipe = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecipe) return;
    setEditorError('');
    const res = saveRecipeWithBomCheck(editingRecipe, versionNotes);
    if (!res.ok) {
      setEditorError(res.error || 'Could not save BOM recipe.');
      return;
    }
    setSelectedRecipeId(editingRecipe.id);
    setEditingRecipe(null);
  };

  const handleCompleteProduction = async (e: React.FormEvent) => {
    e.preventDefault();
    setProdMsg('');
    const res = await completeProductionBatch({
      semiFinishedRecipeId: prodRecipeId,
      plannedQtyBase: Number(plannedQty) || 0,
      actualYieldQtyBase: Number(actualYieldQty) || 0,
      expiryDate: prodExpiry,
      notes: prodNotes,
    });
    if (!res.ok || !res.batch) {
      setProdMsg(res.error || 'Production batch failed.');
      return;
    }
    setProdMsg(
      `Batch ${res.batch.batchNumber} completed! Added ${res.batch.actualYieldQtyBase} ${res.batch.unit} to Semi-Finished stock (Expiry ${res.batch.expiryDate}).`
    );
    setProdNotes('');
  };

  const handleRecordWastage = async (e: React.FormEvent) => {
    e.preventDefault();
    setWasteMsg('');
    if (!wasteReason.trim()) {
      setWasteMsg('Enter a clear reason for wastage.');
      return;
    }
    const res = await recordWastage({
      ingredientId: wasteIngId,
      category: wasteCat,
      qty: Number(wasteQty) || 0,
      unit: wasteUnit,
      reason: wasteReason.trim(),
      deductFromStock: true,
    });
    if (!res.ok) {
      setWasteMsg(res.error || 'Failed to log wastage.');
      return;
    }
    setWasteMsg(`Logged ${wasteCat} wastage (${wasteQty} ${wasteUnit}) and posted GL entry.`);
    setWasteReason('');
  };

  const handleCreateAutoPo = () => {
    const shortages = planning.ingredientPlans.filter((p) => p.recommendedPurchaseBase > 0);
    if (shortages.length === 0) {
      setPoFeedback('All BOM ingredients have sufficient stock.');
      return;
    }
    const res = createDraftPurchaseOrder({
      supplierId: suppliers[0]?.id || 'sup_1',
      items: shortages.slice(0, 5).map((s) => ({
        ingredientId: s.ingredientId,
        qty: s.recommendedPurchaseBase,
        unitCostPaise: 20,
      })),
    });
    if (res.ok && res.po) {
      setPoFeedback(`Created Draft PO ${res.po.poNumber} for ${res.po.items.length} BOM shortage items.`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">{workspace === 'production' ? 'Batch Production & Planning' : 'Menu Recipes & BOM'}</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Nested semi-finished BOMs · Cycle guard · Channel packaging & sizes · Batch production · AI cost approvals
          </p>
        </div>
        <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
          {(
            [
              { id: 'bom', label: '1. Recipe & BOM Editor' },
              { id: 'production', label: '2. Batch Production' },
              { id: 'planning', label: '3. Planning & Alerts' },
              { id: 'wastage', label: '4. Wastage & Variance' },
              { id: 'ai', label: '5. AI BOM Approvals' },
              { id: 'unit_audit', label: '6. Unit Audit' },
              {
                id: 'sop_diff',
                label: `7. SOP Diff Approvals (${sopVersionProposals.filter((p) => p.approvalStatus === 'PENDING').length})`,
              },
              { id: 'images_allergens', label: '8. Recipe Images & Allergens' },
            ] as const
          ).filter(t => (['production','planning','wastage'].includes(t.id)) === (workspace === 'production')).map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                subTab === t.id
                  ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                  : ''
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: MULTI-LEVEL RECIPE & BOM EDITOR */}
      {subTab === 'bom' && (
        <div className="space-y-5">
          {/* Master SOP Sheet Fetcher, Gemini AI Analyzer & Auto-Updater */}
          <MasterSopImporterPanel defaultExpanded={true} />

          {/* ChefCost & SOP Cloud Sync Bar (Auto-applies to Recipe & BOM + Ingredient Master) */}
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold">
                    ChefCost & SOP Cloud Sync (Read-Only · Auto-Applies to BOM & Ingredient Master)
                  </h3>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                    {syncedSopRecipes.length} Synced SOPs
                  </span>
                </div>
                <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] mt-0.5 font-mono">
                  Source: Paanagam Intelligence Central Hub · Mediated Read-Only Sync · Last Synced:{' '}
                  {lastSyncedSopAt ? new Date(lastSyncedSopAt).toLocaleString() : 'Never synced'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <label className="flex items-center gap-1.5 text-xs text-[#6B5D57] dark:text-[#B6A9A2] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={forceReapplySop}
                    onChange={(e) => setForceReapplySop(e.target.checked)}
                    className="rounded border-[#E6DDD0]"
                  />
                  <span>Force Re-Apply</span>
                </label>
                <button
                  type="button"
                  onClick={async () => {
                    await syncRemoteSops({ forceReapply: forceReapplySop });
                  }}
                  disabled={isSyncingSops}
                  className="px-4 py-2 rounded-lg bg-[#6B1D2F] hover:bg-[#521523] text-white text-xs font-semibold shadow-sm transition disabled:opacity-50"
                >
                  {isSyncingSops ? 'Fetching from server...' : 'Sync Remote SOPs Now'}
                </button>
              </div>
            </div>

            {sopSyncStatus && (
              <div
                className={`p-2.5 rounded-lg border text-xs font-mono ${
                  sopSyncStatus.startsWith('Error:')
                    ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {sopSyncStatus}
              </div>
            )}

            {(() => {
              const incompleteSops = syncedSopRecipes.filter(
                (s) => s.missingRequiredFields && s.missingRequiredFields.length > 0
              );
              if (incompleteSops.length === 0) return null;
              return (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      Missing Details Highlighted From Source ({incompleteSops.length} of{' '}
                      {syncedSopRecipes.length} SOP records need source completion):
                    </span>
                  </div>
                  <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                    {incompleteSops.map((s) => (
                      <div key={s.id} className="text-[11px] leading-snug">
                        <span className="font-semibold">
                          [{s.sku || s.id}] {s.titleEn}:
                        </span>{' '}
                        <span className="font-mono">{s.missingRequiredFields!.join(', ')}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Recipe Selector */}
            <div className="lg:col-span-4 space-y-2.5 max-h-[780px] overflow-y-auto pr-1">
              {recipes.map((rec) => {
                const isSelected = activeRecipe?.id === rec.id;
                const missingCount = rec.sopDetails?.missingFields?.length ?? 0;
                return (
                  <button
                    key={rec.id}
                    onClick={() => setSelectedRecipeId(rec.id)}
                    className={`w-full text-left p-3.5 rounded-xl border transition ${
                      isSelected
                        ? 'bg-white dark:bg-[#1D1716] border-[#6B1D2F]'
                        : 'bg-white/70 dark:bg-[#1D1716]/70 border-[#E6DDD0] dark:border-[#2E2422]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-xs">
                        {rec.name || products.find((p) => p.id === rec.productId)?.name || rec.productId}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[#6B5D57] shrink-0">
                        v{rec.version}
                      </span>
                    </div>
                    {rec.sopDetails?.titleTa && (
                      <p className="text-[11px] font-serif text-[#6B1D2F] dark:text-[#EAB344] mt-0.5">
                        {rec.sopDetails.titleTa}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#6B5D57] mt-1">
                      <span>
                        {rec.targetType === 'SEMI_FINISHED' ? 'Semi-Finished Sub-BOM' : 'Finished Product'} ·{' '}
                        {rec.yieldPortions} servings · {rec.ingredients.length} BOM lines
                      </span>
                      {missingCount > 0 && (
                        <span className="font-mono text-[10px] text-amber-700 dark:text-amber-400 font-semibold">
                          {missingCount} missing
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Right BOM Detail & Multi-Level Cost Inspector */}
            {activeRecipe && activeCosting && (
              <div className="lg:col-span-8 p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    {activeRecipe.sopDetails?.imageUrl && (
                      <img
                        src={activeRecipe.sopDetails.imageUrl}
                        alt={activeRecipe.name || 'Recipe'}
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                        className="w-14 h-14 rounded-lg object-cover border border-[#E6DDD0] dark:border-[#2E2422] shrink-0"
                      />
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-bold">
                          {activeRecipe.name || activeRecipe.productId}
                        </h2>
                        {activeRecipe.sopDetails?.sku && (
                          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#FAF6F0] dark:bg-[#261E1D] text-[#6B5D57]">
                            {activeRecipe.sopDetails.sku}
                          </span>
                        )}
                        {activeRecipe.locallyModified && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-700 dark:text-blue-300">
                            Locally Edited
                          </span>
                        )}
                      </div>
                      {activeRecipe.sopDetails?.titleTa && (
                        <p className="text-xs font-serif text-[#6B1D2F] dark:text-[#EAB344]">
                          {activeRecipe.sopDetails.titleTa}
                        </p>
                      )}
                      <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                        Version v{activeRecipe.version} · Serving {activeRecipe.servingSizeLabel || '1 Portion'} ·
                        Batch {activeRecipe.batchSizeQty || activeRecipe.yieldPortions}{' '}
                        {activeRecipe.batchSizeUnit || 'nos'} (Exp. Yield{' '}
                        {activeRecipe.expectedYieldQty || activeRecipe.yieldPortions} / Avg Actual{' '}
                        {activeRecipe.actualYieldAvgQty || activeRecipe.yieldPortions})
                        {activeRecipe.sopDetails?.category ? ` · ${activeRecipe.sopDetails.category}` : ''}
                      </p>
                    </div>
                  </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => setShowHistoryId(activeRecipe.id)}
                    className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs flex items-center gap-1"
                  >
                    <History className="w-3.5 h-3.5" /> Versions (
                    {(activeRecipe.versionHistory?.length ?? 0) + 1})
                  </button>
                  {canEditBom && (
                    <>
                      <button
                        onClick={() => {
                          const d = duplicateRecipe(activeRecipe.id);
                          if (d.ok && d.recipe) setSelectedRecipeId(d.recipe.id);
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs flex items-center gap-1"
                      >
                        <Copy className="w-3.5 h-3.5" /> Duplicate
                      </button>
                      <button
                        onClick={() => {
                          setEditorError('');
                          setEditingRecipe(JSON.parse(JSON.stringify(activeRecipe)));
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1"
                      >
                        <Layers className="w-3.5 h-3.5" /> Edit BOM
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Channel, Size & Optional Simulation Controls */}
              <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-wrap items-center gap-3 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="text-[#6B5D57]">Channel:</span>
                  {(['DINE_IN', 'TAKEAWAY'] as OrderType[]).map((o) => (
                    <button
                      key={o}
                      onClick={() => setPreviewOrderType(o)}
                      className={`px-2 py-1 rounded ${
                        previewOrderType === o ? 'bg-[#1E4D3B] text-white' : 'bg-white dark:bg-[#1D1716]'
                      }`}
                    >
                      {o.replace('_', ' ')}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[#6B5D57]">Size:</span>
                  {(['SMALL', 'REGULAR', 'LARGE'] as ProductSizeVariant[]).map((sz) => (
                    <button
                      key={sz}
                      onClick={() => setPreviewSize(sz)}
                      className={`px-2 py-1 rounded ${
                        previewSize === sz ? 'bg-[#6B1D2F] text-white' : 'bg-white dark:bg-[#1D1716]'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-1.5 cursor-pointer ml-auto">
                  <input
                    type="checkbox"
                    checked={includeOptional}
                    onChange={(e) => setIncludeOptional(e.target.checked)}
                  />
                  <span>Include Optional Garnish</span>
                </label>
              </div>

              {/* BOM Ingredients Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                      <th className="py-2">Component / Sub-Recipe</th>
                      <th className="py-2">Role in Recipe</th>
                      <th className="py-2 text-right">Qty / Batch</th>
                      <th className="py-2 text-right">Prep+Cook Loss %</th>
                      <th className="py-2">Substitution</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                    {[
                      ...activeRecipe.ingredients,
                      ...(activeRecipe.orderTypePackaging?.[previewOrderType] ?? []),
                    ].map((line, idx) => {
                      const ing = ingredients.find((i) => i.id === line.ingredientId);
                      const role = line.roleInRecipe || ing?.defaultClassification || 'PRIMARY';
                      return (
                        <tr key={idx}>
                          <td className="py-2 font-medium">
                            {ing?.name || line.ingredientId}
                            {line.semiFinishedRecipeId && (
                              <span className="ml-1.5 text-[11px] text-[#1E4D3B] dark:text-[#6EE7B7]">
                                · Nested BOM
                              </span>
                            )}
                            {line.isOptional && (
                              <span className="ml-1.5 text-[11px] text-[#6B5D57]">· Optional</span>
                            )}
                          </td>
                          <td className="py-2 font-mono-tabular text-[#6B5D57]">{role}</td>
                          <td className="py-2 text-right font-mono-tabular">
                            {line.qtyPerBatch} {normalizeUnit(line.unit || ing?.unit)}
                          </td>
                          <td className="py-2 text-right font-mono-tabular">
                            {line.prepLossPercent + line.cookLossPercent}%
                          </td>
                          <td className="py-2 text-[#6B5D57]">
                            {line.substitutes?.length
                              ? line.substitutes
                                  .map(
                                    (s) =>
                                      `${ingredients.find((x) => x.id === s.ingredientId)?.name} (×${s.conversionRatio})`
                                  )
                                  .join(', ')
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Financial Costing & Margin Breakdown (Blocked for Cashiers/Non-Financial) */}
              {canFinancial ? (
                <div className="p-4 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#6B5D57]">
                      Itemized Recipe Costing & Target Pricing ({previewOrderType} · {previewSize})
                    </h3>
                    <div className="flex items-center gap-2">
                      {!activeCosting.isFullyCosted && (
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10px] font-bold">
                          UNCOSTED / INCOMPLETE BOM ({activeCosting.uncostedIngredientIds?.length || 0} uncosted)
                        </span>
                      )}
                      <span className="font-mono-tabular text-xs font-bold text-[#6B1D2F] dark:text-[#EAB344]">
                        Food Cost {activeCosting.foodCostPercent}% (Target{' '}
                        {activeCosting.targetFoodCostPercent}%)
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <span className="text-[#6B5D57] block">Primary + Secondary</span>
                      <span className="font-mono-tabular font-semibold">
                        {formatINR(
                          activeCosting.primaryCostPerServingPaise +
                            activeCosting.secondaryCostPerServingPaise
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6B5D57] block">Semi-Finished Used</span>
                      <span className="font-mono-tabular font-semibold">
                        {formatINR(activeCosting.semiFinishedCostPerServingPaise)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6B5D57] block">Packaging + Wastage</span>
                      <span className="font-mono-tabular font-semibold">
                        {formatINR(
                          activeCosting.packagingCostPerServingPaise +
                            activeCosting.wastageCostPerServingPaise
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6B5D57] block">Labour + Elec/Fuel</span>
                      <span className="font-mono-tabular font-semibold">
                        {formatINR(
                          activeCosting.labourAllocationPerServingPaise +
                            activeCosting.electricityFuelAllocationPerServingPaise
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6B5D57] block">Total Cost / Serving</span>
                      <span className="font-mono-tabular font-bold">
                        {formatINR(activeCosting.totalProductionCostPerServingPaise)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6B5D57] block">Net Selling Price</span>
                      <span className="font-mono-tabular font-semibold">
                        {formatINR(activeCosting.sellingPricePaise)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6B5D57] block">Gross Profit / Serving</span>
                      <span className="font-mono-tabular font-bold text-[#1E4D3B] dark:text-[#6EE7B7]">
                        {formatINR(activeCosting.grossProfitPerServingPaise)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6B5D57] block">Rec. Price (Target Margin)</span>
                      <span className="font-mono-tabular font-bold text-[#6B1D2F] dark:text-[#EAB344]">
                        {formatINR(activeCosting.recommendedSellingPricePaise)}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#6B5D57]">
                  Recipe financial costing & margins are restricted for your role. Standard SOP prep quantities shown above.
                </p>
              )}

              {activeRecipe.sopDetails?.missingFields &&
                activeRecipe.sopDetails.missingFields.length > 0 && (
                  <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                    <div className="font-semibold">
                      Missing Source Fields Highlighted for This Recipe:
                    </div>
                    <div className="font-mono">
                      {activeRecipe.sopDetails.missingFields.join(', ')}
                    </div>
                  </div>
                )}

              {activeRecipe.sopDetails ? (
                <div className="space-y-4 border-t border-[#E6DDD0] dark:border-[#2E2422] pt-4 text-xs">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-3.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] space-y-2">
                      <h6 className="font-bold text-[#6B1D2F] dark:text-[#EAB344]">
                        Preparation Steps (English / தமிழ்)
                      </h6>
                      <div className="space-y-1.5 text-[#6B5D57] dark:text-[#B6A9A2]">
                        <div>
                          <strong className="text-stone-900 dark:text-stone-100">En:</strong>{' '}
                          {activeRecipe.sopDetails.prepStepsEn?.length ? (
                            <ol className="list-decimal pl-4 mt-1 space-y-0.5">
                              {activeRecipe.sopDetails.prepStepsEn.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ol>
                          ) : (
                            'Missing'
                          )}
                        </div>
                        <div className="font-serif">
                          <strong className="text-stone-900 dark:text-stone-100">Ta:</strong>{' '}
                          {activeRecipe.sopDetails.prepStepsTa?.length ? (
                            <ol className="list-decimal pl-4 mt-1 space-y-0.5">
                              {activeRecipe.sopDetails.prepStepsTa.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ol>
                          ) : (
                            'Missing'
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] space-y-2">
                      <h6 className="font-bold text-[#6B1D2F] dark:text-[#EAB344]">
                        Cooking / Execution Steps (English / தமிழ்)
                      </h6>
                      <div className="space-y-1.5 text-[#6B5D57] dark:text-[#B6A9A2]">
                        <div>
                          <strong className="text-stone-900 dark:text-stone-100">En:</strong>{' '}
                          {activeRecipe.sopDetails.cookingStepsEn?.length ? (
                            <ol className="list-decimal pl-4 mt-1 space-y-0.5">
                              {activeRecipe.sopDetails.cookingStepsEn.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ol>
                          ) : (
                            'Missing'
                          )}
                        </div>
                        <div className="font-serif">
                          <strong className="text-stone-900 dark:text-stone-100">Ta:</strong>{' '}
                          {activeRecipe.sopDetails.cookingStepsTa?.length ? (
                            <ol className="list-decimal pl-4 mt-1 space-y-0.5">
                              {activeRecipe.sopDetails.cookingStepsTa.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ol>
                          ) : (
                            'Missing'
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {(activeRecipe.sopDetails.ccpNotesEn?.length ||
                    activeRecipe.sopDetails.ccpNotesTa?.length) ? (
                    <div className="p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-1">
                      <h6 className="font-bold text-amber-800 dark:text-amber-400">
                        Critical Control Points (CCP) & Quality Notes
                      </h6>
                      {activeRecipe.sopDetails.ccpNotesEn?.length ? (
                        <div className="text-stone-800 dark:text-stone-200">
                          <strong>En:</strong>
                          <ul className="list-disc pl-4 mt-0.5 space-y-0.5">
                            {activeRecipe.sopDetails.ccpNotesEn.map((c, i) => (
                              <li key={i}>{c}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      {activeRecipe.sopDetails.ccpNotesTa?.length ? (
                        <div className="font-serif text-stone-800 dark:text-stone-200">
                          <strong>Ta:</strong>
                          <ul className="list-disc pl-4 mt-0.5 space-y-0.5">
                            {activeRecipe.sopDetails.ccpNotesTa.map((c, i) => (
                              <li key={i}>{c}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : (
                activeRecipe.prepInstructions && (
                  <div className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] border-t border-[#E6DDD0] dark:border-[#2E2422] pt-3">
                    <span className="font-semibold text-[#231917] dark:text-[#F7F1E8]">
                      Preparation SOP:{' '}
                    </span>
                    {activeRecipe.prepInstructions}
                  </div>
                )
              )}
            </div>
          )}
          </div>

          {/* Top 10 Product Cost Breakdown Stacked Bar Chart */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold">Top 10 Products Cost Breakdown (Stacked: Ingredients vs Labour vs Overhead)</h3>
              <div className="flex items-center gap-3 text-[11px] text-[#6B5D57]">
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-[#6B1D2F] inline-block"></span> Ingredients</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-[#1E4D3B] inline-block"></span> Labour</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-[#D99B26] inline-block"></span> Overhead</span>
              </div>
            </div>

            <div className="h-80 w-full pt-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={top10ProductCosts.map((i) => ({
                    name: i.name,
                    ingredientCost: Math.round(i.ingredientCost / 100),
                    labourCost: Math.round(i.labourCost / 100),
                    overheadCost: Math.round(i.overheadCost / 100),
                  }))}
                  margin={{ top: 20, right: 30, left: 20, bottom: 60 }}
                >
                  <XAxis dataKey="name" angle={-25} textAnchor="end" interval={0} tick={{ fontSize: 10 }} />
                  <YAxis unit="₹" tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(val: any) => formatINR((Number(val) || 0) * 100)} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="ingredientCost" name="Ingredient Cost" stackId="a" fill="#6B1D2F" />
                  <Bar dataKey="labourCost" name="Labour Cost" stackId="a" fill="#1E4D3B" />
                  <Bar dataKey="overheadCost" name="Overhead Cost" stackId="a" fill="#D99B26" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SEMI-FINISHED BATCH PRODUCTION */}
      {subTab === 'production' && (
        <div className="space-y-5">
          {canProduce && (
            <form
              onSubmit={handleCompleteProduction}
              className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4"
            >
              <div className="flex items-center gap-2">
                <ChefHat className="w-4 h-4 text-[#6B1D2F]" />
                <h2 className="text-sm font-bold">
                  Execute Semi-Finished Production Batch (Auto FIFO Raw Deduction + GL Journal)
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end text-xs">
                <div className="sm:col-span-2">
                  <label className="block text-[#6B5D57] mb-1">Semi-Finished Item</label>
                  <select
                    value={prodRecipeId}
                    onChange={(e) => setProdRecipeId(e.target.value)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                  >
                    {semiRecipes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[#6B5D57] mb-1">Planned Qty (ml/g)</label>
                  <input
                    type="number"
                    min={1}
                    value={plannedQty}
                    onChange={(e) => setPlannedQty(e.target.value)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[#6B5D57] mb-1">Actual Yield (ml/g)</label>
                  <input
                    type="number"
                    min={1}
                    value={actualYieldQty}
                    onChange={(e) => setActualYieldQty(e.target.value)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[#6B5D57] mb-1">Expiry Date</label>
                  <input
                    type="date"
                    value={prodExpiry}
                    onChange={(e) => setProdExpiry(e.target.value)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                  />
                </div>
                <button
                  type="submit"
                  className="py-2 px-3 rounded-lg bg-[#1E4D3B] text-white font-semibold"
                >
                  Complete Batch
                </button>
              </div>
              {prodMsg && (
                <p className="text-xs text-[#1E4D3B] dark:text-[#6EE7B7] font-medium">
                  {prodMsg}
                </p>
              )}
            </form>
          )}

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
            <h3 className="text-sm font-semibold mb-3">Completed Production Batches Register</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                  <th className="py-2">Batch No</th>
                  <th className="py-2">Semi-Finished Item</th>
                  <th className="py-2 text-right">Planned</th>
                  <th className="py-2 text-right">Actual Yield</th>
                  <th className="py-2 text-right">Prod Wastage</th>
                  {canFinancial && <th className="py-2 text-right">Batch Cost</th>}
                  {canFinancial && <th className="py-2 text-right">Unit Cost</th>}
                  <th className="py-2">Expiry</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {productionBatches.map((pb) => {
                  const sfIng = ingredients.find((i) => i.id === pb.semiFinishedIngredientId);
                  return (
                    <tr key={pb.id}>
                      <td className="py-2.5 font-mono-tabular font-semibold">{pb.batchNumber}</td>
                      <td className="py-2.5">{sfIng?.name || pb.semiFinishedIngredientId}</td>
                      <td className="py-2.5 text-right font-mono-tabular">
                        {pb.plannedQtyBase} {pb.unit}
                      </td>
                      <td className="py-2.5 text-right font-mono-tabular font-semibold text-[#1E4D3B] dark:text-[#6EE7B7]">
                        {pb.actualYieldQtyBase} {pb.unit}
                      </td>
                      <td className="py-2.5 text-right font-mono-tabular text-amber-700 dark:text-amber-400">
                        {pb.wastageQtyBase} {pb.unit}
                      </td>
                      {canFinancial && (
                        <td className="py-2.5 text-right font-mono-tabular">
                          {formatINR(pb.actualTotalCostPaise)}
                        </td>
                      )}
                      {canFinancial && (
                        <td className="py-2.5 text-right font-mono-tabular">
                          {formatINR(pb.unitCostPaise)} / {pb.unit}
                        </td>
                      )}
                      <td className="py-2.5 font-mono-tabular">{pb.expiryDate}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: INVENTORY PLANNING & ALERTS */}
      {subTab === 'planning' && (
        <div className="space-y-5">
          {planning.summary.semiFinishedReorderAlertsCount > 0 && (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 animate-pulse" />
                <span>
                  <strong>Semi-Finished Reorder Alert: </strong>{' '}
                  {planning.summary.semiFinishedReorderAlertsCount} semi-finished product(s) have fallen below reorder level based on current daily consumption trends.
                </span>
              </div>
              <button
                onClick={() => setSubTab('production')}
                className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold whitespace-nowrap"
              >
                Schedule Production
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <span className="text-[#6B5D57] block">Reorder Alerts</span>
              <span className="text-xl font-bold font-mono-tabular text-[#6B1D2F] dark:text-[#EAB344]">
                {planning.summary.reorderAlertsCount}
              </span>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <span className="text-[#6B5D57] block">FEFO Expiry ≤ 3 Days</span>
              <span className="text-xl font-bold font-mono-tabular text-amber-700 dark:text-amber-400">
                {planning.summary.expiryAlertsCount}
              </span>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
              <span className="text-[#6B5D57] block">Excess Stock Flags</span>
              <span className="text-xl font-bold font-mono-tabular">
                {planning.summary.excessAlertsCount}
              </span>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-col justify-between">
              <span className="text-[#6B5D57]">Shortage Items: {planning.summary.shortagesCount}</span>
              <button
                onClick={handleCreateAutoPo}
                className="mt-2 py-1.5 px-3 rounded-lg bg-[#1E4D3B] text-white font-semibold text-xs"
              >
                Create Draft PO
              </button>
            </div>
          </div>

          {poFeedback && (
            <p className="text-xs text-[#1E4D3B] dark:text-[#6EE7B7] font-medium">{poFeedback}</p>
          )}

          {/* Semi-Finished Production Capacity Plan */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
            <h3 className="text-sm font-semibold mb-3">
              Required Semi-Finished Batches & Kitchen Capacity
            </h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                  <th className="py-2">Semi-Finished Recipe</th>
                  <th className="py-2 text-right">Stock</th>
                  <th className="py-2 text-right">Daily / Weekly Req</th>
                  <th className="py-2 text-right">Required Batches (Wk)</th>
                  <th className="py-2 text-right">Capacity Util %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {planning.semiFinishedPlans.map((s) => (
                  <tr key={s.recipeId}>
                    <td className="py-2.5 font-semibold">{s.name}</td>
                    <td className="py-2.5 text-right font-mono-tabular">{s.currentStockBase}</td>
                    <td className="py-2.5 text-right font-mono-tabular">
                      {s.dailyRequirementBase} / {s.weeklyRequirementBase}
                    </td>
                    <td className="py-2.5 text-right font-mono-tabular font-semibold">
                      {s.requiredBatchesWeekly} batches
                    </td>
                    <td className="py-2.5 text-right font-mono-tabular">{s.capacityUtilPercent}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Ingredient Daily & Weekly Demand Plan */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
            <h3 className="text-sm font-semibold mb-3">
              BOM Daily & Weekly Ingredient Requirement & Alert Matrix
            </h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                  <th className="py-2">Ingredient</th>
                  <th className="py-2 text-right">Current Stock</th>
                  <th className="py-2 text-right">Daily BOM</th>
                  <th className="py-2 text-right">Weekly BOM</th>
                  <th className="py-2 text-right">Shortage</th>
                  <th className="py-2 text-right">Rec. PO Qty</th>
                  <th className="py-2">Alerts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {planning.ingredientPlans.map((p) => (
                  <tr key={p.ingredientId}>
                    <td className="py-2 font-medium">{p.name}</td>
                    <td className="py-2 text-right font-mono-tabular">
                      {p.currentStockBase} {p.unit}
                    </td>
                    <td className="py-2 text-right font-mono-tabular">
                      {p.dailyRequirementBase} {p.unit}
                    </td>
                    <td className="py-2 text-right font-mono-tabular">
                      {p.weeklyRequirementBase} {p.unit}
                    </td>
                    <td className="py-2 text-right font-mono-tabular text-red-600 dark:text-red-400">
                      {p.shortageBase} {p.unit}
                    </td>
                    <td className="py-2 text-right font-mono-tabular font-semibold">
                      {p.recommendedPurchaseBase} {p.unit}
                    </td>
                    <td className="py-2 font-mono-tabular text-[#6B5D57]">
                      {[
                        p.reorderAlert ? 'REORDER' : '',
                        p.expiryAlert ? `EXP ${p.nearestExpiryDate}` : '',
                        p.excessStockAlert ? 'EXCESS' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'OK'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: WASTAGE & THEORETICAL VS ACTUAL VARIANCE */}
      {subTab === 'wastage' && (
        <div className="space-y-5">
          {canWaste && (
            <form
              onSubmit={handleRecordWastage}
              className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-1 sm:grid-cols-6 gap-3 items-end text-xs"
            >
              <div>
                <label className="block text-[#6B5D57] mb-1">Wastage Type (8 Categories)</label>
                <select
                  value={wasteCat}
                  onChange={(e) => setWasteCat(e.target.value as WastageCategory)}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                >
                  {WASTAGE_CATEGORIES.map((w) => (
                    <option key={w.value} value={w.value}>
                      {w.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Ingredient</label>
                <select
                  value={wasteIngId}
                  onChange={(e) => setWasteIngId(e.target.value)}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                >
                  {ingredients.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[#6B5D57] mb-1">Qty</label>
                  <input
                    type="number"
                    min={1}
                    value={wasteQty}
                    onChange={(e) => setWasteQty(e.target.value)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-2 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[#6B5D57] mb-1">Unit</label>
                  <select
                    value={wasteUnit}
                    onChange={(e) => setWasteUnit(e.target.value as UnitOfMeasure)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-2"
                  >
                    {SUPPORTED_UNITS.map((u) => (
                      <option key={u.code} value={u.code}>
                        {u.code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[#6B5D57] mb-1">Reason / Incident Note</label>
                <input
                  value={wasteReason}
                  onChange={(e) => setWasteReason(e.target.value)}
                  placeholder="e.g., Pitcher spill during rush hour"
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                />
              </div>
              <button
                type="submit"
                className="py-2 px-3 rounded-lg bg-[#6B1D2F] text-white font-semibold"
              >
                Log Wastage
              </button>
              {wasteMsg && (
                <div className="sm:col-span-6 text-[#1E4D3B] dark:text-[#6EE7B7]">
                  {wasteMsg}
                </div>
              )}
            </form>
          )}

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
            <h3 className="text-sm font-semibold mb-3">
              Theoretical (BOM) vs Actual Consumption & Stock Variance
            </h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                  <th className="py-2">Ingredient</th>
                  <th className="py-2 text-right">Theoretical BOM</th>
                  <th className="py-2 text-right">Actual + Wastage</th>
                  <th className="py-2 text-right">Variance Qty</th>
                  <th className="py-2 text-right">Variance %</th>
                  {canFinancial && <th className="py-2 text-right">Loss Value</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {variance.rows.map((r) => (
                  <tr key={r.ingredientId}>
                    <td className="py-2 font-medium">{r.name}</td>
                    <td className="py-2 text-right font-mono-tabular">
                      {r.theoreticalQtyBase} {r.unit}
                    </td>
                    <td className="py-2 text-right font-mono-tabular">
                      {r.actualQtyBase} {r.unit}
                    </td>
                    <td className="py-2 text-right font-mono-tabular font-semibold">
                      {r.varianceQtyBase} {r.unit}
                    </td>
                    <td className="py-2 text-right font-mono-tabular">{r.variancePercent}%</td>
                    {canFinancial && (
                      <td className="py-2 text-right font-mono-tabular">
                        {formatINR(r.varianceCostPaise)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: AI BOM & COSTING OPTIMIZER (ADMIN APPROVAL GATED) */}
      {subTab === 'ai' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              <p className="font-semibold">
                AI Cost Accountant & BOM Optimization (Admin Approval Required)
              </p>
              <p className="text-[#6B5D57]">
                Detects abnormal consumption, high food cost, low-margin items, wastage trends, production/purchase plans & supplier price hikes.
              </p>
            </div>
            <button
              onClick={async () => {
                const res = await runBomAiAnalysis();
                setAiStatusMsg(
                  `Generated ${res.count} recommendations via ${res.mode} engine — awaiting Admin approval.`
                );
              }}
              className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" /> Run AI BOM Analysis
            </button>
          </div>
          {aiStatusMsg && <p className="text-xs text-[#1E4D3B] dark:text-[#6EE7B7]">{aiStatusMsg}</p>}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {bomAiRecommendations.map((rec) => (
              <div
                key={rec.id}
                className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono-tabular text-[11px] text-[#6B5D57]">
                      {rec.category.replace(/_/g, ' ')} · {rec.severity}
                    </span>
                    <h4 className="font-bold text-sm">{rec.title}</h4>
                  </div>
                  <span className="font-mono-tabular font-semibold">
                    {rec.status.replace('_', ' ')}
                  </span>
                </div>
                <p>{rec.summary}</p>
                <p className="text-[#6B5D57]">{rec.rationale}</p>
                <div className="flex items-center justify-between pt-2 border-t border-[#E6DDD0]/60 dark:border-[#2E2422]">
                  {canFinancial && (
                    <span className="font-mono-tabular font-semibold">
                      Est. Impact: {formatINR(rec.impactPaise)}
                    </span>
                  )}
                  {rec.status === 'PENDING_APPROVAL' && canApproveAi && (
                    <div className="flex gap-2 ml-auto">
                      <button
                        onClick={() => resolveBomAiRecommendation(rec.id, 'REJECTED')}
                        className="px-2.5 py-1 rounded border border-[#E6DDD0] dark:border-[#2E2422]"
                      >
                        Reject
                      </button>
                      <button
                        onClick={() => resolveBomAiRecommendation(rec.id, 'APPROVED')}
                        className="px-2.5 py-1 rounded bg-[#1E4D3B] text-white font-semibold flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" /> {rec.proposedActionLabel}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 6: INVENTORY UNIT AUDIT REPORT */}
      {subTab === 'unit_audit' && (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
          <div>
            <h3 className="text-sm font-bold">Inventory Unit Audit & Purchase-to-Consumption Conversion Discrepancy Report</h3>
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] mt-0.5">
              Flags discrepancies between purchase units (e.g. boxes/packets) and actual recipe consumption units (grams/ml/nos) to prevent unit conversion errors.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                  <th className="py-2.5">Ingredient Name</th>
                  <th className="py-2.5">Storage / Purchase Unit</th>
                  <th className="py-2.5">Recipe Consumption Units</th>
                  <th className="py-2.5 text-right">Conversion Factor</th>
                  <th className="py-2.5">Audit Status</th>
                  <th className="py-2.5">Flagged Issue & Recommendation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {unitAuditRows.map((row) => (
                  <tr key={row.ingredientId}>
                    <td className="py-2.5 font-medium">{row.name}</td>
                    <td className="py-2.5 font-mono-tabular uppercase">{row.storageUnit}</td>
                    <td className="py-2.5 font-mono-tabular">{row.recipeUnits.join(', ') || '—'}</td>
                    <td className="py-2.5 text-right font-mono-tabular">{row.conversionFactor}</td>
                    <td className="py-2.5 font-mono-tabular font-semibold">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] ${
                          row.flag === 'OK'
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                            : row.flag === 'WARNING'
                            ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                            : 'bg-red-500/10 text-red-600 dark:text-red-400'
                        }`}
                      >
                        {row.flag}
                      </span>
                    </td>
                    <td className="py-2.5 text-[#6B5D57] dark:text-[#B6A9A2]">{row.issue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 7: NON-DESTRUCTIVE SOP DIFF APPROVALS */}
      {subTab === 'sop_diff' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold">Paanagam SOP Diff Proposals (Admin Approval Queue)</h3>
              <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                Protects locally customized POS pricing, live inventory balances, and edited recipes from silent overwrites.
              </p>
            </div>
            <span className="text-xs font-mono-tabular px-2.5 py-1 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
              {sopVersionProposals.filter((p) => p.approvalStatus === 'PENDING').length} Pending
            </span>
          </div>

          {sopApprovalMsg && (
            <div className="p-3 rounded-xl bg-white dark:bg-[#1D1716] border border-[#D99B26]/50 text-xs">
              {sopApprovalMsg}
            </div>
          )}

          {sopVersionProposals.length === 0 ? (
            <div className="p-6 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs text-[#6B5D57]">
              No pending SOP version conflicts. Run "Sync Remote SOPs Now" on Tab 1 whenever Paanagam Intelligence Central Hub publishes updates.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {sopVersionProposals.map((prop) => (
                <div
                  key={prop.id}
                  className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono-tabular text-[11px] text-[#6B5D57]">
                        [{prop.localSku}] · Source v{prop.sourceVersion}
                      </span>
                      <h4 className="font-bold text-sm">{prop.proposedSop.titleEn}</h4>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded font-semibold text-[10px] ${
                        prop.approvalStatus === 'PENDING'
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                          : prop.approvalStatus === 'APPROVED'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                          : 'bg-red-500/15 text-red-600'
                      }`}
                    >
                      {prop.approvalStatus}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {prop.localEditsDetected && (
                      <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-700 dark:text-blue-300 font-semibold text-[10px]">
                        Local Edits Protected
                      </span>
                    )}
                    {prop.diffSummary.map((diff, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] text-[11px]"
                      >
                        {diff}
                      </span>
                    ))}
                  </div>
                  {prop.approvalStatus === 'PENDING' && canEditBom && (
                    <div className="flex justify-end gap-2 pt-2 border-t border-[#E6DDD0]/60 dark:border-[#2E2422]">
                      <button
                        type="button"
                        onClick={() => {
                          const res = rejectSopVersionProposal(prop.id, 'Retained local Paanagam BOM edits');
                          setSopApprovalMsg(res.ok ? `Rejected SOP diff for ${prop.localSku}.` : res.error || 'Error');
                        }}
                        className="px-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] font-semibold"
                      >
                        Keep Local
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const res = approveSopVersionProposal(prop.id);
                          setSopApprovalMsg(res.ok ? `Approved & merged SOP diff for ${prop.localSku}.` : res.error || 'Error');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#1E4D3B] text-white font-semibold flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" /> Approve & Apply SOP
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 8: 5-TIER RECIPE IMAGES & ALLERGEN MATRIX */}
      {subTab === 'images_allergens' && (
        <div className="space-y-5">
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold">5-Tier Recipe Image Manager (Offline-Safe Priority Chain)</h3>
              <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                Priority: 1 Manual Override → 2 Approved Paanagam SOP Media → 3 Approved Gemini AI → 4 Bundled Asset → 5 Branded SVG
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D] text-xs">
                <button
                  type="button"
                  onClick={() => setImageFilter('ALL')}
                  className={`px-2.5 py-1 rounded ${imageFilter === 'ALL' ? 'bg-white dark:bg-[#1D1716] font-semibold' : ''}`}
                >
                  All ({recipes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setImageFilter('MISSING')}
                  className={`px-2.5 py-1 rounded ${imageFilter === 'MISSING' ? 'bg-white dark:bg-[#1D1716] font-semibold' : ''}`}
                >
                  Missing / Placeholder
                </button>
              </div>
              <button
                type="button"
                disabled={generatingAiImages}
                onClick={async () => {
                  setGeneratingAiImages(true);
                  setImageActionMsg('');
                  const res = await generateMissingRecipeImages();
                  setGeneratingAiImages(false);
                  setImageActionMsg(
                    res.ok
                      ? `Generated ${res.generated} recipe image proposal(s) staged as Pending Approval for SOP review.`
                      : res.error || 'Gemini image route unavailable.'
                  );
                }}
                className="px-3 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {generatingAiImages ? 'Generating...' : 'Generate Missing via Gemini AI'}
              </button>
            </div>
          </div>

          {imageActionMsg && (
            <div className="p-3 rounded-xl bg-white dark:bg-[#1D1716] border border-[#D99B26]/50 text-xs">
              {imageActionMsg}
            </div>
          )}

          {recipeImageProposals.filter((p) => p.status === 'PENDING').length > 0 && (
            <div className="p-4 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#D99B26]/40 space-y-3">
              <h4 className="text-xs font-bold text-[#6B1D2F] dark:text-[#EAB344]">
                Pending Recipe Image Proposals ({recipeImageProposals.filter((p) => p.status === 'PENDING').length})
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {recipeImageProposals
                  .filter((p) => p.status === 'PENDING')
                  .map((prop) => (
                    <div
                      key={prop.id}
                      className="p-3 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2 text-xs"
                    >
                      <img
                        src={prop.proposedUrl}
                        alt={prop.recipeName}
                        referrerPolicy="no-referrer"
                        className="w-full h-24 object-cover rounded-lg"
                      />
                      <p className="font-semibold">{prop.recipeName}</p>
                      <p className="text-[11px] text-[#6B5D57]">{prop.caption}</p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => approveRecipeImageProposal(prop.id)}
                          className="flex-1 py-1.5 rounded bg-[#1E4D3B] text-white font-semibold"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => rejectRecipeImageProposal(prop.id)}
                          className="px-2.5 py-1.5 rounded border border-[#E6DDD0] dark:border-[#2E2422]"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {recipes
              .filter((r) => {
                if (imageFilter === 'ALL') return true;
                const resolved = resolveRecipeImage({
                  recipeId: r.id,
                  productId: r.productId,
                  sku: r.sopDetails?.sku || r.id,
                  category: r.sopDetails?.category,
                  title: r.name,
                });
                return resolved.isPlaceholder;
              })
              .map((rec) => {
                const sku = rec.sopDetails?.sku || rec.id;
                const resolved = resolveRecipeImage({
                  recipeId: rec.id,
                  productId: rec.productId,
                  sku,
                  category: rec.sopDetails?.category,
                  title: rec.name,
                });
                const asset = recipeImageAssets.find((a) => a.recipeId === rec.id);
                const draftUrl = manualImageInputs[rec.id] ?? '';
                return (
                  <div
                    key={rec.id}
                    className="p-3.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2.5 text-xs"
                  >
                    <img
                      src={resolved.url}
                      alt={rec.name || rec.id}
                      referrerPolicy="no-referrer"
                      className="w-full h-28 object-cover rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]"
                    />
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold">{rec.name || rec.productId}</p>
                        <p className="text-[11px] font-mono text-[#6B5D57]">
                          {sku} · Tier {resolved.tier}: {resolved.tierLabel}
                        </p>
                      </div>
                      {asset && (
                        <span className="px-1.5 py-0.5 rounded bg-[#FAF6F0] dark:bg-[#261E1D] text-[10px] font-mono">
                          {asset.format}
                        </span>
                      )}
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        value={draftUrl}
                        onChange={(e) =>
                          setManualImageInputs((prev) => ({ ...prev, [rec.id]: e.target.value }))
                        }
                        placeholder="Override HTTPS / data:image URL..."
                        className="flex-1 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-1.5 text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!draftUrl.trim()) return;
                          const res = setRecipeManualImage({
                            recipeId: rec.id,
                            sku,
                            imageUrl: draftUrl.trim(),
                            title: rec.name || rec.id,
                          });
                          setImageActionMsg(
                            res.ok ? `Saved Tier-1 manual image override for ${rec.name || sku}.` : res.error || 'Error'
                          );
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#1E4D3B] text-white font-semibold text-[11px]"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>

          {/* Allergen Matrix & Demand Forecast */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
            <h3 className="text-sm font-bold">Menu Allergen Matrix & Demand Forecast</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                    <th className="py-2">Menu Item / Recipe</th>
                    <th className="py-2">Dietary & Allergen Flags</th>
                    <th className="py-2 text-right">7-Day Avg Portions</th>
                    <th className="py-2 text-right">Forecast Stock Cover</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                  {products.slice(0, 12).map((prod) => {
                    const rec = recipes.find((r) => r.id === prod.recipeId);
                    const ingNames = (rec?.ingredients || [])
                      .map((l) => ingredients.find((i) => i.id === l.ingredientId)?.name.toLowerCase() || '')
                      .join(' ');
                    const flags: string[] = [];
                    if (ingNames.includes('milk') || ingNames.includes('butter') || ingNames.includes('ghee') || ingNames.includes('paneer')) {
                      flags.push('Dairy');
                    }
                    if (ingNames.includes('cashew') || ingNames.includes('badam') || ingNames.includes('peanut') || ingNames.includes('almond')) {
                      flags.push('Tree Nuts');
                    }
                    if (ingNames.includes('wheat') || ingNames.includes('maida') || ingNames.includes('bread') || ingNames.includes('bun')) {
                      flags.push('Gluten');
                    }
                    if (flags.length === 0) flags.push('Allergen-Light / Vegan-Check');
                    const primaryPlan = planning.ingredientPlans.find((p) =>
                      rec?.ingredients.some((l) => l.ingredientId === p.ingredientId)
                    );
                    return (
                      <tr key={prod.id}>
                        <td className="py-2 font-medium">{prod.name}</td>
                        <td className="py-2 text-[#6B5D57] dark:text-[#B6A9A2]">{flags.join(', ')}</td>
                        <td className="py-2 text-right font-mono-tabular">
                          {primaryPlan ? Math.round(primaryPlan.dailyRequirementBase) : 0}
                        </td>
                        <td className="py-2 text-right font-mono-tabular">
                          {primaryPlan
                            ? primaryPlan.daysOfStockCover >= 999
                              ? 'Zero usage / Verified'
                              : `${primaryPlan.daysOfStockCover} days`
                            : 'No stock data'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Recipe Editor Modal (with Circular BOM Protection & Versioning) */}
      {editingRecipe && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveRecipe}
            className="max-w-3xl w-full rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                Edit BOM Recipe — {editingRecipe.name || editingRecipe.productId}
              </h3>
              <button type="button" onClick={() => setEditingRecipe(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[#6B5D57] mb-1">Yield Portions</label>
                <input
                  type="number"
                  min={1}
                  value={editingRecipe.yieldPortions}
                  onChange={(e) =>
                    setEditingRecipe({
                      ...editingRecipe,
                      yieldPortions: Number(e.target.value) || 1,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Labour / Portion (Paise)</label>
                <input
                  type="number"
                  min={0}
                  value={editingRecipe.labourAllocationPaise ?? 150}
                  onChange={(e) =>
                    setEditingRecipe({
                      ...editingRecipe,
                      labourAllocationPaise: Number(e.target.value) || 0,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Elec & Fuel / Portion (Paise)</label>
                <input
                  type="number"
                  min={0}
                  value={editingRecipe.electricityFuelAllocationPaise ?? editingRecipe.energyAllocationPaise}
                  onChange={(e) =>
                    setEditingRecipe({
                      ...editingRecipe,
                      electricityFuelAllocationPaise: Number(e.target.value) || 0,
                      energyAllocationPaise: Number(e.target.value) || 0,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Target Food Cost %</label>
                <input
                  type="number"
                  min={15}
                  max={70}
                  value={editingRecipe.targetFoodCostPercent ?? 32}
                  onChange={(e) =>
                    setEditingRecipe({
                      ...editingRecipe,
                      targetFoodCostPercent: Number(e.target.value) || 32,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5 font-mono-tabular"
                />
              </div>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>BOM Lines (Ingredient / Semi-Finished + Role Override)</span>
                <button
                  type="button"
                  onClick={() =>
                    setEditingRecipe({
                      ...editingRecipe,
                      ingredients: [
                        ...editingRecipe.ingredients,
                        {
                          ingredientId: ingredients[0]?.id || 'ing_jaggery',
                          qtyPerBatch: 50,
                          unit: 'g',
                          prepLossPercent: 1,
                          cookLossPercent: 0,
                          roleInRecipe: 'SECONDARY',
                        },
                      ],
                    })
                  }
                  className="text-[#1E4D3B] dark:text-[#6EE7B7] underline"
                >
                  + Add Line
                </button>
              </div>
              {editingRecipe.ingredients.map((line, i) => (
                <div key={i} className="grid grid-cols-12 gap-2 items-center text-xs">
                  <select
                    value={line.ingredientId}
                    onChange={(e) => {
                      const nextLines = [...editingRecipe.ingredients];
                      const selIng = ingredients.find((x) => x.id === e.target.value);
                      nextLines[i] = {
                        ...line,
                        ingredientId: e.target.value,
                        semiFinishedRecipeId: selIng?.semiFinishedRecipeId,
                      };
                      setEditingRecipe({ ...editingRecipe, ingredients: nextLines });
                    }}
                    className="col-span-4 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-1.5"
                  >
                    {ingredients.map((ing) => (
                      <option key={ing.id} value={ing.id}>
                        {ing.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={line.roleInRecipe || 'PRIMARY'}
                    onChange={(e) => {
                      const nextLines = [...editingRecipe.ingredients];
                      nextLines[i] = {
                        ...line,
                        roleInRecipe: e.target.value as IngredientClassification,
                      };
                      setEditingRecipe({ ...editingRecipe, ingredients: nextLines });
                    }}
                    className="col-span-3 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-1.5"
                  >
                    {CLASSIFICATIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.value}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    value={line.qtyPerBatch}
                    onChange={(e) => {
                      const nextLines = [...editingRecipe.ingredients];
                      nextLines[i] = { ...line, qtyPerBatch: Number(e.target.value) || 0 };
                      setEditingRecipe({ ...editingRecipe, ingredients: nextLines });
                    }}
                    className="col-span-2 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-1.5 font-mono-tabular"
                  />
                  <input
                    type="number"
                    value={line.prepLossPercent}
                    title="Prep Loss %"
                    onChange={(e) => {
                      const nextLines = [...editingRecipe.ingredients];
                      nextLines[i] = { ...line, prepLossPercent: Number(e.target.value) || 0 };
                      setEditingRecipe({ ...editingRecipe, ingredients: nextLines });
                    }}
                    className="col-span-2 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-1.5 font-mono-tabular"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setEditingRecipe({
                        ...editingRecipe,
                        ingredients: editingRecipe.ingredients.filter((_, idx) => idx !== i),
                      })
                    }
                    className="col-span-1 text-red-600 flex justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="text-xs">
              <label className="block text-[#6B5D57] mb-1">Version History Note</label>
              <input
                value={versionNotes}
                onChange={(e) => setVersionNotes(e.target.value)}
                className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5"
              />
            </div>

            {editorError && (
              <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{editorError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingRecipe(null)}
                className="px-4 py-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold"
              >
                Validate Cycles & Save New Version
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Version History Modal with Rollback & Archived BOM Preview */}
      {showHistoryId && (() => {
        const targetRec = recipes.find((r) => r.id === showHistoryId);
        const historyList = targetRec?.versionHistory || [];
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
            <div className="max-w-xl w-full rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-6 space-y-4 my-8">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold">Recipe Version History & Rollback — {targetRec?.name}</h3>
                <button
                  onClick={() => {
                    setHistoryError('');
                    setShowHistoryId(null);
                  }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {historyError && (
                <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600">
                  {historyError}
                </div>
              )}
              {historyList.length === 0 ? (
                <p className="text-xs text-[#6B5D57]">No prior version snapshots recorded yet. Current version is v{targetRec?.version ?? 1}.</p>
              ) : (
                <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1">
                  {historyList.map((vh) => (
                    <div key={vh.version} className="p-4 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-sm">Version v{vh.version}</span>
                        {canFinancial && (
                          <span className="font-mono-tabular">
                            Cost/Serving {formatINR(vh.costPerServingPaise)} ({vh.foodCostPercent}%)
                          </span>
                        )}
                      </div>
                      <p className="text-[#6B5D57]">{vh.notes}</p>
                      <div className="text-[11px] text-[#6B5D57] pt-1">
                        <span className="font-semibold">Archived BOM Snapshot ({vh.ingredients.length} items):</span>
                        <ul className="list-disc pl-4 mt-1 space-y-0.5">
                          {vh.ingredients.map((ingLine, idx) => {
                            const ingObj = ingredients.find((x) => x.id === ingLine.ingredientId);
                            return (
                              <li key={idx}>
                                {ingObj?.name || ingLine.ingredientId}: {ingLine.qtyPerBatch} {normalizeUnit(ingLine.unit || ingObj?.unit)}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                      {canEditBom && (
                        <div className="flex justify-end pt-2">
                          <button
                            onClick={() => {
                              setHistoryError('');
                              const res = restoreRecipeVersion(targetRec!.id, vh.version);
                              if (res.ok) {
                                setShowHistoryId(null);
                              } else {
                                setHistoryError(res.error || 'Failed to rollback version.');
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#6B1D2F] text-white font-semibold text-xs"
                          >
                            Rollback to v{vh.version}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
};

export const MenuEngineeringModule: React.FC = () => {
  const { products, recipes, ingredients, batches, sales, selectedBranchId } = useBusinessOS();
  const [thresholdPct, setThresholdPct] = useState(70);

  const matrix = useMemo(
    () =>
      computeMenuEngineeringMatrix({
        products,
        recipes,
        ingredients,
        batches,
        sales,
        branchId: selectedBranchId,
        popularityThresholdRatio: thresholdPct / 100,
      }),
    [products, recipes, ingredients, batches, sales, selectedBranchId, thresholdPct]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Menu Engineering Intelligence Matrix</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Weighted Avg Margin: {formatINR(matrix.avgContributionMarginPaise)} · Popularity Benchmark:{' '}
            {matrix.popularityBenchmarkPercent}% ({thresholdPct}% equal share)
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span>Threshold %:</span>
          <input
            type="range"
            min={50}
            max={90}
            value={thresholdPct}
            onChange={(e) => setThresholdPct(Number(e.target.value))}
          />
          <span className="font-mono-tabular font-semibold">{thresholdPct}%</span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(
          [
            { key: 'STAR', title: 'Stars (High Popularity · High Margin)', color: 'border-[#1E4D3B]' },
            { key: 'PLOUGH_HORSE', title: 'Plough Horses (High Popularity · Low Margin)', color: 'border-[#D99B26]' },
            { key: 'PUZZLE', title: 'Puzzles (Low Popularity · High Margin)', color: 'border-[#6B1D2F]' },
            { key: 'DOG', title: 'Dogs (Low Popularity · Low Margin)', color: 'border-neutral-400' },
          ] as const
        ).map((q) => {
          const qItems = matrix.items.filter((i) => i.quadrant === q.key);
          return (
            <div
              key={q.key}
              className={`p-4 rounded-xl bg-white dark:bg-[#1D1716] border ${q.color} space-y-3`}
            >
              <h3 className="text-sm font-bold">{q.title}</h3>
              {qItems.length === 0 ? (
                <p className="text-xs text-[#6B5D57]">No items classified in this quadrant.</p>
              ) : (
                <div className="space-y-2.5">
                  {qItems.map((item) => (
                    <div
                      key={item.productId}
                      className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] text-xs space-y-1"
                    >
                      <div className="flex justify-between font-semibold">
                        <span>{item.name}</span>
                        <span className="font-mono-tabular">
                          Margin {formatINR(item.contributionMarginPaise)} · {item.qtySold} sold (
                          {item.popularityPercent}%)
                        </span>
                      </div>
                      <p className="text-[#6B5D57] dark:text-[#B6A9A2]">{item.recommendation}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
