import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export const productionProject = 'cryptic-form-279508';
export const productionDatabase = 'ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3';
const productionHook = 'node scripts/check-firebase-config.mjs --production-deploy';
const emulatorHook = 'node scripts/check-firebase-config.mjs --emulator-deploy';

export function assertProductionConfig(config) {
  assert.deepEqual(config, {
    firestore: [{ database: productionDatabase, rules: 'firestore.rules', predeploy: productionHook }],
  }, 'firebase.json must contain exactly the approved named Firestore rules target.');
}

export function assertEmulatorConfig(config) {
  assert.deepEqual(config, {
    firestore: { rules: 'firestore.rules', predeploy: emulatorHook },
    emulators: {
      auth: { host: '127.0.0.1', port: 9099 },
      firestore: { host: '127.0.0.1', port: 8080 },
    },
  }, 'firebase.emulator.json must use only loopback emulators and default-database rules.');
}

export function assertProductionDeployProject(env) {
  assert.equal(env.GCLOUD_PROJECT, productionProject, 'Firebase CLI resolved an unexpected project.');
  assert.ok(!env.FIRESTORE_EMULATOR_HOST && !env.FIREBASE_AUTH_EMULATOR_HOST,
    'Close the emulator environment before deploying production rules.');
}

export function readConfig(name) {
  return JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const mode = process.argv[2];
  if (mode === '--emulator-deploy') throw Error('Deployments from firebase.emulator.json are disabled.');
  assertProductionConfig(readConfig('firebase.json'));
  assertEmulatorConfig(readConfig('firebase.emulator.json'));
  if (mode === '--production-deploy') {
    assertProductionDeployProject(process.env);
    assert.equal(resolve(process.cwd()), resolve(fileURLToPath(new URL('..', import.meta.url))),
      'Run the rules deploy from the reviewed checkout.');
  } else {
    assert.equal(mode, undefined, 'Unknown Firebase config check option.');
  }
}
