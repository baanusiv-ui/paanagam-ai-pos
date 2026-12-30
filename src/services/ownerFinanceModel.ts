// Owner Investments & Expenses ledger model. Pure functions shared by the browser and the isolated runtime.
// Amounts are integer paise. Reversed entries are never deleted: they are cancelled by an audited REVERSAL row.

export const ENTRY_TYPES = ['OWNER_CAPITAL', 'ADDITIONAL_CAPITAL', 'EQUIPMENT', 'PRE_OPENING', 'DAILY', 'PETTY_CASH'] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];
export const PAYMENT_METHODS = ['CASH', 'UPI', 'BANK'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
// Reuses the existing DailyExpense category vocabulary (src/types/domain.ts) plus raw materials and other.
export const EXPENSE_CATEGORIES = [
  'RAW_MATERIALS', 'SALARIES', 'RENT', 'ELECTRICITY', 'WATER', 'GAS', 'MARKETING', 'DELIVERY_COMMISSION',
  'GATEWAY_CHARGES', 'REPAIRS', 'HOUSEKEEPING', 'LICENCES', 'TRANSPORT', 'ADMIN', 'OTHER',
  'LABOUR_CHARGES', 'INTERIOR_WORK', 'CIVIL_WORK', 'ELECTRICAL_WORK', 'PLUMBING', 'CARPENTRY',
  'PAINTING', 'FURNITURE_AND_FIXTURES', 'EQUIPMENT_AND_MACHINERY', 'SIGNBOARD_AND_BRANDING',
  'TRANSPORTATION', 'INSTALLATION_CHARGES', 'PRE_OPERATIVE_EXPENSES', 'MAINTENANCE', 'MISCELLANEOUS',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const CAPEX_CATEGORIES = new Set<string>([
  'EQUIPMENT', 'FURNITURE_AND_FIXTURES', 'EQUIPMENT_AND_MACHINERY',
]);

export function isCapitalExpenditure(entryType: EntryType, category: string): boolean {
  return entryType === 'EQUIPMENT' || CAPEX_CATEGORIES.has(category);
}

export interface CustomExpenseHead {
  code: string;
  label: string;
  capex: boolean;
  active: boolean;
}
export const TYPE_LABELS: Record<EntryType, string> = {
  OWNER_CAPITAL: 'Owner capital investment',
  ADDITIONAL_CAPITAL: 'Additional capital',
  EQUIPMENT: 'Equipment purchase',
  PRE_OPENING: 'Pre-opening expense',
  DAILY: 'Daily expense',
  PETTY_CASH: 'Petty cash expense',
};
export const MAX_PAISE = 1_000_000_000; // ₹1 crore per entry
export const MAX_ATTACHMENT_BYTES = 1_500_000;
export const MIN_DATE = '2020-01-01';
export const ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;

export type Direction = 'IN' | 'OUT';
export const directionOf = (t: EntryType): Direction => (t === 'OWNER_CAPITAL' || t === 'ADDITIONAL_CAPITAL' ? 'IN' : 'OUT');
export const isInvestment = (t: EntryType) => directionOf(t) === 'IN';
export const categoryNeedsChoice = (t: EntryType) => t === 'PRE_OPENING' || t === 'DAILY' || t === 'PETTY_CASH';

export interface FinanceRow {
  id: string;
  seq: number;
  kind: 'ENTRY' | 'REVERSAL';
  entryType: EntryType;
  category: string;
  direction: Direction;
  amountPaise: number;
  paymentMethod: PaymentMethod;
  occurredOn: string;
  payee: string;
  supplierPhone: string;
  supplierGstin: string;
  invoiceRef: string;
  description: string;
  drawerShiftId?: string | null;
  reversesId: string | null;
  reason: string;
  attachmentName: string;
  createdBy: string;
  createdAt: string;
}
export interface AuditRow { id: string; at: string; actor: string; action: string; entryId: string | null; detail: Record<string, unknown> }
export interface AttachmentInput { name: string; mime: string; base64: string }
export interface EntryInput {
  idempotencyKey: string; entryType: EntryType; category: string; amountPaise: number; paymentMethod: PaymentMethod;
  occurredOn: string; payee: string; supplierPhone: string; supplierGstin: string; invoiceRef: string; description: string;
  confirmDuplicate: boolean; attachment?: AttachmentInput;
}

export const istToday = (now: number = Date.now()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && uuid.test(v);
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max + 1) : '');
const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

function sniff(bytes: Uint8Array, mime: string): boolean {
  const at = (i: number, ...v: number[]) => v.every((b, k) => bytes[i + k] === b);
  if (mime === 'application/pdf') return at(0, 0x25, 0x50, 0x44, 0x46);
  if (mime === 'image/png') return at(0, 0x89, 0x50, 0x4e, 0x47);
  if (mime === 'image/jpeg') return at(0, 0xff, 0xd8, 0xff);
  if (mime === 'image/webp') return at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50);
  return false;
}
export function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class FinanceInputError extends Error {
  constructor(public code: string) { super(code); }
}
const bad = (code: string): never => { throw new FinanceInputError(code); };

/** Validates and normalises an entry. Throws FinanceInputError with a short, safe code. */
export function parseEntryInput(raw: any, today: string = istToday()): EntryInput {
  if (!raw || typeof raw !== 'object') return bad('INVALID_INPUT');
  const entryType = raw.entryType as EntryType;
  if (!ENTRY_TYPES.includes(entryType)) return bad('INVALID_TYPE');
  if (!isUuid(raw.idempotencyKey)) return bad('INVALID_KEY');
  const amountPaise = raw.amountPaise;
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 1 || amountPaise > MAX_PAISE) return bad('INVALID_AMOUNT');
  const paymentMethod = raw.paymentMethod as PaymentMethod;
  if (!PAYMENT_METHODS.includes(paymentMethod)) return bad('INVALID_METHOD');
  if (entryType === 'PETTY_CASH' && paymentMethod !== 'CASH') return bad('PETTY_CASH_MUST_BE_CASH');
  const occurredOn = clean(raw.occurredOn, 10);
  if (!validDate(occurredOn) || occurredOn > today || occurredOn < MIN_DATE) return bad('INVALID_DATE');
  const category = categoryNeedsChoice(entryType) ? clean(raw.category, 40) : entryType === 'EQUIPMENT' ? 'EQUIPMENT' : entryType;
  if (categoryNeedsChoice(entryType) && !EXPENSE_CATEGORIES.includes(category as ExpenseCategory)) return bad('INVALID_CATEGORY');
  const payee = clean(raw.payee, 120);
  const description = clean(raw.description, 300);
  const supplierPhone = clean(raw.supplierPhone, 15);
  const supplierGstin = clean(raw.supplierGstin, 15).toUpperCase();
  const invoiceRef = clean(raw.invoiceRef, 64);
  if (payee.length > 120 || description.length > 300 || supplierPhone.length > 15 || supplierGstin.length > 15 || invoiceRef.length > 64) return bad('TOO_LONG');
  if (!isInvestment(entryType) && (!payee || !description)) return bad('SUPPLIER_AND_DESCRIPTION_REQUIRED');
  if (isInvestment(entryType) && !payee) return bad('INVESTOR_REQUIRED');
  if (supplierPhone && !/^(\+91)?[6-9]\d{9}$/.test(supplierPhone.replace(/[\s-]/g, ''))) return bad('INVALID_PHONE');
  if (supplierGstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(supplierGstin)) return bad('INVALID_GSTIN');
  if (invoiceRef && !/^[A-Za-z0-9][A-Za-z0-9 ./_#-]{0,63}$/.test(invoiceRef)) return bad('INVALID_INVOICE');
  let attachment: AttachmentInput | undefined;
  if (raw.attachment !== undefined && raw.attachment !== null) {
    const a = raw.attachment;
    if (typeof a !== 'object' || typeof a.base64 !== 'string' || !ATTACHMENT_TYPES.includes(a.mime)) return bad('INVALID_ATTACHMENT');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(a.base64) || a.base64.length % 4 !== 0 || a.base64.length > Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3) + 4) return bad('INVALID_ATTACHMENT');
    const bytes = decodeBase64(a.base64);
    if (bytes.length < 16 || bytes.length > MAX_ATTACHMENT_BYTES || !sniff(bytes, a.mime)) return bad('INVALID_ATTACHMENT');
    const name = clean(a.name, 120).replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'bill';
    attachment = { name: name.slice(0, 120), mime: a.mime, base64: a.base64 };
  }
  return {
    idempotencyKey: raw.idempotencyKey.toLowerCase(), entryType, category, amountPaise, paymentMethod, occurredOn, payee,
    supplierPhone: supplierPhone.replace(/[\s-]/g, ''), supplierGstin, invoiceRef, description,
    confirmDuplicate: raw.confirmDuplicate === true, ...(attachment ? { attachment } : {}),
  };
}

export const isReversed = (rows: FinanceRow[]) => new Set(rows.filter(r => r.kind === 'REVERSAL' && r.reversesId).map(r => r.reversesId as string));
/** Signed cash-flow impact in integer paise: reversals negate the original entry direction. */
export function signedAmountPaise(row: Pick<FinanceRow, 'kind' | 'direction' | 'amountPaise'>): number {
  const base = row.direction === 'IN' ? row.amountPaise : -row.amountPaise;
  return row.kind === 'REVERSAL' ? -base : base;
}
export type EnrichedFinanceRow = FinanceRow & {
  status: 'ACTIVE' | 'REVERSED' | 'REVERSAL';
  signedAmountPaise: number;
};
export function enrichFinanceRows(rows: FinanceRow[]): EnrichedFinanceRow[] {
  const reversed = isReversed(rows);
  return rows.map(r => ({
    ...r,
    status: r.kind === 'REVERSAL' ? 'REVERSAL' : reversed.has(r.id) ? 'REVERSED' : 'ACTIVE',
    signedAmountPaise: signedAmountPaise(r),
  }));
}
/** Entries that still count: ENTRY rows that have not been reversed. */
export function effectiveRows(rows: FinanceRow[]): FinanceRow[] {
  const reversed = isReversed(rows);
  return rows.filter(r => r.kind === 'ENTRY' && !reversed.has(r.id));
}

export interface Filter { from?: string; to?: string; entryType?: EntryType | ''; category?: string; method?: PaymentMethod | ''; text?: string; status?: 'ALL' | 'ACTIVE' | 'REVERSED' }
export function filterRows(rows: FinanceRow[], f: Filter): FinanceRow[] {
  const reversed = isReversed(rows);
  const q = (f.text ?? '').trim().toLowerCase();
  return rows.filter(r => {
    if (f.from && r.occurredOn < f.from) return false;
    if (f.to && r.occurredOn > f.to) return false;
    if (f.entryType && r.entryType !== f.entryType) return false;
    if (f.category && r.category !== f.category) return false;
    if (f.method && r.paymentMethod !== f.method) return false;
    const gone = r.kind === 'REVERSAL' || reversed.has(r.id);
    if (f.status === 'ACTIVE' && gone) return false;
    if (f.status === 'REVERSED' && !gone) return false;
    if (q && !`${r.payee} ${r.invoiceRef} ${r.description} ${r.category}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

export interface Balance { inPaise: number; outPaise: number; balancePaise: number }
export interface Summary {
  investedPaise: number; spentPaise: number; availablePaise: number; overdrawn: boolean;
  byMethod: Record<PaymentMethod, Balance>;
  byType: { entryType: EntryType; count: number; totalPaise: number }[];
  byCategory: { category: string; count: number; totalPaise: number }[];
}
/** Funds are owner capital less recorded spending. Sales are deliberately excluded. Zero rows yield zeros. */
export function summarize(rows: FinanceRow[]): Summary {
  const live = effectiveRows(rows);
  const byMethod = Object.fromEntries(PAYMENT_METHODS.map(m => [m, { inPaise: 0, outPaise: 0, balancePaise: 0 }])) as Record<PaymentMethod, Balance>;
  const types = new Map<EntryType, { count: number; totalPaise: number }>();
  const cats = new Map<string, { count: number; totalPaise: number }>();
  let invested = 0, spent = 0;
  for (const r of live) {
    const b = byMethod[r.paymentMethod];
    if (r.direction === 'IN') { invested += r.amountPaise; b.inPaise += r.amountPaise; } else { spent += r.amountPaise; b.outPaise += r.amountPaise; }
    b.balancePaise = b.inPaise - b.outPaise;
    const t = types.get(r.entryType) ?? { count: 0, totalPaise: 0 }; t.count++; t.totalPaise += r.amountPaise; types.set(r.entryType, t);
    if (r.direction === 'OUT') { const c = cats.get(r.category) ?? { count: 0, totalPaise: 0 }; c.count++; c.totalPaise += r.amountPaise; cats.set(r.category, c); }
  }
  return {
    investedPaise: invested, spentPaise: spent, availablePaise: invested - spent, overdrawn: invested - spent < 0, byMethod,
    byType: ENTRY_TYPES.filter(t => types.has(t)).map(entryType => ({ entryType, ...types.get(entryType)! })),
    byCategory: [...cats.entries()].map(([category, v]) => ({ category, ...v })).sort((a, b) => b.totalPaise - a.totalPaise || a.category.localeCompare(b.category)),
  };
}

const cell = (v: unknown) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula injection guard
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
export const rupees = (paise: number) => (paise / 100).toFixed(2);
export function toCsv(rows: FinanceRow[]): string {
  const reversed = isReversed(rows);
  const head = ['Entry no', 'Date', 'Type', 'Category', 'Direction', 'Amount (INR)', 'Payment method', 'Supplier / investor', 'Supplier phone', 'GSTIN', 'Invoice ref', 'Description', 'Status', 'Reverses entry no', 'Reversal reason', 'Bill attached', 'Recorded at (UTC)'];
  const seqOf = new Map(rows.map(r => [r.id, r.seq]));
  const lines = [head.join(',')];
  for (const r of [...rows].sort((a, b) => a.seq - b.seq)) {
    const status = r.kind === 'REVERSAL' ? 'Reversal' : reversed.has(r.id) ? 'Reversed' : 'Active';
    lines.push([r.seq, r.occurredOn, TYPE_LABELS[r.entryType], r.category, r.direction, rupees(r.amountPaise), r.paymentMethod, r.payee,
      r.supplierPhone, r.supplierGstin, r.invoiceRef, r.description, status, r.reversesId ? seqOf.get(r.reversesId) ?? '' : '', r.reason,
      r.attachmentName ? 'Yes' : 'No', r.createdAt].map(cell).join(','));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export interface ExpenseHeadSummary {
  category: string;
  capex: boolean;
  totalPaise: number;
  count: number;
}

export function summarizeByExpenseHead(rows: FinanceRow[], fromDate?: string, toDate?: string): ExpenseHeadSummary[] {
  const reversed = isReversed(rows);
  const map = new Map<string, ExpenseHeadSummary>();
  for (const r of rows) {
    if (r.kind === 'REVERSAL' || reversed.has(r.id) || r.direction !== 'OUT') continue;
    if (fromDate && r.occurredOn < fromDate) continue;
    if (toDate && r.occurredOn > toDate) continue;
    const prev = map.get(r.category) ?? {
      category: r.category,
      capex: isCapitalExpenditure(r.entryType, r.category),
      totalPaise: 0,
      count: 0,
    };
    prev.totalPaise += r.amountPaise;
    prev.count += 1;
    map.set(r.category, prev);
  }
  return [...map.values()].sort((a, b) => b.totalPaise - a.totalPaise);
}

export function exportExpenseHeadsCsv(rows: FinanceRow[], fromDate?: string, toDate?: string): string {
  const summary = summarizeByExpenseHead(rows, fromDate, toDate);
  const lines = [['Expense Head', 'Classification', 'Entries', 'Total (INR)'].join(',')];
  for (const s of summary) {
    lines.push([s.category, s.capex ? 'Capital Expenditure (CapEx)' : 'Operating Expense (OpEx)', s.count, rupees(s.totalPaise)].map(cell).join(','));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
