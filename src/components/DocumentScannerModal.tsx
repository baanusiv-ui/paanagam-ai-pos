import React, { useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Landmark,
  Loader2,
  PackagePlus,
  Receipt,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import {
  DocumentExtractionType,
  ExtractedBankTransactionRow,
  ExtractedDocumentResult,
  ExtractedExpenseBill,
  ExtractedFixedAsset,
  ExtractedInvoiceLineItem,
  ExtractedLicence,
  extractDocumentViaApi,
} from '../services/documentExtractionService';
import { SUPPORTED_UNITS } from '../engines/unitConversionEngine';
import { DailyExpense, UnitOfMeasure } from '../types/domain';
import { formatINR } from '../utils/formatters';

interface DocumentScannerButtonProps {
  defaultType: DocumentExtractionType;
  buttonLabel?: string;
  buttonClassName?: string;
  onSuccessNotice?: (msg: string) => void;
}

const DOC_TYPES: {
  id: DocumentExtractionType;
  label: string;
  shortDesc: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'AUTO', label: 'Auto-Detect', shortDesc: 'PDF, Photo or CSV', icon: Sparkles },
  { id: 'BANK_STATEMENT', label: 'Bank Statement', shortDesc: 'PDF / CSV / Scan -> UTRs', icon: Landmark },
  { id: 'COMPLIANCE_LICENCE', label: 'Statutory Licence', shortDesc: 'FSSAI, GSTIN, Fire NOC', icon: ShieldCheck },
  { id: 'SUPPLIER_INVOICE_GRN', label: 'Supplier Tax Bill (GRN)', shortDesc: 'Items -> FIFO Stock', icon: PackagePlus },
  { id: 'EXPENSE_BILL', label: 'Utility / Expense Bill', shortDesc: 'TNEB, LPG, Rent, Repairs', icon: Receipt },
  { id: 'FIXED_ASSET_INVOICE', label: 'Equipment / Asset Bill', shortDesc: 'Machinery & Warranty', icon: Wrench },
];

export const DocumentScannerButton: React.FC<DocumentScannerButtonProps> = ({
  defaultType,
  buttonLabel = 'Scan / Upload PDF',
  buttonClassName,
  onSuccessNotice,
}) => {
  const {
    sessionUser,
    bankAccounts,
    ingredients,
    suppliers,
    addBankAccount,
    addBankTransaction,
    addComplianceLicence,
    addDailyExpense,
    addFixedAsset,
    receiveIngredientBatch,
    recordAudit,
  } = useBusinessOS();

  const [open, setOpen] = useState(false);
  const [selectedType, setSelectedType] = useState<DocumentExtractionType>(defaultType);
  const [isDragging, setIsDragging] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [applyMsg, setApplyMsg] = useState<string | null>(null);
  const [result, setResult] = useState<ExtractedDocumentResult | null>(null);

  // Editable draft states per extracted document type
  const [bankTargetAcctId, setBankTargetAcctId] = useState<string>(bankAccounts[0]?.id || 'CREATE_NEW');
  const [bankNameDraft, setBankNameDraft] = useState('');
  const [bankAcctMaskedDraft, setBankAcctMaskedDraft] = useState('');
  const [bankRows, setBankRows] = useState<(ExtractedBankTransactionRow & { selected: boolean })[]>([]);

  const [licenceDraft, setLicenceDraft] = useState<ExtractedLicence | null>(null);

  const [grnSupplierId, setGrnSupplierId] = useState<string>(suppliers[0]?.id || '');
  const [grnRows, setGrnRows] = useState<(ExtractedInvoiceLineItem & { selected: boolean })[]>([]);

  const [expenseDraft, setExpenseDraft] = useState<ExtractedExpenseBill | null>(null);

  const [assetDraft, setAssetDraft] = useState<ExtractedFixedAsset | null>(null);
  const [assetFunding, setAssetFunding] = useState<'1030' | '1010' | '2200'>('1030');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const activeIngredients = useMemo(
    () => ingredients.filter((i) => i.active !== false),
    [ingredients]
  );

  const openModal = () => {
    setSelectedType(defaultType);
    setErrorMsg(null);
    setApplyMsg(null);
    setResult(null);
    setOpen(true);
  };

  const hydrateDrafts = (res: ExtractedDocumentResult) => {
    setResult(res);
    setApplyMsg(null);
    if (res.bankStatement) {
      setBankNameDraft(res.bankStatement.bankName || 'Business Bank');
      setBankAcctMaskedDraft(res.bankStatement.accountMasked || 'XXXX-0000');
      setBankTargetAcctId(bankAccounts[0]?.id || 'CREATE_NEW');
      setBankRows(res.bankStatement.transactions.map((t) => ({ ...t, selected: true })));
    } else {
      setBankRows([]);
    }
    setLicenceDraft(res.licence ? { ...res.licence } : null);
    if (res.supplierInvoice) {
      const matchedSup = suppliers.find((s) =>
        res.supplierInvoice?.supplierName
          ? s.name.toLowerCase().includes(res.supplierInvoice.supplierName.toLowerCase()) ||
            res.supplierInvoice.supplierName.toLowerCase().includes(s.name.toLowerCase())
          : false
      );
      setGrnSupplierId(matchedSup?.id || suppliers[0]?.id || '');
      setGrnRows(
        res.supplierInvoice.items.map((it) => ({
          ...it,
          selected: Boolean(it.matchedIngredientId) && it.qty > 0,
        }))
      );
    } else {
      setGrnRows([]);
    }
    setExpenseDraft(res.expenseBill ? { ...res.expenseBill } : null);
    setAssetDraft(res.fixedAsset ? { ...res.fixedAsset } : null);
  };

  const handleProcessFile = async (file: File) => {
    setErrorMsg(null);
    setApplyMsg(null);
    setExtracting(true);
    try {
      const res = await extractDocumentViaApi({
        file,
        documentType: selectedType,
        callerRole: sessionUser?.role || 'ADMIN',
        ingredients,
      });
      hydrateDrafts(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not extract data from document.');
    } finally {
      setExtracting(false);
    }
  };

  const handleImportBankStatement = () => {
    const selectedRows = bankRows.filter((r) => r.selected && r.amountInr > 0);
    if (selectedRows.length === 0) {
      setErrorMsg('Select at least one transaction row with a positive amount.');
      return;
    }
    let accountId = bankTargetAcctId;
    if (accountId === 'CREATE_NEW' || !bankAccounts.some((b) => b.id === accountId)) {
      const acctRes = addBankAccount({
        bankName: bankNameDraft.trim() || 'Extracted Bank Account',
        accountMasked: bankAcctMaskedDraft.trim() || 'XXXX-0000',
        openingBalancePaise: Math.round((result?.bankStatement?.openingBalanceInr || 0) * 100),
      });
      if (!acctRes.ok || !acctRes.account) {
        setErrorMsg(acctRes.error || 'Could not create target bank account.');
        return;
      }
      accountId = acctRes.account.id;
    }

    let imported = 0;
    for (const row of selectedRows) {
      const txRes = addBankTransaction({
        bankAccountId: accountId,
        date: row.date,
        utr: row.utr,
        description: row.description,
        amountPaise: Math.round(row.amountInr * 100),
        direction: row.direction,
      });
      if (txRes.ok) imported++;
    }

    const msg = `Imported ${imported} bank statement transaction(s) from ${result?.fileName || 'upload'}.`;
    recordAudit('DOCUMENT_SCAN_BANK_IMPORTED', msg);
    setApplyMsg(msg);
    onSuccessNotice?.(msg);
  };

  const handleImportLicence = () => {
    if (!licenceDraft) return;
    const res = addComplianceLicence({
      name: licenceDraft.name,
      licenceNumber: licenceDraft.licenceNumber,
      authority: licenceDraft.authority,
      expiryDate: licenceDraft.expiryDate,
      renewalFeePaise: Math.round((Number(licenceDraft.renewalFeeInr) || 0) * 100),
    });
    if (!res.ok) {
      setErrorMsg(res.error || 'Could not register extracted licence.');
      return;
    }
    const msg = `Registered ${licenceDraft.name} (${licenceDraft.licenceNumber}) in Statutory Compliance Register.`;
    setApplyMsg(msg);
    onSuccessNotice?.(msg);
  };

  const handleImportGrnLines = () => {
    const selected = grnRows.filter((r) => r.selected);
    if (selected.length === 0) {
      setErrorMsg('Select and map at least one invoice item to receive into FIFO stock.');
      return;
    }
    let receivedCount = 0;
    const errors: string[] = [];
    for (const item of selected) {
      if (!item.matchedIngredientId) {
        errors.push(`"${item.itemName}" has no Ingredient Master match.`);
        continue;
      }
      const qtyNum = Number(item.qty) || 0;
      const totalPaise = Math.round((Number(item.lineTotalInr) || Number(item.rateInr) * qtyNum) * 100);
      const unitCostPaise = qtyNum > 0 ? Math.max(1, Math.round(totalPaise / qtyNum)) : 0;
      const res = receiveIngredientBatch({
        ingredientId: item.matchedIngredientId,
        supplierId: grnSupplierId || suppliers[0]?.id || 'sup_default',
        qty: qtyNum,
        unit: item.normalizedUnit || 'kg',
        unitCostPaise,
        invoiceTotalPaise: totalPaise,
        expiryDate: item.expiryDate || undefined,
        customBatchCode: result?.supplierInvoice?.invoiceNumber
          ? `${result.supplierInvoice.invoiceNumber}-${receivedCount + 1}`
          : undefined,
      });
      if (res.ok) receivedCount++;
      else errors.push(`${item.itemName}: ${res.error}`);
    }

    if (errors.length > 0) {
      setErrorMsg(errors.join(' | '));
    }
    if (receivedCount > 0) {
      const msg = `Received ${receivedCount} GRN stock batch(es) from invoice ${
        result?.supplierInvoice?.invoiceNumber || result?.fileName
      }.`;
      recordAudit('DOCUMENT_SCAN_GRN_IMPORTED', msg);
      setApplyMsg(msg);
      onSuccessNotice?.(msg);
    }
  };

  const handleImportExpense = () => {
    if (!expenseDraft || !expenseDraft.payee.trim() || expenseDraft.amountInr <= 0) {
      setErrorMsg('Payee and positive INR amount are required to post expense.');
      return;
    }
    addDailyExpense({
      category: expenseDraft.category,
      payee: expenseDraft.payee.trim(),
      description: expenseDraft.description.trim() || 'Scanned Utility / Expense Bill',
      amountPaise: Math.round(expenseDraft.amountInr * 100),
    });
    const msg = `Posted ${expenseDraft.category} expense (${formatINR(Math.round(expenseDraft.amountInr * 100))}) to General Ledger.`;
    recordAudit('DOCUMENT_SCAN_EXPENSE_POSTED', msg);
    setApplyMsg(msg);
    onSuccessNotice?.(msg);
  };

  const handleImportFixedAsset = () => {
    if (!assetDraft || !assetDraft.name.trim() || assetDraft.purchaseCostInr <= 0) {
      setErrorMsg('Asset name and positive purchase cost are required.');
      return;
    }
    const res = addFixedAsset({
      name: assetDraft.name.trim(),
      qrLabel: assetDraft.qrLabel,
      category: assetDraft.category || 'Kitchen Equipment',
      purchaseDate: assetDraft.purchaseDate,
      purchaseCostPaise: Math.round(assetDraft.purchaseCostInr * 100),
      usefulLifeYears: Number(assetDraft.usefulLifeYears) || 5,
      depreciationMethod: assetDraft.depreciationMethod,
      warrantyUntil: assetDraft.warrantyUntil || assetDraft.purchaseDate,
      fundingAccountCode: assetFunding,
    });
    if (!res.ok) {
      setErrorMsg(res.error || 'Could not register fixed asset.');
      return;
    }
    const msg = `Registered fixed asset "${assetDraft.name}" (${formatINR(Math.round(assetDraft.purchaseCostInr * 100))}) & posted GL voucher.`;
    setApplyMsg(msg);
    onSuccessNotice?.(msg);
  };

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className={
          buttonClassName ||
          'px-3 py-1.5 rounded-lg border border-[#6B1D2F]/40 bg-[#FAF6F0] dark:bg-[#261E1D] text-[#6B1D2F] dark:text-[#EAB344] text-xs font-semibold flex items-center gap-1.5 hover:border-[#6B1D2F]'
        }
      >
        <ScanLine className="w-3.5 h-3.5" />
        {buttonLabel}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
          <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] shadow-2xl p-5 sm:p-6 space-y-5 text-xs">
            <div className="flex items-start justify-between gap-4 border-b border-[#E6DDD0] dark:border-[#2E2422] pb-3">
              <div>
                <h2 className="text-base sm:text-lg font-bold flex items-center gap-2">
                  <ScanLine className="w-5 h-5 text-[#6B1D2F] dark:text-[#EAB344]" />
                  AI Scan &amp; PDF Data Extractor
                </h2>
                <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                  Upload PDFs, camera scans, photos, or bank CSVs &mdash; extract structured ERP records with review before saving
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close document extractor"
                className="p-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Document Type Selector */}
            <div className="space-y-2">
              <p className="font-semibold text-[#6B5D57] dark:text-[#B6A9A2] uppercase tracking-wider text-[11px]">
                Supported Document Types (Select Target or Auto-Detect)
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {DOC_TYPES.map((dt) => {
                  const Icon = dt.icon;
                  const active = selectedType === dt.id;
                  return (
                    <button
                      key={dt.id}
                      type="button"
                      onClick={() => setSelectedType(dt.id)}
                      className={`p-2.5 rounded-xl border text-left transition space-y-1 ${
                        active
                          ? 'border-[#6B1D2F] bg-[#6B1D2F]/10 dark:bg-[#EAB344]/15 dark:border-[#EAB344]'
                          : 'border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D]'
                      }`}
                    >
                      <Icon className="w-4 h-4 text-[#6B1D2F] dark:text-[#EAB344]" />
                      <p className="font-semibold text-[11px] leading-tight">{dt.label}</p>
                      <p className="text-[10px] text-[#6B5D57] dark:text-[#B6A9A2] leading-tight">
                        {dt.shortDesc}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Upload Dropzone & Camera Capture */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleProcessFile(f);
              }}
              className={`p-6 rounded-xl border-2 border-dashed text-center space-y-3 transition ${
                isDragging
                  ? 'border-[#6B1D2F] bg-[#6B1D2F]/5'
                  : 'border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp,text/csv,.csv,.pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) handleProcessFile(f);
                }}
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) handleProcessFile(f);
                }}
              />

              {extracting ? (
                <div className="py-4 flex flex-col items-center gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-[#6B1D2F]" />
                  <p className="font-semibold">Extracting structured data via Gemini AI OCR...</p>
                  <p className="text-[#6B5D57]">Converting dates, amounts, UTRs, line items &amp; GST details</p>
                </div>
              ) : (
                <>
                  <div className="flex justify-center gap-2 text-[#6B5D57]">
                    <FileText className="w-5 h-5" />
                    <FileSpreadsheet className="w-5 h-5" />
                    <Camera className="w-5 h-5" />
                  </div>
                  <p className="font-semibold text-sm">
                    Drop PDF, Statement CSV, or Photo Scan here
                  </p>
                  <p className="text-[#6B5D57] dark:text-[#B6A9A2]">
                    Works with Bank Statements, FSSAI/GST/Shops Act Licences, Vendor GST Bills, TNEB/LPG Receipts &amp; Equipment Invoices (max 8.5 MB)
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white font-semibold flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" /> Upload PDF / Image / CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white font-semibold flex items-center gap-1.5"
                    >
                      <Camera className="w-3.5 h-3.5" /> Capture Camera Scan
                    </button>
                  </div>
                </>
              )}
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 font-medium">
                {errorMsg}
              </div>
            )}

            {applyMsg && (
              <div className="p-3 rounded-xl bg-[#1E4D3B]/10 border border-[#1E4D3B]/30 text-[#1E4D3B] dark:text-[#6EE7B7] font-medium flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{applyMsg}</span>
              </div>
            )}

            {/* Extraction Review & One-Click ERP Application */}
            {result && (
              <div className="p-4 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DDD0] dark:border-[#2E2422] pb-2">
                  <div>
                    <span className="px-2 py-0.5 rounded bg-[#6B1D2F] text-white font-mono text-[10px] font-semibold mr-2">
                      {result.detectedType}
                    </span>
                    <span className="font-semibold">{result.fileName}</span>
                  </div>
                  <span className="font-mono text-[11px] text-[#6B5D57]">
                    {result.extractionMode === 'LOCAL_CSV' ? 'Deterministic CSV' : 'Gemini Vision/PDF'} · {result.confidence}% confidence
                  </span>
                </div>
                <p className="text-[#6B5D57] dark:text-[#B6A9A2]">{result.summary}</p>

                {/* 1. BANK STATEMENT REVIEW */}
                {result.detectedType === 'BANK_STATEMENT' && result.bankStatement && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Target Bank Account</label>
                        <select
                          value={bankTargetAcctId}
                          onChange={(e) => setBankTargetAcctId(e.target.value)}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                        >
                          {bankAccounts.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.bankName} ({b.accountMasked})
                            </option>
                          ))}
                          <option value="CREATE_NEW">+ Auto-Create Account ({bankNameDraft})</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Detected Bank Name</label>
                        <input
                          value={bankNameDraft}
                          onChange={(e) => setBankNameDraft(e.target.value)}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Account Masked No.</label>
                        <input
                          value={bankAcctMaskedDraft}
                          onChange={(e) => setBankAcctMaskedDraft(e.target.value)}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 font-mono-tabular"
                        />
                      </div>
                    </div>

                    <div className="max-h-64 overflow-y-auto rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716]">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                            <th className="p-2">Use</th>
                            <th className="p-2">Date</th>
                            <th className="p-2">UTR / Ref</th>
                            <th className="p-2">Description</th>
                            <th className="p-2">Dir</th>
                            <th className="p-2 text-right">Amount (₹)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                          {bankRows.map((row, idx) => (
                            <tr key={idx}>
                              <td className="p-2">
                                <input
                                  type="checkbox"
                                  checked={row.selected}
                                  onChange={(e) =>
                                    setBankRows((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, selected: e.target.checked } : r))
                                    )
                                  }
                                />
                              </td>
                              <td className="p-2">
                                <input
                                  type="date"
                                  value={row.date}
                                  onChange={(e) =>
                                    setBankRows((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, date: e.target.value } : r))
                                    )
                                  }
                                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-transparent px-1.5 py-1 font-mono-tabular"
                                />
                              </td>
                              <td className="p-2">
                                <input
                                  value={row.utr}
                                  onChange={(e) =>
                                    setBankRows((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, utr: e.target.value } : r))
                                    )
                                  }
                                  className="w-28 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-transparent px-1.5 py-1 font-mono-tabular"
                                />
                              </td>
                              <td className="p-2">
                                <input
                                  value={row.description}
                                  onChange={(e) =>
                                    setBankRows((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r))
                                    )
                                  }
                                  className="w-full min-w-[140px] rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-transparent px-1.5 py-1"
                                />
                              </td>
                              <td className="p-2">
                                <select
                                  value={row.direction}
                                  onChange={(e) =>
                                    setBankRows((prev) =>
                                      prev.map((r, i) =>
                                        i === idx ? { ...r, direction: e.target.value as 'CREDIT' | 'DEBIT' } : r
                                      )
                                    )
                                  }
                                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-transparent px-1.5 py-1"
                                >
                                  <option value="CREDIT">CREDIT</option>
                                  <option value="DEBIT">DEBIT</option>
                                </select>
                              </td>
                              <td className="p-2 text-right">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={row.amountInr}
                                  onChange={(e) =>
                                    setBankRows((prev) =>
                                      prev.map((r, i) =>
                                        i === idx ? { ...r, amountInr: Number(e.target.value) || 0 } : r
                                      )
                                    )
                                  }
                                  className="w-24 text-right rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-transparent px-1.5 py-1 font-mono-tabular"
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <button
                      type="button"
                      onClick={handleImportBankStatement}
                      className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white font-semibold"
                    >
                      Import {bankRows.filter((r) => r.selected).length} Selected Transaction(s) to Reconciliation
                    </button>
                  </div>
                )}

                {/* 2. COMPLIANCE LICENCE REVIEW */}
                {result.detectedType === 'COMPLIANCE_LICENCE' && licenceDraft && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Licence Name</label>
                        <input
                          value={licenceDraft.name}
                          onChange={(e) => setLicenceDraft({ ...licenceDraft, name: e.target.value })}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Licence / Registration Number</label>
                        <input
                          value={licenceDraft.licenceNumber}
                          onChange={(e) => setLicenceDraft({ ...licenceDraft, licenceNumber: e.target.value })}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Authority</label>
                        <input
                          value={licenceDraft.authority}
                          onChange={(e) => setLicenceDraft({ ...licenceDraft, authority: e.target.value })}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Expiry Date</label>
                        <input
                          type="date"
                          value={licenceDraft.expiryDate}
                          onChange={(e) => setLicenceDraft({ ...licenceDraft, expiryDate: e.target.value })}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Renewal Fee (INR)</label>
                        <input
                          type="number"
                          min="0"
                          value={licenceDraft.renewalFeeInr}
                          onChange={(e) =>
                            setLicenceDraft({ ...licenceDraft, renewalFeeInr: Number(e.target.value) || 0 })
                          }
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 font-mono-tabular"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleImportLicence}
                      className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white font-semibold"
                    >
                      Register Licence in Compliance Tracker
                    </button>
                  </div>
                )}

                {/* 3. SUPPLIER INVOICE / GRN REVIEW */}
                {result.detectedType === 'SUPPLIER_INVOICE_GRN' && result.supplierInvoice && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">
                          Vendor (Detected: {result.supplierInvoice.supplierName})
                        </label>
                        <select
                          value={grnSupplierId}
                          onChange={(e) => setGrnSupplierId(e.target.value)}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                        >
                          {suppliers.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="p-2 rounded-lg bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
                        <p className="text-[11px] text-[#6B5D57]">Invoice No &amp; Date</p>
                        <p className="font-mono-tabular font-semibold">
                          {result.supplierInvoice.invoiceNumber || 'N/A'} · {result.supplierInvoice.invoiceDate}
                        </p>
                      </div>
                      <div className="p-2 rounded-lg bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
                        <p className="text-[11px] text-[#6B5D57]">Extracted Invoice Total</p>
                        <p className="font-mono-tabular font-semibold">
                          ₹{result.supplierInvoice.totalAmountInr.toFixed(2)}
                        </p>
                      </div>
                    </div>

                    <div className="max-h-64 overflow-y-auto rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716]">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                            <th className="p-2">Use</th>
                            <th className="p-2">Invoice Item</th>
                            <th className="p-2">Map to Ingredient Master</th>
                            <th className="p-2">Qty</th>
                            <th className="p-2">Unit</th>
                            <th className="p-2 text-right">Line Total (₹)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                          {grnRows.map((item, idx) => (
                            <tr key={idx}>
                              <td className="p-2">
                                <input
                                  type="checkbox"
                                  checked={item.selected}
                                  onChange={(e) =>
                                    setGrnRows((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, selected: e.target.checked } : r))
                                    )
                                  }
                                />
                              </td>
                              <td className="p-2 font-medium">{item.itemName}</td>
                              <td className="p-2">
                                <select
                                  value={item.matchedIngredientId || ''}
                                  onChange={(e) =>
                                    setGrnRows((prev) =>
                                      prev.map((r, i) =>
                                        i === idx
                                          ? {
                                              ...r,
                                              matchedIngredientId: e.target.value,
                                              selected: Boolean(e.target.value),
                                            }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-44 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-transparent px-1.5 py-1"
                                >
                                  <option value="">-- Skip / Select SKU --</option>
                                  {activeIngredients.map((ing) => (
                                    <option key={ing.id} value={ing.id}>
                                      {ing.name}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="p-2">
                                <input
                                  type="number"
                                  min="0.001"
                                  step="any"
                                  value={item.qty}
                                  onChange={(e) =>
                                    setGrnRows((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, qty: Number(e.target.value) || 0 } : r))
                                    )
                                  }
                                  className="w-16 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-transparent px-1.5 py-1 font-mono-tabular"
                                />
                              </td>
                              <td className="p-2">
                                <select
                                  value={item.normalizedUnit || 'kg'}
                                  onChange={(e) =>
                                    setGrnRows((prev) =>
                                      prev.map((r, i) =>
                                        i === idx ? { ...r, normalizedUnit: e.target.value as UnitOfMeasure } : r
                                      )
                                    )
                                  }
                                  className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-transparent px-1.5 py-1"
                                >
                                  {SUPPORTED_UNITS.map((u) => (
                                    <option key={u.code} value={u.code}>
                                      {u.code}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="p-2 text-right">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={item.lineTotalInr}
                                  onChange={(e) =>
                                    setGrnRows((prev) =>
                                      prev.map((r, i) =>
                                        i === idx ? { ...r, lineTotalInr: Number(e.target.value) || 0 } : r
                                      )
                                    )
                                  }
                                  className="w-20 text-right rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-transparent px-1.5 py-1 font-mono-tabular"
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <button
                      type="button"
                      onClick={handleImportGrnLines}
                      className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white font-semibold"
                    >
                      Receive {grnRows.filter((r) => r.selected).length} Mapped GRN Batch(es) to FIFO Stock
                    </button>
                  </div>
                )}

                {/* 4. EXPENSE BILL REVIEW */}
                {result.detectedType === 'EXPENSE_BILL' && expenseDraft && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Category</label>
                        <select
                          value={expenseDraft.category}
                          onChange={(e) =>
                            setExpenseDraft({
                              ...expenseDraft,
                              category: e.target.value as DailyExpense['category'],
                            })
                          }
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                        >
                          <option value="ELECTRICITY">Electricity</option>
                          <option value="GAS">Commercial LPG</option>
                          <option value="RENT">Rent</option>
                          <option value="WATER">Water</option>
                          <option value="REPAIRS">Repairs &amp; Maintenance</option>
                          <option value="HOUSEKEEPING">Housekeeping</option>
                          <option value="LICENCES">Licences &amp; Fees</option>
                          <option value="MARKETING">Marketing</option>
                          <option value="SALARIES">Salaries</option>
                          <option value="ADMIN">Admin</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Payee</label>
                        <input
                          value={expenseDraft.payee}
                          onChange={(e) => setExpenseDraft({ ...expenseDraft, payee: e.target.value })}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Description / Bill No.</label>
                        <input
                          value={expenseDraft.description}
                          onChange={(e) => setExpenseDraft({ ...expenseDraft, description: e.target.value })}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Amount (INR)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={expenseDraft.amountInr}
                          onChange={(e) =>
                            setExpenseDraft({ ...expenseDraft, amountInr: Number(e.target.value) || 0 })
                          }
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 font-mono-tabular"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleImportExpense}
                      className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white font-semibold"
                    >
                      Post Expense &amp; GL Journal
                    </button>
                  </div>
                )}

                {/* 5. FIXED ASSET INVOICE REVIEW */}
                {result.detectedType === 'FIXED_ASSET_INVOICE' && assetDraft && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Asset / Equipment Name</label>
                        <input
                          value={assetDraft.name}
                          onChange={(e) => setAssetDraft({ ...assetDraft, name: e.target.value })}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Category</label>
                        <input
                          value={assetDraft.category}
                          onChange={(e) => setAssetDraft({ ...assetDraft, category: e.target.value })}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Purchase Cost (INR)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={assetDraft.purchaseCostInr}
                          onChange={(e) =>
                            setAssetDraft({ ...assetDraft, purchaseCostInr: Number(e.target.value) || 0 })
                          }
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5D57] mb-1">Purchase Date &amp; Funding</label>
                        <div className="flex gap-1.5">
                          <input
                            type="date"
                            value={assetDraft.purchaseDate}
                            onChange={(e) => setAssetDraft({ ...assetDraft, purchaseDate: e.target.value })}
                            className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1.5 font-mono-tabular"
                          />
                          <select
                            value={assetFunding}
                            onChange={(e) => setAssetFunding(e.target.value as '1030' | '1010' | '2200')}
                            className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1.5"
                          >
                            <option value="1030">Bank</option>
                            <option value="1010">Cash</option>
                            <option value="2200">Credit</option>
                          </select>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleImportFixedAsset}
                      className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white font-semibold"
                    >
                      Register Fixed Asset &amp; Post Voucher
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
