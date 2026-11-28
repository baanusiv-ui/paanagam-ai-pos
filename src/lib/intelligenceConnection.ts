import { doc, setDoc } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { db } from '../services/firebase';
import {
  EcosystemProjectId,
  IntelligenceConnectionRecord,
  IntelligenceSyncDataset,
  IntelligenceSyncLogEntry,
  IntelligenceSyncQueueItem,
} from '../types/domain';

export interface PaanagamAppIdentity {
  projectId: EcosystemProjectId;
  name: string;
  aiStudioAppId: string;
  aiStudioReferenceUrl: string;
  role: 'CENTRAL_HUB' | 'POS_SPOKE' | 'WEBSITE_SPOKE' | 'SOP_SPOKE';
}

export const PAANAGAM_ECOSYSTEM_APPS: Record<EcosystemProjectId, PaanagamAppIdentity> = {
  'paanagam-intelligence': {
    projectId: 'paanagam-intelligence',
    name: 'Paanagam Intelligence',
    aiStudioAppId: '7386f56b-34d5-4005-a1a8-985829db20a7',
    aiStudioReferenceUrl: 'https://aistudio.google.com/u/0/apps/7386f56b-34d5-4005-a1a8-985829db20a7',
    role: 'CENTRAL_HUB',
  },
  'paanagam-pos': {
    projectId: 'paanagam-pos',
    name: 'Paanagam AI POS',
    aiStudioAppId: 'fe1fa3f9-6c42-491a-9794-17c6c0726ae3',
    aiStudioReferenceUrl: 'https://aistudio.google.com/u/3/apps/fe1fa3f9-6c42-491a-9794-17c6c0726ae3',
    role: 'POS_SPOKE',
  },
};

export const POS_DEFAULT_ORIGINS = [
  'https://ais-dev-4cwmno2tvcodolyizq4w23-464739776272.asia-southeast1.run.app',
  'https://ais-pre-4cwmno2tvcodolyizq4w23-464739776272.asia-southeast1.run.app',
];

const LOCAL_INSTANCE_STORAGE_KEY = 'paanagam_pos_instance_id_v2';
const CENTRAL_CONN_STORAGE_KEY = 'paanagam_central_intelligence_connection_v2';

const BLOCKED_EXTERNAL_PATTERNS = [
  'whatsapp-ai-crm',
  'whatsapp-ai-crm-api',
  'jothyexports-ai/whatsapp',
  'auth0.com',
  'dev-majbi7q6xe7tzekc',
];

const PRIVATE_KEY_FIELDS = [
  'private_key',
  'privatekey',
  'client_secret',
  'metaappsecret',
  'whatsappapikey',
  'serviceaccount',
  'webhookverifytoken',
];

export function isDisallowedExternalTarget(value: string): boolean {
  const lower = (value || '').trim().toLowerCase();
  return BLOCKED_EXTERNAL_PATTERNS.some((pat) => lower.includes(pat));
}

export function isAiStudioEditorLink(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return parsed.hostname.toLowerCase() === 'aistudio.google.com';
  } catch {
    return url.toLowerCase().includes('aistudio.google.com');
  }
}

export function generateSecureId(prefix = 'int'): string {
  const bytes = new Uint8Array(12);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

export function generateIdempotencyKey(parts: string[]): string {
  return parts
    .map((p) => String(p || '').trim().toLowerCase().replace(/[^a-z0-9:_-]+/g, '_'))
    .filter(Boolean)
    .join(':');
}

export function getOrCreatePosInstanceId(): string {
  if (typeof localStorage !== 'undefined') {
    const existing = localStorage.getItem(LOCAL_INSTANCE_STORAGE_KEY);
    if (existing && /^pos_[a-z0-9_]+$/i.test(existing)) {
      return existing;
    }
  }
  const created = generateSecureId('pos');
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LOCAL_INSTANCE_STORAGE_KEY, created);
    } catch {
      // Ignore storage quota issues
    }
  }
  return created;
}

export function rotatePosInstanceId(): string {
  const created = generateSecureId('pos');
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LOCAL_INSTANCE_STORAGE_KEY, created);
    } catch {
      // Ignore
    }
  }
  return created;
}

export function detectPosOriginUri(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/$/, '');
  }
  return POS_DEFAULT_ORIGINS[0];
}

export function validateCentralHubTarget(params: {
  targetProjectId?: string;
  endpointUrl: string;
}): { ok: boolean; normalizedUrl?: string; error?: string } {
  const targetId = (params.targetProjectId || 'paanagam-intelligence').trim().toLowerCase();
  if (isDisallowedExternalTarget(targetId) || isDisallowedExternalTarget(params.endpointUrl)) {
    return {
      ok: false,
      error:
        'Standalone WhatsApp CRM and external Auth0 endpoints are permanently excluded. Connect exclusively to Paanagam Intelligence.',
    };
  }
  if (targetId !== 'paanagam-intelligence') {
    return {
      ok: false,
      error: `Direct POS connection to '${targetId}' is disabled. Paanagam POS connects exclusively to Paanagam Intelligence.`,
    };
  }
  const raw = params.endpointUrl.trim();
  if (!raw) {
    return { ok: false, error: 'Paanagam Intelligence backend HTTPS URL is required.' };
  }
  if (isAiStudioEditorLink(raw)) {
    return {
      ok: false,
      error:
        'AI Studio editor URLs identify the app project but cannot serve as runtime backend endpoints. Enter the deployed Paanagam Intelligence HTTPS URL (e.g. https://...run.app).',
    };
  }
  try {
    const parsed = new URL(raw);
    const isHttps = parsed.protocol === 'https:';
    const isLocalDev =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalDev) {
      return { ok: false, error: 'Paanagam Intelligence backend URL must use HTTPS.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return { ok: false, error: 'Private or cloud metadata IP addresses are blocked.' };
    }
    return { ok: true, normalizedUrl: parsed.toString().replace(/\/$/, '') };
  } catch {
    return { ok: false, error: 'Invalid Paanagam Intelligence backend URL.' };
  }
}

export interface ParsedIntelligenceConnectionInput {
  ok: boolean;
  error?: string;
  endpointUrl?: string;
  connectionCode?: string;
  connectionSecret?: string;
  method?: IntelligenceConnectionRecord['connectionMethod'];
  hubFirebaseProjectId?: string;
}

export function parseIntelligenceConnectionPayload(
  rawInput: string,
  fallbackUrl?: string
): ParsedIntelligenceConnectionInput {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    if (fallbackUrl) {
      const check = validateCentralHubTarget({ endpointUrl: fallbackUrl });
      if (!check.ok) return { ok: false, error: check.error };
      return {
        ok: true,
        endpointUrl: check.normalizedUrl,
        method: 'MANUAL_URL',
      };
    }
    return { ok: false, error: 'Enter a Paanagam Intelligence connection code, QR JSON, or backend URL.' };
  }

  if (isDisallowedExternalTarget(trimmed)) {
    return {
      ok: false,
      error: 'Standalone WhatsApp CRM / Auth0 payloads are permanently excluded.',
    };
  }

  // Case 1: JSON payload (QR code export or Firebase/Hub config JSON)
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const keysLower = Object.keys(parsed).map((k) => k.toLowerCase());
      if (keysLower.some((k) => PRIVATE_KEY_FIELDS.includes(k))) {
        return {
          ok: false,
          error:
            'Security block: payload contains private keys or raw Meta secrets. Enter connection secrets only in the write-only secret input.',
        };
      }
      const declaredProject = String(
        parsed.hubProjectId || parsed.sourceProjectId || parsed.projectId || 'paanagam-intelligence'
      )
        .trim()
        .toLowerCase();
      if (
        declaredProject !== 'paanagam-intelligence' &&
        declaredProject !== '7386f56b-34d5-4005-a1a8-985829db20a7'
      ) {
        return {
          ok: false,
          error: `Rejected target '${declaredProject}': POS connects only to Paanagam Intelligence.`,
        };
      }
      const candidateUrl = String(
        parsed.endpointUrl ||
          parsed.authorizedBackendUrl ||
          parsed.hubUrl ||
          parsed.url ||
          fallbackUrl ||
          ''
      ).trim();
      const check = validateCentralHubTarget({
        targetProjectId: 'paanagam-intelligence',
        endpointUrl: candidateUrl,
      });
      if (!check.ok) {
        return { ok: false, error: check.error };
      }
      return {
        ok: true,
        endpointUrl: check.normalizedUrl,
        connectionCode: parsed.code ? String(parsed.code).trim() : undefined,
        method: parsed.code ? 'QR' : 'CONFIG_JSON',
        hubFirebaseProjectId: parsed.firebaseProjectId ? String(parsed.firebaseProjectId) : undefined,
      };
    } catch {
      return { ok: false, error: 'Invalid JSON connection payload.' };
    }
  }

  // Case 2: Short-lived Intelligence connection code (e.g. PNG-INT-... or INT-...)
  if (/^(PNG|INT)-[A-Z0-9-]+$/i.test(trimmed)) {
    const cleanCode = trimmed.toUpperCase();
    if (!fallbackUrl || !fallbackUrl.trim()) {
      return {
        ok: false,
        error: 'Provide the Paanagam Intelligence backend HTTPS URL alongside the connection code.',
      };
    }
    const check = validateCentralHubTarget({
      targetProjectId: 'paanagam-intelligence',
      endpointUrl: fallbackUrl,
    });
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    return {
      ok: true,
      endpointUrl: check.normalizedUrl,
      connectionCode: cleanCode,
      method: 'CODE',
    };
  }

  // Case 3: Direct HTTPS backend URL
  const urlCheck = validateCentralHubTarget({
    targetProjectId: 'paanagam-intelligence',
    endpointUrl: trimmed,
  });
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error };
  }
  return {
    ok: true,
    endpointUrl: urlCheck.normalizedUrl,
    method: 'MANUAL_URL',
  };
}

export function createDefaultIntelligenceConnection(
  actorUid = 'system'
): IntelligenceConnectionRecord {
  const posOrigin = detectPosOriginUri();
  const defaults: IntelligenceConnectionRecord = {
    id: 'default',
    hubProjectId: 'paanagam-intelligence',
    hubAiStudioAppId: PAANAGAM_ECOSYSTEM_APPS['paanagam-intelligence'].aiStudioAppId,
    hubName: 'Paanagam Intelligence',
    endpointUrl: '',
    knownEndpoints: [],
    posOriginUri: posOrigin,
    posAppId: PAANAGAM_ECOSYSTEM_APPS['paanagam-pos'].aiStudioAppId,
    posInstanceId: getOrCreatePosInstanceId(),
    firebaseProjectId: firebaseConfig.projectId || 'cryptic-form-279508',
    firestoreDatabaseId:
      firebaseConfig.firestoreDatabaseId || 'ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3',
    connectionMethod: 'CODE',
    status: 'DISCONNECTED',
    autoReconnect: true,
    protocolVersion: '2.0-central',
    updatedAt: new Date().toISOString(),
    updatedByUid: actorUid,
  };

  if (typeof localStorage !== 'undefined') {
    try {
      const saved = localStorage.getItem(CENTRAL_CONN_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<IntelligenceConnectionRecord>;
        if (!isDisallowedExternalTarget(parsed.endpointUrl || '')) {
          // Never assume CONNECTED from browser cache alone until live check confirms
          return {
            ...defaults,
            ...parsed,
            id: 'default',
            hubProjectId: 'paanagam-intelligence',
            posOriginUri: posOrigin,
            knownEndpoints: Array.isArray(parsed.knownEndpoints)
              ? parsed.knownEndpoints.filter((u) => !isDisallowedExternalTarget(u))
              : [],
            status: parsed.endpointUrl ? 'PENDING_VERIFICATION' : 'DISCONNECTED',
          };
        }
      }
    } catch {
      // Ignore storage error
    }
  }
  return defaults;
}

export function persistIntelligenceConnectionCache(conn: IntelligenceConnectionRecord): void {
  if (typeof localStorage === 'undefined') return;
  try {
    // Strip any transient token tail leakage checks; keep strictly metadata for auto-reconnect
    const safeCache: IntelligenceConnectionRecord = {
      ...conn,
      id: 'default',
      hubProjectId: 'paanagam-intelligence',
    };
    localStorage.setItem(CENTRAL_CONN_STORAGE_KEY, JSON.stringify(safeCache));
  } catch {
    // Ignore storage issues
  }
}

export function computeBackoffMs(attempts: number): number {
  const clamped = Math.max(1, Math.min(6, attempts));
  return Math.min(300_000, 15_000 * Math.pow(2, clamped - 1));
}

export function applyIncrementalDatasetMerge<T extends Record<string, unknown>>(params: {
  existingRows: T[];
  incomingRows: T[];
  idKey?: string;
}): {
  mergedRows: T[];
  insertedCount: number;
  updatedCount: number;
  skippedCount: number;
} {
  const keyName = params.idKey || 'id';
  const byKey = new Map<string, T>();
  params.existingRows.forEach((row) => {
    const k = String(row[keyName] || row.sku || '').trim();
    if (k) byKey.set(k, row);
  });
  let insertedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  for (const row of params.incomingRows) {
    const k = String(row[keyName] || row.sku || '').trim();
    if (!k) {
      skippedCount++;
      continue;
    }
    const prev = byKey.get(k);
    if (!prev) {
      byKey.set(k, row);
      insertedCount++;
    } else if (prev.locallyModified) {
      skippedCount++;
    } else {
      byKey.set(k, { ...prev, ...row });
      updatedCount++;
    }
  }
  return {
    mergedRows: Array.from(byKey.values()),
    insertedCount,
    updatedCount,
    skippedCount,
  };
}

export function exportDatasetToText(params: {
  rows: Record<string, unknown>[];
  format: 'json' | 'csv';
}): { content: string; mimeType: string; extension: 'json' | 'csv' } {
  if (params.format === 'csv') {
    const headers = Array.from(
      params.rows.reduce((set, row) => {
        Object.keys(row || {}).forEach((k) => set.add(k));
        return set;
      }, new Set<string>())
    );
    const escapeCell = (val: unknown) => {
      const str = val === undefined || val === null ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
      return `"${str.replace(/"/g, '""')}"`;
    };
    const lines = [
      headers.map(escapeCell).join(','),
      ...params.rows.map((r) => headers.map((h) => escapeCell(r[h])).join(',')),
    ];
    return {
      content: lines.join('\n'),
      mimeType: 'text/csv;charset=utf-8;',
      extension: 'csv',
    };
  }
  return {
    content: JSON.stringify(params.rows, null, 2),
    mimeType: 'application/json;charset=utf-8;',
    extension: 'json',
  };
}

// =====================================================================
// OWN FIREBASE PERSISTENCE FOR SINGLE-HUB COLLECTIONS
// (intelligenceConnection, intelligenceSyncQueue, intelligenceLogs)
// =====================================================================

export async function saveIntelligenceConnectionToFirestore(
  conn: IntelligenceConnectionRecord
): Promise<void> {
  await setDoc(doc(db, 'intelligenceConnection', 'default'), {
    id: 'default',
    hubProjectId: 'paanagam-intelligence',
    hubAiStudioAppId: conn.hubAiStudioAppId,
    endpointUrl: conn.endpointUrl.slice(0, 512),
    posOriginUri: conn.posOriginUri.slice(0, 512),
    posInstanceId: conn.posInstanceId.slice(0, 128),
    firebaseProjectId: conn.firebaseProjectId.slice(0, 128),
    firestoreDatabaseId: conn.firestoreDatabaseId.slice(0, 128),
    connectionMethod: conn.connectionMethod,
    status: conn.status,
    autoReconnect: conn.autoReconnect,
    lastVerifiedAt: conn.lastVerifiedAt || '',
    lastSyncedAt: conn.lastSyncedAt || '',
    updatedAt: conn.updatedAt,
    updatedByUid: conn.updatedByUid.slice(0, 128),
  });
}

export async function enqueueIntelligenceSyncToFirestore(
  item: IntelligenceSyncQueueItem
): Promise<void> {
  await setDoc(doc(db, 'intelligenceSyncQueue', item.id), {
    id: item.id.slice(0, 128),
    idempotencyKey: item.idempotencyKey.slice(0, 180),
    actionType: item.actionType,
    dataset: item.dataset,
    status: item.status,
    attempts: item.attempts,
    requiresManualAction: item.requiresManualAction,
    payloadSummary: item.payloadSummary.slice(0, 512),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  });
}

export async function appendIntelligenceLogToFirestore(
  entry: IntelligenceSyncLogEntry
): Promise<void> {
  await setDoc(doc(db, 'intelligenceLogs', entry.id), {
    id: entry.id.slice(0, 128),
    action: entry.action.slice(0, 128),
    dataset: entry.dataset || 'MENU_CATALOG',
    outcome: entry.outcome,
    details: entry.details.slice(0, 512),
    createdByUid: entry.createdByUid.slice(0, 128),
    createdAt: entry.createdAt,
  });
}

export function getExportableMenuDatasetSummary(products: {
  id: string;
  sku: string;
  name: string;
  tamilName: string;
  category: string;
  pricePaise: number;
  taxRatePercent: number;
  available: boolean;
}[], dataset: IntelligenceSyncDataset): Record<string, unknown>[] {
  if (dataset === 'MENU_CATALOG') {
    return products.map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      tamilName: p.tamilName,
      category: p.category,
      priceInr: Number((p.pricePaise / 100).toFixed(2)),
      taxRatePercent: p.taxRatePercent,
      available: p.available,
    }));
  }
  return [];
}
