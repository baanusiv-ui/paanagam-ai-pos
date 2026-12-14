import { WorkspaceBackupSnapshot } from '../types/domain';

// Legacy browser snapshots lack tenant provenance and authoritative recovery evidence.
export function legacyWorkspaceRecoveryAllowed(production: boolean, sharedRehearsal: boolean): boolean {
  return !production && !sharedRehearsal;
}
export const LEGACY_RECOVERY_BLOCKED = 'Legacy browser recovery is restricted to isolated development. Existing records are preserved; use an approved server-side recovery procedure.';

const PRE_UPGRADE_STORAGE_KEY = 'paanagam_pre_upgrade_backup_v1';
const LATEST_BACKUP_STORAGE_KEY = 'paanagam_workspace_backups_v1';

export interface WorkspaceBackupPayload {
  branches: unknown[];
  products: unknown[];
  ingredients: unknown[];
  recipes: unknown[];
  batches: unknown[];
  sales: unknown[];
  journalEntries: unknown[];
  customers: unknown[];
  employees: unknown[];
  ecosystemProjects: unknown[];
  dailyExpenses?: unknown[];
  pettyCashExpenses?: unknown[];
  shifts?: unknown[];
  suppliers?: unknown[];
  purchaseOrders?: unknown[];
  assets?: unknown[];
  investments?: unknown[];
  bankAccounts?: unknown[];
  bankTransactions?: unknown[];
  licences?: unknown[];
  heldBills?: unknown[];
  returnRefunds?: unknown[];
  onlineOrderRequests?: unknown[];
  sopVersionProposals?: unknown[];
  foodSafetyChecklists?: unknown[];
  maintenanceRecords?: unknown[];
  payrollRuns?: unknown[];
}

export interface RestorePreviewSummary {
  valid: boolean;
  error?: string;
  snapshot?: WorkspaceBackupSnapshot;
  parsedPayload?: WorkspaceBackupPayload;
  countsDelta: {
    entity: string;
    currentCount: number;
    backupCount: number;
  }[];
  conflictsDetected: string[];
}

function computeDeterministicChecksum(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash +=
      (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
  }
  return `fnv1a_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function createWorkspaceBackupSnapshot(params: {
  label: string;
  createdByUid: string;
  payload: WorkspaceBackupPayload;
  encrypted?: boolean;
}): WorkspaceBackupSnapshot {
  const payloadJson = JSON.stringify(params.payload);
  const checksum = computeDeterministicChecksum(payloadJson);
  const snapshot: WorkspaceBackupSnapshot = {
    backupId: `bkp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    version: '2.0.0',
    createdAt: new Date().toISOString(),
    createdByUid: params.createdByUid,
    label: params.label,
    encrypted: false, // The snapshot itself contains plaintext; only the envelope can be encrypted.
    checksum,
    recordCounts: {
      branches: params.payload.branches.length,
      products: params.payload.products.length,
      ingredients: params.payload.ingredients.length,
      recipes: params.payload.recipes.length,
      batches: params.payload.batches.length,
      sales: params.payload.sales.length,
      journalEntries: params.payload.journalEntries.length,
      customers: params.payload.customers.length,
      employees: params.payload.employees.length,
      ecosystemProjects: params.payload.ecosystemProjects.length,
    },
    payloadJson,
  };
  return snapshot;
}

const memoryBackupStore = new Map<string, string>();

function readBackupStorage(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {
    // Fall back to in-memory store
  }
  return memoryBackupStore.get(key) ?? null;
}

function writeBackupStorage(key: string, value: string): void {
  memoryBackupStore.set(key, value);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // In-memory store retains snapshot for tests/SSR
  }
}

export function savePreUpgradeBackupIfMissing(
  payload: WorkspaceBackupPayload,
  actorUid = 'system'
): WorkspaceBackupSnapshot {
  try {
    const existingRaw = readBackupStorage(PRE_UPGRADE_STORAGE_KEY);
    if (existingRaw) {
      return JSON.parse(existingRaw) as WorkspaceBackupSnapshot;
    }
  } catch {
    // Re-create if unreadable
  }
  const snap = createWorkspaceBackupSnapshot({
    label: 'Pre-Ecosystem Upgrade Baseline Snapshot',
    createdByUid: actorUid,
    payload,
    encrypted: false,
  });
  writeBackupStorage(PRE_UPGRADE_STORAGE_KEY, JSON.stringify(snap));
  return snap;
}

export function loadSavedBackupSnapshots(): WorkspaceBackupSnapshot[] {
  const list: WorkspaceBackupSnapshot[] = [];
  try {
    const pre = readBackupStorage(PRE_UPGRADE_STORAGE_KEY);
    if (pre) list.push(JSON.parse(pre) as WorkspaceBackupSnapshot);
    const saved = readBackupStorage(LATEST_BACKUP_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item?.backupId && !list.some((x) => x.backupId === item.backupId)) {
            list.push(item as WorkspaceBackupSnapshot);
          }
        }
      }
    }
  } catch {
    // Ignore storage unavailability
  }
  return list;
}

export function persistBackupSnapshot(snapshot: WorkspaceBackupSnapshot): void {
  try {
    const existing = loadSavedBackupSnapshots().filter(
      (s) => s.backupId !== snapshot.backupId && !s.label.startsWith('Pre-Ecosystem')
    );
    const next = [snapshot, ...existing].slice(0, 8);
    writeBackupStorage(LATEST_BACKUP_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
}

async function deriveAesKey(passphrase: string, saltBytes: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptBackupEnvelope(
  snapshot: WorkspaceBackupSnapshot,
  passphrase: string
): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto is required for encrypted backup. No plaintext fallback.');
  }
  if (passphrase.trim().length < 16 || passphrase === 'paanagam-default-backup-key') {
    throw new Error('Use a unique backup passphrase of at least 16 characters.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const encoded = new TextEncoder().encode(JSON.stringify(snapshot));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  const toB64 = (bytes: Uint8Array) => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return btoa(binary);
  };

  return JSON.stringify(
    {
      format: 'PAANAGAM_BACKUP_AES_GCM_V2',
      backupId: snapshot.backupId,
      createdAt: snapshot.createdAt,
      label: snapshot.label,
      checksum: snapshot.checksum,
      recordCounts: snapshot.recordCounts,
      saltB64: toB64(salt),
      ivB64: toB64(iv),
      cipherB64: toB64(new Uint8Array(cipherBuf)),
    },
    null,
    2
  );
}

export async function decryptOrParseBackupEnvelope(
  rawJson: string,
  passphrase = ''
): Promise<{ ok: boolean; snapshot?: WorkspaceBackupSnapshot; error?: string }> {
  try {
    const parsed = JSON.parse(rawJson);
    if (parsed?.format === 'PAANAGAM_BACKUP_AES_GCM_V2') {
      if (typeof crypto === 'undefined' || !crypto.subtle) {
        return { ok: false, error: 'Web Crypto API unavailable for encrypted restore.' };
      }
      const fromB64 = (b64: string) =>
        Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const salt = fromB64(parsed.saltB64);
      const iv = fromB64(parsed.ivB64);
      const cipher = fromB64(parsed.cipherB64);
      if (!passphrase.trim()) return { ok: false, error: 'Explicit backup passphrase required.' };
      if (salt.length !== 16 || iv.length !== 12 || cipher.length < 16) {
        return { ok: false, error: 'Invalid encrypted backup envelope.' };
      }
      const key = await deriveAesKey(passphrase, salt);
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
      const snap = JSON.parse(new TextDecoder().decode(plainBuf)) as WorkspaceBackupSnapshot;
      if (computeDeterministicChecksum(snap.payloadJson) !== snap.checksum) {
        return { ok: false, error: 'Backup integrity checksum verification failed.' };
      }
      return { ok: true, snapshot: snap };
    }

    const snap: WorkspaceBackupSnapshot = parsed?.snapshot || parsed;
    if (!snap || !snap.payloadJson || !snap.checksum) {
      return { ok: false, error: 'Unrecognized Paanagam backup format.' };
    }
    if (computeDeterministicChecksum(snap.payloadJson) !== snap.checksum) {
      return { ok: false, error: 'Backup integrity checksum mismatch — restore blocked.' };
    }
    return { ok: true, snapshot: snap };
  } catch {
    return {
      ok: false,
      error: 'Invalid backup file or passphrase.',
    };
  }
}

export function buildRestorePreview(params: {
  snapshot: WorkspaceBackupSnapshot;
  currentPayload: WorkspaceBackupPayload;
}): RestorePreviewSummary {
  const { snapshot, currentPayload } = params;
  if (computeDeterministicChecksum(snapshot.payloadJson) !== snapshot.checksum) {
    return {
      valid: false,
      error: 'Checksum verification failed on backup payload.',
      countsDelta: [],
      conflictsDetected: [],
    };
  }
  try {
    const parsed = JSON.parse(snapshot.payloadJson) as WorkspaceBackupPayload;
    const keys: (keyof WorkspaceBackupPayload)[] = [
      'branches',
      'products',
      'ingredients',
      'recipes',
      'batches',
      'sales',
      'journalEntries',
      'customers',
      'employees',
    ];
    const countsDelta = keys.map((k) => ({
      entity: String(k),
      currentCount: Array.isArray(currentPayload[k]) ? currentPayload[k]!.length : 0,
      backupCount: Array.isArray(parsed[k]) ? parsed[k]!.length : 0,
    }));

    const conflictsDetected: string[] = [];
    if (currentPayload.sales.length > parsed.sales.length) {
      conflictsDetected.push(
        `Current workspace has ${currentPayload.sales.length - parsed.sales.length} newer POS sale(s) than backup.`
      );
    }
    if (currentPayload.recipes.length !== parsed.recipes.length) {
      conflictsDetected.push(
        `Recipe catalog count differs (${currentPayload.recipes.length} live vs ${parsed.recipes.length} backup).`
      );
    }

    return {
      valid: true,
      snapshot,
      parsedPayload: parsed,
      countsDelta,
      conflictsDetected,
    };
  } catch {
    return {
      valid: false,
      error: 'Malformed backup JSON payload.',
      countsDelta: [],
      conflictsDetected: [],
    };
  }
}

export type BackupRestorePreview = RestorePreviewSummary;

export function applyRestoreSnapshotNonDestructive(params: {
  snapshot: WorkspaceBackupSnapshot;
}): {
  ok: boolean;
  error?: string;
  restored?: {
    products: unknown[];
    ingredients: unknown[];
    recipes: unknown[];
    batches: unknown[];
    customers: unknown[];
  };
} {
  const { snapshot } = params;
  if (computeDeterministicChecksum(snapshot.payloadJson) !== snapshot.checksum) {
    return { ok: false, error: 'Backup checksum verification failed — restore blocked.' };
  }
  try {
    const parsed = JSON.parse(snapshot.payloadJson) as Partial<WorkspaceBackupPayload>;
    if (!parsed || !Array.isArray(parsed.products) || !Array.isArray(parsed.recipes)) {
      return { ok: false, error: 'Backup payload is missing required catalog datasets.' };
    }
    return {
      ok: true,
      restored: {
        products: parsed.products,
        ingredients: Array.isArray(parsed.ingredients) ? parsed.ingredients : [],
        recipes: parsed.recipes,
        batches: Array.isArray(parsed.batches) ? parsed.batches : [],
        customers: Array.isArray(parsed.customers) ? parsed.customers : [],
      },
    };
  } catch {
    return { ok: false, error: 'Could not parse backup payload JSON.' };
  }
}
