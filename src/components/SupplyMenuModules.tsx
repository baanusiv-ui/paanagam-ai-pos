import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChefHat,
  ClipboardCheck,
  Copy,
  History,
  Layers,
  PackagePlus,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { BarChart, Bar, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import {
  calculateMultiLevelRecipeCosting,
  computeInventoryPlanningMetrics,
  computeTheoreticalVsActualVariance,
} from '../engines/bomEngine';
import { computeMenuEngineeringMatrix } from '../engines/menuEngineeringEngine';
import { SUPPORTED_UNITS, normalizeUnit } from '../engines/unitConversionEngine';
import {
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
  { value: 'PRIMARY', label: 'Primary Ingredient' },
  { value: 'SECONDARY', label: 'Secondary Ingredient' },
  { value: 'RAW_MATERIAL', label: 'Raw Material' },
  { value: 'SEMI_FINISHED', label: 'Semi-Finished Ingredient' },
  { value: 'FINISHED_PRODUCT', label: 'Finished Product' },
  { value: 'OPTIONAL', label: 'Optional Ingredient' },
  { value: 'CONSUMABLE', label: 'Consumable' },
  { value: 'PACKAGING', label: 'Packaging Material' },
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

export const InventoryModule: React.FC = () => {
  const {
    sessionUser,
    ingredients,
    costSnapshots,
    batches,
    stockMovements,
    physicalCounts,
    suppliers,
    selectedBranchId,
    receiveIngredientBatch,
    saveIngredient,
    recordPhysicalStockCount,
  } = useBusinessOS();

  const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
  const canFinancial = sessionUser ? canViewFinancialSecrets(sessionUser.role) : false;
  const canEditStock = sessionUser ? canManageWastageAndStock(sessionUser.role) : false;

  const [tab, setTab] = useState<'master' | 'batches' | 'audit' | 'ledger'>('master');
  const [classFilter, setClassFilter] = useState<'ALL' | IngredientClassification>('ALL');
  const [search, setSearch] = useState('');

  // GRN Form State
  const [ingId, setIngId] = useState(ingredients[0]?.id || '');
  const [supId, setSupId] = useState(suppliers[0]?.id || '');
  const [grnQty, setGrnQty] = useState('5');
  const [grnUnit, setGrnUnit] = useState<UnitOfMeasure>('kg');
  const [unitCostPaise, setUnitCostPaise] = useState('18000');
  const [expiryDate, setExpiryDate] = useState('2027-06-30');
  const [grnMsg, setGrnMsg] = useState('');

  // Ingredient Master Modal State
  const [editingIng, setEditingIng] = useState<Ingredient | null>(null);
  const [ingMsg, setIngMsg] = useState('');

  // Physical Audit State
  const [auditIngId, setAuditIngId] = useState(ingredients[0]?.id || '');
  const [countedQty, setCountedQty] = useState('');
  const [auditFeedback, setAuditFeedback] = useState('');

  const stockByIngredient = useMemo(() => {
    const map = new Map<string, number>();
    batches
      .filter((b) => b.branchId === branchId && b.remainingQty > 0)
      .forEach((b) => map.set(b.ingredientId, (map.get(b.ingredientId) ?? 0) + b.remainingQty));
    return map;
  }, [batches, branchId]);

  const filteredIngredients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ingredients.filter((i) => {
      const clsMatch =
        classFilter === 'ALL' || (i.defaultClassification || 'RAW_MATERIAL') === classFilter;
      const qMatch =
        !q ||
        i.name.toLowerCase().includes(q) ||
        i.tamilName.toLowerCase().includes(q) ||
        (i.code || '').toLowerCase().includes(q);
      return clsMatch && qMatch;
    });
  }, [ingredients, classFilter, search]);

  const handleGrn = (e: React.FormEvent) => {
    e.preventDefault();
    setGrnMsg('');
    const q = Number(grnQty) || 0;
    const cost = Number(unitCostPaise) || 0;
    if (q <= 0 || cost <= 0) {
      setGrnMsg('Enter positive quantity and cost.');
      return;
    }
    const res = receiveIngredientBatch({
      ingredientId: ingId,
      supplierId: supId,
      qty: q,
      unit: grnUnit,
      unitCostPaise: cost,
      expiryDate,
    });
    if (!res.ok) {
      setGrnMsg(res.error || 'Could not receive GRN.');
      return;
    }
    setGrnMsg(`Received ${q} ${grnUnit} into FIFO stock with automatic base conversion.`);
  };

  const openNewIngredient = () => {
    setIngMsg('');
    setEditingIng({
      id: `ing_${Date.now()}`,
      code: `ING-${(ingredients.length + 1).toString().padStart(3, '0')}`,
      name: '',
      tamilName: '',
      unit: 'g',
      defaultClassification: 'RAW_MATERIAL',
      supplierId: suppliers[0]?.id || 'sup_1',
      purchasePricePaise: 10000,
      purchaseUnit: 'kg',
      storageUnit: 'g',
      consumptionUnit: 'g',
      purchaseToStorageFactor: 1000,
      storageToConsumptionFactor: 1,
      storageLocation: 'Dry Pantry',
      expiryDate: '2027-06-30',
      minStock: 1000,
      reorderLevel: 1500,
      safetyStock: 500,
      category: 'General',
      perishable: false,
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Ingredient Master & FIFO/FEFO Inventory</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            8 ingredient classifications · Multi-unit conversion guard · Stocked semi-finished batches · Atomic audit ledger
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
          {(
            [
              { id: 'master', label: 'Ingredient Master' },
              { id: 'batches', label: 'FIFO / Semi-Finished Batches' },
              { id: 'audit', label: 'Physical Audit' },
              { id: 'ledger', label: 'Stock Movements' },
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

      {tab === 'master' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code, ingredient or Tamil name..."
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3 py-2 text-xs min-w-[220px]"
              />
              <select
                value={classFilter}
                onChange={(e) =>
                  setClassFilter(e.target.value as 'ALL' | IngredientClassification)
                }
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-2 text-xs"
              >
                <option value="ALL">All 8 Classifications</option>
                {CLASSIFICATIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            {canEditStock && (
              <button
                onClick={openNewIngredient}
                className="px-3.5 py-2 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Add Ingredient
              </button>
            )}
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                  <th className="py-2">Code</th>
                  <th className="py-2">Ingredient · தமிழ்</th>
                  <th className="py-2">Classification</th>
                  <th className="py-2">Units (Buy / Store / Use)</th>
                  <th className="py-2 text-right">Stock</th>
                  <th className="py-2 text-right">Min / Reorder</th>
                  {canFinancial && <th className="py-2 text-right">Purchase Price</th>}
                  <th className="py-2">Location & Expiry</th>
                  {canEditStock && <th className="py-2 text-right">Edit</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {filteredIngredients.map((i) => {
                  const stock = stockByIngredient.get(i.id) ?? 0;
                  const storageU = normalizeUnit(i.storageUnit || i.unit);
                  const purchaseU = normalizeUnit(i.purchaseUnit || storageU);
                  const consU = normalizeUnit(i.consumptionUnit || storageU);
                  const low = stock <= i.reorderLevel;
                  return (
                    <tr key={i.id}>
                      <td className="py-2.5 font-mono-tabular font-semibold">{i.code || i.id}</td>
                      <td className="py-2.5">
                        <div className="font-semibold">{i.name}</div>
                        <div className="text-[#6B5D57]">{i.tamilName}</div>
                      </td>
                      <td className="py-2.5 font-mono-tabular">
                        {(i.defaultClassification || 'RAW_MATERIAL').replace('_', ' ')}
                      </td>
                      <td className="py-2.5 font-mono-tabular text-[#6B5D57]">
                        {purchaseU} · {storageU} · {consU}
                        {i.purchaseToStorageFactor && i.purchaseToStorageFactor !== 1
                          ? ` (1 ${purchaseU}=${i.purchaseToStorageFactor} ${storageU})`
                          : ''}
                      </td>
                      <td className="py-2.5 text-right font-mono-tabular font-semibold">
                        <span className={low ? 'text-red-600 dark:text-red-400' : ''}>
                          {stock.toLocaleString('en-IN')} {storageU}
                        </span>
                      </td>
                      <td className="py-2.5 text-right font-mono-tabular text-[#6B5D57]">
                        {i.minStock ?? i.reorderLevel} / {i.reorderLevel}
                      </td>
                      {canFinancial && (
                        <td className="py-2.5 text-right font-mono-tabular">
                          {i.purchasePricePaise
                            ? `${formatINR(i.purchasePricePaise)} / ${purchaseU}`
                            : 'Produced'}
                        </td>
                      )}
                      <td className="py-2.5 text-[#6B5D57]">
                        <div>{i.storageLocation || 'Main Store'}</div>
                        <div className="font-mono-tabular">{i.expiryDate || '—'}</div>
                      </td>
                      {canEditStock && (
                        <td className="py-2.5 text-right">
                          <button
                            onClick={() => {
                              setIngMsg('');
                              setEditingIng(i);
                            }}
                            className="underline text-[#6B1D2F] dark:text-[#EAB344]"
                          >
                            Edit
                          </button>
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

      {tab === 'batches' && (
        <div className="space-y-5">
          {canEditStock && (
            <form
              onSubmit={handleGrn}
              className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-1 sm:grid-cols-7 gap-3 items-end"
            >
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#6B5D57] mb-1">Ingredient (GRN)</label>
                <select
                  value={ingId}
                  onChange={(e) => setIngId(e.target.value)}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs"
                >
                  {ingredients.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} (base: {normalizeUnit(i.storageUnit || i.unit)})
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
                  step="any"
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
                  value={unitCostPaise}
                  onChange={(e) => setUnitCostPaise(e.target.value)}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs font-mono-tabular"
                />
              </div>
              <button
                type="submit"
                className="py-2 px-3 rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold flex items-center justify-center gap-1"
              >
                <PackagePlus className="w-3.5 h-3.5" /> Receive
              </button>
              {grnMsg && (
                <div className="sm:col-span-7 text-xs text-[#6B1D2F] dark:text-[#EAB344]">
                  {grnMsg}
                </div>
              )}
            </form>
          )}

          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57]">
                  <th className="py-2">Batch Code</th>
                  <th className="py-2">Source</th>
                  <th className="py-2">Ingredient</th>
                  <th className="py-2 text-right">Remaining / Initial</th>
                  {canFinancial && <th className="py-2 text-right">Unit Cost</th>}
                  {canFinancial && <th className="py-2 text-right">Batch Value</th>}
                  <th className="py-2">Expiry (FEFO)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                {batches.map((b) => {
                  const ing = ingredients.find((i) => i.id === b.ingredientId);
                  const val = Math.round(b.remainingQty * b.unitCostPaise);
                  const isLow = ing ? b.remainingQty <= ing.reorderLevel : false;
                  return (
                    <tr key={b.id}>
                      <td className="py-2.5 font-mono-tabular text-xs font-semibold">
                        {b.batchCode}
                      </td>
                      <td className="py-2.5 text-xs text-[#6B5D57]">
                        {b.sourceType === 'PRODUCTION' ? 'Semi-Finished Prod' : 'Supplier GRN'}
                      </td>
                      <td className="py-2.5 text-xs">
                        {ing?.name} <span className="text-[#6B5D57]">· {ing?.tamilName}</span>
                      </td>
                      <td className="py-2.5 text-right font-mono-tabular text-xs">
                        {b.remainingQty.toLocaleString('en-IN')} /{' '}
                        {b.initialQty.toLocaleString('en-IN')} {normalizeUnit(ing?.storageUnit || ing?.unit)}
                        {isLow && (
                          <span className="ml-2 text-amber-700 dark:text-amber-400 font-semibold">
                            Low
                          </span>
                        )}
                      </td>
                      {canFinancial && (
                        <td className="py-2.5 text-right font-mono-tabular text-xs">
                          {formatINR(b.unitCostPaise)}
                        </td>
                      )}
                      {canFinancial && (
                        <td className="py-2.5 text-right font-mono-tabular font-semibold text-xs">
                          {formatINR(val)}
                        </td>
                      )}
                      <td className="py-2.5 font-mono-tabular text-xs">{b.expiryDate || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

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
                  {ingredients.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} (System: {stockByIngredient.get(i.id) ?? 0}{' '}
                      {normalizeUnit(i.storageUnit || i.unit)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#6B5D57] mb-1">Physical Count (Base Unit)</label>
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
              {stockMovements.slice(0, 40).map((m) => {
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

      {/* Ingredient Create/Edit Modal */}
      {editingIng && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveIngredient}
            className="max-w-2xl w-full rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-6 space-y-4 my-8"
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
                <label className="block text-[#6B5D57] mb-1">Ingredient Name</label>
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
                <label className="block text-[#6B5D57] mb-1">Storage & Recipe Unit</label>
                <select
                  value={editingIng.storageUnit || 'g'}
                  onChange={(e) =>
                    setEditingIng({
                      ...editingIng,
                      storageUnit: e.target.value as UnitOfMeasure,
                      consumptionUnit: e.target.value as UnitOfMeasure,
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
                <label className="block text-[#6B5D57] mb-1">1 Buy Unit = X Storage</label>
                <input
                  type="number"
                  value={editingIng.purchaseToStorageFactor || 1000}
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
                <label className="block text-[#6B5D57] mb-1">Purchase Price (Paise)</label>
                <input
                  type="number"
                  value={editingIng.purchasePricePaise || 0}
                  onChange={(e) =>
                    setEditingIng({
                      ...editingIng,
                      purchasePricePaise: Number(e.target.value) || 0,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Density g/ml (Optional)</label>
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
                <label className="block text-[#6B5D57] mb-1">Storage Location</label>
                <input
                  value={editingIng.storageLocation || ''}
                  onChange={(e) =>
                    setEditingIng({ ...editingIng, storageLocation: e.target.value })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Min Stock / Reorder</label>
                <input
                  type="number"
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
                <label className="block text-[#6B5D57] mb-1">Expiry Date</label>
                <input
                  type="date"
                  value={editingIng.expiryDate || ''}
                  onChange={(e) => setEditingIng({ ...editingIng, expiryDate: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                />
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

export const RecipesProductionModule: React.FC = () => {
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
  >('bom');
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
          <h1 className="text-xl font-bold">Multi-Level BOM, Recipes & Kitchen Production</h1>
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
          ).map((t) => (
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
                  {(['DINE_IN', 'TAKEAWAY', 'DELIVERY'] as OrderType[]).map((o) => (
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
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#6B5D57]">
                      Itemized Recipe Costing & Target Pricing ({previewOrderType} · {previewSize})
                    </h3>
                    <span className="font-mono-tabular text-xs font-bold text-[#6B1D2F] dark:text-[#EAB344]">
                      Food Cost {activeCosting.foodCostPercent}% (Target{' '}
                      {activeCosting.targetFoodCostPercent}%)
                    </span>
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
                          {primaryPlan ? Math.max(8, Math.round(primaryPlan.dailyRequirementBase / 10)) : 12}
                        </td>
                        <td className="py-2 text-right font-mono-tabular">
                          {primaryPlan ? `${primaryPlan.daysOfStockCover} days` : 'Adequate'}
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
