const ENC_ALGO = 'AES-GCM';

async function getSessionCryptoKey(secretSeed: string): Promise<CryptoKey | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    return null;
  }
  const enc = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(secretSeed.padEnd(32, '0').slice(0, 32)),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode('paanagam-os-local-salt-v1'),
      iterations: 10000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: ENC_ALGO, length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptLocalPayload(
  payload: unknown,
  sessionSeed = 'paanagam-valayapatty-key'
): Promise<string> {
  const json = JSON.stringify(payload);
  const key = await getSessionCryptoKey(sessionSeed);
  if (!key) return btoa(unescape(encodeURIComponent(json)));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(json);
  const cipher = await window.crypto.subtle.encrypt(
    { name: ENC_ALGO, iv },
    key,
    encoded
  );
  const combined = new Uint8Array(iv.length + cipher.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipher), iv.length);
  let binary = '';
  for (let i = 0; i < combined.byteLength; i++) {
    binary += String.fromCharCode(combined[i]);
  }
  return btoa(binary);
}

export async function decryptLocalPayload<T>(
  cipherBase64: string,
  sessionSeed = 'paanagam-valayapatty-key'
): Promise<T | null> {
  try {
    const key = await getSessionCryptoKey(sessionSeed);
    if (!key) {
      return JSON.parse(decodeURIComponent(escape(atob(cipherBase64)))) as T;
    }
    const binary = atob(cipherBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const iv = bytes.slice(0, 12);
    const data = bytes.slice(12);
    const plain = await window.crypto.subtle.decrypt(
      { name: ENC_ALGO, iv },
      key,
      data
    );
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return null;
  }
}

export interface OfflineSyncEvent {
  id: string;
  idempotencyKey: string;
  schemaVersion?: number;
  entityType:
    | 'SALE'
    | 'SHIFT_CLOSE'
    | 'PETTY_CASH'
    | 'WHATSAPP_OUTBOX'
    | 'PRODUCTION_BATCH'
    | 'WASTAGE_LOG'
    | 'POS_CANCELLATION';
  branchId: string;
  payload: unknown;
  status: 'QUEUED' | 'SYNCED' | 'CONFLICT';
  attempts: number;
  createdAt: string;
}

export const CURRENT_OFFLINE_SCHEMA_VERSION = 2;

export function migrateOfflineOutboxSchema(rawEvents: OfflineSyncEvent[]): OfflineSyncEvent[] {
  return rawEvents.map((evt) => {
    const version = evt.schemaVersion ?? 1;
    if (version >= CURRENT_OFFLINE_SCHEMA_VERSION) return evt;
    return {
      ...evt,
      schemaVersion: CURRENT_OFFLINE_SCHEMA_VERSION,
      idempotencyKey: evt.idempotencyKey || `${evt.entityType}:${evt.branchId}:${evt.id}`,
    };
  });
}

const OUTBOX_KEY = 'paanagam_encrypted_outbox_v2';
const LEGACY_OUTBOX_KEY = 'paanagam_encrypted_outbox_v1';

export async function saveEncryptedOutbox(events: OfflineSyncEvent[]): Promise<void> {
  if (typeof window === 'undefined') return;
  const normalized = events.map((e) => ({
    ...e,
    schemaVersion: CURRENT_OFFLINE_SCHEMA_VERSION,
  }));
  const encrypted = await encryptLocalPayload(normalized);
  window.localStorage.setItem(OUTBOX_KEY, encrypted);
}

export async function loadEncryptedOutbox(): Promise<OfflineSyncEvent[]> {
  if (typeof window === 'undefined') return [];
  const rawV2 = window.localStorage.getItem(OUTBOX_KEY);
  const rawLegacy = !rawV2 ? window.localStorage.getItem(LEGACY_OUTBOX_KEY) : null;
  const raw = rawV2 || rawLegacy;
  if (!raw) return [];
  const parsed = await decryptLocalPayload<OfflineSyncEvent[]>(raw);
  const migrated = Array.isArray(parsed) ? migrateOfflineOutboxSchema(parsed) : [];
  if (rawLegacy && migrated.length > 0) {
    await saveEncryptedOutbox(migrated);
  }
  return migrated;
}
