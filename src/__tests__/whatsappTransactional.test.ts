import { describe, expect, it } from 'vitest';
import type { Firestore } from '../services/backendTypes';
import {
  createFirestoreOutboxClient,
  FirestoreWhatsAppOutboxRepository,
} from '../services/firestoreWhatsAppOutbox';

function createInMemoryTransactionalFirestore(): Firestore {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  const getCol = (name: string) => {
    let col = store.get(name);
    if (!col) {
      col = new Map();
      store.set(name, col);
    }
    return col;
  };

  let txChain = Promise.resolve();
  return {
    collection(colName: string) {
      const col = getCol(colName);
      let txChain = Promise.resolve();
  return {
        doc(id: string) {
          let txChain = Promise.resolve();
  return {
            _colName: colName,
            _id: id,
            async get() {
              const data = col.get(id);
              let txChain = Promise.resolve();
  return { exists: data !== undefined, data: () => data };
            },
          };
        },
        async get() {
          return {
            docs: Array.from(col.values()).map((d) => ({ data: () => d })),
          };
        },
      };
    },
    runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const run = txChain.then(async () => {
        const tx = {
          async get(ref: { _colName: string; _id: string }) {
            const data = getCol(ref._colName).get(ref._id);
            return { exists: data !== undefined, data: () => data };
          },
          set(ref: { _colName: string; _id: string }, data: Record<string, unknown>) {
            getCol(ref._colName).set(ref._id, { ...data });
          },
        };
        return fn(tx);
      });
      txChain = run.then(() => undefined, () => undefined);
      return run;
    },
  } as unknown as Firestore;
}

describe('Phase 5E — Firestore Transactional WhatsApp Outbox', () => {
  const getRepo = () => {
    if (process.env.FIRESTORE_EMULATOR_HOST) {
      return new FirestoreWhatsAppOutboxRepository(
        createFirestoreOutboxClient('demo-paanagam-pos', '(default)')
      );
    }
    return new FirestoreWhatsAppOutboxRepository(createInMemoryTransactionalFirestore());
  };

  it('1. atomically deduplicates concurrent claimCreateOrGet calls across instances', async () => {
    const repoA = getRepo();
    const repoB = process.env.FIRESTORE_EMULATOR_HOST ? getRepo() : repoA;
    const base = {
      idempotencyKey: `idem_tx_${Date.now()}`,
      branchId: 'branch_valayapatty',
      recipientPhone: '+919999999999',
      purpose: 'pos_receipt',
      category: 'TRANSACTIONAL' as const,
      format: 'TEXT' as const,
      language: 'en' as const,
      messageBody: 'Receipt',
      consentVerified: true,
      within24hWindow: true,
      createdByUid: 'uid_cashier_1',
      createdByRole: 'CASHIER',
    };

    const [r1, r2] = await Promise.all([
      repoA.claimCreateOrGet({ ...base, id: `wa_tx_1_${Date.now()}` }, 'QUEUED'),
      repoB.claimCreateOrGet({ ...base, id: `wa_tx_2_${Date.now()}` }, 'QUEUED'),
    ]);

    expect(r1.deduplicated !== r2.deduplicated).toBe(true);
  }, process.env.FIRESTORE_EMULATOR_HOST ? 30000 : 5000);

  it('2. blocks UNKNOWN retry (409), enforces backoff (429), and prevents out-of-order downgrade', async () => {
    const repo = getRepo();
    const id = `wa_order_${Date.now()}`;
    await repo.claimCreateOrGet(
      {
        id,
        idempotencyKey: `idem_${id}`,
        branchId: 'branch_valayapatty',
        recipientPhone: '+919999999999',
        purpose: 'pos_receipt',
        category: 'TRANSACTIONAL',
        format: 'TEXT',
        language: 'en',
        messageBody: 'Receipt',
        consentVerified: true,
        within24hWindow: true,
        createdByUid: 'uid_cashier_1',
        createdByRole: 'CASHIER',
      },
      'UNKNOWN'
    );

    const blocked = await repo.claimRetry(id);
    expect(blocked.ok).toBe(false);
    expect(blocked.statusCode).toBe(409);

    const delivered = await repo.reconcileStatus(id, 'DELIVERED', 'wamid.1');
    expect(delivered?.status).toBe('DELIVERED');

    // Out-of-order SENT must not downgrade DELIVERED
    const downgraded = await repo.reconcileStatus(id, 'SENT', 'wamid.1');
    expect(downgraded?.status).toBe('DELIVERED');
  });
});

describe('WhatsApp idempotency integrity', () => {
  function fixture() {
    // Strictly synthetic mock, never reads or writes production.
    const db = createInMemoryTransactionalFirestore();
    const repo = new FirestoreWhatsAppOutboxRepository(db);
    const intent = {
      id: 'synthetic-original', idempotencyKey: 'synthetic-key', branchId: 'synthetic-outlet',
      recipientPhone: '+919999999999', purpose: 'pos_receipt', category: 'TRANSACTIONAL' as const,
      format: 'TEXT' as const, language: 'en' as const, messageBody: 'Synthetic receipt',
      consentVerified: true, within24hWindow: true, createdByUid: 'synthetic-cashier', createdByRole: 'CASHIER',
      billId: 'synthetic-bill',
    };
    return { db, repo, intent };
  }
  it('does not recreate an outbox after an idempotency pointer loses its record', async () => {
    const { db, repo, intent } = fixture();
    await db.runTransaction(async tx => {
      tx.set(db.collection('whatsapp_idempotency').doc(intent.idempotencyKey), { outboxId: 'missing-record' });
    });
    await expect(repo.claimCreateOrGet(intent, 'SENDING')).rejects.toThrow('reconciliation required');
    expect(await repo.getById(intent.id)).toBeNull();
  });
  it('rejects changed branch, recipient and receipt body for an existing key', async () => {
    const { repo, intent } = fixture();
    await repo.claimCreateOrGet(intent, 'SENDING');
    for (const change of [{ branchId: 'other' }, { recipientPhone: '+918888888888' }, { messageBody: 'Different receipt' }]) {
      await expect(repo.claimCreateOrGet({ ...intent, ...change, id: 'synthetic-replacement' }, 'SENDING')).rejects.toThrow('intent conflict');
    }
    expect(await repo.getById('synthetic-replacement')).toBeNull();
    expect((await repo.claimCreateOrGet({ ...intent, id: 'synthetic-replacement' }, 'SENDING')).deduplicated).toBe(true);
  });
  it('does not overwrite an existing receipt with a different idempotency key', async () => {
    const { repo, intent } = fixture();
    await repo.claimCreateOrGet(intent, 'SENDING');
    await expect(repo.claimCreateOrGet({ ...intent, idempotencyKey: 'other-key' }, 'SENDING')).rejects.toThrow('record ID conflict');
    expect((await repo.getById(intent.id))?.idempotencyKey).toBe(intent.idempotencyKey);
  });
  it('preserves a dangling legacy idempotency pointer rather than sending again', async () => {
    const { db, repo, intent } = fixture();
    await db.runTransaction(async tx => {
      tx.set(db.collection('whatsapp_idempotency').doc('legacy-key'), { outboxId: 'missing-legacy' });
    });
    await expect(repo.claimCreateOrGet(intent, 'SENDING', 'legacy-key')).rejects.toThrow('reconciliation required');
    expect(await repo.getById(intent.id)).toBeNull();
  });
});

describe('POS WhatsApp verified inbound window',()=>{
  it('requires scoped provider timestamps and cannot extend a window by duplicate delivery or local receipt time',async()=>{
    const repo=new FirestoreWhatsAppOutboxRepository(createInMemoryTransactionalFirestore());
    const seconds=Math.floor(Date.now()/1000)-5;
    const now=seconds*1000+5000;
    const msg={providerMessageId:'wamid.window-fixture',senderPhone:'919999999999',type:'text',receivedAt:new Date(now).toISOString(),wabaId:'1002',phoneNumberId:'1001',providerTimestampSeconds:String(seconds)};
    expect(await repo.hasRecentInboundForSender('+919999999999','1002','1001',now)).toBe(false);
    await repo.saveInbound({...msg,providerMessageId:'wamid.no-timestamp',providerTimestampSeconds:undefined});
    expect(await repo.hasRecentInboundForSender('+919999999999','1002','1001',now)).toBe(false);
    await repo.saveInbound(msg);
    expect(await repo.hasRecentInboundForSender('+919999999999','1002','1001',now)).toBe(true);
    expect(await repo.hasRecentInboundForSender('+919999999999','1002','1003',now)).toBe(false);
    expect(await repo.hasRecentInboundForSender('+918888888888','1002','1001',now)).toBe(false);
    await repo.saveInbound({...msg,providerTimestampSeconds:String(seconds+1)});
    await repo.saveInbound({...msg,providerMessageId:'wamid.older',providerTimestampSeconds:String(seconds-60)});
    await repo.saveInbound({...msg,providerMessageId:'wamid.future',providerTimestampSeconds:String(seconds+3600)});
    expect(await repo.hasRecentInboundForSender('+919999999999','1002','1001',seconds*1000+86400000-30000)).toBe(false);
  });
});
