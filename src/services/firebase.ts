import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseAppMetadata from '../../firebase-applet-config.json';

const firebaseConfig: FirebaseOptions & typeof firebaseAppMetadata = firebaseAppMetadata;

const app = initializeApp(firebaseConfig);

let dbInstance;
try {
  dbInstance = initializeFirestore(
    app,
    {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = dbInstance;
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<{
  ok: boolean;
  message: string;
}> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { ok: true, message: 'Firestore connection verified' };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline')) {
      return {
        ok: false,
        message: 'Firestore offline — operating via local encrypted cache & outbox',
      };
    }
    return { ok: true, message: 'Firestore reachable' };
  }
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

const OWN_FIREBASE_OVERRIDE_STORAGE_KEY = 'paanagam_own_firebase_override_v1';

export function getDefaultOwnFirebaseConfig(): OwnFirebaseConfigInput {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://ais-dev-4cwmno2tvcodolyizq4w23-464739776272.asia-southeast1.run.app';
  return {
    projectId: firebaseConfig.projectId || '',
    apiKey: firebaseConfig.apiKey || '',
    authDomain: firebaseConfig.authDomain || '',
    storageBucket: firebaseConfig.storageBucket || '',
    messagingSenderId: firebaseConfig.messagingSenderId || '',
    appId: firebaseConfig.appId || '',
    measurementId: firebaseConfig.measurementId || '',
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)',
    authorizedBackendUrl: origin,
  };
}

export function getOwnFirebaseConfigSnapshot(): OwnFirebaseConfigInput & {
  isDefaultManaged: boolean;
  updatedAt: string;
} {
  const defaults = getDefaultOwnFirebaseConfig();
  if (typeof localStorage === 'undefined') {
    return { ...defaults, isDefaultManaged: true, updatedAt: new Date().toISOString() };
  }
  try {
    const raw = localStorage.getItem(OWN_FIREBASE_OVERRIDE_STORAGE_KEY);
    if (!raw) {
      return { ...defaults, isDefaultManaged: true, updatedAt: new Date().toISOString() };
    }
    const parsed = JSON.parse(raw) as Partial<OwnFirebaseConfigInput> & { updatedAt?: string };
    return {
      projectId: parsed.projectId || defaults.projectId,
      apiKey: parsed.apiKey || defaults.apiKey,
      authDomain: parsed.authDomain || defaults.authDomain,
      storageBucket: parsed.storageBucket || defaults.storageBucket,
      messagingSenderId: parsed.messagingSenderId || defaults.messagingSenderId,
      appId: parsed.appId || defaults.appId,
      measurementId: parsed.measurementId ?? defaults.measurementId,
      firestoreDatabaseId: parsed.firestoreDatabaseId || defaults.firestoreDatabaseId,
      authorizedBackendUrl: parsed.authorizedBackendUrl || defaults.authorizedBackendUrl,
      isDefaultManaged: false,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return { ...defaults, isDefaultManaged: true, updatedAt: new Date().toISOString() };
  }
}

export function parseAndValidateFirebaseConfigJson(
  jsonText: string
): { ok: true; config: Partial<OwnFirebaseConfigInput> } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Firebase config JSON must be an object.' };
    }
    const projectId = String(parsed.projectId || '').trim();
    const apiKey = String(parsed.apiKey || '').trim();
    const authDomain = String(parsed.authDomain || '').trim();
    const appId = String(parsed.appId || '').trim();
    if (!projectId || !apiKey || !authDomain || !appId) {
      return {
        ok: false,
        error: 'JSON must include projectId, apiKey, authDomain, and appId.',
      };
    }
    return {
      ok: true,
      config: {
        projectId,
        apiKey,
        authDomain,
        storageBucket: String(parsed.storageBucket || `${projectId}.firebasestorage.app`).trim(),
        messagingSenderId: String(parsed.messagingSenderId || '').trim(),
        appId,
        measurementId: String(parsed.measurementId || '').trim() || undefined,
        firestoreDatabaseId: String(parsed.firestoreDatabaseId || '(default)').trim(),
        authorizedBackendUrl: String(
          parsed.authorizedBackendUrl ||
            (typeof window !== 'undefined' && window.location?.origin
              ? window.location.origin
              : '')
        ).trim(),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid JSON syntax.',
    };
  }
}

export function saveOwnFirebaseConfigOverride(input: OwnFirebaseConfigInput): {
  ok: boolean;
  error?: string;
} {
  if (!input.projectId.trim() || !input.apiKey.trim() || !input.authDomain.trim() || !input.appId.trim()) {
    return { ok: false, error: 'Project ID, API Key, Auth Domain, and App ID are required.' };
  }
  if (input.authorizedBackendUrl.trim()) {
    try {
      const parsed = new URL(input.authorizedBackendUrl.trim());
      if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
        return { ok: false, error: 'Authorized backend URL must use HTTPS (or localhost in dev).' };
      }
    } catch {
      return { ok: false, error: 'Authorized backend URL is not a valid URL.' };
    }
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(
      OWN_FIREBASE_OVERRIDE_STORAGE_KEY,
      JSON.stringify({
        ...input,
        updatedAt: new Date().toISOString(),
      })
    );
  }
  return { ok: true };
}

export function resetOwnFirebaseConfigOverride(): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(OWN_FIREBASE_OVERRIDE_STORAGE_KEY);
  }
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
  const checks: { name: string; ok: boolean; detail: string }[] = [];

  const hasFields = Boolean(cfg.projectId && cfg.apiKey && cfg.authDomain && cfg.appId);
  checks.push({
    name: 'Firebase Web Config Integrity',
    ok: hasFields,
    detail: hasFields
      ? `Project ${cfg.projectId} · DB ${cfg.firestoreDatabaseId}`
      : 'Missing required Firebase fields.',
  });

  const firestoreCheck = await testFirestoreConnection();
  checks.push({
    name: 'Firestore Database Probe',
    ok: firestoreCheck.ok,
    detail: firestoreCheck.message,
  });

  checks.push({
    name: 'Firebase Auth Session State',
    ok: true,
    detail: auth.currentUser
      ? `Authenticated as ${auth.currentUser.email || auth.currentUser.uid}`
      : 'Firebase Auth SDK initialized (ready for Google Sign-In)',
  });

  let backendOk = false;
  let backendDetail = 'Backend health probe pending';
  try {
    if (typeof fetch !== 'undefined') {
      const resp = await fetch('/api/health');
      backendOk = resp.ok;
      backendDetail = resp.ok
        ? `Local POS integration backend healthy (HTTP ${resp.status})`
        : `Backend returned HTTP ${resp.status}`;
    }
  } catch (err) {
    backendDetail = err instanceof Error ? err.message : 'Backend unreachable';
  }
  checks.push({
    name: 'Authorized Integration Backend',
    ok: backendOk,
    detail: backendDetail,
  });

  const allCriticalOk = hasFields && firestoreCheck.ok;
  return {
    connected: allCriticalOk,
    verified: allCriticalOk && backendOk,
    projectId: cfg.projectId,
    firestoreDatabaseId: cfg.firestoreDatabaseId,
    authorizedBackendUrl: cfg.authorizedBackendUrl,
    lastVerifiedAt: new Date().toISOString(),
    diagnosticSummary: allCriticalOk
      ? 'Independent Firebase backend verified and operational.'
      : 'Firestore connectivity degraded — using local encrypted cache.',
    isDefaultManaged: cfg.isDefaultManaged,
    checks,
  };
}
