import { readFile } from 'node:fs/promises';
import { createFirestoreOutboxClient } from '../src/services/firestoreWhatsAppOutbox';
import { assertOpeningEmulator, planOpening, stageOpening } from '../src/services/posOpeningRehearsal';

const [mode, manifestPath, approvalPath, trustPath, ...extra] = process.argv.slice(2);
if (!manifestPath || extra.length || (mode === '--plan' ? approvalPath : mode !== '--stage' || !approvalPath || !trustPath)) {
  throw Error('Use --plan MANIFEST or --stage MANIFEST APPROVALS TRUSTED_PUBLIC_KEYS.');
}
const read = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
const manifest = await read(manifestPath);
if (mode === '--plan') {
  const { sha256, counts, inventory, journalPaise } = planOpening(manifest);
  console.log(JSON.stringify({ sha256, counts, inventory, journalPaise, writes: 0 }));
} else {
  assertOpeningEmulator();
  const db = createFirestoreOutboxClient('demo-paanagam-pos', '(default)');
  try {
    console.log(JSON.stringify(await stageOpening(db, manifest, await read(approvalPath), await read(trustPath))));
  } finally {
    await db.terminate();
  }
}
