import { getApiAuthHeaders } from '../lib/apiClient';
import { DailyExpense, Ingredient, UnitOfMeasure, UserRole } from '../types/domain';
import { parseUnitOfMeasure } from '../engines/unitConversionEngine';

export type DocumentExtractionType =
  | 'AUTO'
  | 'BANK_STATEMENT'
  | 'COMPLIANCE_LICENCE'
  | 'SUPPLIER_INVOICE_GRN'
  | 'EXPENSE_BILL'
  | 'FIXED_ASSET_INVOICE';

export interface ExtractedBankTransactionRow {
  date: string;
  utr: string;
  description: string;
  amountInr: number;
  direction: 'CREDIT' | 'DEBIT';
}

export interface ExtractedBankStatement {
  bankName: string;
  accountMasked: string;
  statementPeriod: string;
  openingBalanceInr?: number;
  closingBalanceInr?: number;
  transactions: ExtractedBankTransactionRow[];
}

export interface ExtractedLicence {
  name: string;
  licenceNumber: string;
  authority: string;
  issueDate?: string;
  expiryDate: string;
  renewalFeeInr: number;
  holderGstinOrAddress?: string;
}

export interface ExtractedInvoiceLineItem {
  itemName: string;
  qty: number;
  unit: string;
  rateInr: number;
  lineTotalInr: number;
  expiryDate?: string;
  matchedIngredientId?: string;
  matchedIngredientName?: string;
  normalizedUnit?: UnitOfMeasure;
}

export interface ExtractedSupplierInvoice {
  supplierName: string;
  supplierGstin?: string;
  invoiceNumber: string;
  invoiceDate: string;
  totalAmountInr: number;
  items: ExtractedInvoiceLineItem[];
}

export interface ExtractedExpenseBill {
  category: DailyExpense['category'];
  payee: string;
  description: string;
  billNumber?: string;
  billDate?: string;
  amountInr: number;
}

export interface ExtractedFixedAsset {
  name: string;
  category: string;
  qrLabel?: string;
  purchaseDate: string;
  purchaseCostInr: number;
  usefulLifeYears: number;
  depreciationMethod: 'SLM' | 'WDV';
  warrantyUntil?: string;
}

export interface ExtractedDocumentResult {
  detectedType: Exclude<DocumentExtractionType, 'AUTO'>;
  confidence: number;
  summary: string;
  fileName: string;
  extractedAt: string;
  extractionMode: 'GEMINI_MULTIMODAL' | 'LOCAL_CSV';
  bankStatement?: ExtractedBankStatement;
  licence?: ExtractedLicence;
  supplierInvoice?: ExtractedSupplierInvoice;
  expenseBill?: ExtractedExpenseBill;
  fixedAsset?: ExtractedFixedAsset;
}

const VALID_EXPENSE_CATEGORIES = new Set<DailyExpense['category']>([
  'SALARIES',
  'RENT',
  'ELECTRICITY',
  'WATER',
  'GAS',
  'MARKETING',
  'REPAIRS',
  'HOUSEKEEPING',
  'LICENCES',
  'ADMIN',
]);

export function normalizeExpenseCategory(raw: string): DailyExpense['category'] {
  const upper = (raw || '').trim().toUpperCase();
  if (VALID_EXPENSE_CATEGORIES.has(upper as DailyExpense['category'])) {
    return upper as DailyExpense['category'];
  }
  if (upper.includes('ELEC') || upper.includes('TNEB') || upper.includes('POWER')) return 'ELECTRICITY';
  if (upper.includes('LPG') || upper.includes('GAS') || upper.includes('CYLINDER')) return 'GAS';
  if (upper.includes('RENT') || upper.includes('LEASE')) return 'RENT';
  if (upper.includes('WATER')) return 'WATER';
  if (upper.includes('REPAIR') || upper.includes('MAINT')) return 'REPAIRS';
  if (upper.includes('CLEAN') || upper.includes('HOUSEKEEP')) return 'HOUSEKEEPING';
  if (upper.includes('LICEN') || upper.includes('FSSAI') || upper.includes('FEE')) return 'LICENCES';
  if (upper.includes('SALAR') || upper.includes('WAGE') || upper.includes('STAFF')) return 'SALARIES';
  if (upper.includes('MARKET') || upper.includes('AD')) return 'MARKETING';
  return 'ADMIN';
}

export function normalizeIndianDateToIso(raw: string): string {
  const trimmed = (raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  // Handle DD/MM/YYYY or DD-MM-YYYY
  const dmy = trimmed.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  // Handle DD/MM/YY
  const dmyShort = trimmed.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2})$/);
  if (dmyShort) {
    const [, d, m, y] = dmyShort;
    return `20${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

export async function readDocumentFilePayload(file: File): Promise<{
  fileName: string;
  mimeType: string;
  base64Data?: string;
  textContent?: string;
}> {
  if (file.size > 8.5 * 1024 * 1024) {
    throw new Error('Selected file exceeds 8.5 MB. Compress PDF or capture a clearer image under 8.5 MB.');
  }
  const nameLower = file.name.toLowerCase();
  const mime =
    file.type ||
    (nameLower.endsWith('.pdf')
      ? 'application/pdf'
      : nameLower.endsWith('.csv')
      ? 'text/csv'
      : nameLower.endsWith('.png')
      ? 'image/png'
      : nameLower.endsWith('.webp')
      ? 'image/webp'
      : 'image/jpeg');

  if (mime === 'text/csv' || mime === 'text/plain' || nameLower.endsWith('.csv')) {
    const textContent = await file.text();
    return {
      fileName: file.name,
      mimeType: 'text/csv',
      textContent,
    };
  }

  const base64Data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read file contents.'));
    reader.readAsDataURL(file);
  });

  return {
    fileName: file.name,
    mimeType: mime,
    base64Data,
  };
}

/**
 * Deterministic bank CSV parser for standard Indian bank CSV statement exports
 * (Date, Particulars/Narration, Ref/UTR, Debit, Credit, or signed Amount).
 */
export function parseBankStatementCsvLocally(
  csvText: string,
  fileName = 'statement.csv'
): ExtractedDocumentResult {
  const rawLines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (rawLines.length < 2) {
    throw new Error('CSV statement is empty or missing transaction rows.');
  }

  const splitRow = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  let headerIdx = rawLines.findIndex((l) => {
    const lower = l.toLowerCase();
    return lower.includes('date') && (lower.includes('debit') || lower.includes('credit') || lower.includes('amount') || lower.includes('narration'));
  });
  if (headerIdx < 0) headerIdx = 0;

  const headers = splitRow(rawLines[headerIdx]).map((h) => h.toLowerCase());
  const dateCol = headers.findIndex((h) => h.includes('date'));
  const descCol = headers.findIndex((h) => h.includes('desc') || h.includes('narration') || h.includes('particular') || h.includes('remark'));
  const utrCol = headers.findIndex((h) => h.includes('utr') || h.includes('ref') || h.includes('chq') || h.includes('txn'));
  const debitCol = headers.findIndex((h) => h.includes('debit') || h.includes('withdrawal') || h === 'dr');
  const creditCol = headers.findIndex((h) => h.includes('credit') || h.includes('deposit') || h === 'cr');
  const amtCol = headers.findIndex((h) => h.includes('amount'));
  const dirCol = headers.findIndex((h) => h.includes('type') || h.includes('dr/cr') || h.includes('direction'));

  const cleanNum = (val: string): number => {
    const cleaned = (val || '').replace(/[₹,\s]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? Math.abs(n) : 0;
  };

  const transactions: ExtractedBankTransactionRow[] = [];
  for (let r = headerIdx + 1; r < rawLines.length; r++) {
    const cols = splitRow(rawLines[r]);
    if (cols.length < 2) continue;
    const rawDate = dateCol >= 0 ? cols[dateCol] : cols[0];
    if (!/\d/.test(rawDate)) continue;

    let amountInr = 0;
    let direction: 'CREDIT' | 'DEBIT' = 'CREDIT';

    if (debitCol >= 0 || creditCol >= 0) {
      const dr = debitCol >= 0 ? cleanNum(cols[debitCol] || '') : 0;
      const cr = creditCol >= 0 ? cleanNum(cols[creditCol] || '') : 0;
      if (cr > 0) {
        amountInr = cr;
        direction = 'CREDIT';
      } else if (dr > 0) {
        amountInr = dr;
        direction = 'DEBIT';
      }
    } else if (amtCol >= 0) {
      const rawAmtStr = cols[amtCol] || '';
      const rawSigned = Number(rawAmtStr.replace(/[₹,\s]/g, ''));
      amountInr = Math.abs(Number.isFinite(rawSigned) ? rawSigned : 0);
      const dirHint = dirCol >= 0 ? (cols[dirCol] || '').toUpperCase() : '';
      if (dirHint.includes('DR') || dirHint.includes('DEBIT') || rawSigned < 0) {
        direction = 'DEBIT';
      }
    }

    if (amountInr <= 0) continue;

    const description = descCol >= 0 ? cols[descCol] || 'Bank Transaction' : 'Bank Transaction';
    const utr =
      (utrCol >= 0 ? cols[utrCol] : '') ||
      description.match(/\b(?:UTR|IMPS|UPI|NEFT|RTGS)?[A-Z0-9]{8,22}\b/i)?.[0] ||
      `CSV-${r}`;

    transactions.push({
      date: normalizeIndianDateToIso(rawDate),
      utr: utr.slice(0, 48),
      description: description.slice(0, 140),
      amountInr: Number(amountInr.toFixed(2)),
      direction,
    });
  }

  return {
    detectedType: 'BANK_STATEMENT',
    confidence: transactions.length > 0 ? 96 : 40,
    summary: `Parsed ${transactions.length} transaction row(s) directly from bank CSV export.`,
    fileName,
    extractedAt: new Date().toISOString(),
    extractionMode: 'LOCAL_CSV',
    bankStatement: {
      bankName: 'Imported Bank Statement',
      accountMasked: 'XXXX-CSV',
      statementPeriod:
        transactions.length > 0
          ? `${transactions[transactions.length - 1].date} to ${transactions[0].date}`
          : 'Current',
      transactions,
    },
  };
}

export function matchExtractedItemsToIngredients(
  items: ExtractedInvoiceLineItem[],
  ingredients: Ingredient[]
): ExtractedInvoiceLineItem[] {
  const active = ingredients.filter((i) => i.active !== false);
  const tokenize = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3);

  return items.map((item) => {
    const raw = (item.itemName || '').trim().toLowerCase();
    let best: Ingredient | undefined;
    if (raw) {
      best =
        active.find((ing) => ing.name.toLowerCase() === raw) ||
        active.find((ing) => (ing.aliases || []).some((a) => a.toLowerCase() === raw)) ||
        active.find(
          (ing) =>
            ing.name.toLowerCase().includes(raw) || raw.includes(ing.name.toLowerCase())
        );

      if (!best) {
        const rawTokens = new Set(tokenize(raw));
        let topScore = 0;
        for (const ing of active) {
          const ingTokens = new Set([
            ...tokenize(ing.name),
            ...(ing.aliases || []).flatMap((a) => tokenize(a)),
          ]);
          let overlap = 0;
          rawTokens.forEach((tok) => {
            if (ingTokens.has(tok)) overlap += 1;
          });
          if (overlap > topScore) {
            topScore = overlap;
            best = ing;
          }
        }
      }
    }

    const parsedItemUnit = parseUnitOfMeasure(item.unit);
    const parsedIngredientUnit = parseUnitOfMeasure(best?.purchaseUnit || best?.unit || null);

    return {
      ...item,
      matchedIngredientId: best?.id,
      matchedIngredientName: best?.name,
      normalizedUnit: parsedItemUnit || parsedIngredientUnit || 'kg',
    };
  });
}

export async function extractDocumentViaApi(params: {
  file: File;
  documentType: DocumentExtractionType;
  callerRole: UserRole;
  ingredients?: Ingredient[];
}): Promise<ExtractedDocumentResult> {
  const payload = await readDocumentFilePayload(params.file);

  // If user uploads a CSV bank statement directly, parse deterministically without requiring AI quota
  if (
    payload.mimeType === 'text/csv' &&
    payload.textContent &&
    (params.documentType === 'BANK_STATEMENT' || params.documentType === 'AUTO')
  ) {
    const lower = payload.textContent.toLowerCase();
    if (lower.includes('date') && (lower.includes('debit') || lower.includes('credit') || lower.includes('amount'))) {
      return parseBankStatementCsvLocally(payload.textContent, payload.fileName);
    }
  }

  const resp = await fetch('/api/ai/extract-document', {
    method: 'POST',
    headers: getApiAuthHeaders({
      'Content-Type': 'application/json',
      'x-paanagam-role': params.callerRole,
    }),
    body: JSON.stringify({
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      base64Data: payload.base64Data,
      textContent: payload.textContent,
      documentType: params.documentType,
    }),
  });

  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error || `Document extraction failed (HTTP ${resp.status}).`);
  }

  const normalizedType = (
    ['BANK_STATEMENT', 'COMPLIANCE_LICENCE', 'SUPPLIER_INVOICE_GRN', 'EXPENSE_BILL', 'FIXED_ASSET_INVOICE'].includes(
      data.detectedType
    )
      ? data.detectedType
      : params.documentType === 'AUTO'
      ? 'BANK_STATEMENT'
      : params.documentType
  ) as Exclude<DocumentExtractionType, 'AUTO'>;

  const result: ExtractedDocumentResult = {
    detectedType: normalizedType,
    confidence: Number(data.confidence) || 85,
    summary: String(data.summary || 'Extracted document fields successfully.'),
    fileName: payload.fileName,
    extractedAt: data.extractedAt || new Date().toISOString(),
    extractionMode: 'GEMINI_MULTIMODAL',
  };

  if (data.bankStatement) {
    result.bankStatement = {
      bankName: String(data.bankStatement.bankName || 'Extracted Bank Account'),
      accountMasked: String(data.bankStatement.accountMasked || 'XXXX-0000'),
      statementPeriod: String(data.bankStatement.statementPeriod || ''),
      openingBalanceInr: Number(data.bankStatement.openingBalanceInr) || 0,
      closingBalanceInr: Number(data.bankStatement.closingBalanceInr) || 0,
      transactions: Array.isArray(data.bankStatement.transactions)
        ? data.bankStatement.transactions
            .filter((t: ExtractedBankTransactionRow) => Number(t.amountInr) > 0)
            .map((t: ExtractedBankTransactionRow) => ({
              date: normalizeIndianDateToIso(String(t.date || '')),
              utr: String(t.utr || '').trim() || `REF-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
              description: String(t.description || 'Statement entry').trim(),
              amountInr: Math.abs(Number(t.amountInr) || 0),
              direction: String(t.direction || '').toUpperCase().includes('DEB') ? 'DEBIT' : 'CREDIT',
            }))
        : [],
    };
  }

  if (data.licence) {
    result.licence = {
      name: String(data.licence.name || 'Statutory Licence'),
      licenceNumber: String(data.licence.licenceNumber || ''),
      authority: String(data.licence.authority || 'Government of Tamil Nadu'),
      issueDate: data.licence.issueDate ? normalizeIndianDateToIso(String(data.licence.issueDate)) : undefined,
      expiryDate: normalizeIndianDateToIso(String(data.licence.expiryDate || '')),
      renewalFeeInr: Math.max(0, Number(data.licence.renewalFeeInr) || 0),
      holderGstinOrAddress: data.licence.holderGstinOrAddress ? String(data.licence.holderGstinOrAddress) : undefined,
    };
  }

  if (data.supplierInvoice) {
    const rawItems: ExtractedInvoiceLineItem[] = Array.isArray(data.supplierInvoice.items)
      ? data.supplierInvoice.items.map((it: ExtractedInvoiceLineItem) => ({
          itemName: String(it.itemName || ''),
          qty: Math.max(0, Number(it.qty) || 0),
          unit: String(it.unit || 'kg'),
          rateInr: Math.max(0, Number(it.rateInr) || 0),
          lineTotalInr: Math.max(0, Number(it.lineTotalInr) || 0),
          expiryDate: it.expiryDate ? normalizeIndianDateToIso(String(it.expiryDate)) : undefined,
        }))
      : [];
    result.supplierInvoice = {
      supplierName: String(data.supplierInvoice.supplierName || 'Vendor'),
      supplierGstin: data.supplierInvoice.supplierGstin ? String(data.supplierInvoice.supplierGstin) : undefined,
      invoiceNumber: String(data.supplierInvoice.invoiceNumber || ''),
      invoiceDate: normalizeIndianDateToIso(String(data.supplierInvoice.invoiceDate || '')),
      totalAmountInr: Math.max(0, Number(data.supplierInvoice.totalAmountInr) || 0),
      items: params.ingredients ? matchExtractedItemsToIngredients(rawItems, params.ingredients) : rawItems,
    };
  }

  if (data.expenseBill) {
    result.expenseBill = {
      category: normalizeExpenseCategory(String(data.expenseBill.category || 'ADMIN')),
      payee: String(data.expenseBill.payee || ''),
      description: String(
        data.expenseBill.description ||
          (data.expenseBill.billNumber ? `Bill #${data.expenseBill.billNumber}` : 'Uploaded Utility / Expense Bill')
      ),
      billNumber: data.expenseBill.billNumber ? String(data.expenseBill.billNumber) : undefined,
      billDate: data.expenseBill.billDate ? normalizeIndianDateToIso(String(data.expenseBill.billDate)) : undefined,
      amountInr: Math.max(0, Number(data.expenseBill.amountInr) || 0),
    };
  }

  if (data.fixedAsset) {
    result.fixedAsset = {
      name: String(data.fixedAsset.name || 'Equipment Asset'),
      category: String(data.fixedAsset.category || 'Kitchen Equipment'),
      qrLabel: data.fixedAsset.qrLabel ? String(data.fixedAsset.qrLabel) : undefined,
      purchaseDate: normalizeIndianDateToIso(String(data.fixedAsset.purchaseDate || '')),
      purchaseCostInr: Math.max(0, Number(data.fixedAsset.purchaseCostInr) || 0),
      usefulLifeYears: Math.max(1, Number(data.fixedAsset.usefulLifeYears) || 5),
      depreciationMethod: String(data.fixedAsset.depreciationMethod || '').toUpperCase() === 'WDV' ? 'WDV' : 'SLM',
      warrantyUntil: data.fixedAsset.warrantyUntil
        ? normalizeIndianDateToIso(String(data.fixedAsset.warrantyUntil))
        : undefined,
    };
  }

  return result;
}
