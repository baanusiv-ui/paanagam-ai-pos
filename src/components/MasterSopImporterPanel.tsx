import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  FileSpreadsheet,
  Layers,
  PackageCheck,
  RefreshCw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { getApiAuthHeaders } from '../lib/apiClient';
import {
  MASTER_SOP_ASSET_PATH,
  MasterSopApplyOptions,
  MasterSopApplyResult,
  ParsedMasterSopSheet,
  parseMasterSopCsv,
  SopSheetAiAnalysisReport,
} from '../services/masterSopSheetImporter';

type ReportTab = 'segregation' | 'rates' | 'pricing' | 'conflicts';

export const MasterSopImporterPanel: React.FC<{
  defaultExpanded?: boolean;
}> = (props) => import.meta.env.PROD && import.meta.env.VITE_POS_SHARED_REHEARSAL !== 'true'
  ? <CatalogueRecoveryPanel />
  : <LegacySopImporterPanel {...props} />;

const CatalogueRecoveryPanel: React.FC = () => {
  const { sessionUser, selectedBranchId } = useBusinessOS();
  if (!sessionUser?.isFirebaseUser || sessionUser.role !== 'OWNER' ||
      sessionUser.branchId !== 'branch_valayapatty' || selectedBranchId !== 'branch_valayapatty') return null;
  return <CatalogueRecoveryForm key={sessionUser.uid} />;
};

type StoredRecoveryRow = {
  id:string; name:string; pricePaise:number; available:boolean; recipeId:string;
  recipeVersion:number; approved:boolean; ingredientLineCount:number;
};

const CatalogueRecoveryForm: React.FC = () => {
  const [file, setFile] = useState<File>();
  const [previewedBatch, setPreviewedBatch] = useState('');
  const [canImport, setCanImport] = useState(false);
  const [approvalEnabled,setApprovalEnabled] = useState(false);
  const [reviewReference,setReviewReference] = useState('');
  const [reviewConfirmed,setReviewConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [rows,setRows] = useState<StoredRecoveryRow[] | null>(null);
  const [readError,setReadError] = useState('');
  const [refresh,setRefresh] = useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setReadError('');
    setRows(null);
    const load=async()=>{
      try {
        const response=await fetch('/api/pos/catalogue/recovery',{
          headers:getApiAuthHeaders(),cache:'no-store',signal:controller.signal,
        });
        const result=await response.json();
        if(!response.ok||!Array.isArray(result.rows))throw Error(result.error||'Stored catalogue evidence unavailable.');
        if(!controller.signal.aborted)setRows(result.rows);
      } catch(cause) {
        if(!controller.signal.aborted)setReadError(cause instanceof Error?cause.message:'Stored catalogue evidence unavailable.');
      }
    };
    void load();
    return()=>controller.abort();
  },[refresh]);

  const submit = async (action: 'preview' | 'import' | 'approve') => {
    if (pending || !file) return;
    setPending(true);
    setError('');
    setMessage('');
    if (action === 'preview') {
      setPreviewedBatch('');
      setCanImport(false);
      setApprovalEnabled(false);
      setReviewConfirmed(false);
    }
    try {
      if (file.size > 1_000_000) throw Error('Choose a recovery JSON file smaller than 1 MB.');
      const body = action === 'preview' ? await file.text() : action === 'approve' ?
        JSON.stringify({...JSON.parse(previewedBatch),confirmBomReview:reviewConfirmed,reviewReference:reviewReference.trim()}) : previewedBatch;
      const response = await fetch('/api/pos/catalogue/recovery-' + action, {
        method: 'POST',
        headers: getApiAuthHeaders({'Content-Type':'application/json'}),
        body,
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || 'Catalogue recovery is unavailable.');
      if (action === 'preview') {
        if (result.fullBomVerified !== true || result.recipeCount !== 5) throw Error('Provide five complete product and BOM records.');
        setPreviewedBatch(body);
        setCanImport(result.importEnabled === true && !result.alreadyImported);
        setApprovalEnabled(result.approvalEnabled === true);
        setMessage(result.alreadyImported ? 'This exact batch is already stored.' :
          result.importEnabled ? 'Five inactive products and their BOMs passed validation.' :
          'Five products and their BOMs passed validation. Import is disabled.');
      } else {
        setCanImport(false);
        if(action==='approve'){
          if(result.bomApproved!==true)throw Error('BOM approval acknowledgement unavailable.');
          setReviewConfirmed(false);
          setApprovalEnabled(false);
        }
        setMessage(action==='approve'?'Five BOMs approved; products remain inactive.':'Five inactive products and their BOMs are stored.');
        setRefresh(current=>current+1);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Catalogue recovery is unavailable.');
    } finally {
      setPending(false);
    }
  };

  const buttonClass = 'px-3 py-2 rounded-lg border border-[#6B1D2F]/30 text-sm font-semibold disabled:opacity-50';
  return (
    <section className="rounded-xl bg-white dark:bg-[#1D1716] border border-[#6B1D2F]/30 p-4 space-y-3">
      <h3 className="font-semibold">Valayapatty catalogue recovery</h3>
      {readError && <p role="alert">{readError} <button type="button" className="underline" onClick={()=>setRefresh(current=>current+1)}>Retry read</button></p>}
      {!readError && !rows && <p role="status">Reading the stored catalogue…</p>}
      {rows?.length === 0 && <p>No recovery products are stored.</p>}
      {!!rows?.length && <ul className="list-disc pl-5 text-sm space-y-1">
        {rows.map(row=><li key={row.id} className="break-words">
          <strong>{row.name}</strong> · ₹{(row.pricePaise/100).toFixed(2)} · {row.available?'Available':'Inactive'} · {row.id}
          <span className="block">Recipe {row.recipeId} v{row.recipeVersion} · {row.ingredientLineCount} ingredient lines · {row.approved?'Approved':'Draft'}</span>
        </li>)}
      </ul>}
      <label className="block text-sm">
        Recovery JSON with five inactive products and full BOMs
        <input className="block max-w-full mt-1" type="file" accept=".json,application/json" disabled={pending}
          onChange={event => {
            setFile(event.target.files?.[0]);
            setPreviewedBatch('');
            setCanImport(false);
            setApprovalEnabled(false);
            setReviewConfirmed(false);
            setReviewReference('');
            setMessage('');
            setError('');
          }} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} disabled={!file || pending} onClick={() => void submit('preview')}>Validate batch</button>
        <button type="button" className={buttonClass} disabled={!previewedBatch || !canImport || pending} onClick={() => void submit('import')}>Import inactive batch</button>
      </div>
      {approvalEnabled && previewedBatch && rows?.length===5 && rows.every(row=>!row.available&&!row.approved) && <div className="border-t pt-3 space-y-2 text-sm">
        <p>Separate BOM review only. Products stay inactive and no stock is created.</p>
        <label className="block">Reviewed SOP and cost reference
          <input className="block w-full border rounded px-2 py-1" maxLength={100} value={reviewReference} disabled={pending} onChange={e=>setReviewReference(e.target.value)} />
        </label>
        <label className="flex gap-2 items-start"><input type="checkbox" checked={reviewConfirmed} disabled={pending} onChange={e=>setReviewConfirmed(e.target.checked)} />I reviewed all five complete BOMs, measured yields, ingredient quantities and costs against the referenced source.</label>
        <button type="button" className={buttonClass} disabled={pending||!reviewConfirmed||!reviewReference.trim()} onClick={()=>void submit('approve')}>Approve stored BOMs only</button>
      </div>}
      {pending && <p role="status">Checking catalogue and BOM data…</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
};

const LegacySopImporterPanel: React.FC<{ defaultExpanded?: boolean }> = ({ defaultExpanded = false }) => {
  const {
    analyzeMasterSopSheet,
    applyMasterSopSheetImport,
    setActiveModule,
    products,
    ingredients,
    recipes,
    batches,
  } = useBusinessOS();

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [loadingStep, setLoadingStep] = useState<'idle' | 'fetching' | 'analyzing' | 'applying'>('idle');
  const [sourceLabel, setSourceLabel] = useState<string>('Attached Master SOP Sheet (Paanagam Sop)');
  const [parsedSheet, setParsedSheet] = useState<ParsedMasterSopSheet | null>(null);
  const [aiReport, setAiReport] = useState<SopSheetAiAnalysisReport | null>(null);
  const [reportTab, setReportTab] = useState<ReportTab>('segregation');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [applyResult, setApplyResult] = useState<MasterSopApplyResult | null>(null);

  const [options, setOptions] = useState<MasterSopApplyOptions>({
    segregateCombinedIngredients: true,
    applyAiRateFixes: false,
    applyAiMenuPricing: false,
    preserveExistingMenuPrices: true,
    initializeOpeningStockForZeroStock: false,
    includeDraftsAndReviewRecipes: false,
    includeDraftsInMenu: false,
    targetFoodCostPercent: 35,
  });

  const runCsvAnalysis = async (csvText: string, label: string) => {
    setErrorMsg('');
    setApplyResult(null);
    setParsedSheet(null);
    setAiReport(null);
    setSourceLabel(label);
    setLoadingStep('analyzing');
    try {
      const quickParsed = parseMasterSopCsv(csvText);
      setParsedSheet(quickParsed);
      setExpanded(true);
      const { parsed, aiReport: report } = await analyzeMasterSopSheet(csvText);
      setParsedSheet(parsed);
      setAiReport(report);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to parse or analyze Master SOP CSV.');
    } finally {
      setLoadingStep('idle');
    }
  };

  const handleFetchAttachedSheet = async () => {
    setErrorMsg('');
    setLoadingStep('fetching');
    try {
      const res = await fetch(MASTER_SOP_ASSET_PATH);
      if (!res.ok) {
        throw new Error(`Unable to fetch Master SOP sheet (HTTP ${res.status}).`);
      }
      const text = await res.text();
      await runCsvAnalysis(text, 'Paanagam_Sop_8ab05781 (Attached Sheet)');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load attached Master SOP sheet.');
      setLoadingStep('idle');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if(file.size>5*1024*1024){setErrorMsg('CSV exceeds 5 MB. Split into smaller reviewed files.');return;}
    const reader = new FileReader();
    reader.onload = async () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (!text.trim()) {
        setErrorMsg('Uploaded CSV file is empty.');
        return;
      }
      await runCsvAnalysis(text, file.name);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleApplyUpdates = () => {
    if (!parsedSheet) return;
    setLoadingStep('applying');
    setErrorMsg('');
    try {
      const res = applyMasterSopSheetImport({
        parsed: parsedSheet,
        aiReport,
        options,
      });
      setApplyResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to apply Master SOP updates.');
    } finally {
      setLoadingStep('idle');
    }
  };

  const activeRecipeCount = parsedSheet
    ? parsedSheet.recipeRows.filter((r) => r.status === 'Active' && !r.excludeFromMenu).length
    : 0;
  const semiFinishedCount = parsedSheet
    ? parsedSheet.recipeRows.filter((r) => r.targetType === 'SEMI_FINISHED').length
    : 0;
  const draftCount = parsedSheet
    ? parsedSheet.recipeRows.filter((r) => r.status !== 'Active' && !r.excludeFromMenu).length
    : 0;

  return (
    <div className="rounded-xl bg-white dark:bg-[#1D1716] border border-[#6B1D2F]/30 dark:border-[#EAB344]/30 shadow-sm overflow-hidden">
      {/* Header Bar */}
      <div className="p-4 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 bg-gradient-to-r from-[#6B1D2F]/5 via-transparent to-[#EAB344]/10">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[#6B1D2F] dark:text-[#EAB344]" />
            <h3 className="text-sm font-bold text-[#2B1F1B] dark:text-[#FAF6F0]">
              Master SOP Sheet Fetcher, AI Analyzer & Auto-Updater
            </h3>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
              {products.length} Menu · {recipes.length} Recipes · {ingredients.length} Ingredients · {batches.length} Batches
            </span>
          </div>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Parses SOP CSV rows, deduplicates & segregates combined ingredients, builds multi-level sub-BOMs, runs Gemini AI costing/pricing audit, and updates Menu, Recipes, Ingredient Master & Inventory FIFO stock.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleFetchAttachedSheet}
            disabled={loadingStep !== 'idle'}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6B1D2F] hover:bg-[#521523] text-white text-xs font-semibold shadow-sm transition disabled:opacity-50"
          >
            {loadingStep === 'fetching' || loadingStep === 'analyzing' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>
              {loadingStep === 'fetching'
                ? 'Fetching SOP Sheet...'
                : loadingStep === 'analyzing'
                ? 'Running AI Analysis...'
                : 'Fetch & Analyze Master SOP Sheet'}
            </span>
          </button>

          <label className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] text-xs font-medium cursor-pointer hover:border-[#6B1D2F]">
            <Upload className="w-3.5 h-3.5" />
            <span>Upload CSV</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="p-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-[#6B5D57] hover:text-[#6B1D2F]"
            title={expanded ? 'Collapse Panel' : 'Expand Panel'}
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="mx-4 mb-3 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {applyResult && (
        <div className="mx-4 mb-4 p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-900 dark:text-emerald-200 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Master SOP Updates Applied & Persisted Across Modules</span>
            </div>
            <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-emerald-600/15">
              Source: {sourceLabel}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
            <div className="p-2 rounded-lg bg-white/70 dark:bg-[#1D1716]/70">
              <div className="text-[#6B5D57]">Ingredients</div>
              <div className="font-bold font-mono-tabular">
                +{applyResult.summary.ingredientsCreated} new / {applyResult.summary.ingredientsUpdated} upd
              </div>
            </div>
            <div className="p-2 rounded-lg bg-white/70 dark:bg-[#1D1716]/70">
              <div className="text-[#6B5D57]">Segregated</div>
              <div className="font-bold font-mono-tabular">
                {applyResult.summary.ingredientsSegregated} combined split
              </div>
            </div>
            <div className="p-2 rounded-lg bg-white/70 dark:bg-[#1D1716]/70">
              <div className="text-[#6B5D57]">Semi-Finished BOMs</div>
              <div className="font-bold font-mono-tabular">
                {applyResult.summary.semiFinishedCreatedOrUpdated} base recipes
              </div>
            </div>
            <div className="p-2 rounded-lg bg-white/70 dark:bg-[#1D1716]/70">
              <div className="text-[#6B5D57]">Recipes & BOMs</div>
              <div className="font-bold font-mono-tabular">
                +{applyResult.summary.recipesCreated} new / {applyResult.summary.recipesUpdated} upd
              </div>
            </div>
            <div className="p-2 rounded-lg bg-white/70 dark:bg-[#1D1716]/70">
              <div className="text-[#6B5D57]">Menu Products</div>
              <div className="font-bold font-mono-tabular">
                +{applyResult.summary.menuProductsCreated} new / {applyResult.summary.menuProductsUpdated} upd
              </div>
            </div>
            <div className="p-2 rounded-lg bg-white/70 dark:bg-[#1D1716]/70">
              <div className="text-[#6B5D57]">FIFO Stock Batches</div>
              <div className="font-bold font-mono-tabular">
                +{applyResult.summary.openingBatchesCreated} initialized
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveModule('menu_engineering')}
              className="px-2.5 py-1 rounded bg-white dark:bg-[#1D1716] border border-emerald-600/30 font-semibold hover:bg-emerald-600/10"
            >
              Inspect Menu & Pricing
            </button>
            <button
              type="button"
              onClick={() => setActiveModule('inventory')}
              className="px-2.5 py-1 rounded bg-white dark:bg-[#1D1716] border border-emerald-600/30 font-semibold hover:bg-emerald-600/10"
            >
              Inspect Ingredient Master & Stock
            </button>
            <button
              type="button"
              onClick={() => setActiveModule('pos_billing')}
              className="px-2.5 py-1 rounded bg-white dark:bg-[#1D1716] border border-emerald-600/30 font-semibold hover:bg-emerald-600/10"
            >
              Open POS Menu
            </button>
          </div>
        </div>
      )}

      {expanded && parsedSheet && (
        <div className="p-4 pt-2 border-t border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
          {/* Parsed Sheet Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
              <div className="text-[#6B5D57] text-[11px]">CSV Rows Parsed</div>
              <div className="text-lg font-bold font-mono-tabular mt-0.5">{parsedSheet.totalRows}</div>
              <div className="text-[11px] text-[#6B5D57]">
                {parsedSheet.referenceRows.length} Reference docs excluded
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
              <div className="text-[#6B5D57] text-[11px]">Ingredient Master</div>
              <div className="text-lg font-bold font-mono-tabular mt-0.5">
                {parsedSheet.deduplicatedIngredients.length}
              </div>
              <div className="text-[11px] text-[#6B5D57]">
                From {parsedSheet.ingredientMasterRows.length} ING rows (typos merged)
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
              <div className="text-[#6B5D57] text-[11px]">Combined Segregations</div>
              <div className="text-lg font-bold font-mono-tabular mt-0.5 text-amber-700 dark:text-amber-400">
                {parsedSheet.combinedIngredientsDetected.length}
              </div>
              <div className="text-[11px] text-[#6B5D57]">
                {parsedSheet.rateAnomalyEntries.length} rate anomalies flagged
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
              <div className="text-[#6B5D57] text-[11px]">Semi-Finished Sub-BOMs</div>
              <div className="text-lg font-bold font-mono-tabular mt-0.5 text-[#1E4D3B] dark:text-emerald-400">
                {semiFinishedCount}
              </div>
              <div className="text-[11px] text-[#6B5D57]">Bases, Doughs, Chutneys & Syrups</div>
            </div>
            <div className="p-3 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
              <div className="text-[#6B5D57] text-[11px]">Sellable Menu Recipes</div>
              <div className="text-lg font-bold font-mono-tabular mt-0.5 text-[#6B1D2F] dark:text-[#EAB344]">
                {activeRecipeCount}
              </div>
              <div className="text-[11px] text-[#6B5D57]">
                +{draftCount} Draft / Trial recipes
              </div>
            </div>
          </div>

          {/* AI Analysis Audit Panel */}
          {aiReport && (
            <div className="p-4 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#6B1D2F] dark:text-[#EAB344]" />
                  <h4 className="text-xs font-bold uppercase tracking-wide">
                    AI Culinary & Costing Audit
                  </h4>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded font-semibold ${
                      aiReport.mode === 'GEMINI'
                        ? 'bg-[#6B1D2F] text-white'
                        : 'bg-[#1E4D3B] text-white'
                    }`}
                  >
                    {aiReport.mode === 'GEMINI' ? 'Gemini 4 AI' : 'Deterministic Rules Engine'}
                  </span>
                </div>
                <span className="text-[11px] font-mono text-[#6B5D57]">
                  Generated {new Date(aiReport.generatedAt).toLocaleTimeString()}
                </span>
              </div>

              <p className="text-xs leading-relaxed text-[#2B1F1B] dark:text-[#FAF6F0]">
                {aiReport.executiveSummary}
              </p>

              {/* Report Sub-tabs */}
              <div className="flex flex-wrap gap-1.5 border-b border-[#E6DDD0] dark:border-[#2E2422] pb-2">
                {(
                  [
                    { id: 'segregation', label: `Segregation & Units (${aiReport.segregationActions.length})` },
                    { id: 'rates', label: `Rate Anomalies (${aiReport.rateAnomalies.length})` },
                    { id: 'pricing', label: `Smart Menu Pricing (${aiReport.menuPricingSuggestions.length})` },
                    { id: 'conflicts', label: `Duplicates & Par Stock (${aiReport.duplicateOrConflictRecipes.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setReportTab(t.id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition ${
                      reportTab === t.id
                        ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                        : 'text-[#6B5D57] hover:text-[#2B1F1B]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {reportTab === 'segregation' && (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1 text-xs">
                  {aiReport.segregationActions.map((s, idx) => (
                    <div
                      key={`${s.ingCode}_${idx}`}
                      className="p-2.5 rounded-lg bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-semibold">
                          <span className="font-mono text-[#6B1D2F] dark:text-[#EAB344] mr-1.5">{s.ingCode}</span>
                          {s.rawName} &rarr;{' '}
                          <span className="text-emerald-700 dark:text-emerald-400">
                            {s.suggestedCanonicalNames.join(' + ')}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#6B5D57] mt-0.5">
                          {s.splitRatioNote} · {s.reason}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 shrink-0 self-start sm:self-center">
                        {s.action}
                      </span>
                    </div>
                  ))}
                  {aiReport.unitNormalizationAudit.length > 0 && (
                    <div className="p-2.5 rounded-lg bg-white/60 dark:bg-[#1D1716]/60 border border-[#E6DDD0] dark:border-[#2E2422] space-y-1">
                      <div className="font-semibold text-[11px] text-[#6B5D57]">Unit & Typo Normalization Log</div>
                      {aiReport.unitNormalizationAudit.map((note, i) => (
                        <div key={i} className="text-[11px]">
                          • {note}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {reportTab === 'rates' && (
                <div className="overflow-x-auto max-h-60 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                        <th className="py-1.5">Code</th>
                        <th className="py-1.5">Ingredient</th>
                        <th className="py-1.5">Sheet Rates</th>
                        <th className="py-1.5 text-right">AI Fix</th>
                        <th className="py-1.5 pl-3">Audit Rationale</th>
                      </tr>
                    </thead>
                    <tbody>
                      {aiReport.rateAnomalies.map((r, i) => (
                        <tr key={`${r.ingCode}_${i}`} className="border-b border-[#E6DDD0]/60 dark:border-[#2E2422]/60">
                          <td className="py-1.5 font-mono">{r.ingCode}</td>
                          <td className="py-1.5 font-semibold">{r.ingredientName}</td>
                          <td className="py-1.5 font-mono text-amber-700 dark:text-amber-400">{r.rawRates}</td>
                          <td className="py-1.5 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                            ₹{r.recommendedRateInr}/{r.recommendedUnit}
                          </td>
                          <td className="py-1.5 pl-3 text-[11px] text-[#6B5D57]">{r.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {reportTab === 'pricing' && (
                <div className="overflow-x-auto max-h-60 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                        <th className="py-1.5">SOP ID</th>
                        <th className="py-1.5">Menu Item</th>
                        <th className="py-1.5 text-right">Suggested Price</th>
                        <th className="py-1.5 text-right">Est. Food Cost %</th>
                        <th className="py-1.5 pl-3">Pricing Basis</th>
                      </tr>
                    </thead>
                    <tbody>
                      {aiReport.menuPricingSuggestions.map((p) => (
                        <tr key={p.sopId} className="border-b border-[#E6DDD0]/60 dark:border-[#2E2422]/60">
                          <td className="py-1.5 font-mono">{p.sopId}</td>
                          <td className="py-1.5 font-semibold">{p.itemName}</td>
                          <td className="py-1.5 text-right font-mono font-bold">₹{p.suggestedPriceInr}</td>
                          <td className="py-1.5 text-right font-mono">{p.estimatedFoodCostPct}%</td>
                          <td className="py-1.5 pl-3 text-[11px] text-[#6B5D57]">{p.rationale}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {reportTab === 'conflicts' && (
                <div className="space-y-2.5 max-h-60 overflow-y-auto text-xs">
                  {aiReport.duplicateOrConflictRecipes.map((d, i) => (
                    <div
                      key={`${d.primarySopId}_${i}`}
                      className="p-2.5 rounded-lg bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]"
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold">
                        <span>
                          Primary: <span className="font-mono text-[#6B1D2F] dark:text-[#EAB344]">{d.primarySopId}</span> · Duplicates: {d.duplicateSopIds.join(', ')}
                        </span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#FAF6F0] dark:bg-[#261E1D]">
                          {d.resolution}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#6B5D57] mt-0.5">{d.note}</p>
                    </div>
                  ))}
                  {aiReport.inventoryParRecommendations.map((par, i) => (
                    <div
                      key={i}
                      className="p-2.5 rounded-lg bg-emerald-500/5 border border-emerald-500/20"
                    >
                      <div className="font-semibold text-emerald-800 dark:text-emerald-300">{par.category}</div>
                      <div className="text-[11px] text-[#6B5D57] mt-0.5">{par.suggestion}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Rules & Application Controls */}
          <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
            <div className="text-xs font-bold flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#6B1D2F] dark:text-[#EAB344]" />
              <span>Data Logic & Update Controls Before Applying</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              <label className="flex items-start gap-2 cursor-pointer p-2 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                <input
                  type="checkbox"
                  checked={options.segregateCombinedIngredients !== false}
                  onChange={(e) =>
                    setOptions((o) => ({ ...o, segregateCombinedIngredients: e.target.checked }))
                  }
                  className="mt-0.5 rounded border-[#E6DDD0]"
                />
                <span>
                  <strong className="block">Segregate Combined Ingredients</strong>
                  <span className="text-[11px] text-[#6B5D57]">
                    Splits &ldquo;CAPSICUM &amp; CABBAGE&rdquo; into 50% Capsicum + 50% Cabbage &amp; merges typos.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer p-2 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                <input
                  type="checkbox"
                  checked={options.applyAiRateFixes !== false}
                  onChange={(e) => setOptions((o) => ({ ...o, applyAiRateFixes: e.target.checked }))}
                  className="mt-0.5 rounded border-[#E6DDD0]"
                />
                <span>
                  <strong className="block">Apply AI Supplier Rate Fixes</strong>
                  <span className="text-[11px] text-[#6B5D57]">
                    Normalizes anomalous rates (Decoction, Egg, Coffee Powder, Lemon) on unverified SKUs.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer p-2 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                <input
                  type="checkbox"
                  checked={options.applyAiMenuPricing !== false}
                  onChange={(e) => setOptions((o) => ({ ...o, applyAiMenuPricing: e.target.checked }))}
                  className="mt-0.5 rounded border-[#E6DDD0]"
                />
                <span>
                  <strong className="block">Smart Food-Cost Menu Pricing</strong>
                  <span className="text-[11px] text-[#6B5D57]">
                    Uses explicit ₹ prices (Jam Bun ₹25, etc.) or computes 35% FC + 5% GST rounded to ₹5.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer p-2 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                <input
                  type="checkbox"
                  checked={options.preserveExistingMenuPrices !== false}
                  onChange={(e) =>
                    setOptions((o) => ({ ...o, preserveExistingMenuPrices: e.target.checked }))
                  }
                  className="mt-0.5 rounded border-[#E6DDD0]"
                />
                <span>
                  <strong className="block">Preserve Existing POS Prices</strong>
                  <span className="text-[11px] text-[#6B5D57]">
                    Keeps your current active POS price when already configured unless sheet specifies ₹.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer p-2 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                <input
                  type="checkbox"
                  checked={Boolean(options.initializeOpeningStockForZeroStock)}
                  onChange={(e) =>
                    setOptions((o) => ({ ...o, initializeOpeningStockForZeroStock: e.target.checked }))
                  }
                  className="mt-0.5 rounded border-[#E6DDD0]"
                />
                <span>
                  <strong className="block">Initialize FIFO Opening Stock</strong>
                  <span className="text-[11px] text-[#6B5D57]">
                    Creates opening FIFO/Production batches for 0-stock ingredients in Valayapatty.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer p-2 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                <input
                  type="checkbox"
                  checked={Boolean(options.includeDraftsInMenu)}
                  onChange={(e) =>
                    setOptions((o) => ({ ...o, includeDraftsInMenu: e.target.checked }))
                  }
                  className="mt-0.5 rounded border-[#E6DDD0]"
                />
                <span>
                  <strong className="block">Publish Draft / Review Items to Menu</strong>
                  <span className="text-[11px] text-[#6B5D57]">
                    By default Drafts import into Recipes/BOM only; check to also publish to POS Menu.
                  </span>
                </span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-[11px] text-[#6B5D57] flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5" />
                <span>
                  Excludes {parsedSheet.referenceRows.length} Reference docs (OTH-*, RM-*, SRC-*, FLD-*, DSI-*). Auto-persists to local workspace.
                </span>
              </div>
              <button
                type="button"
                onClick={handleApplyUpdates}
                disabled={loadingStep !== 'idle'}
                className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#1E4D3B] hover:bg-[#173c2e] text-white text-xs font-bold shadow-sm transition disabled:opacity-50"
              >
                <PackageCheck className="w-4 h-4" />
                <span>
                  {loadingStep === 'applying'
                    ? 'Applying Updates...'
                    : 'Apply Updates to Menu, Recipes, Ingredients & Inventory'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
