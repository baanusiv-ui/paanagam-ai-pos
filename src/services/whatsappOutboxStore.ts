import fs from 'fs';
import path from 'path';

export type WhatsAppDeliveryStatus =
  | 'DISABLED'
  | 'PENDING'
  | 'QUEUED'
  | 'SENDING'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'FAILED'
  | 'UNKNOWN'
  | 'CANCELLED';

export interface DurableWhatsAppOutboxRecord {
  id: string;
  idempotencyKey: string;
  branchId: string;
  billId?: string;
  billNumber?: string;
  recipientPhone: string;
  purpose: string;
  category: 'TRANSACTIONAL' | 'MARKETING';
  format: 'TEXT' | 'PDF' | 'LINK' | 'TEMPLATE';
  language: 'en' | 'ta' | 'bilingual';
  templateName?: string;
  tamilReceiptFields?: [string,string,string,string,string];
  receiptTransport?: 'COMPOSIO';
  messageBody: string;
  status: WhatsAppDeliveryStatus;
  consentVerified: boolean;
  within24hWindow: boolean;
  providerMessageId?: string;
  errorMessage?: string;
  retryCount: number;
  nextRetryAt?: string;
  createdByUid: string;
  createdByRole: string;
  createdAt: string;
  updatedAt: string;
}

export interface DurableWhatsAppStoreSnapshot {
  outbox: DurableWhatsAppOutboxRecord[];
  auditLog: { id: string; actorRole: string; action: string; at: string }[];
}

export interface GatewayDispatchResult {
  ok: boolean;
  statusCode: number;
  providerMessageId?: string;
  errorMessage?: string;
  ambiguous?: boolean;
}

export class DurableWhatsAppOutboxStore {
  private readonly filePath: string;
  private readonly inFlightKeys = new Set<string>();
  private state: DurableWhatsAppStoreSnapshot = { outbox: [], auditLog: [] };

  constructor(filePath?: string) {
    this.filePath =
      filePath || path.resolve(process.cwd(), '.paanagam-whatsapp-outbox.json');
    this.loadFromDisk();
    this.recoverInterruptedDeliveries();
  }

  private loadFromDisk(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<DurableWhatsAppStoreSnapshot>;
        this.state = {
          outbox: Array.isArray(parsed.outbox) ? parsed.outbox : [],
          auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog : [],
        };
      }
    } catch {
      this.state = { outbox: [], auditLog: [] };
    }
  }

  private persistToDisk(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  /**
   * On server restart, any record left in SENDING is moved to UNKNOWN
   * (so it is never blindly auto-retried without reconciliation).
   */
  public recoverInterruptedDeliveries(): number {
    let recovered = 0;
    const now = new Date().toISOString();
    for (const item of this.state.outbox) {
      if (item.status === 'SENDING') {
        item.status = 'UNKNOWN';
        item.errorMessage =
          item.errorMessage || 'Server restarted mid-dispatch; reconciliation required.';
        item.updatedAt = now;
        recovered += 1;
      }
    }
    if (recovered > 0) {
      this.persistToDisk();
    }
    return recovered;
  }

  public getOutbox(): DurableWhatsAppOutboxRecord[] {
    return this.state.outbox;
  }

  public findById(id: string): DurableWhatsAppOutboxRecord | undefined {
    return this.state.outbox.find((m) => m.id === id);
  }

  public findByIdempotencyKey(key: string): DurableWhatsAppOutboxRecord | undefined {
    return this.state.outbox.find((m) => m.idempotencyKey === key);
  }

  public recordAudit(actorRole: string, action: string): void {
    this.state.auditLog.unshift({
      id: `wa_audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorRole,
      action,
      at: new Date().toISOString(),
    });
    this.state.auditLog = this.state.auditLog.slice(0, 500);
    this.persistToDisk();
  }

  public async enqueueAndDispatch(
    record: Omit<DurableWhatsAppOutboxRecord, 'status' | 'retryCount' | 'createdAt' | 'updatedAt'>,
    options: {
      enabled: boolean;
      mockMode: boolean;
      dispatcher?: (rec: DurableWhatsAppOutboxRecord) => Promise<GatewayDispatchResult>;
    }
  ): Promise<{ deduplicated: boolean; inFlightConflict?: boolean; record: DurableWhatsAppOutboxRecord }> {
    const existing = this.findByIdempotencyKey(record.idempotencyKey);
    if (existing) {
      return { deduplicated: true, record: existing };
    }

    if (this.inFlightKeys.has(record.idempotencyKey)) {
      const placeholder: DurableWhatsAppOutboxRecord = {
        ...record,
        status: 'QUEUED',
        retryCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      return { deduplicated: true, inFlightConflict: true, record: placeholder };
    }

    this.inFlightKeys.add(record.idempotencyKey);
    try {
      const now = new Date().toISOString();
      const entry: DurableWhatsAppOutboxRecord = {
        ...record,
        status: options.enabled ? 'QUEUED' : 'DISABLED',
        retryCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      this.state.outbox.unshift(entry);
      this.persistToDisk();

      if (!options.enabled) {
        return { deduplicated: false, record: entry };
      }

      if (options.mockMode || !options.dispatcher) {
        entry.status = 'SENT';
        entry.providerMessageId = `mock_${entry.id}`;
        entry.updatedAt = new Date().toISOString();
        this.persistToDisk();
        return { deduplicated: false, record: entry };
      }

      entry.status = 'SENDING';
      entry.updatedAt = new Date().toISOString();
      this.persistToDisk();

      const res = await options.dispatcher(entry);
      if (res.ok) {
        entry.status = 'SENT';
        entry.providerMessageId = res.providerMessageId || entry.providerMessageId;
        entry.errorMessage = undefined;
      } else if (res.ambiguous || res.statusCode >= 500 || res.statusCode === 408) {
        entry.status = 'UNKNOWN';
        entry.errorMessage = res.errorMessage || `Ambiguous gateway response (HTTP ${res.statusCode})`;
      } else {
        entry.status = 'FAILED';
        entry.errorMessage = res.errorMessage || `Gateway rejected (HTTP ${res.statusCode})`;
      }
      entry.updatedAt = new Date().toISOString();
      this.persistToDisk();
      return { deduplicated: false, record: entry };
    } finally {
      this.inFlightKeys.delete(record.idempotencyKey);
    }
  }

  public async retryDelivery(
    id: string,
    options: {
      enabled: boolean;
      mockMode: boolean;
      dispatcher?: (rec: DurableWhatsAppOutboxRecord) => Promise<GatewayDispatchResult>;
    }
  ): Promise<{ ok: boolean; statusCode: number; error?: string; record?: DurableWhatsAppOutboxRecord }> {
    const msg = this.findById(id);
    if (!msg) {
      return { ok: false, statusCode: 404, error: 'Message not found.' };
    }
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

    msg.retryCount += 1;
    const backoffMs = Math.min(300_000, 1000 * Math.pow(2, msg.retryCount - 1));
    msg.nextRetryAt = new Date(Date.now() + backoffMs).toISOString();
    msg.updatedAt = new Date().toISOString();

    if (!options.enabled) {
      msg.status = 'DISABLED';
      this.persistToDisk();
      return { ok: true, statusCode: 200, record: msg };
    }

    if (options.mockMode || !options.dispatcher) {
      msg.status = 'SENT';
      msg.errorMessage = undefined;
      this.persistToDisk();
      return { ok: true, statusCode: 200, record: msg };
    }

    msg.status = 'SENDING';
    this.persistToDisk();

    const res = await options.dispatcher(msg);
    if (res.ok) {
      msg.status = 'SENT';
      msg.providerMessageId = res.providerMessageId || msg.providerMessageId;
      msg.errorMessage = undefined;
    } else if (res.ambiguous || res.statusCode >= 500 || res.statusCode === 408) {
      msg.status = 'UNKNOWN';
      msg.errorMessage = res.errorMessage || `Ambiguous gateway response (HTTP ${res.statusCode})`;
    } else {
      msg.status = 'FAILED';
      msg.errorMessage = res.errorMessage || `Gateway rejected (HTTP ${res.statusCode})`;
    }
    msg.updatedAt = new Date().toISOString();
    this.persistToDisk();
    return { ok: res.ok, statusCode: res.ok ? 200 : res.statusCode, record: msg };
  }

  public reconcileStatus(
    id: string,
    providerStatus: 'DELIVERED' | 'READ' | 'FAILED' | 'SENT',
    providerMessageId?: string
  ): DurableWhatsAppOutboxRecord | null {
    const msg = this.findById(id);
    if (!msg) return null;
    msg.status = providerStatus;
    if (providerMessageId) msg.providerMessageId = providerMessageId;
    if (providerStatus !== 'FAILED') msg.errorMessage = undefined;
    msg.updatedAt = new Date().toISOString();
    this.persistToDisk();
    return msg;
  }
}
