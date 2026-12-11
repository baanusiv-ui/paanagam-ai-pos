import { createHash, createPublicKey, verify } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { Ingredient, PurchaseBatch } from '../types/domain';
import { reconcileInventoryBaseline } from './posInventoryBaseline';

const kinds = ['product', 'ingredient', 'recipe', 'supplier', 'lot', 'staff', 'journal'] as const;
type Kind = typeof kinds[number];
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type RecordData = { [key: string]: Json };
type OpeningRow = { kind: Kind; id: string; sourceSha256: string; data: RecordData };
export type OpeningManifest = {
  version: 1;
  branchId: string;
  cutoff: string;
  sourceInventorySha256: string;
  sourceFinancialSha256: string;
  expectedInventoryPaise: number;
  expectedJournalPaise: number;
  records: OpeningRow[];
};
type Approval = { operatorId: string; signature: string };
type Trust = { operatorId: string; publicKey: string };

const id = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) && value !== 'ALL';
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const paise = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const roles = new Set(['OWNER','SUPER_ADMIN','ADMIN','FRANCHISE_OWNER','BRANCH_MANAGER','ACCOUNTANT','INVENTORY_MANAGER','PURCHASE_MANAGER','MARKETING_MANAGER','CASHIER','KITCHEN_STAFF','HOUSEKEEPING_STAFF','MAINTENANCE_STAFF','AUDITOR']);

function canonical(value: Json): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw Error('Opening data contains an invalid number.');
  if (value === undefined) throw Error('Opening data is incomplete.');
  return JSON.stringify(value);
}

export function planOpening(manifest: OpeningManifest) {
  if (manifest?.version !== 1 || !id(manifest.branchId) ||
      typeof manifest.cutoff !== 'string' || !Number.isFinite(Date.parse(manifest.cutoff)) ||
      new Date(manifest.cutoff).toISOString() !== manifest.cutoff ||
      !digest(manifest.sourceInventorySha256) || !digest(manifest.sourceFinancialSha256) ||
      !paise(manifest.expectedInventoryPaise) || !paise(manifest.expectedJournalPaise) ||
      !Array.isArray(manifest.records) || manifest.records.length > 200) {
    throw Error('Invalid v1 opening manifest.');
  }
  for (const row of manifest.records) {
    if (!row || !kinds.includes(row.kind) || !id(row.id) || !digest(row.sourceSha256) ||
        !row.data || typeof row.data !== 'object' || Array.isArray(row.data)) throw Error('Invalid opening record.');
  }
  const rows = manifest.records.slice().sort((a,b) => (a.kind + '/' + a.id).localeCompare(b.kind + '/' + b.id, 'en'));
  const keys = new Set(rows.map(row => row.kind + '/' + row.id));
  if (keys.size !== rows.length) throw Error('Duplicate opening record.');
  const counts = Object.fromEntries(kinds.map(kind => [kind, rows.filter(row => row.kind === kind).length]));
  if (!counts.product || !counts.ingredient || !counts.recipe || !counts.staff) throw Error('Approved masters and staff are required.');

  let ownerCount = 0;
  let journalPaise = 0;
  for (const { kind, id: rowId, data } of rows) {
    if (kind === 'staff') {
      if (data.uid !== rowId || data.branchId !== manifest.branchId ||
          typeof data.role !== 'string' || !roles.has(data.role) || data.active !== true ||
          rowId.startsWith('demo_')) throw Error('Invalid UID-bound opening staff record.');
      ownerCount += Number(data.role === 'OWNER');
    } else if (data.id !== rowId) {
      throw Error('Opening record ID differs from its payload.');
    }
    if (kind === 'recipe' && (!id(data.productId) || !keys.has('product/' + data.productId))) {
      throw Error('Opening recipe references an unapproved product.');
    }
    if (kind === 'lot' && (data.sourceType !== 'OPENING' || !id(data.supplierId) ||
        !keys.has('supplier/' + data.supplierId) || data.initialQty !== data.remainingQty ||
        data.originalInvoiceTotalPaise !== data.remainingInvoiceValuePaise)) {
      throw Error('Opening lot has incomplete provenance or inconsistent opening quantities or value.');
    }
    if (kind === 'journal') {
      if (data.branchId !== manifest.branchId || !Array.isArray(data.lines) || data.lines.length < 2) {
        throw Error('Invalid opening journal.');
      }
      let debit = 0;
      let credit = 0;
      for (const line of data.lines) {
        if (!line || typeof line !== 'object' || Array.isArray(line) ||
            typeof line.accountCode !== 'string' || !line.accountCode.trim() ||
            !paise(line.debitPaise) || !paise(line.creditPaise) ||
            (line.debitPaise === 0) === (line.creditPaise === 0)) throw Error('Invalid opening journal line.');
        debit += line.debitPaise;
        credit += line.creditPaise;
      }
      if (!paise(debit) || debit !== credit || debit !== data.totalDebitPaise || credit !== data.totalCreditPaise) {
        throw Error('Opening journal does not balance.');
      }
      journalPaise += debit;
    }
  }
  if (ownerCount !== 1) throw Error('Exactly one nominated opening owner is required.');
  const inventory = reconcileInventoryBaseline(manifest.branchId,
    rows.filter(row => row.kind === 'ingredient').map(row => row.data as unknown as Ingredient),
    rows.filter(row => row.kind === 'lot').map(row => row.data as unknown as PurchaseBatch));
  if (inventory.valuePaise !== manifest.expectedInventoryPaise || journalPaise !== manifest.expectedJournalPaise) {
    throw Error('Opening control totals differ from the approved evidence.');
  }
  const payload = canonical({ ...manifest, records: rows } as Json);
  if (Buffer.byteLength(payload) > 500_000) throw Error('Opening manifest exceeds the rehearsal limit.');
  return { sha256: createHash('sha256').update(payload).digest('hex'), payload, rows, counts, inventory, journalPaise };
}

export function assertOpeningEmulator() {
  if (process.env.NODE_ENV === 'production' ||
      !/^(127\.0\.0\.1|localhost):\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '') ||
      [process.env.GCLOUD_PROJECT, process.env.FIREBASE_PROJECT_ID]
        .some(project => project !== undefined && project !== 'demo-paanagam-pos')) {
    throw Error('Opening staging requires an isolated loopback demo Firestore emulator.');
  }
}

export async function stageOpening(db: Firestore, manifest: OpeningManifest, approvals: Approval[], trust: Trust[]) {
  assertOpeningEmulator();
  if (Reflect.get(db, 'projectId') !== 'demo-paanagam-pos' || db.databaseId !== '(default)') throw Error('Unexpected opening rehearsal database.');
  const plan = planOpening(manifest);
  if (!Array.isArray(approvals) || !Array.isArray(trust) || approvals.length !== 2 || trust.length !== 2 ||
      trust.some(entry => !entry || !id(entry.operatorId) || typeof entry.publicKey !== 'string') ||
      new Set(trust.map(entry => entry.operatorId)).size !== 2) throw Error('Independent opening approvals are required.');
  const trusted = trust.map(entry => ({ ...entry, key: createPublicKey(entry.publicKey) }));
  if (trusted.some(entry => entry.key.asymmetricKeyType !== 'ed25519') ||
      trusted[0].key.export({ type:'spki', format:'der' }).equals(trusted[1].key.export({ type:'spki', format:'der' }))) {
    throw Error('Opening approvals require separate trusted Ed25519 keys.');
  }
  const message = Buffer.from('paanagam-pos-opening-v1:' + plan.sha256);
  for (const entry of trusted) {
    const approval = approvals.find(item => item?.operatorId === entry.operatorId);
    if (!approval || typeof approval.signature !== 'string' ||
        !verify(null, message, entry.key, Buffer.from(approval.signature, 'base64'))) {
      throw Error('Invalid opening approval signature.');
    }
  }
  const ref = db.collection('posOpeningRehearsals').doc(manifest.branchId);
  const records = plan.rows.map(row => ({
    ref: ref.collection('approvedRecords').doc(row.kind + '_' + row.id),
    data: { kind: row.kind, id: row.id, sourceSha256: row.sourceSha256, canonicalData: canonical(row.data) },
  }));
  const evidence = {
    version: 1, branchId: manifest.branchId, cutoff: manifest.cutoff, sha256: plan.sha256,
    sourceInventorySha256: manifest.sourceInventorySha256, sourceFinancialSha256: manifest.sourceFinancialSha256,
    counts: plan.counts, inventory: plan.inventory, journalPaise: plan.journalPaise,
    approvals: approvals.slice().sort((a,b) => a.operatorId.localeCompare(b.operatorId, 'en')),
  };
  return db.runTransaction(async tx => {
    const [prior, staged] = await Promise.all([tx.get(ref), tx.get(ref.collection('approvedRecords'))]);
    if (prior.exists) {
      const byId = new Map(staged.docs.map(doc => [doc.id, doc.data()]));
      if (canonical(prior.data() as Json) !== canonical(evidence) || staged.size !== records.length ||
          records.some(record => canonical((byId.get(record.ref.id) ?? null) as Json) !== canonical(record.data))) {
        throw Error('Opening rehearsal evidence conflicts with the existing staged baseline.');
      }
      return { created: false, sha256: plan.sha256 };
    }
    if (!staged.empty) throw Error('Opening rehearsal has orphaned staged records.');
    tx.create(ref, evidence);
    for (const record of records) tx.create(record.ref, record.data);
    return { created: true, sha256: plan.sha256 };
  });
}
