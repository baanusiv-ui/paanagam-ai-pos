import { createFirestoreOutboxClient } from '../src/services/firestoreWhatsAppOutbox';
import { assertFinishedInventoryDigest, assertInventoryBaseline } from '../src/services/posInventoryBaseline';
import type { InventoryBaselineManifest } from '../src/services/posInventoryBaseline';
import type { ValuedFinishedLot } from '../src/engines/sharedFinishedStock';
import type { Ingredient, PurchaseBatch } from '../src/types/domain';
import type { CollectionReference } from 'firebase-admin/firestore';

const projectId = 'demo-paanagam-pos';
const emulator = process.env.FIRESTORE_EMULATOR_HOST;
if (process.argv.length !== 3 || process.argv[2] !== '--dry-run' ||
    !emulator || !/^(localhost|127\.0\.0\.1):[1-9]\d{0,4}$/.test(emulator) ||
    process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== projectId ||
    process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_PROJECT_ID !== projectId) {
  throw new Error('Use --dry-run with a loopback Firestore emulator and the demo-paanagam-pos project.');
}

const db = createFirestoreOutboxClient(projectId, '(default)');
const counts = new Map<string, number>();
async function inventoryCollections(collection: CollectionReference, pattern: string): Promise<void> {
  const references = await collection.listDocuments();
  let count = 0;
  for (let offset = 0; offset < references.length; offset += 200) {
    const documents = await db.getAll(...references.slice(offset, offset + 200));
    count += documents.filter(doc => doc.exists).length;
  }
  counts.set(pattern, (counts.get(pattern) ?? 0) + count);
  for (const reference of references) {
    for (const child of await reference.listCollections()) {
      await inventoryCollections(child, pattern + '/{doc}/' + child.id);
    }
  }
}

try {
  for (const collection of await db.listCollections()) {
    await inventoryCollections(collection, collection.id);
  }
  const ingredients = (await db.collection('ingredients').get()).docs.map(doc => doc.data() as Ingredient);
  const inventories = await db.collection('posInventory').get();
  const quarantine: { path: string; reason: string }[] = [];
  let verifiedOperationalInventories = 0;
  let balancedJournals = 0;
  for (const inventory of inventories.docs) {
    const [lots, finished, journals] = await Promise.all([
      inventory.ref.collection('lots').get(),
      inventory.ref.collection('finishedGoods').get(),
      inventory.ref.collection('journals').get(),
    ]);
    try {
      const manifest = inventory.data() as InventoryBaselineManifest;
      assertInventoryBaseline(manifest, inventory.id, ingredients, lots.docs.map(doc => doc.data() as PurchaseBatch));
      assertFinishedInventoryDigest(manifest, finished.docs.map(doc => doc.data() as ValuedFinishedLot));
      verifiedOperationalInventories += 1;
    } catch {
      quarantine.push({ path: inventory.ref.path, reason: 'Operational inventory fails baseline or finished-stock validation' });
    }
    for (const journal of journals.docs) {
      const data = journal.data();
      const lines: unknown[] = Array.isArray(data.lines) ? data.lines : [];
      let debit = 0;
      let credit = 0;
      let validLines = lines.length >= 2;
      for (const entry of lines) {
        const line = entry as { debitPaise?: number; creditPaise?: number } | null;
        const d = line?.debitPaise;
        const c = line?.creditPaise;
        if (typeof d !== 'number' || typeof c !== 'number' || !Number.isSafeInteger(d) ||
            !Number.isSafeInteger(c) || d < 0 || c < 0 || (d === 0) === (c === 0)) {
          validLines = false;
          break;
        }
        debit += d;
        credit += c;
      }
      if (!validLines || data.branchId !== inventory.id || !Number.isSafeInteger(debit) ||
          !Number.isSafeInteger(credit) || debit !== credit ||
          debit !== data.totalDebitPaise || credit !== data.totalCreditPaise) {
        quarantine.push({ path: journal.ref.path, reason: 'Invalid or unbalanced journal totals' });
      } else {
        balancedJournals += 1;
      }
    }
  }
  console.log(JSON.stringify({
    version: 1,
    mode: 'emulator-discovery',
    projectId,
    databaseId: '(default)',
    counts: Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b))),
    verifiedOperationalInventories,
    balancedJournals,
    quarantine,
    writes: 0,
    cutoverVerified: false,
  }, null, 2));
  if (quarantine.length) process.exitCode = 2;
} finally {
  await db.terminate();
}
