import { describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import {
  createWorkspaceBackupSnapshot, encryptBackupEnvelope, decryptOrParseBackupEnvelope,
  legacyWorkspaceRecoveryAllowed,
} from '../services/backupRecoveryService';

const payload = {
  branches: [], products: [{ id: 'synthetic-product', name: 'synthetic-only' }],
  ingredients: [], recipes: [], batches: [], sales: [], journalEntries: [],
  customers: [], employees: [], ecosystemProjects: [],
};
const passphrase = 'synthetic-test-passphrase-2026';
const snapshot = () => createWorkspaceBackupSnapshot({
  label: 'synthetic', createdByUid: 'synthetic', payload, encrypted: true,
});

describe('legacy recovery safety', () => {
  it('permits only isolated development', () => {
    expect(legacyWorkspaceRecoveryAllowed(false, false)).toBe(true);
    expect(legacyWorkspaceRecoveryAllowed(true, false)).toBe(false);
    expect(legacyWorkspaceRecoveryAllowed(false, true)).toBe(false);
    expect(legacyWorkspaceRecoveryAllowed(true, true)).toBe(false);
  });
  it('does not claim plaintext is encrypted', () => {
    expect(snapshot().encrypted).toBe(false);
  });
  it('rejects missing Web Crypto instead of returning plaintext', async () => {
    vi.stubGlobal('crypto', undefined);
    try { await expect(encryptBackupEnvelope(snapshot(), passphrase)).rejects.toThrow('Web Crypto'); }
    finally { vi.unstubAllGlobals(); }
  });
  it('rejects empty, short and built-in backup passphrases', async () => {
    vi.stubGlobal('crypto', webcrypto);
    try {
      for (const p of ['', 'short', 'paanagam-default-backup-key']) {
        await expect(encryptBackupEnvelope(snapshot(), p)).rejects.toThrow('passphrase');
      }
    } finally { vi.unstubAllGlobals(); }
  });
  it('authenticates encrypted envelopes and rejects wrong keys and tampering', async () => {
    vi.stubGlobal('crypto', webcrypto);
    try {
      const snap = snapshot();
      const raw = await encryptBackupEnvelope(snap, passphrase);
      expect(raw).not.toContain('synthetic-only');
      expect((await decryptOrParseBackupEnvelope(raw, passphrase)).snapshot).toEqual(snap);
      expect((await decryptOrParseBackupEnvelope(raw)).ok).toBe(false);
      expect((await decryptOrParseBackupEnvelope(raw, 'another-test-passphrase')).ok).toBe(false);
      const envelope = JSON.parse(raw);
      envelope.cipherB64 = (envelope.cipherB64[0] === 'A' ? 'B' : 'A') + envelope.cipherB64.slice(1);
      expect((await decryptOrParseBackupEnvelope(JSON.stringify(envelope), passphrase)).ok).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
});
