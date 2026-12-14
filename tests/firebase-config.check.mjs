import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  assertEmulatorConfig, assertProductionConfig, assertProductionDeployProject, productionDatabase,
  productionProject, readConfig,
} from '../scripts/check-firebase-config.mjs';

function assertEmulatorCommand(command) {
  const flags = name => [...command.matchAll(new RegExp(`(?:^|\\s)--${name}(?:=|\\s+)([^\\s]+)`, 'g'))].map(match => match[1]);
  assert.deepEqual(flags('config'), ['firebase.emulator.json']);
  assert.deepEqual(flags('project'), ['demo-paanagam-pos']);
  assert.ok(!command.includes(productionProject));
}

test('production uses one explicit named Firestore rules target', () => {
  const config = readConfig('firebase.json');
  assertProductionConfig(config);
  assert.equal(readConfig('firebase-applet-config.json').firestoreDatabaseId, productionDatabase);
  assert.equal(existsSync(new URL('../firebase.named.json', import.meta.url)), false);
  const [target] = config.firestore;
  const { database, ...withoutDatabase } = target;
  for (const firestore of [
    withoutDatabase, [withoutDatabase], [{ ...target, database: '' }],
    [{ ...target, database: '(default)' }], [{ ...target, database: 'other-pos-db' }],
    [target, { ...target, database: '(default)' }],
  ]) assert.throws(() => assertProductionConfig({ firestore }));
});

test('deployment hooks reject the emulator file, other projects and emulator environments', () => {
  assertEmulatorConfig(readConfig('firebase.emulator.json'));
  assert.throws(() => assertProductionDeployProject({ GCLOUD_PROJECT: 'demo-paanagam-pos' }));
  assert.throws(() => assertProductionDeployProject({ GCLOUD_PROJECT: productionProject, FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }));
  assert.doesNotThrow(() => assertProductionDeployProject({ GCLOUD_PROJECT: productionProject }));
  const script = fileURLToPath(new URL('../scripts/check-firebase-config.mjs', import.meta.url));
  const denied = spawnSync(process.execPath, [script, '--emulator-deploy'], { encoding: 'utf8' });
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /Deployments from firebase.emulator.json are disabled/);
});

test('emulator commands reject production projects, ambiguous overrides and the deployment file', () => {
  for (const command of [
    `firebase emulators:exec --config firebase.emulator.json --project ${productionProject}`,
    'firebase emulators:exec --config firebase.json --project demo-paanagam-pos',
    'firebase emulators:exec --project demo-paanagam-pos',
    `firebase emulators:exec --config firebase.emulator.json --project demo-paanagam-pos --project=${productionProject}`,
  ]) assert.throws(() => assertEmulatorCommand(command));
});

test('checked-in Firebase CLI commands select their dedicated config and project explicitly', () => {
  const root = new URL('../', import.meta.url);
  const files = ['package.json', ...['.github/workflows/', 'docs/', 'scripts/', 'deploy/'].flatMap(dir =>
    readdirSync(new URL(dir, root), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile() && /\.(?:ya?ml|md|mjs|js|ps1|sh|json|ts)$/.test(entry.name))
      .map(entry => `${entry.parentPath}/${entry.name}`))];
  let emulatorCommands = 0;
  let deployCommands = 0;
  for (const file of files) {
    const source = readFileSync(file === 'package.json' ? new URL(file, root) : file, 'utf8');
    for (const line of source.replace(/(?:\\|`)\r?\n/g, ' ').split(/\r?\n/)) {
      if (/\bfirebase(?:-tools(?:@[^\s]+)?)?\s+emulators:(?:exec|start)\b/.test(line)) {
        assertEmulatorCommand(line);
        emulatorCommands++;
      }
      if (/\bfirebase\s+deploy\b/.test(line)) {
        assert.match(line, /--config firebase\.json --only firestore:rules --project (?:\$project\b|cryptic-form-279508\b)/);
        if (line.includes('--project $project')) assert.match(source, /\$project = 'cryptic-form-279508'/);
        assert.doesNotMatch(line, /firebase\.emulator\.json|\(default\)/);
        deployCommands++;
      }
    }
  }
  assert.ok(emulatorCommands >= 2, 'Expected documented and CI emulator commands.');
  assert.equal(deployCommands, 1, 'Keep one audited rules deployment command.');
});
