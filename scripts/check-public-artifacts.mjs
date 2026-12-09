import { readdir, readFile, lstat } from 'node:fs/promises';
import { join, relative } from 'node:path';

// Public browser artifacts only. Never scan the private server bundle here.
// Firebase client keys and Supabase publishable/anon keys are not private credentials.
const patterns = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/],
  ['supabase-secret-key', /\bsb_secret_[A-Za-z0-9_-]{20,}/],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/],
  ['aws-access-key-id', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['stripe-live-secret', /\b(?:sk_live|rk_live)_[A-Za-z0-9]{20,}\b/],
  ['openai-or-openrouter-secret', /\bsk-(?:proj-|svcacct-|or-v1-)[A-Za-z0-9_-]{30,}\b/],
  ['credential-bearing-database-url', /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^\s"'<>:@/]+:[^\s"'<>@/]+@/i],
];
const roots = process.argv.slice(2);
if (!roots.length) throw new Error('Explicit public asset roots required.');
let checked = 0;
let failures = 0;
async function inspect(path) {
  const stat = await lstat(path);
  if (stat.isSymbolicLink()) throw new Error('Unexpected symlink in public assets.');
  if (stat.isDirectory()) {
    for (const entry of await readdir(path)) await inspect(join(path, entry));
    return;
  }
  if (!stat.isFile() || !/\.(?:[cm]?js|html?|json|map|rsc|txt|css|xml|svg)$/i.test(path)) return;
  checked++;
  const source = await readFile(path, 'utf8');
  const findings = patterns.filter(([, regex]) => regex.test(source)).map(([name]) => name);
  for (const jwt of source.matchAll(/\beyJ[A-Za-z0-9_-]{8,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}\b/g)) {
    try {
      const payload = JSON.parse(Buffer.from(jwt[1], 'base64url').toString('utf8'));
      if (payload.role === 'service_role') { findings.push('supabase-service-role-jwt'); break; }
    } catch { /* Not a valid JSON JWT payload. */ }
  }
  if (findings.length) {
    failures++;
    const safePath = relative(process.cwd(), path).replace(/[^A-Za-z0-9_./-]/g, '?');
    console.error('Potential private credential in public artifact: ' + safePath + ' [' + [...new Set(findings)].join(', ') + ']');
  }
}
for (const root of roots) await inspect(root);
if (!checked) throw new Error('No public text assets scanned.');
console.log('Scanned ' + checked + ' public text assets; flagged ' + failures + ' files. No credential values logged.');
if (failures) process.exitCode = 1;
