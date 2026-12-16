import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createFirestoreOutboxClient } from '../services/firestoreWhatsAppOutbox';
import { planOpening, stageOpening, type OpeningManifest } from '../services/posOpeningRehearsal';

const sourceSha256 = 'a'.repeat(64);
const manifest: OpeningManifest = {
  version: 1, branchId: 'opening-test', cutoff: '2026-12-26T18:30:00.000Z',
  sourceInventorySha256: sourceSha256, sourceFinancialSha256: sourceSha256,
  expectedInventoryPaise: 0, expectedJournalPaise: 0,
  records: [
    { kind: 'product', id: 'test-product', sourceSha256, data: { id: 'test-product' } },
    { kind: 'ingredient', id: 'test-ingredient', sourceSha256, data: { id: 'test-ingredient', unit: 'kg' } },
    { kind: 'recipe', id: 'test-recipe', sourceSha256, data: { id: 'test-recipe', productId: 'test-product' } },
    { kind: 'staff', id: 'test-owner', sourceSha256,
      data: { uid: 'test-owner', branchId: 'opening-test', role: 'OWNER', active: true } },
  ],
};

describe('opening rehearsal', () => {
  it('produces a stable digest across record order and rejects drift and duplicate rows', () => {
    expect(planOpening({ ...manifest, records: manifest.records.slice().reverse() }).sha256)
      .toBe(planOpening(manifest).sha256);
    expect(() => planOpening({ ...manifest, expectedInventoryPaise: 1 })).toThrow('control totals');
    expect(() => planOpening({ ...manifest, records: [...manifest.records, manifest.records[0]] })).toThrow('Duplicate');
  });

  it.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('requires independent signatures and preserves create-only staged evidence', async () => {
    const db = createFirestoreOutboxClient('demo-paanagam-pos', '(default)');
    const rehearsal = { ...manifest, branchId: 'opening-' + crypto.randomUUID(), records: structuredClone(manifest.records) };
    rehearsal.records[3].data.branchId = rehearsal.branchId;
    const attest = (input: OpeningManifest) => ['test-owner', 'independent-reviewer'].map(operatorId => {
      const { publicKey, privateKey } = generateKeyPairSync('ed25519');
      const message = Buffer.from('paanagam-pos-opening-v1:' + planOpening(input).sha256);
      return { operatorId, signature: sign(null, message, privateKey).toString('base64'),
        publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
    });
    const proof = attest(rehearsal);
    try {
      await expect(stageOpening(db, rehearsal, proof, [proof[0], { ...proof[0], operatorId: 'independent-reviewer' }]))
        .rejects.toThrow('separate trusted');
      const approvals = proof.map(({ operatorId, signature }) => ({ operatorId, signature }));
      const attempts = await Promise.all([stageOpening(db, rehearsal, approvals, proof), stageOpening(db, rehearsal, approvals, proof)]);
      expect(attempts.map(result => result.created).sort()).toEqual([false, true]);
      const changed = { ...rehearsal, cutoff: '2026-12-26T18:30:01.000Z' };
      const newProof = attest(changed);
      await expect(stageOpening(db, changed, newProof.map(({ operatorId, signature }) => ({ operatorId, signature })), newProof))
        .rejects.toThrow('conflicts');
      expect((await db.collection('posInventory').doc(rehearsal.branchId).get()).exists).toBe(false);
    } finally {
      await db.recursiveDelete(db.collection('posOpeningRehearsals').doc(rehearsal.branchId));
      await db.terminate();
    }
  }, 60000); // Emulator transaction retries and cleanup can exceed the unit-test timeout.
});
