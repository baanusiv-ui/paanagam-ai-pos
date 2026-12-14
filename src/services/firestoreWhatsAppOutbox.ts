import { createHash } from 'node:crypto';
import { committedTamilReceiptFields, type TamilReceiptFields } from './posTamilReceiptTemplate';
import type { Sale } from '../types/domain';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { Firestore, getFirestore } from 'firebase-admin/firestore';
import {
  DurableWhatsAppOutboxRecord,
  WhatsAppDeliveryStatus,
} from './whatsappOutboxStore';

import { POS_FIREBASE_PROJECT as DEFAULT_PROJECT_ID, POS_FIRESTORE_DATABASE as DEFAULT_DATABASE_ID, assertPosFirestoreTarget } from './posFirestoreTarget';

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
  assertPosFirestoreTarget(process.env, projectId, databaseId);
  const existing = getApps().find((a) => a.name === 'paanagam-outbox');
  if (existing && existing.options.projectId !== projectId) throw Error('POS Firebase Admin app project mismatch.');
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

export interface PosWhatsAppInboundMessage {
  providerMessageId: string;
  senderPhone: string;
  type: string;
  text?: string;
  receivedAt: string;
  wabaId?: string;
  phoneNumberId?: string;
  providerTimestampSeconds?: string;
}

function inboundWindowKey(wabaId:string,phoneNumberId:string,phone:string) {
  return createHash('sha256').update(JSON.stringify([wabaId,phoneNumberId,phone])).digest('hex');
}
function verifiedInboundTimestamp(message:PosWhatsAppInboundMessage,now:number):number|null {
  if (!/^\d+$/.test(message.wabaId ?? '') || !/^\d+$/.test(message.phoneNumberId ?? '') ||
      !/^\d{7,20}$/.test(message.senderPhone) || !/^\d{10}$/.test(message.providerTimestampSeconds ?? '')) return null;
  const timestamp = Number(message.providerTimestampSeconds) * 1000;
  return Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= now ? timestamp : null;
}

// Idempotency is a record of prior dispatch intent, not permission to create a new message.
type ReceiptIntent = Omit<DurableWhatsAppOutboxRecord, 'status' | 'retryCount' | 'createdAt' | 'updatedAt'>;
function validOutboxId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}
function assertSameReceiptIntent(saved: DurableWhatsAppOutboxRecord, requested: ReceiptIntent): void {
  const fields = ['branchId', 'recipientPhone', 'purpose', 'category', 'format', 'language',
    'billId', 'billNumber', 'templateName', 'messageBody', 'receiptTransport'] as const;
  if (fields.some(field => saved[field] !== requested[field]) || JSON.stringify(saved.tamilReceiptFields ?? null)!==JSON.stringify(requested.tamilReceiptFields ?? null)) {
    throw Error('WhatsApp idempotency intent conflict. Reconcile the original record.');
  }
}

export class FirestoreWhatsAppOutboxRepository {
  private readonly db: Firestore;
  private readonly outboxCol = 'whatsapp_outbox';
  private readonly idemCol = 'whatsapp_idempotency';

  constructor(db?: Firestore) {
    this.db = db || createFirestoreOutboxClient();
  }

  public async saveInbound(message: PosWhatsAppInboundMessage): Promise<void> {
    const id = createHash('sha256').update(message.providerMessageId).digest('hex');
    const ref = this.db.collection('pos_whatsapp_inbox').doc(id);
    const timestamp = verifiedInboundTimestamp(message,Date.now());
    const windowRef = timestamp === null ? null : this.db.collection('pos_whatsapp_windows')
      .doc(inboundWindowKey(message.wabaId!,message.phoneNumberId!,message.senderPhone));
    await this.db.runTransaction(async tx => {
      if ((await tx.get(ref)).exists) return;
      const previous = windowRef ? (await tx.get(windowRef)).data()?.lastInboundMs : undefined;
      tx.set(ref, omitUndefined({ ...message }));
      if (windowRef && timestamp !== null && (!Number.isSafeInteger(previous) || timestamp > previous)) {
        tx.set(windowRef,{lastInboundMs:timestamp,providerMessageId:message.providerMessageId});
      }
    });
  }

  public async hasRecentInboundForSender(recipientPhone:string,wabaId:string,phoneNumberId:string,now=Date.now()):Promise<boolean> {
    if (!/^\+91[6-9]\d{9}$/.test(recipientPhone) || !/^\d+$/.test(wabaId) || !/^\d+$/.test(phoneNumberId)) return false;
    const snap=await this.db.collection('pos_whatsapp_windows').doc(inboundWindowKey(wabaId,phoneNumberId,recipientPhone.slice(1))).get();
    const timestamp=snap.data()?.lastInboundMs;
    // Small safety margin to avoid starting a provider request as the window expires.
    return Number.isSafeInteger(timestamp) && timestamp>0 && timestamp<=now && now-timestamp < 24*60*60*1000-30_000;
  }

  public async getCommittedPosReceipt(branch:string,billId:string,recipient:string):Promise<{fields:TamilReceiptFields;sale:Sale}|null>{
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(branch)||branch==='ALL'||!/^[A-Za-z0-9_-]{1,128}$/.test(billId))return null;
    const root=this.db.collection('posInventory').doc(branch);
    return this.db.runTransaction(async tx=>{
      const sale=await tx.get(root.collection('sales').doc(billId));
      const ack=await tx.get(root.collection('checkoutCommands').doc(billId));
      const data=sale.data(),fields=committedTamilReceiptFields(data,ack.data(),branch,billId,recipient);
      return fields&&data?{fields,sale:data as Sale}:null;
    });
  }

  public async getCommittedTamilReceiptFields(branch:string,billId:string,recipient:string):Promise<TamilReceiptFields|null>{
    return (await this.getCommittedPosReceipt(branch,billId,recipient))?.fields??null;
  }

  public async getRecentInbound(): Promise<PosWhatsAppInboundMessage[]> {
    const snap = await this.db.collection('pos_whatsapp_inbox').orderBy('receivedAt', 'desc').limit(50).get();
    return snap.docs.map(doc => doc.data() as PosWhatsAppInboundMessage);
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

  public async finishDispatch(
    id: string,
    patch: Pick<DurableWhatsAppOutboxRecord, 'status' | 'providerMessageId' | 'errorMessage'>
  ): Promise<DurableWhatsAppOutboxRecord | null> {
    const ref = this.db.collection(this.outboxCol).doc(id);
    return this.db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const current = snap.data() as DurableWhatsAppOutboxRecord;
      if (current.status !== 'SENDING') return current;
      const updated = omitUndefined({ ...current, ...patch, updatedAt: new Date().toISOString() });
      tx.set(ref, updated);
      return updated;
    });
  }

  public async reconcileProviderStatus(
    providerMessageId: string,
    status: 'DELIVERED' | 'READ' | 'FAILED' | 'SENT',
    callbackId?: string
  ): Promise<void> {
    if (callbackId && /^wa_[a-f0-9-]{36}$/.test(callbackId)) {
      await this.reconcileStatus(callbackId, status, providerMessageId);
      return;
    }
    const result = await this.db.collection(this.outboxCol).where('providerMessageId', '==', providerMessageId).limit(2).get();
    if (result.size === 1) await this.reconcileStatus(result.docs[0].id, status, providerMessageId);
  }

  public async claimCreateOrGet(
    record: Omit<DurableWhatsAppOutboxRecord, 'status' | 'retryCount' | 'createdAt' | 'updatedAt'>,
    initialStatus: WhatsAppDeliveryStatus,
    legacyKey?: string
  ): Promise<{ deduplicated: boolean; record: DurableWhatsAppOutboxRecord }> {
    const idemRef = this.db.collection(this.idemCol).doc(record.idempotencyKey);
    const outboxRef = this.db.collection(this.outboxCol).doc(record.id);

    return this.db.runTransaction(async (tx) => {
      const idemSnap = await tx.get(idemRef);
      if (!idemSnap.exists && legacyKey && /^[^/]{1,256}$/.test(legacyKey) && !['.', '..'].includes(legacyKey) &&
          !/^__.*__$/.test(legacyKey) && legacyKey !== record.idempotencyKey) {
        const previous = await tx.get(this.db.collection(this.idemCol).doc(legacyKey));
        if (previous.exists) {
          const previousId = previous.data()?.outboxId;
          if (!validOutboxId(previousId)) throw Error('Invalid legacy WhatsApp idempotency record; reconciliation required.');
          const saved = await tx.get(this.db.collection(this.outboxCol).doc(previousId));
          const existing = saved.data() as DurableWhatsAppOutboxRecord | undefined;
          if (!existing || existing.id !== previousId || existing.idempotencyKey !== legacyKey) {
            throw Error('Incomplete legacy WhatsApp idempotency record; reconciliation required.');
          }
          if (existing.branchId === record.branchId) {
            assertSameReceiptIntent(existing, record);
            return { deduplicated: true, record: existing };
          }
        }
      }
      if (idemSnap.exists) {
        const existingId = idemSnap.data()?.outboxId;
        if (!validOutboxId(existingId)) throw Error('Invalid WhatsApp idempotency record; reconciliation required.');
        const existingSnap = await tx.get(this.db.collection(this.outboxCol).doc(existingId));
        const existing = existingSnap.data() as DurableWhatsAppOutboxRecord | undefined;
        if (!existing || existing.id !== existingId || existing.idempotencyKey !== record.idempotencyKey) {
          throw Error('Incomplete WhatsApp idempotency record; reconciliation required.');
        }
        assertSameReceiptIntent(existing, record);
        return { deduplicated: true, record: existing };
      }

      // A separate caller-supplied record ID must not overwrite an existing receipt.
      if (!validOutboxId(record.id) || (await tx.get(outboxRef)).exists) {
        throw Error('WhatsApp outbox record ID conflict; reconciliation required.');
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
      if (msg.providerMessageId) {
        return { ok: false, statusCode: 409, error: 'Provider-accepted messages require reconciliation.', record: msg };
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

      if (msg.providerMessageId && providerMessageId && msg.providerMessageId !== providerMessageId) return msg;
      // Prevent out-of-order acknowledgements from downgrading delivery status
      if (msg.status === 'FAILED' && msg.providerMessageId && providerStatus === 'SENT') return msg;
      const deliveryFailureAfterAcceptance = providerStatus === 'FAILED' && msg.status === 'SENT';
      if (!deliveryFailureAfterAcceptance && STATUS_RANK[providerStatus] < STATUS_RANK[msg.status]) {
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
