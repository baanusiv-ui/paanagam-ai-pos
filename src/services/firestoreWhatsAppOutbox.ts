import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { Firestore, getFirestore } from 'firebase-admin/firestore';
import {
  DurableWhatsAppOutboxRecord,
  WhatsAppDeliveryStatus,
} from './whatsappOutboxStore';

const DEFAULT_PROJECT_ID = 'cryptic-form-279508';
const DEFAULT_DATABASE_ID = 'ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3';

const STATUS_RANK: Record<WhatsAppDeliveryStatus, number> = {
  DISABLED: 0,
  PENDING: 1,
  QUEUED: 2,
  SENDING: 3,
  FAILED: 4,
  UNKNOWN: 4,
  CANCELLED: 4,
  SENT: 5,
  DELIVERED: 6,
  READ: 7,
};

export function createFirestoreOutboxClient(
  projectId = process.env.FIRESTORE_EMULATOR_HOST
    ? process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || 'demo-paanagam-pos'
    : process.env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID,
  databaseId = process.env.FIRESTORE_EMULATOR_HOST
    ? '(default)'
    : process.env.FIRESTORE_DATABASE_ID || DEFAULT_DATABASE_ID
): Firestore {
  const existing = getApps().find((a) => a.name === 'paanagam-outbox');
  const app =
    existing ||
    initializeApp(
      process.env.FIRESTORE_EMULATOR_HOST
        ? { projectId }
        : {
            projectId,
            credential: applicationDefault(),
          },
      'paanagam-outbox'
    );
  return process.env.FIRESTORE_EMULATOR_HOST ? getFirestore(app) : getFirestore(app, databaseId);
}

function omitUndefined<T extends Record<string, unknown>>(obj: T): T {
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      cleaned[k] = v;
    }
  }
  return cleaned as T;
}

export class FirestoreWhatsAppOutboxRepository {
  private readonly db: Firestore;
  private readonly outboxCol = 'whatsapp_outbox';
  private readonly idemCol = 'whatsapp_idempotency';

  constructor(db?: Firestore) {
    this.db = db || createFirestoreOutboxClient();
  }

  public async getAll(): Promise<DurableWhatsAppOutboxRecord[]> {
    const snap = await this.db.collection(this.outboxCol).get();
    return snap.docs.map((d) => d.data() as DurableWhatsAppOutboxRecord);
  }

  public async getById(id: string): Promise<DurableWhatsAppOutboxRecord | null> {
    const snap = await this.db.collection(this.outboxCol).doc(id).get();
    return snap.exists ? (snap.data() as DurableWhatsAppOutboxRecord) : null;
  }

  public async updateStatus(
    id: string,
    patch: Partial<DurableWhatsAppOutboxRecord>
  ): Promise<DurableWhatsAppOutboxRecord | null> {
    const ref = this.db.collection(this.outboxCol).doc(id);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const updated = {
        ...(snap.data() as DurableWhatsAppOutboxRecord),
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      tx.set(ref, updated);
      return updated;
    });
  }

  public async claimCreateOrGet(
    record: Omit<DurableWhatsAppOutboxRecord, 'status' | 'retryCount' | 'createdAt' | 'updatedAt'>,
    initialStatus: WhatsAppDeliveryStatus
  ): Promise<{ deduplicated: boolean; record: DurableWhatsAppOutboxRecord }> {
    const idemRef = this.db.collection(this.idemCol).doc(record.idempotencyKey);
    const outboxRef = this.db.collection(this.outboxCol).doc(record.id);

    return this.db.runTransaction(async (tx) => {
      const idemSnap = await tx.get(idemRef);
      if (idemSnap.exists) {
        const existingId = (idemSnap.data() as { outboxId: string }).outboxId;
        const existingSnap = await tx.get(this.db.collection(this.outboxCol).doc(existingId));
        if (existingSnap.exists) {
          return {
            deduplicated: true,
            record: existingSnap.data() as DurableWhatsAppOutboxRecord,
          };
        }
      }

      const now = new Date().toISOString();
      const entry: DurableWhatsAppOutboxRecord = {
        ...record,
        status: initialStatus,
        retryCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      tx.set(idemRef, { outboxId: record.id, createdAt: now });
      tx.set(outboxRef, entry);
      return { deduplicated: false, record: entry };
    });
  }

  public async claimRetry(
    id: string,
    maxRetries = 5
  ): Promise<{ ok: boolean; statusCode: number; error?: string; record?: DurableWhatsAppOutboxRecord }> {
    const outboxRef = this.db.collection(this.outboxCol).doc(id);

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(outboxRef);
      if (!snap.exists) {
        return { ok: false, statusCode: 404, error: 'Message not found.' };
      }
      const msg = snap.data() as DurableWhatsAppOutboxRecord;
      if (msg.status === 'UNKNOWN') {
        return {
          ok: false,
          statusCode: 409,
          error:
            'Retry blocked: status is UNKNOWN. Run delivery reconciliation first to confirm previous outcome.',
          record: msg,
        };
      }
      if (msg.status !== 'FAILED' && msg.status !== 'QUEUED') {
        return {
          ok: false,
          statusCode: 400,
          error: `Cannot retry message in state ${msg.status}.`,
          record: msg,
        };
      }
      if (msg.retryCount >= maxRetries) {
        return {
          ok: false,
          statusCode: 429,
          error: `Maximum retry limit (${maxRetries}) reached.`,
          record: msg,
        };
      }
      if (msg.nextRetryAt && Date.now() < Date.parse(msg.nextRetryAt)) {
        return {
          ok: false,
          statusCode: 429,
          error: `Retry backoff active until ${msg.nextRetryAt}.`,
          record: msg,
        };
      }

      const nextCount = msg.retryCount + 1;
      const backoffMs = Math.min(300_000, 1000 * Math.pow(2, nextCount - 1));
      const now = new Date().toISOString();
      const updated: DurableWhatsAppOutboxRecord = {
        ...msg,
        retryCount: nextCount,
        status: 'SENDING',
        nextRetryAt: new Date(Date.now() + backoffMs).toISOString(),
        updatedAt: now,
      };
      tx.set(outboxRef, updated);
      return { ok: true, statusCode: 200, record: updated };
    });
  }

  public async reconcileStatus(
    id: string,
    providerStatus: 'DELIVERED' | 'READ' | 'FAILED' | 'SENT',
    providerMessageId?: string
  ): Promise<DurableWhatsAppOutboxRecord | null> {
    const outboxRef = this.db.collection(this.outboxCol).doc(id);

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(outboxRef);
      if (!snap.exists) return null;
      const msg = snap.data() as DurableWhatsAppOutboxRecord;

      // Prevent out-of-order acknowledgements from downgrading delivery status
      if (STATUS_RANK[providerStatus] < STATUS_RANK[msg.status]) {
        return msg;
      }

      const updated = omitUndefined({
        ...msg,
        status: providerStatus,
        providerMessageId: providerMessageId || msg.providerMessageId,
        errorMessage: providerStatus === 'FAILED' ? msg.errorMessage : undefined,
        updatedAt: new Date().toISOString(),
      });
      tx.set(outboxRef, updated);
      return updated;
    });
  }
}
