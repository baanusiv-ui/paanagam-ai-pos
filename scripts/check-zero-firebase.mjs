import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

const forbiddenFiles = [
  'firebase.json',
  'firebase.emulator.json',
  'firebase-applet-config.json',
  'firebase-blueprint.json',
  'firestore.rules',
  'src/services/firebase.ts',
  'src/services/posFirestoreTarget.ts',
  '.github/workflows/pos-firebase-audit.yml',
];

const forbiddenDeps = ['firebase', 'firebase-admin', 'firebase-tools', '@firebase/eslint-plugin-security-rules'];

const errors = [];

for (const rel of forbiddenFiles) {
  if (fs.existsSync(path.join(root, rel))) {
    errors.push(`Forbidden Firebase file still exists: ${rel}`);
  }
}

for (const pkgPath of ['package.json', 'supabase-runtime/package.json']) {
  const full = path.join(root, pkgPath);
  if (!fs.existsSync(full)) continue;
  const pkg = JSON.parse(fs.readFileSync(full, 'utf8'));
  const allDeps = {
    ...(pkg.dependencies || {}),
    ...(pkg.devDependencies || {}),
    ...(pkg.optionalDependencies || {}),
  };
  for (const dep of forbiddenDeps) {
    if (dep in allDeps) {
      errors.push(`Forbidden Firebase dependency "${dep}" found in ${pkgPath}`);
    }
  }
  for (const key of Object.keys(pkg.scripts || {})) {
    const val = String(pkg.scripts[key]);
    if (/firebase|firestore\.rules/i.test(val) && !/zero-firebase/i.test(val)) {
      errors.push(`Forbidden Firebase script "${key}": ${val} in ${pkgPath}`);
    }
  }
}

// Scan active source & config directories for Firebase SDK imports or endpoints
const scanDirs = ['src', 'supabase-runtime', 'scripts', 'deploy', 'desktop', '.github/workflows'];
const importPattern = /(?:from\s+['"](?:firebase|firebase-admin|@firebase\/)|import\s*\(\s*['"](?:firebase|firebase-admin|@firebase\/)|firestore\.googleapis\.com|firebaseio\.com|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com)/;
const selfFile = path.normalize(path.join(root, 'scripts/check-zero-firebase.mjs'));

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-supabase-candidate') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (/\.(?:ts|tsx|js|jsx|mjs|cjs|yml|yaml|json|html)$/.test(entry.name)) {
      if (path.normalize(full) === selfFile) continue;
      const content = fs.readFileSync(full, 'utf8');
      if (importPattern.test(content)) {
        errors.push(`Forbidden Firebase SDK/endpoint reference in ${path.relative(root, full)}`);
      }
    }
  }
}

for (const dir of scanDirs) walk(path.join(root, dir));

for (const rootFile of ['server.ts', 'vite.config.ts', 'vite.supabase-candidate.config.ts', 'Dockerfile']) {
  const full = path.join(root, rootFile);
  if (!fs.existsSync(full)) continue;
  const content = fs.readFileSync(full, 'utf8');
  if (importPattern.test(content) || /VITE_FIREBASE_WEB_API_KEY|firebase-applet-config\.json/.test(content)) {
    errors.push(`Forbidden Firebase reference in ${rootFile}`);
  }
}

if (errors.length > 0) {
  console.error('ZERO-FIREBASE GATE FAILED:');
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}

console.log('ZERO-FIREBASE GATE PASSED: no Firebase dependencies, configs, imports, or endpoints found.');
