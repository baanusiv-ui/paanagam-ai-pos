import { applicationDefault, deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const projectId = 'cryptic-form-279508';
const databaseId = 'ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3';
let stage = 'environment';
let app: ReturnType<typeof initializeApp> | undefined;
let db: ReturnType<typeof getFirestore> | undefined;
try {
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIRESTORE_HOST ||
      process.env.GOOGLE_AUTH_EMULATOR_HOST || process.env.GCE_METADATA_HOST ||
      process.env.GCE_METADATA_IP) throw Error('Unexpected endpoint override.');
  if (process.env.K_SERVICE) {
    stage = 'runtime identity';
    const expected = process.env.POS_EXPECTED_RUNTIME_ACCOUNT;
    if (!expected || process.env.GOOGLE_APPLICATION_CREDENTIALS) throw Error('Keyless identity required.');
    const response = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email',
      { headers: { 'Metadata-Flavor': 'Google' }, redirect: 'error', signal: AbortSignal.timeout(5000) },
    );
    if (!response.ok || (await response.text()).trim() !== expected) throw Error('Runtime identity mismatch.');
  }
  stage = 'ADC';
  const credential = applicationDefault();
  await credential.getAccessToken();
  stage = 'named Firestore read';
  app = initializeApp({ projectId, credential });
  db = getFirestore(app, databaseId);
  const snapshot = await db.collection('auditLogs').select().limit(1).get();
  console.log(JSON.stringify({ projectId, databaseId, adc: 'verified', documentRead: snapshot.size === 1,
    runtimeIdentity: process.env.K_SERVICE ? 'matched' : 'local ADC' }));
  if (snapshot.empty) process.exitCode = 1;
} catch {
  console.error(JSON.stringify({ projectId, databaseId, failedAt: stage }));
  process.exitCode = 1;
} finally {
  await db?.terminate();
  if (app) await deleteApp(app);
}
