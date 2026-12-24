// Supabase-only compatibility module replacing src/services/firebase.ts.
// ZERO Firebase SDK imports, ZERO Firebase network requests.
// Authoritative auth & database live in supabase-runtime/ (Supabase Auth + Postgres + RLS).

export interface User {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
  photoURL: string | null;
  isAnonymous: boolean;
  tenantId: string | null;
  providerData: { providerId: string; email: string | null }[];
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

export interface Auth {
  currentUser: User | null;
}

export const auth: Auth = {
  currentUser: null,
};

export const db: Record<string, unknown> = {};

export const googleProvider = {
  providerId: 'google.com',
  setCustomParameters: (_params: Record<string, string>) => undefined,
};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export function onAuthStateChanged(
  _auth: Auth,
  callback: (user: User | null) => void
): () => void {
  callback(null);
  return () => undefined;
}

export async function signInWithPopup(_auth: Auth, _provider: unknown): Promise<{ user: User }> {
  throw new Error(
    'Direct legacy popup sign-in is retired. Use Supabase Google OAuth via /supabase-candidate.html or the active POS login screen.'
  );
}

export async function signOut(_auth: Auth): Promise<void> {
  auth.currentUser = null;
}

export function collection(_db: unknown, ...segments: string[]) {
  return { kind: 'collection', path: segments.join('/') };
}

export function doc(_db: unknown, ...segments: string[]) {
  return { kind: 'doc', path: segments.join('/') };
}

export function query(ref: unknown, ..._constraints: unknown[]) {
  return ref;
}

export function where(field: string, op: string, value: unknown) {
  return { field, op, value };
}

export function onSnapshot(
  _ref: unknown,
  _onNext: (snapshot: { empty: boolean; docs: { id: string; data: () => any }[]; exists: () => boolean; data: () => any }) => void,
  _onError?: (error: Error) => void
): () => void {
  return () => undefined;
}

export async function setDoc(
  _ref: unknown,
  _data: Record<string, unknown>,
  _options?: { merge?: boolean }
): Promise<void> {
  // Persisted locally by BusinessOSContext encrypted storage/outbox;
  // server-authoritative writes flow through Supabase API routes.
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const message = error instanceof Error ? error.message : String(error);
  throw new Error(JSON.stringify({ error: message, operationType, path, backend: 'supabase-only' }));
}

export async function testFirestoreConnection(): Promise<{
  ok: boolean;
  message: string;
}> {
  try {
    if (typeof fetch !== 'undefined') {
      const resp = await fetch('/api/health');
      return {
        ok: resp.ok,
        message: resp.ok
          ? 'Supabase-only POS backend reachable'
          : `Backend returned HTTP ${resp.status}`,
      };
    }
  } catch {
    // Offline fallback
  }
  return {
    ok: false,
    message: 'Offline — operating via local encrypted cache & outbox',
  };
}

export interface OwnFirebaseConfigInput {
  projectId: string;
  apiKey: string;
  authDomain: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId?: string;
  firestoreDatabaseId: string;
  authorizedBackendUrl: string;
}

export function getDefaultOwnFirebaseConfig(): OwnFirebaseConfigInput {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://pos.96degree.co.in';
  return {
    projectId: 'supabase-only',
    apiKey: '',
    authDomain: '',
    storageBucket: '',
    messagingSenderId: '',
    appId: '',
    measurementId: '',
    firestoreDatabaseId: 'supabase-postgres',
    authorizedBackendUrl: origin,
  };
}

export function getOwnFirebaseConfigSnapshot(): OwnFirebaseConfigInput & {
  isDefaultManaged: boolean;
  updatedAt: string;
} {
  return {
    ...getDefaultOwnFirebaseConfig(),
    isDefaultManaged: true,
    updatedAt: new Date().toISOString(),
  };
}

export function parseAndValidateFirebaseConfigJson(
  _jsonText: string
): { ok: true; config: Partial<OwnFirebaseConfigInput> } | { ok: false; error: string } {
  return {
    ok: false,
    error: 'Firebase configuration has been retired. Paanagam POS runs exclusively on Supabase.',
  };
}

export function saveOwnFirebaseConfigOverride(_input: OwnFirebaseConfigInput): {
  ok: boolean;
  error?: string;
} {
  return {
    ok: false,
    error: 'Firebase configuration overrides are disabled in Supabase-only mode.',
  };
}

export function resetOwnFirebaseConfigOverride(): void {
  // No-op in Supabase-only mode
}

export async function runOwnFirebaseDiagnostics(): Promise<{
  connected: boolean;
  verified: boolean;
  projectId: string;
  firestoreDatabaseId: string;
  authorizedBackendUrl: string;
  lastVerifiedAt: string;
  diagnosticSummary: string;
  isDefaultManaged: boolean;
  checks: { name: string; ok: boolean; detail: string }[];
}> {
  const cfg = getOwnFirebaseConfigSnapshot();
  let backendOk = false;
  let backendDetail = 'Backend health probe pending';
  try {
    if (typeof fetch !== 'undefined') {
      const resp = await fetch('/api/health');
      backendOk = resp.ok;
      backendDetail = resp.ok
        ? `Supabase-only POS backend healthy (HTTP ${resp.status})`
        : `Backend returned HTTP ${resp.status}`;
    }
  } catch (err) {
    backendDetail = err instanceof Error ? err.message : 'Backend unreachable';
  }
  return {
    connected: backendOk,
    verified: backendOk,
    projectId: cfg.projectId,
    firestoreDatabaseId: cfg.firestoreDatabaseId,
    authorizedBackendUrl: cfg.authorizedBackendUrl,
    lastVerifiedAt: new Date().toISOString(),
    diagnosticSummary: backendOk
      ? 'Supabase-only backend verified. Zero Firebase runtime dependencies.'
      : 'Backend unreachable — using local encrypted offline storage.',
    isDefaultManaged: true,
    checks: [
      {
        name: 'Zero-Firebase Enforcement',
        ok: true,
        detail: 'No Firebase SDK, runtime, or fallback present.',
      },
      {
        name: 'Authoritative Backend Health',
        ok: backendOk,
        detail: backendDetail,
      },
    ],
  };
}
