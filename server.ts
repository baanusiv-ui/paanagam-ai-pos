import {assertCheckoutRequestScope} from './src/services/sharedOfflineCheckout';
import { filterLegacyTelemetry, safeCsvCell } from './src/services/legacyTelemetryRead';
import { createIntelligenceExportVerifier, createSharedIntelligenceExportVerifier } from './src/services/intelligenceExportAuth';
import { createFirestoreExportNonceClaim } from './src/services/intelligenceExportReplayStore';
import { deliverLegacyTelemetry } from './src/services/legacyTelemetryDelivery';
import { jsPDF } from 'jspdf';
import { getAuth } from 'firebase-admin/auth';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { PAANAGAM_DEMO_DATASET } from './src/data/demoChatDataSource';
import { CURATED_101_SOP_RECIPES } from './src/data/curated101SopRecipes';
import { SEED_PRODUCTS } from './src/data/seedData';
import { PosSharedCheckoutRepository } from './src/services/posSharedCheckoutRepository';
import { sharedRehearsalEnabled, assertRehearsalSession, approvedPostingKey } from './src/services/sharedRehearsalGate';
import { PosStockAuditRepository } from './src/services/posStockAuditRepository';
import { PosProcurementRepository, ProcurementError } from './src/services/posProcurementRepository';
import type { UserRole } from './src/types/domain';
import { DurableWhatsAppOutboxStore, type DurableWhatsAppOutboxRecord } from './src/services/whatsappOutboxStore';
import { FirestoreWhatsAppOutboxRepository, createFirestoreOutboxClient } from './src/services/firestoreWhatsAppOutbox';
import { formatWhatsAppReceiptText } from './src/engines/posEngine';
import { POS_TAMIL_RECEIPT_TEMPLATE, canonicalPosReceiptKey, renderTamilReceiptSummary, type TamilReceiptFields } from './src/services/posTamilReceiptTemplate';
import { posWhatsAppTransport, getPosComposioConfig, verifyPosComposioSender, dispatchPosComposioReceipt } from './src/services/posComposioWhatsApp';
import { CatalogueRecoveryError, PosCatalogueRecoveryRepository } from './src/services/posRecoveryRehearsalRepository';
import { PosMasterBootstrapRepository } from './src/services/posMasterBootstrapRehearsal';
import { validateFiveProductRecoveryPreview, validateProductCatalogue } from './src/services/productCatalogue';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});

const ALLOWED_WEB_ORIGINS = new Set([
  'https://96degree.co.in',
  'https://www.96degree.co.in',
  'https://pos.96degree.co.in',
  'http://localhost:3000',
  'http://localhost:5173',
]);

app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = String(req.headers.origin || '').trim();
  if (origin && ALLOWED_WEB_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-signature, x-timestamp, x-nonce, x-key-id, x-tenant-scope');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});
app.use('/api/ai/extract-document', express.json({ limit: '12mb' }));
app.use(
  express.json({
    limit: '2mb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
    },
  })
);

const PORT = Number(process.env.PORT || 3000);
// The production bundle also runs in production mode when NODE_ENV is unset.
const IS_PRODUCTION = process.env.NODE_ENV === 'production' || import.meta.url.endsWith('/server.mjs');
if (IS_PRODUCTION && (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST)) {
  throw new Error('Firebase emulators cannot be used by the production server.');
}

// Provider exceptions may contain secrets, request bodies or customer data.
function safeProviderError(err: unknown, fallback: string): string {
  return !IS_PRODUCTION && err instanceof Error ? err.message : fallback;
}

function loadFirebaseAppletMetadata(): { projectId: string; firestoreDatabaseId: string } {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string; firestoreDatabaseId?: string };
    return {
      projectId: parsed.projectId || 'cryptic-form-279508',
      firestoreDatabaseId:
        parsed.firestoreDatabaseId || 'ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3',
    };
  } catch {
    return {
      projectId: 'cryptic-form-279508',
      firestoreDatabaseId: 'ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3',
    };
  }
}

const FIREBASE_APP_META = loadFirebaseAppletMetadata();
const PRODUCTION_APP_URL = (process.env.PRODUCTION_APP_URL || '').trim().replace(/\/$/, '');
const RUNTIME_APP_URL =
  PRODUCTION_APP_URL || (process.env.APP_URL || '').trim().replace(/\/$/, '');

// =====================================================================
// SERVER-SIDE GEMINI CLIENT (API Key stays strictly in process.env)
// =====================================================================
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// =====================================================================
// SERVER-SIDE WHATSAPP BUSINESS STATE (Disabled by default)
// Never stores secrets in client bundles or browser storage
// =====================================================================
interface ServerWhatsAppOutboxRecord {
  id: string;
  idempotencyKey: string;
  branchId: string;
  billId?: string;
  billNumber?: string;
  recipientPhone: string;
  purpose: string;
  category: 'TRANSACTIONAL' | 'MARKETING';
  format: 'TEXT' | 'PDF' | 'LINK' | 'TEMPLATE';
  language: 'en' | 'ta' | 'bilingual';
  templateName?: string;
  messageBody: string;
  status:
    | 'DISABLED'
    | 'PENDING'
    | 'QUEUED'
    | 'SENDING'
    | 'SENT'
    | 'DELIVERED'
    | 'READ'
    | 'FAILED'
    | 'UNKNOWN'
    | 'CANCELLED';
  consentVerified: boolean;
  within24hWindow: boolean;
  providerMessageId?: string;
  errorMessage?: string;
  retryCount: number;
  createdByUid: string;
  createdByRole: string;
  createdAt: string;
  updatedAt: string;
}

export const whatsappOutboxStore = new DurableWhatsAppOutboxStore();
export const firestoreOutboxRepo: FirestoreWhatsAppOutboxRepository | null = (() => {
  if (IS_PRODUCTION || process.env.FIRESTORE_EMULATOR_HOST) {
    return new FirestoreWhatsAppOutboxRepository();
  }
  return null;
})();

const serverWhatsAppState = {
  enabled: process.env.WHATSAPP_INTEGRATION_ENABLED === 'true', // false by default
  mockMode: process.env.WHATSAPP_MOCK_MODE !== 'false', // true by default for safe dev/testing
  platform: 'Cloud API' as const,
  qualityRating: 'Green' as const,
  routingChannel: posWhatsAppTransport(process.env),
  displayName: process.env.WHATSAPP_DISPLAY_NAME || 'Paanagam',
  displayNumber: process.env.WHATSAPP_DISPLAY_NUMBER || '+91 94887 13616',
  wabaId: process.env.WHATSAPP_WABA_ID || '1153607770460877',
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '1538899789298059',
  metaAppId: process.env.META_APP_ID || '2778182889262054',
  businessPortfolioId: process.env.META_BUSINESS_PORTFOLIO_ID || '1220162205109484',
  selectedReceiptTemplate: 'paanagam_pos_receipt_utility_v1',
  lastHealthCheckAt: null as string | null,
  backendReachable: false,
  tokenStatus: 'NOT_CONFIGURED' as 'NOT_CONFIGURED' | 'VALID' | 'EXPIRED' | 'MOCK',
  outbox: whatsappOutboxStore.getOutbox() as ServerWhatsAppOutboxRecord[],
  auditLog: [] as { id: string; actorRole: string; action: string; at: string }[],
};

const DISALLOWED_ECOSYSTEM_PATTERNS = [
  'whatsapp-ai-crm',
  'whatsapp-ai-crm-api',
  'jothyexports-ai/whatsapp',
  'auth0.com',
  'dev-majbi7q6xe7tzekc',
];

function containsDisallowedExternalTarget(value: string): boolean {
  const lower = value.toLowerCase();
  return DISALLOWED_ECOSYSTEM_PATTERNS.some((pat) => lower.includes(pat));
}

function isAiStudioEditorUrl(value: string): boolean {
  try {
    return new URL(value.trim()).hostname.toLowerCase() === 'aistudio.google.com';
  } catch {
    return value.toLowerCase().includes('aistudio.google.com');
  }
}

// Ephemeral or env-backed AES-256-GCM key for server-side-only secret vault
const SERVER_VAULT_KEY = process.env.VAULT_MASTER_KEY
  ? crypto.createHash('sha256').update(process.env.VAULT_MASTER_KEY).digest()
  : crypto.randomBytes(32);

interface EncryptedSecretBox {
  iv: string;
  tag: string;
  cipherText: string;
  tailMask: string;
}

const encryptedCredentialVault: Partial<
  Record<'intelligenceSharedSecret', EncryptedSecretBox>
> = {};

function sealSecret(plaintext: string): EncryptedSecretBox {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', SERVER_VAULT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const tailMask = plaintext.length > 4 ? `••••${plaintext.slice(-4)}` : '••••';
  return {
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    cipherText: encrypted.toString('hex'),
    tailMask,
  };
}

function unsealSecret(box?: EncryptedSecretBox): string | undefined {
  if (!box) return undefined;
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      SERVER_VAULT_KEY,
      Buffer.from(box.iv, 'hex')
    );
    decipher.setAuthTag(Buffer.from(box.tag, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(box.cipherText, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return undefined;
  }
}

function getEffectiveIntelligenceSharedSecret(): string | undefined {
  return (
    process.env.PAANAGAM_INTELLIGENCE_SECRET ||
    unsealSecret(encryptedCredentialVault.intelligenceSharedSecret)
  );
}

function getEffectiveHmacSecret(): string | undefined {
  return (
    process.env.PAANAGAM_HMAC_SECRET ||
    process.env.PAANAGAM_INTELLIGENCE_SECRET ||
    process.env.PAANAGAM_POS_SERVICE_TOKEN ||
    unsealSecret(encryptedCredentialVault.intelligenceSharedSecret)
  );
}

function getEffectiveServiceTokens(): string[] {
  return [
    process.env.PAANAGAM_POS_SERVICE_TOKEN,
    process.env.PAANAGAM_INTELLIGENCE_SECRET,
    process.env.PAANAGAM_HMAC_SECRET,
    unsealSecret(encryptedCredentialVault.intelligenceSharedSecret),
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim());
}

function constantTimeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

interface ScopedAuthClaims {
  sub: string;
  role: string;
  branchId: string;
  scopes: string[];
  kind: 'SCOPED_SESSION' | 'SERVICE_TOKEN' | 'HMAC';
  iat: number;
  exp: number;
  firebaseAuthTime?: number;
}

const replayNonceWindowMs = 5 * 60 * 1000;
const replayNonceCache = new Map<string, number>();

function pruneReplayNonces(): void {
  const now = Date.now();
  for (const [nonce, ts] of replayNonceCache.entries()) {
    if (now - ts > replayNonceWindowMs) {
      replayNonceCache.delete(nonce);
    }
  }
}

function issueScopedToken(params: {
  sub: string;
  role: string;
  branchId: string;
  scopes: string[];
  ttlSeconds?: number;
  firebaseAuthTime?: number;
}): { token: string; expiresInSeconds: number } {
  const ttl = params.ttlSeconds || 3600;
  const nowSec = Math.floor(Date.now() / 1000);
  const claims: ScopedAuthClaims = {
    sub: params.sub,
    role: params.role.toUpperCase(),
    branchId: params.branchId || 'branch_valayapatty',
    scopes: params.scopes,
    kind: 'SCOPED_SESSION',
    iat: nowSec,
    exp: nowSec + ttl,
    firebaseAuthTime: params.firebaseAuthTime,
  };
  const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SERVER_VAULT_KEY).update(payload).digest('base64url');
  return { token: `pnm_${payload}.${sig}`, expiresInSeconds: ttl };
}

function verifyScopedToken(token: string): ScopedAuthClaims | null {
  if (!token.startsWith('pnm_')) return null;
  const raw = token.slice(4);
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const payload = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac('sha256', SERVER_VAULT_KEY)
    .update(payload)
    .digest('base64url');
  if (!constantTimeMatch(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as ScopedAuthClaims;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= nowSec) return null;
    if (!parsed.sub || !parsed.role) return null;
    return parsed;
  } catch {
    return null;
  }
}

function posFirebaseAuth() {
  const projectId = process.env.FIREBASE_AUTH_EMULATOR_HOST && !IS_PRODUCTION
    ? process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || 'demo-paanagam-pos'
    : FIREBASE_APP_META.projectId;
  const app = getApps().find(candidate => candidate.name === 'paanagam-pos-auth') ??
    initializeApp({ projectId, credential: applicationDefault() }, 'paanagam-pos-auth');
  return getAuth(app);
}

const posStaffRoles = new Set([
  'SUPER_ADMIN', 'OWNER', 'ADMIN', 'FRANCHISE_OWNER', 'BRANCH_MANAGER',
  'ACCOUNTANT', 'INVENTORY_MANAGER', 'PURCHASE_MANAGER', 'MARKETING_MANAGER',
  'CASHIER', 'KITCHEN_STAFF', 'HOUSEKEEPING_STAFF', 'MAINTENANCE_STAFF', 'AUDITOR',
]);

async function getActivePosStaff(uid: string) {
  const db = createFirestoreOutboxClient();
  const profile = (await db.collection('users').doc(uid).get()).data();
  if (!profile || profile.uid !== uid || profile.active !== true ||
      !posStaffRoles.has(profile.role) || typeof profile.branchId !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(profile.branchId) || profile.branchId === 'ALL') {
    return null;
  }
  const branch = await db.collection('branches').doc(profile.branchId).get();
  if (!branch.exists || branch.get('active') === false) return null;
  return { role: profile.role as string, branchId: profile.branchId as string };
}

function buildHmacSignature(params: {
  secret: string;
  timestamp: string;
  nonce: string;
  method: string;
  path: string;
  rawBody: string;
}): string {
  const canonical = `${params.timestamp}.${params.nonce}.${params.method.toUpperCase()}.${params.path}.${params.rawBody}`;
  return crypto.createHmac('sha256', params.secret).update(canonical, 'utf8').digest('hex');
}

function parseTimestampMs(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{10}$/.test(trimmed)) return Number(trimmed) * 1000;
  if (/^\d{13}$/.test(trimmed)) return Number(trimmed);
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

function verifyHmacRequest(req: Request): {
  present: boolean;
  ok: boolean;
  status?: number;
  error?: string;
} {
  const sigHeader = String(req.headers['x-paanagam-signature'] || '').trim();
  if (!sigHeader) return { present: false, ok: false };

  const hmacSecret = getEffectiveHmacSecret();
  if (!hmacSecret) {
    return {
      present: true,
      ok: false,
      status: 401,
      error: 'HMAC secret is not configured on this server.',
    };
  }

  const tsRaw = String(req.headers['x-paanagam-timestamp'] || '').trim();
  const tsMs = parseTimestampMs(tsRaw);
  if (tsMs === null || Math.abs(Date.now() - tsMs) > replayNonceWindowMs) {
    return {
      present: true,
      ok: false,
      status: 401,
      error: 'HMAC timestamp missing or outside the 300s replay protection window.',
    };
  }

  const nonce = String(
    req.headers['x-paanagam-nonce'] || req.headers['idempotency-key'] || ''
  ).trim();
  if (!nonce) {
    return {
      present: true,
      ok: false,
      status: 401,
      error: 'X-Paanagam-Nonce (or Idempotency-Key) header is required with HMAC authentication.',
    };
  }

  pruneReplayNonces();
  if (replayNonceCache.has(nonce)) {
    return {
      present: true,
      ok: false,
      status: 409,
      error: 'Replay detected: HMAC nonce has already been consumed.',
    };
  }

  const rawBody = (req as Request & { rawBody?: string }).rawBody || '';
  const pathOnly = req.originalUrl.split('?')[0];
  const expectedCanonicalHex = buildHmacSignature({
    secret: hmacSecret,
    timestamp: tsRaw,
    nonce,
    method: req.method,
    path: pathOnly,
    rawBody,
  });
  const legacyHex = crypto
    .createHmac('sha256', hmacSecret)
    .update(`${tsRaw}.${rawBody}`, 'utf8')
    .digest('hex');

  const normalizedSig = sigHeader.replace(/^sha256=/i, '').trim().toLowerCase();
  const matches =
    constantTimeMatch(normalizedSig, expectedCanonicalHex.toLowerCase()) ||
    constantTimeMatch(normalizedSig, legacyHex.toLowerCase());

  if (!matches) {
    return { present: true, ok: false, status: 401, error: 'Invalid HMAC signature.' };
  }

  replayNonceCache.set(nonce, Date.now());
  return { present: true, ok: true };
}

type AuthenticatedRequest = Request & { authClaims?: ScopedAuthClaims };

async function requireProtectedAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const hmacCheck = verifyHmacRequest(req);
  if (hmacCheck.present) {
    if (!hmacCheck.ok) {
      res.status(hmacCheck.status || 401).json({ error: hmacCheck.error || 'HMAC verification failed.' });
      return;
    }
    const headerRole = String(req.headers['x-paanagam-role'] || 'ADMIN').toUpperCase();
    (req as AuthenticatedRequest).authClaims = {
      sub: String(req.headers['x-paanagam-source'] || 'paanagam-ecosystem'),
      role: headerRole,
      branchId: String(req.headers['x-paanagam-branch'] || 'branch_valayapatty'),
      scopes: ['*'],
      kind: 'HMAC',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 300,
    };
    next();
    return;
  }

  const authHeader = String(req.headers.authorization || '').trim();
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    res.status(401).json({
      error: 'Authentication required. Provide Bearer scoped token or signed HMAC headers.',
    });
    return;
  }

  const bearerToken = authHeader.slice(7).trim();
  const scoped = verifyScopedToken(bearerToken);
  if (scoped) {
    if (scoped.scopes.includes('pos:human')) {
      try {
        const user = await posFirebaseAuth().getUser(scoped.sub);
        const authTime = scoped.firebaseAuthTime;
        // Firebase omits the revocation timestamp until one is set for the account.
        const validAfter = user.tokensValidAfterTime ? Date.parse(user.tokensValidAfterTime) / 1000 : 0;
        if (user.disabled || !user.emailVerified || !Number.isFinite(validAfter) ||
            typeof authTime !== 'number' || !Number.isSafeInteger(authTime) || authTime < validAfter) {
          res.status(401).json({ error: 'Firebase session is no longer valid.' });
          return;
        }
        const staff = await getActivePosStaff(scoped.sub);
        if (!staff || staff.role !== scoped.role || staff.branchId !== scoped.branchId) {
          res.status(403).json({ error: 'Staff authorization has changed.' });
          return;
        }
      } catch {
        res.status(401).json({ error: 'Firebase session could not be revalidated.' });
        return;
      }
    }
    if (IS_PRODUCTION && scoped.scopes.includes('dev:ui')) {
      res.status(401).json({ error: 'Invalid authentication token.' });
      return;
    }
    (req as AuthenticatedRequest).authClaims = scoped;
    next();
    return;
  }

  const serviceTokens = getEffectiveServiceTokens();
  if (serviceTokens.some((secret) => constantTimeMatch(bearerToken, secret))) {
    const headerRole = String(req.headers['x-paanagam-role'] || 'ADMIN').toUpperCase();
    (req as AuthenticatedRequest).authClaims = {
      sub: String(req.headers['x-paanagam-source'] || 'paanagam-service'),
      role: headerRole,
      branchId: String(req.headers['x-paanagam-branch'] || 'branch_valayapatty'),
      scopes: ['*'],
      kind: 'SERVICE_TOKEN',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    next();
    return;
  }

  res.status(401).json({ error: 'Invalid or expired authentication token.' });
}

function validateSafeHttpsUrl(rawUrl: string): { ok: boolean; normalized?: string; error?: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (isAiStudioEditorUrl(parsed.toString())) {
      return {
        ok: false,
        error:
          'AI Studio editor URLs identify projects only and cannot be used as backend endpoints.',
      };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only HTTPS endpoint URLs are permitted.' };
    }
    if (containsDisallowedExternalTarget(parsed.toString())) {
      return {
        ok: false,
        error:
          'Standalone WhatsApp CRM / Auth0 M2M endpoints are permanently excluded. POS receipt delivery uses direct Meta Cloud API.',
      };
    }
    const host = parsed.hostname.toLowerCase();
    const blockedHosts = ['localhost', '127.0.0.1', '0.0.0.0', '169.254.169.254', '[::1]'];
    if (
      blockedHosts.includes(host) ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return { ok: false, error: 'Private, loopback, or metadata hostnames are not permitted.' };
    }
    return { ok: true, normalized: parsed.toString().replace(/\/$/, '') };
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
}

const PRODUCTION_POS_META_SENDER = { phoneId: '1538899789298059', wabaId: '1153607770460877', appId: '2778182889262054' };

function getConfiguredPosMetaSender() {
  const phoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const wabaId = (process.env.WHATSAPP_WABA_ID || process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '').trim();
  if (!/^\d+$/.test(phoneId) || !/^\d+$/.test(wabaId) || (IS_PRODUCTION &&
      (phoneId !== PRODUCTION_POS_META_SENDER.phoneId || wabaId !== PRODUCTION_POS_META_SENDER.wabaId))) return null;
  return { phoneId, wabaId };
}

function getPosMetaCredentials() {
  if (posWhatsAppTransport(process.env) !== 'META_CLOUD_API') return null;
  const token = (process.env.WHATSAPP_ACCESS_TOKEN || process.env.WHATSAPP_CLOUD_API_KEY || '').trim();
  const sender = getConfiguredPosMetaSender();
  const version = (process.env.META_GRAPH_API_VERSION || process.env.WHATSAPP_API_VERSION || 'v21.0').trim();
  return token && sender && /^v\d+\.\d+$/.test(version)
    ? { token, ...sender, base: `https://graph.facebook.com/${version}` }
    : null;
}

function getPosMetaManagementCredentials() {
  const credentials = getPosMetaCredentials();
  const appId = process.env.META_APP_ID?.trim();
  const secret = process.env.META_APP_SECRET?.trim();
  return credentials && appId && /^\d+$/.test(appId) && secret &&
    (!IS_PRODUCTION || appId === PRODUCTION_POS_META_SENDER.appId)
    ? { ...credentials, appId, secret }
    : null;
}

function whatsappManagementAllowed(req: Request) {
  const role = getCallerRole(req);
  return isAdminRole(role) || role === 'BRANCH_MANAGER';
}

async function verifyPosMetaCredentials() {
  serverWhatsAppState.lastHealthCheckAt = new Date().toISOString();
  serverWhatsAppState.backendReachable = false;
  serverWhatsAppState.tokenStatus = 'NOT_CONFIGURED';
  if (posWhatsAppTransport(process.env) === 'COMPOSIO') {
    const config = getPosComposioConfig(process.env);
    if (!config || !await verifyPosComposioSender(config)) return false;
    serverWhatsAppState.backendReachable = true;
    serverWhatsAppState.tokenStatus = 'VALID';
    return true;
  }
  const credentials = getPosMetaManagementCredentials();
  if (!credentials) return false;
  try {
    const debug = new URL(credentials.base + '/debug_token');
    debug.searchParams.set('input_token', credentials.token);
    const result = await fetch(debug, {
      headers: { Authorization: `Bearer ${credentials.appId}|${credentials.secret}` },
      redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    const { data } = await result.json() as {
      data?: { app_id?: string; is_valid?: boolean; scopes?: string[]; granular_scopes?: { scope: string; target_ids?: string[] }[] };
    };
    const required = ['whatsapp_business_messaging', 'whatsapp_business_management'];
    if (!result.ok || !data?.is_valid || data.app_id !== credentials.appId ||
        !required.every(scope => data.scopes?.includes(scope) &&
          !data.granular_scopes?.some(item => item.scope === scope && item.target_ids?.length && !item.target_ids.includes(credentials.wabaId)))) return false;
    const numbers = await fetch(`${credentials.base}/${credentials.wabaId}/phone_numbers?fields=id,display_phone_number,verified_name&limit=100`, {
      headers: { Authorization: `Bearer ${credentials.token}` }, redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    const collection = await numbers.json() as {
      data?: { id: string; display_phone_number?: string; verified_name?: string }[];
    };
    const expectedNumber = serverWhatsAppState.displayNumber.replace(/\D/g, '');
    const expectedName = serverWhatsAppState.displayName.trim();
    if (!numbers.ok || !collection.data?.some(phone => phone.id === credentials.phoneId &&
        phone.display_phone_number?.replace(/\D/g, '') === expectedNumber &&
        phone.verified_name?.trim() === expectedName)) return false;
    serverWhatsAppState.backendReachable = true;
    serverWhatsAppState.tokenStatus = 'VALID';
    return true;
  } catch {
    return false;
  }
}

function getCallerRole(req: Request): string {
  const claims = (req as AuthenticatedRequest).authClaims;
  if (claims && claims.kind === 'SCOPED_SESSION') {
    return claims.role.toUpperCase();
  }
  return String(claims?.role || req.headers['x-paanagam-role'] || 'CASHIER').toUpperCase();
}

function getCallerUid(req: Request): string {
  const claims = (req as AuthenticatedRequest).authClaims;
  if (claims && claims.kind === 'SCOPED_SESSION') {
    return claims.sub;
  }
  return String(req.headers['x-paanagam-uid'] || claims?.sub || 'anonymous');
}

function getCallerBranch(req: Request): string {
  const claims = (req as AuthenticatedRequest).authClaims;
  if (claims && claims.kind === 'SCOPED_SESSION') {
    return claims.branchId;
  }
  return String(req.headers['x-paanagam-branch'] || claims?.branchId || 'branch_valayapatty');
}

function isAdminRole(role: string): boolean {
  return ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'SYSTEM_INTEGRATION'].includes(role);
}

function isCashierRestrictedSnapshot(role: string, rawContext: Record<string, unknown>) {
  if (
    ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'FRANCHISE_OWNER', 'BRANCH_MANAGER', 'ACCOUNTANT', 'AUDITOR'].includes(
      role
    )
  ) {
    return rawContext;
  }
  // Strictly strip confidential sales totals, cash balances, profit & recipe costs for Cashiers
  const safe: Record<string, unknown> = {};
  const blocked = new Set([
    'todaySalesPaise',
    'yesterdaySalesPaise',
    'monthlySalesPaise',
    'grossProfitPaise',
    'netProfitPaise',
    'ebitdaPaise',
    'bankBalancePaise',
    'expectedSalesCashPaise',
    'expectedPettyCashPaise',
    'recipeCosts',
    'margins',
    'pnl',
  ]);
  for (const [k, v] of Object.entries(rawContext)) {
    if (!blocked.has(k)) safe[k] = v;
  }
  return safe;
}

// =====================================================================
// AUTHENTICATION SESSION EXCHANGE (Issues Scoped Memory Bearer Tokens)
// =====================================================================
app.post('/api/auth/session', async (req: Request, res: Response) => {
  const { idToken, demoRole, demoUid, branchId = 'branch_valayapatty' } = req.body ?? {};

  // 1. Verify Firebase ID Token (Works in Production & Preview)
  if (typeof idToken === 'string' && idToken.trim().length > 0) {
    try {
      const fbUser = await posFirebaseAuth().verifyIdToken(idToken.trim(), true);
      if (fbUser.email_verified !== true || fbUser.firebase.sign_in_provider !== 'google.com') {
        res.status(403).json({ error: 'Verified Google sign-in required for API session.' });
        return;
      }
      const staff = await getActivePosStaff(fbUser.uid);
      if (!staff) {
        res.status(403).json({ error: 'Active authorized staff membership required.' });
        return;
      }
      const { role, branchId: authorizedBranch } = staff;
      const ttlSeconds = Math.min(3600, fbUser.exp - Math.floor(Date.now() / 1000));
      if (ttlSeconds < 1) {
        res.status(401).json({ error: 'Firebase ID token expired.' });
        return;
      }
      const issued = issueScopedToken({
        sub: fbUser.uid,
        role,
        branchId: authorizedBranch,
        scopes: ['pos:human', 'pos:read', 'pos:write', 'telemetry:push', 'ai:chat'],
        ttlSeconds,
        firebaseAuthTime: fbUser.auth_time,
      });
      res.json({
        ok: true,
        token: issued.token,
        expiresInSeconds: issued.expiresInSeconds,
        role,
        branchId: authorizedBranch,
        uid: fbUser.uid,
        authMode: 'FIREBASE_ID_TOKEN',
      });
      return;
    } catch (err) {
      res.status(401).json({
        error: 'Firebase ID token verification failed.',
      });
      return;
    }
  }

  // 2. Service Bearer / HMAC Secret exchange
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const candidate = authHeader.slice(7).trim();
    if (getEffectiveServiceTokens().some((s) => constantTimeMatch(candidate, s))) {
      const requestedRole = String(req.headers['x-paanagam-role'] || 'ADMIN').toUpperCase();
      const issued = issueScopedToken({
        sub: String(req.headers['x-paanagam-source'] || 'paanagam-service'),
        role: requestedRole,
        branchId: String(branchId || 'branch_valayapatty'),
        scopes: ['*'],
        ttlSeconds: 3600,
      });
      res.json({
        ok: true,
        token: issued.token,
        expiresInSeconds: issued.expiresInSeconds,
        role: requestedRole,
        authMode: 'SERVICE_TOKEN',
      });
      return;
    }
  }

  // 3. Development-only local UI role session (strictly disabled in production)
  if (!IS_PRODUCTION && typeof demoRole === 'string' && demoRole.trim()) {
    const allowedDemoRoles = new Set([
      'SUPER_ADMIN',
      'OWNER',
      'ADMIN',
      'FRANCHISE_OWNER',
      'BRANCH_MANAGER',
      'ACCOUNTANT',
      'INVENTORY_MANAGER',
      'CASHIER',
      'KITCHEN_STAFF',
      'AUDITOR',
      'CUSTOMER',
    ]);
    const cleanRole = demoRole.trim().toUpperCase();
    if (!allowedDemoRoles.has(cleanRole)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }
    const issued = issueScopedToken({
      sub: String(demoUid || `demo_${cleanRole.toLowerCase()}`),
      role: cleanRole,
      branchId: String(branchId || 'branch_valayapatty'),
      scopes: ['dev:ui'],
      ttlSeconds: 3600,
    });
    res.json({
      ok: true,
      token: issued.token,
      expiresInSeconds: issued.expiresInSeconds,
      role: cleanRole,
      authMode: 'DEV_PREVIEW_SESSION',
    });
    return;
  }

  res.status(401).json({
    error: 'Authentication required. Provide a verified Firebase idToken or service Bearer credential.',
  });
});

// Protect all private business & integration endpoints (Zero unauthenticated access)
app.use('/api/intelligence', requireProtectedAuth);
app.use('/api/ecosystem', requireProtectedAuth);
app.use('/api/integrations', requireProtectedAuth);
app.use('/api/ai', requireProtectedAuth);
app.use('/api/bom', requireProtectedAuth);

// Enabled only after explicit provisioning and emulator/production review. No service
// token, wildcard scope or client role header can authorize these staff commands.
app.use('/api/pos/procurement', requireProtectedAuth);
function procurementActor(req:Request){
 const claims=(req as AuthenticatedRequest).authClaims;
 if(!claims||claims.kind!=='SCOPED_SESSION'||!claims.scopes.includes('pos:human'))throw new ProcurementError(403,'Verified staff session required.');
 if(process.env.POS_PROCUREMENT_ENABLED!=='true')throw new ProcurementError(503,'Shared procurement is not enabled.');
 const branch=String(req.method==='GET'?req.query.branchId??'':req.body?.branchId??'');
 if(branch!==claims.branchId)throw new ProcurementError(403,'Select the assigned staff outlet.');
 return {uid:claims.sub,role:claims.role as UserRole,branchId:claims.branchId};
}
function respondProcurementError(res:Response,e:unknown){
 if(e instanceof ProcurementError){res.status(e.status).json({error:e.message});return;}
 res.status(503).json({error:'Procurement repository unavailable; no acknowledgement received.'});
}
app.get('/api/pos/procurement',async(req:Request,res:Response)=>{
 try{const actor=procurementActor(req);const data=await new PosProcurementRepository(createFirestoreOutboxClient()).read(actor);res.json({ok:true,...data});}catch(e){respondProcurementError(res,e);}
});
app.post('/api/pos/procurement/commands',async(req:Request,res:Response)=>{
 try{const actor=procurementActor(req);const ack=await new PosProcurementRepository(createFirestoreOutboxClient()).execute(actor,String(req.body?.idempotencyKey??''),req.body?.command);res.json(ack);}catch(e){respondProcurementError(res,e);}
});

app.use('/api/pos/stock-audit', requireProtectedAuth);
function stockAuditActor(req:Request){
 const claims=(req as AuthenticatedRequest).authClaims;
 if(!claims||claims.kind!=='SCOPED_SESSION'||!claims.scopes.includes('pos:human'))throw new ProcurementError(403,'Verified staff session required.');
 if(process.env.POS_STOCK_AUDIT_ENABLED!=='true')throw new ProcurementError(503,'Shared stock audit is disabled pending inventory reconciliation.');
 const branch=String(req.method==='GET'?req.query.branchId??'':req.body?.branchId??'');
 if(branch!==claims.branchId)throw new ProcurementError(403,'Select the assigned staff outlet.');
 return {uid:claims.sub,role:claims.role as UserRole,branchId:claims.branchId};
}
app.get('/api/pos/stock-audit',async(req:Request,res:Response)=>{
 try{const actor=stockAuditActor(req);res.json({ok:true,...await new PosStockAuditRepository(createFirestoreOutboxClient()).read(actor)});}catch(e){respondProcurementError(res,e);}
});
app.post('/api/pos/stock-audit/commands',async(req:Request,res:Response)=>{
 try{const actor=stockAuditActor(req);res.json(await new PosStockAuditRepository(createFirestoreOutboxClient()).execute(actor,String(req.body?.idempotencyKey??''),req.body?.command));}catch(e){respondProcurementError(res,e);}
});

// Explicit development-only transport. Never allow live writes through this route.
app.use('/api/pos/rehearsal',requireProtectedAuth);
// Dedicated rehearsal routes do not fall through to production procurement or audit routes.
for(const resource of ['procurement','stock-audit'] as const){
 const route='/api/pos/rehearsal/'+resource;
 app.get(route,async(req:Request,res:Response)=>{
  res.setHeader('Cache-Control','no-store');
  if(!sharedRehearsalEnabled(process.env)){res.status(503).json({error:'Shared POS rehearsal is disabled.'});return;}
  let claims;
  try{claims=assertRehearsalSession((req as AuthenticatedRequest).authClaims,String(req.query.branchId??''));}
  catch{res.status(403).json({error:'Verified staff session and assigned outlet required.'});return;}
  try{
   const actor={uid:claims.sub,role:claims.role as UserRole,branchId:claims.branchId},db=createFirestoreOutboxClient();
   const data=resource==='procurement'?await new PosProcurementRepository(db).read(actor):await new PosStockAuditRepository(db).read(actor);
   res.json({ok:true,...data});
  }catch(e){respondProcurementError(res,e);}
 });
 app.post(route+'/commands',async(req:Request,res:Response)=>{
  res.setHeader('Cache-Control','no-store');
  if(!sharedRehearsalEnabled(process.env)){res.status(503).json({error:'Shared POS rehearsal is disabled.'});return;}
  let claims;
  try{claims=assertRehearsalSession((req as AuthenticatedRequest).authClaims,String(req.body?.branchId??''));}
  catch{res.status(403).json({error:'Verified staff session and assigned outlet required.'});return;}
  const command=req.body?.command,key=req.body?.idempotencyKey;
  if(!command||typeof command!=='object'||Array.isArray(command)||typeof key!=='string'||Buffer.byteLength(JSON.stringify(command),'utf8')>64000){res.status(400).json({error:'Invalid rehearsal command.'});return;}
  try{
   const actor={uid:claims.sub,role:claims.role as UserRole,branchId:claims.branchId},db=createFirestoreOutboxClient();
   if(resource==='procurement'){
    const repo=new PosProcurementRepository(db);
    if(command.kind==='POST_APPROVED'){
     const ack=await repo.postApprovedReceipt(actor,approvedPostingKey('receipt',command.id),command.id);
     res.json(ack);return;
    }
    res.json(await repo.execute(actor,key,command));return;
   }
   const repo=new PosStockAuditRepository(db);
   if(command.kind==='POST_APPROVED'){
    res.json(await repo.postApprovedAudit(actor,approvedPostingKey('audit',command.id),command.id));return;
   }
   res.json(await repo.execute(actor,key,command));
  }catch(e){respondProcurementError(res,e);}
 });
}
app.post('/api/pos/rehearsal',async(req:Request,res:Response)=>{
 res.setHeader('Cache-Control','no-store');
 if(!sharedRehearsalEnabled(process.env)){res.status(503).json({error:'Shared POS rehearsal is disabled.'});return;}
 let claims;
 try{claims=assertRehearsalSession((req as AuthenticatedRequest).authClaims,String(req.body?.branchId??''));}
 catch{res.status(403).json({error:'Verified staff session and assigned outlet required.'});return;}
 try{
  const db=createFirestoreOutboxClient(),repo=new PosSharedCheckoutRepository(db);
  const actor={uid:claims.sub,role:claims.role as UserRole,branchId:claims.branchId,name:'Verified staff'};
  const action=req.body?.action,input=req.body?.input;
  if(action==='CONTEXT'){res.json({ok:true,...await repo.checkoutContext(actor)});return;}
  if(action==='SET_GST_MODE'){res.json(await repo.setGstMode(actor,input));return;}
  if(action==='DAILY_REPORT'){res.json({ok:true,report:await repo.dailyReport(actor,String(input?.day??''))});return;}
  if(action==='SETTLEMENT_CONTEXT'){res.json({ok:true,...await repo.settlementContext(actor)});return;}
  if(action==='ATTRIBUTE_REFUND_DRAWER'){res.json(await repo.attributeDrawer(actor,input?.refundId,input?.shiftId,input?.evidenceRef));return;}
  if(action==='SHIFT_REVIEW_CONTEXT'){res.json({ok:true,shifts:await repo.shiftReviewContext(actor)});return;}
  if(action==='SUBMIT_FIRST_SHIFT_OPENING'){res.json(await repo.submitFirstShiftOpening(actor,input));return;}
  if(action==='APPROVE_FIRST_SHIFT_OPENING'){res.json(await repo.approveFirstShiftOpening(actor,input?.shiftId,input?.approvalRef));return;}
  if(action==='CLOSE_FIRST_SHIFT'){res.json(await repo.closeFirstShift(actor,input?.shiftId,input?.reviewRef,input?.offlineQueueRef));return;}
  if(action==='SUBMIT_NEXT_SHIFT_HANDOVER'){res.json(await repo.submitNextShiftHandover(actor,input));return;}
  if(action==='OPEN_NEXT_SHIFT'){res.json(await repo.openNextShift(actor,input));return;}
  if(action==='CLOSE_NEXT_SHIFT'){res.json(await repo.closeNextShift(actor,input?.shiftId,input?.reviewRef,input?.offlineQueueRef));return;}
  if(action==='SUBMIT_BLIND_COUNT'){res.json(await repo.submitBlindShiftCount(actor,input?.shiftId,input?.countedSalesCashPaise));return;}
  if(action==='ADJUSTMENT_CONTEXT'){res.json({ok:true,reviews:await repo.adjustmentContext(actor)});return;}
  if(action==='REFUND_CONTEXT'){res.json({ok:true,sales:await repo.refundContext(actor)});return;}
  if(['SUBMIT_ADJUSTMENT','REVIEW_ADJUSTMENT','REFUND_PARTIAL'].includes(action)){
   if(!input||typeof input!=='object'||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input),'utf8')>32000){res.status(400).json({error:'Invalid adjustment or refund command.'});return;}
   if(action==='SUBMIT_ADJUSTMENT'){res.json(await repo.submitAdjustment(actor,input.key,input.cart,input.adjustment));return;}
   if(action==='REVIEW_ADJUSTMENT'){res.json(await repo.reviewAdjustment(actor,input.reviewId,input.decision,input.note));return;}
   res.json(await repo.refundPartial(actor,input.saleId,input.key,input.refund));return;
  }
  if(action==='PRODUCTION_CONTEXT'){res.json({ok:true,...await repo.productionContext(actor)});return;}
  if(action==='PRODUCE'||action==='PACK'){
   const key=req.body?.idempotencyKey;
   if(typeof key!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(key)||!input||typeof input!=='object'||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input),'utf8')>32000||(action==='PRODUCE'&&!Number.isSafeInteger(input.expectedRecipeVersion))){res.status(400).json({error:'Invalid production or packing command.'});return;}
   res.json(action==='PRODUCE'?await repo.produce(actor,key,input):await repo.pack(actor,key,input));return;
  }
  if(!['CHECKOUT','RECONCILE','REPLAY'].includes(action)||!input||typeof input!=='object'||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input),'utf8')>64000||typeof input.expectedQuoteFingerprint!=='string'||!input.expectedQuoteFingerprint){res.status(400).json({error:'Invalid scoped checkout command.'});return;}
  // A delayed or recovered command must never be submitted under another staff session.
  assertCheckoutRequestScope(req.body?.scope,actor,input.shiftId);
  if(action==='CHECKOUT'){
   await repo.checkout(actor,input);
   res.json(await repo.reconcileCheckout(actor,input));return;
  }
  res.json(action==='RECONCILE'?await repo.reconcileCheckout(actor,input):await repo.replayCheckout(actor,input));
 }catch{
  // Ambiguous write failures must never be represented as confirmed or a fresh sale.
  res.status(409).json({error:'Rehearsal command not acknowledged. Verify staff, shift, stock and original quote; reconcile the same transaction before retrying.'});
 }
});

// =====================================================================
// HEALTH & SELF-HEALING ENDPOINT (Public, Zero Cookie Gate)
// =====================================================================
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'paanagam-business-os',
    projectId: 'paanagam-pos',
    aiStudioAppId: 'fe1fa3f9-6c42-491a-9794-17c6c0726ae3',
    firebaseProjectId: FIREBASE_APP_META.projectId,
    firestoreDatabaseId: FIREBASE_APP_META.firestoreDatabaseId,
    environment: IS_PRODUCTION ? 'production' : 'development',
    productionAppUrl: PRODUCTION_APP_URL || null,
    endpointUrl: serverIntelligenceState.posOriginUri,
    hubEndpointUrl: serverIntelligenceState.endpointUrl || null,
    hubStatus: serverIntelligenceState.status,
    lastRegisteredAt: serverIntelligenceState.lastRegisteredAt,
    cookieGateBypassed: true,
    authModes: ['SCOPED_BEARER', 'HMAC_SHA256', 'FIREBASE_ID_TOKEN'],
    timestampIST: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
    geminiConfigured: Boolean(getGeminiClient()),
    whatsappEnabled: serverWhatsAppState.enabled,
    whatsappMockMode: serverWhatsAppState.mockMode,
    whatsappCredentialsConfigured: Boolean(getPosMetaCredentials()),
  });
});

// =====================================================================
// GEMINI AI BUSINESS ADVISOR PROXY (Role-Sanitized + Bilingual EN/TA)
// =====================================================================
app.post('/api/ai/advise', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const { question, language = 'en', businessContext = {} } = req.body ?? {};

  if (!question || typeof question !== 'string' || question.trim().length === 0) {
    res.status(400).json({ error: 'Question is required.' });
    return;
  }

  const sanitizedContext = isCashierRestrictedSnapshot(
    role,
    typeof businessContext === 'object' && businessContext ? businessContext : {}
  );

  // Enforce Cashier AI query restrictions server-side
  if (role === 'CASHIER') {
    const qLower = question.toLowerCase();
    const forbiddenTerms = [
      'total sales',
      'daily sales',
      'expected cash',
      'profit',
      'p&l',
      'margin',
      'recipe cost',
      'bank balance',
      'மொத்த விற்பனை',
      'லாபம்',
    ];
    if (forbiddenTerms.some((t) => qLower.includes(t))) {
      res.status(403).json({
        error:
          'Role restriction: Cashiers cannot query daily sales totals, expected cash balances, profits, margins, or recipe costs.',
      });
      return;
    }
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured in server environment secrets. Add it in Settings > Secrets to enable live Gemini AI insights.',
      offlineFallbackAvailable: true,
    });
    return;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `User Role: ${role}\nPreferred Language: ${
        language === 'ta' ? 'Tamil (தமிழ்)' : 'English'
      }\nAuthorized Business Context (paise = 1/100 INR):\n${JSON.stringify(
        sanitizedContext
      )}\n\nUser Question: ${question}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are Paanagam AI, the enterprise business advisor for Paanagam Cafe (Valayapatty, Namakkal). Answer strictly from the provided Authorized Business Context. Never invent financial figures. Format currency in INR (₹). Clearly cite Data Sources, Reporting Period, Supporting Calculations, Uncertainty/Limitations, and Recommended Actions (noting human approval required for pricing, financial adjustments, or equipment control). Respond in Tamil if Preferred Language is Tamil, otherwise English.',
      },
    });
    res.json({
      answer: response.text || '',
      model: 'gemini-4-hydrogen',
      roleScope: role,
    });
  } catch (err) {
    const message = safeProviderError(err, 'Gemini AI request failed.');
    res.status(502).json({ error: message });
  }
});

// =====================================================================
// DEMO MODE AI CHAT AGENT (Server-Side Gemini + Sample Dataset)
// =====================================================================
app.post('/api/demo-chat', async (req: Request, res: Response) => {
  if (IS_PRODUCTION) {
    res.status(404).json({ error: 'Not found.' });
    return;
  }
  const { message } = req.body ?? {};
  if (!message || typeof message !== 'string' || message.trim().length === 0) {
    res.status(400).json({ error: 'Message is required.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    // Fallback deterministic response when GEMINI_API_KEY is not configured
    let reply = 'Based on our sample 30-day dataset: Total revenue is ₹7,84,500 across 3,120 orders with net operating profit of ₹2,74,500. (தமிழ்: கடந்த 30 நாட்களில் மொத்த வருவாய் ₹7,84,500).';
    let suggestions = ['Show daily sales breakdown', 'Check Google and Facebook reviews', 'View low stock items'];
    const q = message.toLowerCase();
    if (q.includes('review') || q.includes('feedback') || q.includes('விமர்சனம்')) {
      reply = 'We have 15 Google reviews (avg 4.6/5) and 15 Facebook reviews (avg 4.5/5). Customers love our traditional filter coffee, karupatti sweets, and clean ambiance. (தமிழ்: 15 கூகுள் & 15 பேஸ்புக் மதிப்புரைகள் உள்ளன).';
      suggestions = ['Show 30-day sales summary', 'Check stock inventory'];
    } else if (q.includes('stock') || q.includes('item') || q.includes('பொருள்')) {
      reply = 'Sample stock inventory includes Palm Jaggery (85 kg), Coffee Beans (42 kg), Country Milk (120 l), and Ragi Flour (65 kg). All are well maintained.';
      suggestions = ['What is our total revenue?', 'Show customer reviews'];
    }
    res.json({ reply, suggestions, model: 'demo-fallback' });
    return;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Sample Dataset (30 Days):\n${JSON.stringify(
        PAANAGAM_DEMO_DATASET
      )}\n\nUser Question: ${message}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            reply: {
              type: 'STRING',
              description: 'Bilingual reply in Tamil and English using ONLY the provided sample dataset. Never guess numbers.',
            },
            suggestions: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: '1 to 3 relevant suggested follow-up questions or actions.',
            },
          },
          required: ['reply', 'suggestions'],
        },
        systemInstruction:
          'You are the Paanagam Demo AI Assistant for Paanagam Cafe (Valayapatty, Namakkal). You operate in DEMO MODE using the provided 30-day sample dataset (sales, orders, costs, expenses, stock items, 15 Google reviews, and 15 Facebook reviews). Answer strictly using ONLY the sample dataset. NEVER guess numbers or invent facts not in the dataset. Reply in Tamil and English as appropriate. After each answer, provide 1-3 helpful suggestions.',
      },
    });

    const parsed = JSON.parse(response.text || '{}');
    res.json({
      reply: parsed.reply || 'Here is the sample data insight.',
      suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : ['Show summary metrics', 'Check customer reviews', 'View stock levels'],
      model: 'gemini-4-hydrogen',
    });
  } catch (err) {
    const message = safeProviderError(err, 'Demo chat request failed.');
    res.status(502).json({ error: message });
  }
});

// =====================================================================
// MULTI-TURN GEMINI × WHATSAPP CHATBOT PROXY (ai.chats.create + history)
// =====================================================================
const CHAT_ROLE_PRESET_INSTRUCTIONS: Record<string, string> = {
  WHATSAPP_CONCIERGE:
    'You are Paanagam WhatsApp Concierge for Paanagam Cafe (Valayapatty, Namakkal). Draft warm, concise, WhatsApp-ready replies (under 650 characters when possible) in English or Tamil (தமிழ்) matching the customer request. Highlight traditional South Indian filter coffee, paanagam, karupatti sweets, menu items, and order etiquette without inventing prices or promises.',
  WHATSAPP_FAST_ORDERS:
    'You are Paanagam Fast Order & Receipt WhatsApp Assistant. Give crisp, scannable WhatsApp replies about menu availability, portion sizes, pickup readiness, and GST receipt queries using only the provided authorized context.',
  OPERATIONS_ANALYST:
    'You are Paanagam Operations & BOM Analyst AI. Provide structured, data-grounded answers in English or Tamil using ONLY the Authorized Business Context (paise = 1/100 INR). Clearly separate verified metrics from recommended actions that require human approval.',
  CUSTOM:
    'You are a specialized Paanagam Business OS assistant following the administrator custom system instruction while strictly respecting authorized data boundaries.',
};

app.post('/api/ai/chat', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const {
    message,
    history = [],
    model = 'gemini-4-hydrogen',
    rolePreset = 'WHATSAPP_CONCIERGE',
    customSystemInstruction = '',
    language = 'en',
    businessContext = {},
  } = req.body ?? {};

  if (!message || typeof message !== 'string' || message.trim().length === 0) {
    res.status(400).json({ error: 'Message is required.' });
    return;
  }

  const allowedModels = new Set(['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
  const selectedModel = allowedModels.has(String(model))
    ? String(model)
    : 'gemini-4-hydrogen';

  // Enforce Cashier / Customer AI confidentiality server-side across message & custom instruction
  if (role === 'CASHIER' || role === 'CUSTOMER') {
    const combinedLower = `${message} ${String(customSystemInstruction || '')}`.toLowerCase();
    const forbiddenTerms = [
      'total sales',
      'daily sales',
      'expected cash',
      'profit',
      'p&l',
      'margin',
      'recipe cost',
      'bank balance',
      'மொத்த விற்பனை',
      'லாபம்',
    ];
    if (forbiddenTerms.some((t) => combinedLower.includes(t))) {
      res.status(403).json({
        error:
          'Role restriction: Cashiers and Customers cannot query daily sales totals, expected cash balances, profits, margins, or recipe costs.',
      });
      return;
    }
  }

  const sanitizedContext = isCashierRestrictedSnapshot(
    role,
    typeof businessContext === 'object' && businessContext ? businessContext : {}
  );

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured in server environment secrets. Add it in Settings > Secrets to enable the live Gemini chatbot.',
    });
    return;
  }

  const normalizedHistory: { role: 'user' | 'model'; parts: { text: string }[] }[] = Array.isArray(
    history
  )
    ? history
        .filter(
          (item: { role?: string; text?: string }) =>
            (item?.role === 'user' || item?.role === 'model') &&
            typeof item?.text === 'string' &&
            item.text.trim().length > 0
        )
        .slice(-24)
        .map((item: { role: 'user' | 'model'; text: string }) => ({
          role: item.role,
          parts: [{ text: item.text.trim() }],
        }))
    : [];

  const presetBase =
    CHAT_ROLE_PRESET_INSTRUCTIONS[String(rolePreset)] ||
    CHAT_ROLE_PRESET_INSTRUCTIONS.WHATSAPP_CONCIERGE;
  const customTrimmed = String(customSystemInstruction || '').trim().slice(0, 1200);

  const systemInstruction = [
    presetBase,
    customTrimmed ? `Custom Role Instructions: ${customTrimmed}` : '',
    `Caller Role: ${role}. Preferred UI Language: ${
      language === 'ta' ? 'Tamil (தமிழ்)' : 'English (reply in Tamil if user writes in Tamil)'
    }.`,
    'Rules: Ground every factual statement in the Authorized Context below. Format INR as ₹. Never fabricate sales figures, recipe costs, or customer records. When drafting for WhatsApp, keep formatting clean with plain text or *bold* emphasis suitable for Meta WhatsApp Cloud API.',
    `Authorized Context (paise = 1/100 INR): ${JSON.stringify(sanitizedContext)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const chat = ai.chats.create({
      model: selectedModel,
      history: normalizedHistory,
      config: {
        systemInstruction,
        thinkingConfig: {
          thinkingLevel:
            selectedModel === 'gemini-3.1-flash-lite'
              ? ThinkingLevel.MINIMAL
              : ThinkingLevel.LOW,
        },
      },
    });

    const response = await chat.sendMessage({ message: message.trim() });
    const replyText = response.text || '';

    res.json({
      reply: replyText,
      model: selectedModel,
      rolePreset,
      roleScope: role,
    });
  } catch (err: unknown) {
    const errObj = err as { status?: number; message?: string };
    const statusCode =
      typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status < 600
        ? errObj.status
        : 502;
    const rawMsg = safeProviderError(err, 'Gemini chat request failed.');
    const friendlyMsg = IS_PRODUCTION ? 'AI service request failed. Contact an administrator if the problem persists.' :
      statusCode === 400 || statusCode === 401 || statusCode === 403
        ? `Gemini API authentication/request error (${statusCode}): Check GEMINI_API_KEY in Settings > Secrets. (${rawMsg})`
        : statusCode === 429
        ? `Gemini API quota or paid-tier limit reached (429): ${rawMsg}`
        : rawMsg;
    res.status(statusCode).json({ error: friendlyMsg });
  }
});

// =====================================================================
// WHATSAPP BUSINESS INTEGRATION ENDPOINTS (Via Paanagam Intelligence Only)
// =====================================================================
function posDispatchConfigured() {
  return Boolean(getPosComposioConfig(process.env) || getPosMetaCredentials());
}
function posWhatsAppStatus() {
  const composio = posWhatsAppTransport(process.env) === 'COMPOSIO';
  const credentialsConfigured = Boolean(composio ? getPosComposioConfig(process.env) : getPosMetaManagementCredentials());
  const verified = credentialsConfigured && serverWhatsAppState.tokenStatus === 'VALID' &&
    Date.now() - Date.parse(serverWhatsAppState.lastHealthCheckAt ?? '') < 300_000;
  return {
    enabled: serverWhatsAppState.enabled,
    mockMode: serverWhatsAppState.mockMode,
    routingChannel: serverWhatsAppState.routingChannel,
    displayNumber: serverWhatsAppState.displayNumber,
    credentialsConfigured,
    readPermissionReady: verified,
    sendPermissionReady: !composio && verified && serverWhatsAppState.enabled && !serverWhatsAppState.mockMode,
    deliveryWebhookConfigured: Boolean(process.env.META_APP_SECRET?.trim() && process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim()),
    tokenStatus: serverWhatsAppState.mockMode ? 'MOCK' : verified ? 'VALID' : 'NOT_CONFIGURED',
    backendReachable: verified,
    lastHealthCheckAt: serverWhatsAppState.lastHealthCheckAt,
  };
}

app.get('/api/integrations/whatsapp/inbox', async (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) {
    return res.status(403).json({ error: 'WhatsApp inbox is restricted to administrators.' });
  }
  if (!firestoreOutboxRepo) return res.status(503).json({ error: 'Durable WhatsApp inbox is unavailable.' });
  try {
    return res.json({ messages: await firestoreOutboxRepo.getRecentInbound() });
  } catch {
    return res.status(503).json({ error: 'Durable WhatsApp inbox is unavailable.' });
  }
});

app.get('/api/integrations/whatsapp/status', (req: Request, res: Response) => {
  if (!whatsappManagementAllowed(req)) {
    res.status(403).json({ error: 'WhatsApp status is restricted to management roles.' });
    return;
  }
  res.json(posWhatsAppStatus());
});

app.post('/api/integrations/whatsapp/config', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may modify WhatsApp automation preferences.' });
    return;
  }
  const body = req.body ?? {};
  // Sender identity is deployment-managed, not a mutable UI preference.
  if (body.displayNumber !== undefined &&
      (typeof body.displayNumber !== 'string' ||
        body.displayNumber.replace(/\D/g, '') !== serverWhatsAppState.displayNumber.replace(/\D/g, ''))) {
    return res.status(400).json({ error: 'POS WhatsApp sender number is managed by the server deployment.' });
  }
  if (typeof body.enabled === 'boolean') serverWhatsAppState.enabled = body.enabled;
  if (typeof body.mockMode === 'boolean') serverWhatsAppState.mockMode = body.mockMode;
  if (typeof body.selectedReceiptTemplate === 'string') {
    serverWhatsAppState.selectedReceiptTemplate = body.selectedReceiptTemplate.trim();
  }
  serverWhatsAppState.auditLog.unshift({
    id: `wa_aud_${Date.now()}`,
    actorRole: role,
    action: `POS_WHATSAPP_PREFS_UPDATED (enabled=${serverWhatsAppState.enabled}, mockMode=${serverWhatsAppState.mockMode})`,
    at: new Date().toISOString(),
  });
  res.json({ ok: true, enabled: serverWhatsAppState.enabled, mockMode: serverWhatsAppState.mockMode });
});

app.all('/api/integrations/whatsapp/credentials', (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) {
    res.status(403).json({ error: 'Only Administrators may manage POS WhatsApp credentials.' });
    return;
  }
  res.status(405).json({ error: 'Configure POS Meta credentials in the server deployment environment.' });
});

async function checkPosWhatsApp(req: Request, res: Response) {
  if (!whatsappManagementAllowed(req)) {
    res.status(403).json({ error: 'WhatsApp verification is restricted to management roles.' });
    return;
  }
  const ok = serverWhatsAppState.mockMode || await verifyPosMetaCredentials();
  res.status(ok ? 200 : 503).json({ ok, ...posWhatsAppStatus(),
    message: ok ? 'POS WhatsApp configuration checked.' : 'POS Meta permissions could not be verified.' });
}

app.post('/api/integrations/whatsapp/reconnect', checkPosWhatsApp);
app.post('/api/integrations/whatsapp/test', checkPosWhatsApp);

app.post('/api/integrations/whatsapp/send-test', (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) return res.status(403).json({ error: 'Administrator required.' });
  return res.status(405).json({ error: 'Use the read-only Meta permission check to verify configuration.' });
});

app.get('/api/integrations/whatsapp/templates', (_req: Request, res: Response) => {
  res.json({
    templates: [
      {
        name: 'paanagam_pos_receipt_utility_v1',
        category: 'UTILITY',
        languages: ['en', 'ta'],
        status: 'UNVERIFIED',
      },
      {
        name: 'paanagam_order_ready_utility_v1',
        category: 'UTILITY',
        languages: ['en', 'ta'],
        status: 'UNVERIFIED',
      },
      {
        name: 'paanagam_refund_notice_utility_v1',
        category: 'UTILITY',
        languages: ['en', 'ta'],
        status: 'UNVERIFIED',
      },
      {
        name: 'paanagam_admin_shift_summary_v1',
        category: 'UTILITY',
        languages: ['en'],
        status: 'UNVERIFIED',
      },
      {
        name: 'paanagam_loyalty_festival_promo_v1',
        category: 'MARKETING',
        languages: ['en', 'ta'],
        status: 'UNVERIFIED',
      },
    ],
  });
});

app.post('/api/integrations/whatsapp/receipts', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const uid = getCallerUid(req);
  const callerBranch = getCallerBranch(req);

  const {
    branchId,
    billId,
    billNumber,
    recipientPhone,
    purpose = 'pos_receipt',
    category = 'TRANSACTIONAL',
    format = 'TEXT',
    language = 'ta',
    templateName = serverWhatsAppState.selectedReceiptTemplate,
    messageBody,
    consentVerified,
    within24hWindow = false,
    idempotencyKey,
  } = req.body ?? {};

  const allowedSenders =
    purpose === 'whatsapp_gemini_reply'
      ? [
          'SUPER_ADMIN',
          'OWNER',
          'ADMIN',
          'FRANCHISE_OWNER',
          'BRANCH_MANAGER',
          'MARKETING_MANAGER',
          'ACCOUNTANT',
          'CASHIER',
        ]
      : ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'BRANCH_MANAGER', 'CASHIER'];
  if (!allowedSenders.includes(role)) {
    res.status(403).json({ error: 'Role is not permitted to send POS WhatsApp messages.' });
    return;
  }

  // Cross-workspace / cross-branch isolation for Cashiers & Branch Managers
  if (!isAdminRole(role) && branchId && branchId !== callerBranch) {
    res.status(403).json({ error: 'Cross-branch receipt dispatch denied.' });
    return;
  }

  // Cashiers cannot dispatch admin daily sales or shift financial digests
  if (
    role === 'CASHIER' &&
    ['daily_sales_report', 'shift_closing_report', 'cash_variance'].includes(purpose)
  ) {
    res.status(403).json({
      error: 'Cashiers are prohibited from accessing or sending daily sales or cash balance reports.',
    });
    return;
  }

  if (consentVerified !== true) {
    res.status(400).json({ error: 'Customer WhatsApp consent is required.' });
    return;
  }

  if (!recipientPhone || !/^\+91[6-9]\d{9}$/.test(String(recipientPhone))) {
    res.status(400).json({ error: 'Valid +91 Indian mobile number is required.' });
    return;
  }

  if (!['TEXT', 'TEMPLATE', 'LINK', 'PDF'].includes(format) || !['TRANSACTIONAL', 'MARKETING'].includes(category) ||
      !['en', 'ta', 'bilingual'].includes(language)) {
    res.status(400).json({ error: 'Unsupported WhatsApp receipt format, category, or language.' });
    return;
  }
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 256 ||
      typeof messageBody !== 'string' || messageBody.length > 4096 ||
      (templateName !== undefined && (typeof templateName !== 'string' || !/^[a-z0-9_]{1,128}$/.test(templateName)))) {
    res.status(400).json({ error: 'Invalid receipt body, template, or idempotency key.' });
    return;
  }

  const documentTemplate = format === 'PDF' && within24hWindow !== true
    ? process.env.WHATSAPP_PDF_RECEIPT_TEMPLATE?.trim() : undefined;
  if (format === 'PDF' && (!messageBody.trim() || (within24hWindow !== true &&
      !serverWhatsAppState.mockMode && !isMetaTemplateName(documentTemplate)))) {
    res.status(422).json({ error: 'A PDF receipt needs receipt text and an approved document template outside the customer service window.' });
    return;
  }
  if (!serverWhatsAppState.mockMode && format !== 'PDF' && (format === 'TEMPLATE' || within24hWindow !== true) && !templateName) {
    res.status(400).json({ error: 'An approved Meta template is required outside the customer service window.' });
    return;
  }

  const scope = branchId || callerBranch;
  if (typeof scope !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(scope)) {
    res.status(400).json({ error: 'Invalid receipt branch.' });
    return;
  }
  const live = serverWhatsAppState.enabled && !serverWhatsAppState.mockMode;
  const composio = live && posWhatsAppTransport(process.env) === 'COMPOSIO';
  if (composio && (purpose!=='pos_receipt'||typeof billId!=='string'||canonicalPosReceiptKey(scope,billId,recipientPhone)!==idempotencyKey)) {
    return res.status(422).json({error:'A canonical committed POS receipt identity is required.'});
  }
  const legacy = serverWhatsAppState.outbox.find(row => row.idempotencyKey === idempotencyKey && row.branchId === scope);
  if (legacy) {
    res.status(200).json({ deduplicated: true, message: legacy });
    return;
  }
  if (live && (!posDispatchConfigured() || !firestoreOutboxRepo)) {
    res.status(503).json({ error: 'Selected POS transport credentials and a durable outbox are required.' });
    return;
  }
  let tamilReceiptFields:TamilReceiptFields|undefined;
  let authoritativeBody=messageBody;
  if (composio) {
    if(category!=='TRANSACTIONAL'||(format!=='TEXT'&&format!=='TEMPLATE'))return res.status(422).json({error:'Unsupported POS Composio receipt format.'});
    if(format==='TEMPLATE'&&(process.env.POS_ENABLE_TAMIL_UTILITY_RECEIPT!=='true'||language!=='ta'||templateName!==POS_TAMIL_RECEIPT_TEMPLATE))
      return res.status(422).json({error:'Tamil utility receipt is not enabled or eligible.'});
    if(format==='TEXT'&&within24hWindow!==true)return res.status(422).json({error:'Select an approved utility template outside the customer service window.'});
    try {
      const committed=await firestoreOutboxRepo!.getCommittedPosReceipt(scope,billId,recipientPhone);
      if(!committed||committed.fields[0]!==billNumber)return res.status(422).json({error:'Committed sale and recipient could not be verified.'});
      tamilReceiptFields=committed.fields;
      authoritativeBody=format==='TEMPLATE'?renderTamilReceiptSummary(committed.fields):formatWhatsAppReceiptText(committed.sale,language);
      if(!authoritativeBody.trim()||authoritativeBody.length>4096)return res.status(422).json({error:'Committed receipt exceeds the supported message length.'});
    }catch{return res.status(503).json({error:'Committed receipt evidence is unavailable.'});}
  }
  const entry = {
    id: `wa_${crypto.randomUUID()}`,
    idempotencyKey: crypto.createHash('sha256').update(JSON.stringify([scope, idempotencyKey])).digest('hex'),
    branchId: scope, recipientPhone, purpose, category, format, language, messageBody:authoritativeBody,
    ...(tamilReceiptFields ? {tamilReceiptFields,receiptTransport:'COMPOSIO' as const} : {}),
    ...(typeof billId === 'string' ? { billId } : {}),
    ...(typeof billNumber === 'string' ? { billNumber } : {}),
    ...(documentTemplate ? { templateName: documentTemplate } : templateName && format !== 'PDF' ? { templateName } : {}),
    consentVerified: true, within24hWindow: within24hWindow === true,
    createdByUid: uid, createdByRole: role,
  } as Omit<DurableWhatsAppOutboxRecord, 'status' | 'retryCount' | 'createdAt' | 'updatedAt'>;
  try {
    if (!IS_PRODUCTION && !process.env.FIRESTORE_EMULATOR_HOST && !live) {
      const result = await whatsappOutboxStore.enqueueAndDispatch(entry, {
        enabled: serverWhatsAppState.enabled, mockMode: serverWhatsAppState.mockMode, dispatcher: dispatchMetaCloudReceipt,
      });
      res.status(result.deduplicated ? 200 : 201).json({ message: result.record, deduplicated: result.deduplicated });
      return;
    }
    if (!firestoreOutboxRepo) {
      res.status(503).json({ error: 'Durable WhatsApp outbox is unavailable.' });
      return;
    }
    const claim = await firestoreOutboxRepo.claimCreateOrGet(entry, live ? 'SENDING' :
      serverWhatsAppState.enabled ? 'SENT' : 'DISABLED', idempotencyKey);
    const record = live && !claim.deduplicated ? await completePosMetaDispatch(claim.record) : claim.record;
    res.status(claim.deduplicated ? 200 : record.status === 'UNKNOWN' ? 202 : 201)
      .json({ message: record, deduplicated: claim.deduplicated });
  } catch {
    res.status(503).json({ error: 'Durable WhatsApp outbox is unavailable. Preserve the original idempotency key.' });
  }
});

app.get('/api/integrations/whatsapp/messages', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const callerBranch = getCallerBranch(req);
  let shared: DurableWhatsAppOutboxRecord[] = [];
  try {
    if (IS_PRODUCTION || process.env.FIRESTORE_EMULATOR_HOST) shared = await firestoreOutboxRepo?.getAll() ?? [];
  } catch {
    return res.status(503).json({ error: 'Durable WhatsApp outbox is unavailable.' });
  }
  const items = [...shared, ...serverWhatsAppState.outbox].filter((item) => {
    if (isAdminRole(role)) return true;
    if (item.branchId !== callerBranch) return false;
    if (role === 'CASHIER') {
      return (
        item.purpose === 'pos_receipt' ||
        item.purpose === 'customerReceiptSending' ||
        item.purpose === 'refund_receipt'
      );
    }
    return true;
  });
  res.json({ messages: items });
});

app.get('/api/integrations/whatsapp/messages/:id', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const callerBranch = getCallerBranch(req);
  const id = String(req.params.id);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return res.status(400).json({ error: 'Invalid outbox ID.' });
  let msg: DurableWhatsAppOutboxRecord | null | undefined = serverWhatsAppState.outbox.find(m => m.id === id);
  try {
    if (!msg && (IS_PRODUCTION || process.env.FIRESTORE_EMULATOR_HOST)) msg = await firestoreOutboxRepo?.getById(id);
  } catch {
    return res.status(503).json({ error: 'Durable WhatsApp outbox is unavailable.' });
  }
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  if (!isAdminRole(role) && msg.branchId !== callerBranch) {
    res.status(403).json({ error: 'Cross-branch access denied.' });
    return;
  }
  if (
    role === 'CASHIER' &&
    !['pos_receipt', 'customerReceiptSending', 'refund_receipt'].includes(msg.purpose)
  ) {
    res.status(403).json({ error: 'Restricted financial WhatsApp report.' });
    return;
  }
  res.json({ message: msg });
});

function isMetaTemplateName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9_]{1,128}$/.test(value);
}

function makePosReceiptPdf(body: string) {
  // The embedded PDF font is Latin. The POS supplies the English receipt text for PDFs.
  const printable = body.replaceAll('₹', 'Rs. ').replace(/[–—]/g, '-').replace(/[^\x20-\x7E\n\r]/g, '');
  const pdf = new jsPDF({ unit: 'mm', format: 'a5' });
  pdf.setFontSize(11);
  const lines: string[] = pdf.splitTextToSize(printable, 124);
  for (let first = 0; first < lines.length; first += 36) {
    if (first > 0) pdf.addPage();
    pdf.text(lines.slice(first, first + 36), 12, 14, { lineHeightFactor: 1.18 });
  }
  return pdf.output('arraybuffer');
}

async function uploadPosReceiptPdf(record: DurableWhatsAppOutboxRecord, credentials: NonNullable<ReturnType<typeof getPosMetaCredentials>>) {
  const filename = 'Paanagam-receipt.pdf';
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('file', new Blob([makePosReceiptPdf(record.messageBody)], { type: 'application/pdf' }), filename);
  const response = await fetch(`${credentials.base}/${credentials.phoneId}/media`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${credentials.token}` }, body: form,
  });
  const data = await response.json().catch(() => null) as { id?: string } | null;
  if (!response.ok || !/^\d+$/.test(data?.id ?? '')) throw Error('PDF upload failed');
  return { id: data!.id!, filename };
}

async function dispatchMetaCloudReceipt(record: DurableWhatsAppOutboxRecord) {
  const transport=posWhatsAppTransport(process.env);
  if(record.receiptTransport==='COMPOSIO'&&transport!=='COMPOSIO')return {ok:false,statusCode:409,errorMessage:'Original POS receipt transport changed; reconcile before sending.'};
  if (transport === 'COMPOSIO') {
    const config = getPosComposioConfig(process.env);
    const sender = getConfiguredPosMetaSender();
    if (!config || !sender || !firestoreOutboxRepo) return {ok:false,statusCode:503,errorMessage:'Dedicated POS Composio credentials or durable inbound evidence are unavailable.'};
    if(IS_PRODUCTION&&(!process.env.META_APP_SECRET?.trim()||!process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim()))return {ok:false,statusCode:503,errorMessage:'POS delivery webhook credentials are required before dispatch.'};
    if(record.receiptTransport!=='COMPOSIO'||record.purpose!=='pos_receipt'||!record.billId||!record.tamilReceiptFields)return {ok:false,statusCode:409,errorMessage:'Original committed Composio receipt evidence required; do not migrate legacy attempts automatically.'};
    try {
      const rawKey=canonicalPosReceiptKey(record.branchId,record.billId,record.recipientPhone);
      if(!rawKey||record.idempotencyKey!==crypto.createHash('sha256').update(JSON.stringify([record.branchId,rawKey])).digest('hex'))return {ok:false,statusCode:409,errorMessage:'Receipt identity changed; reconcile before sending.'};
      const committed=await firestoreOutboxRepo.getCommittedPosReceipt(record.branchId,record.billId,record.recipientPhone);
      if(!committed||JSON.stringify(committed.fields)!==JSON.stringify(record.tamilReceiptFields)||committed.fields[0]!==record.billNumber)return {ok:false,statusCode:422,errorMessage:'Original committed receipt has changed; reconcile before sending.'};
      const body=record.format==='TEMPLATE'?renderTamilReceiptSummary(committed.fields):formatWhatsAppReceiptText(committed.sale,record.language);
      if(body!==record.messageBody)return {ok:false,statusCode:409,errorMessage:'Original receipt content changed; reconcile before sending.'};
      if(record.format==='TEMPLATE'){
        if(process.env.POS_ENABLE_TAMIL_UTILITY_RECEIPT!=='true'||record.language!=='ta'||record.templateName!==POS_TAMIL_RECEIPT_TEMPLATE)
          return {ok:false,statusCode:422,errorMessage:'Tamil utility receipt not enabled or eligible.'};
      }else if (record.format!=='TEXT'||!await firestoreOutboxRepo.hasRecentInboundForSender(record.recipientPhone,sender.wabaId,sender.phoneId)) {
        return {ok:false,statusCode:422,errorMessage:'No verified recent inbound message for this POS sender. An approved utility template is required outside the service window.'};
      }
    } catch {
      return {ok:false,statusCode:503,errorMessage:'Unable to verify committed receipt and service window; no send attempted.'};
    }
    return dispatchPosComposioReceipt(record,config);
  }
  const credentials = getPosMetaCredentials();
  if (!credentials) return { ok: false, statusCode: 503, errorMessage: 'POS Meta credentials are unavailable.' };
  const useTemplate = record.format === 'TEMPLATE' || !record.within24hWindow;
  if (useTemplate && !isMetaTemplateName(record.templateName)) {
    return { ok: false, statusCode: 422, errorMessage: 'An approved Meta template is required.' };
  }
  let document: Awaited<ReturnType<typeof uploadPosReceiptPdf>> | undefined;
  if (record.format === 'PDF') {
    try {
      document = await uploadPosReceiptPdf(record, credentials);
    } catch {
      // A media upload cannot send a message. Explicit retry is safe before dispatch begins.
      return { ok: false, statusCode: 502, errorMessage: 'Meta receipt PDF upload failed before message dispatch.' };
    }
  }
  const payload = {
    messaging_product: 'whatsapp',
    to: record.recipientPhone.replace(/\D/g, ''),
    biz_opaque_callback_data: record.id,
    ...(useTemplate ? {
      type: 'template',
      template: {
        name: record.templateName,
        language: { code: record.language === 'ta' ? 'ta' : 'en' },
        ...(document && { components: [{ type: 'header', parameters: [{ type: 'document', document }] }] }),
      },
    } : document ? { type: 'document', document } : { type: 'text', text: { body: record.messageBody } }),
  };
  try {
    const response = await fetch(`${credentials.base}/${credentials.phoneId}/messages`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${credentials.token}` },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => null) as { messages?: { id?: string }[]; error?: { code?: number } } | null;
    const providerMessageId = data?.messages?.[0]?.id;
    if (response.ok && providerMessageId) return { ok: true, statusCode: response.status, providerMessageId };
    const definitive = response.status >= 400 && response.status < 500 && response.status !== 408 &&
      typeof data?.error?.code === 'number';
    return { ok: false, statusCode: response.status, ambiguous: !definitive,
      errorMessage: definitive ? `Meta rejected the request (HTTP ${response.status}).` : 'Meta acceptance is unknown. Reconcile before retrying.' };
  } catch {
    return { ok: false, statusCode: 503, ambiguous: true, errorMessage: 'Meta acceptance is unknown. Reconcile before retrying.' };
  }
}

async function completePosMetaDispatch(record: DurableWhatsAppOutboxRecord) {
  const result = await dispatchMetaCloudReceipt(record);
  const status = result.ok ? 'SENT' : result.ambiguous ? 'UNKNOWN' : 'FAILED';
  return await firestoreOutboxRepo!.finishDispatch(record.id, {
    status, providerMessageId: result.providerMessageId, errorMessage: result.errorMessage,
  }) ?? record;
}

app.post('/api/integrations/whatsapp/retry', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const { id } = req.body ?? {};
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return res.status(400).json({ error: 'Invalid outbox ID.' });
  try {
    const local = serverWhatsAppState.outbox.find(row => row.id === id);
    const message = local ?? (IS_PRODUCTION || process.env.FIRESTORE_EMULATOR_HOST ? await firestoreOutboxRepo?.getById(id) : null);
    if (!message) return res.status(404).json({ error: 'Message not found.' });
    if ((!isAdminRole(role) && message.branchId !== getCallerBranch(req)) ||
        (!['BRANCH_MANAGER', 'CASHIER'].includes(role) && !isAdminRole(role)) ||
        (role === 'CASHIER' && !['pos_receipt', 'customerReceiptSending', 'refund_receipt'].includes(message.purpose))) {
      return res.status(403).json({ error: 'Retry forbidden.' });
    }
    if (message.status === 'UNKNOWN' || message.status === 'SENDING') {
      return res.status(409).json({ error: 'Reconcile the previous attempt before retrying.' });
    }
    if (local && !IS_PRODUCTION && (!serverWhatsAppState.enabled || serverWhatsAppState.mockMode)) {
      const result = await whatsappOutboxStore.retryDelivery(id, {
        enabled: serverWhatsAppState.enabled, mockMode: serverWhatsAppState.mockMode, dispatcher: dispatchMetaCloudReceipt,
      });
      return res.status(result.statusCode).json({ ok: result.ok, message: result.record, error: result.error });
    }
    if (local || message.providerMessageId) return res.status(409).json({ error: 'Reconcile legacy or provider-accepted receipts before creating another send.' });
    if (!firestoreOutboxRepo || !serverWhatsAppState.enabled || serverWhatsAppState.mockMode || !posDispatchConfigured()) {
      return res.status(503).json({ error: 'Live POS Meta dispatch is unavailable.' });
    }
    const claim = await firestoreOutboxRepo.claimRetry(id);
    if (!claim.ok || !claim.record) return res.status(claim.statusCode).json({ error: claim.error });
    return res.json({ ok: true, message: await completePosMetaDispatch(claim.record) });
  } catch {
    return res.status(503).json({ error: 'Durable WhatsApp outbox is unavailable.' });
  }
});

// =====================================================================
// PAANAGAM INTELLIGENCE CENTRAL HUB CONNECTION & EXCHANGE (/api/intelligence/*)
// Single hub-and-spoke connection: POS connects ONLY to Paanagam Intelligence
// =====================================================================
const INTELLIGENCE_LINK_CACHE_FILE = path.resolve(process.cwd(), '.paanagam-intelligence-link.json');

interface ServerIntelligenceConnectionState {
  hubProjectId: 'paanagam-intelligence';
  hubAiStudioAppId: string;
  endpointUrl: string;
  knownEndpoints: string[];
  posOriginUri: string;
  connectionMethod: 'CODE' | 'QR' | 'MANUAL_URL' | 'CONFIG_JSON';
  connectionCodeUsed?: string;
  status: 'DISCONNECTED' | 'PENDING_VERIFICATION' | 'CONNECTED' | 'ERROR';
  autoReconnect: boolean;
  lastVerifiedAt: string | null;
  lastSyncedAt: string | null;
  lastError?: string;
  datasetSnapshots: {
    MENU_CATALOG: Record<string, unknown>[];
    ONLINE_ORDERS: Record<string, unknown>[];
    SOP_RECIPES: Record<string, unknown>[];
    pos_daily_sales_summaries: Record<string, unknown>[];
    pos_menu_item_sales_mix: Record<string, unknown>[];
    pos_cash_upi_reconciliation: Record<string, unknown>[];
    pos_fifo_purchase_lots: Record<string, unknown>[];
    pos_stock_movements_wastage: Record<string, unknown>[];
    pos_operating_labour_lpg_expenses: Record<string, unknown>[];
    pos_public_menu_stock: Record<string, unknown>[];
  };
  inboundOrders: Record<string, unknown>[];
  inboundOrderDedupeIds: Set<string>;
  inboundWhatsAppDedupeIds: Set<string>;
  syncIdempotencySeen: Set<string>;
  rateLimits: Map<string, number[]>;
  latestAnalysisEvents: Record<string, unknown>[];
  acknowledgedEventIds: Set<string>;
  latestAnalysisSnapshot: Record<string, unknown> | null;
  lastRegisteredAt: string | null;
  lastHeartbeatAt: string | null;
  registrationError?: string;
}

function loadCachedIntelligenceMetadata(): Partial<ServerIntelligenceConnectionState> {
  try {
    if (!fs.existsSync(INTELLIGENCE_LINK_CACHE_FILE)) return {};
    const raw = fs.readFileSync(INTELLIGENCE_LINK_CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (containsDisallowedExternalTarget(String(parsed.endpointUrl || ''))) return {};
    return {
      endpointUrl: typeof parsed.endpointUrl === 'string' ? parsed.endpointUrl : '',
      knownEndpoints: Array.isArray(parsed.knownEndpoints) ? parsed.knownEndpoints.map(String) : [],
      posOriginUri: typeof parsed.posOriginUri === 'string' ? parsed.posOriginUri : '',
      connectionMethod: (['CODE', 'QR', 'MANUAL_URL', 'CONFIG_JSON'].includes(String(parsed.connectionMethod))
        ? parsed.connectionMethod
        : 'CODE') as ServerIntelligenceConnectionState['connectionMethod'],
      autoReconnect: parsed.autoReconnect !== false,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
    };
  } catch {
    return {};
  }
}

function saveCachedIntelligenceMetadata(state: ServerIntelligenceConnectionState): void {
  try {
    const safeMetadata = {
      hubProjectId: state.hubProjectId,
      endpointUrl: state.endpointUrl,
      knownEndpoints: state.knownEndpoints,
      posOriginUri: state.posOriginUri,
      connectionMethod: state.connectionMethod,
      autoReconnect: state.autoReconnect,
      lastSyncedAt: state.lastSyncedAt,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(INTELLIGENCE_LINK_CACHE_FILE, JSON.stringify(safeMetadata, null, 2), 'utf8');
  } catch {
    // Non-fatal in read-only runtimes
  }
}

const cachedMeta = loadCachedIntelligenceMetadata();
const envHubUrl = (process.env.PAANAGAM_INTELLIGENCE_URL || '').trim().replace(/\/$/, '');
const initialHubUrl = envHubUrl || cachedMeta.endpointUrl || '';

const serverIntelligenceState: ServerIntelligenceConnectionState = {
  hubProjectId: 'paanagam-intelligence',
  hubAiStudioAppId: '7386f56b-34d5-4005-a1a8-985829db20a7',
  endpointUrl: initialHubUrl,
  knownEndpoints: cachedMeta.knownEndpoints || (initialHubUrl ? [initialHubUrl] : []),
  posOriginUri:
    RUNTIME_APP_URL ||
    cachedMeta.posOriginUri ||
    'https://ais-dev-4cwmno2tvcodolyizq4w23-464739776272.asia-southeast1.run.app',
  connectionMethod: cachedMeta.connectionMethod || 'CODE',
  status: initialHubUrl ? 'PENDING_VERIFICATION' : 'DISCONNECTED',
  autoReconnect: cachedMeta.autoReconnect !== false,
  lastVerifiedAt: null,
  lastSyncedAt: cachedMeta.lastSyncedAt || null,
  lastError: undefined,
  datasetSnapshots: {
    MENU_CATALOG: [],
    ONLINE_ORDERS: [],
    SOP_RECIPES: [],
    pos_daily_sales_summaries: [],
    pos_menu_item_sales_mix: [],
    pos_cash_upi_reconciliation: [],
    pos_fifo_purchase_lots: [],
    pos_stock_movements_wastage: [],
    pos_operating_labour_lpg_expenses: [],
    pos_public_menu_stock: [],
  },
  inboundOrders: [],
  inboundOrderDedupeIds: new Set<string>(),
  inboundWhatsAppDedupeIds: new Set<string>(),
  syncIdempotencySeen: new Set<string>(),
  rateLimits: new Map<string, number[]>(),
  latestAnalysisEvents: [],
  acknowledgedEventIds: new Set<string>(),
  latestAnalysisSnapshot: null,
  lastRegisteredAt: null,
  lastHeartbeatAt: null,
  registrationError: undefined,
};

function checkIntelligenceRateLimit(key: string, maxRequests = 120, windowMs = 60_000): boolean {
  const now = Date.now();
  const prev = serverIntelligenceState.rateLimits.get(key) || [];
  const recent = prev.filter((ts) => now - ts < windowMs);
  if (recent.length >= maxRequests) {
    serverIntelligenceState.rateLimits.set(key, recent);
    return false;
  }
  recent.push(now);
  serverIntelligenceState.rateLimits.set(key, recent);
  return true;
}

function resolveRequestOrigin(req: Request): string {
  if (PRODUCTION_APP_URL) return PRODUCTION_APP_URL;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
  return `${proto}://${host}`;
}

function buildSignedOutboundHeaders(method: string, targetPath: string, bodyString: string): Record<string, string> {
  const secret = getEffectiveIntelligenceSharedSecret() || getEffectiveHmacSecret();
  const timestamp = new Date().toISOString();
  const nonce = `pnm_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Paanagam-Source': 'paanagam-pos',
    'X-Paanagam-App-Id': 'fe1fa3f9-6c42-491a-9794-17c6c0726ae3',
    'X-Paanagam-Timestamp': timestamp,
    'X-Paanagam-Nonce': nonce,
  };
  if (secret) {
    headers.Authorization = `Bearer ${secret}`;
    headers['X-Paanagam-Signature'] = `sha256=${buildHmacSignature({
      secret,
      timestamp,
      nonce,
      method,
      path: targetPath,
      rawBody: bodyString,
    })}`;
  }
  return headers;
}

async function fetchWithColdStartRetry(
  url: string,
  init: RequestInit,
  timeoutMs = 15000
): Promise<globalThis.Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timer);
      if (attempt === 0 && (resp.status === 502 || resp.status === 503 || resp.status === 504)) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      return resp;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Outbound request failed after cold-start retry');
}

async function verifyRemoteIntelligenceHealth(endpointUrl: string): Promise<{
  verified: boolean;
  status: 'CONNECTED' | 'PENDING_VERIFICATION' | 'ERROR';
  message: string;
}> {
  const secret = getEffectiveIntelligenceSharedSecret();
  try {
    const probe = await fetchWithColdStartRetry(
      `${endpointUrl}/api/health`,
      {
        method: 'GET',
        headers: {
          'X-Paanagam-Source': 'paanagam-pos',
          ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
        },
      },
      15000
    );
    if (probe.ok) {
      return {
        verified: true,
        status: 'CONNECTED',
        message: `Connected & verified Paanagam Intelligence at ${endpointUrl}.`,
      };
    }
    return {
      verified: false,
      status: 'PENDING_VERIFICATION',
      message: `Paanagam Intelligence returned HTTP ${probe.status}; verification pending.`,
    };
  } catch (err) {
    return {
      verified: false,
      status: 'PENDING_VERIFICATION',
      message: err instanceof Error
        ? `Paanagam Intelligence unreachable (${err.message}); status kept PENDING_VERIFICATION.`
        : 'Paanagam Intelligence unreachable.',
    };
  }
}

async function registerWithIntelligenceHub(overrideEndpoint?: string): Promise<{
  ok: boolean;
  registeredRemote: boolean;
  endpointUrl: string;
  message: string;
}> {
  const originUri =
    overrideEndpoint?.trim().replace(/\/$/, '') ||
    PRODUCTION_APP_URL ||
    serverIntelligenceState.posOriginUri;
  serverIntelligenceState.posOriginUri = originUri;

  const hubUrl = serverIntelligenceState.endpointUrl;
  const registrationPayload = {
    appId: 'paanagam-pos',
    sourceProjectId: 'paanagam-pos',
    aiStudioAppId: 'fe1fa3f9-6c42-491a-9794-17c6c0726ae3',
    firebaseProjectId: FIREBASE_APP_META.projectId,
    firestoreDatabaseId: FIREBASE_APP_META.firestoreDatabaseId,
    endpointUrl: originUri,
    posOriginUri: originUri,
    healthEndpoint: `${originUri}/api/health`,
    capabilities: [
      'POS_BILLING',
      'TELEMETRY_EXPORT',
      'SOP_CONSUMER',
      'ANALYSIS_SYNC_V2',
      'ONLINE_ORDER_INBOX',
      'WHATSAPP_OUTBOX_DELEGATION',
    ],
    timestamp: new Date().toISOString(),
  };

  if (!hubUrl) {
    saveCachedIntelligenceMetadata(serverIntelligenceState);
    return {
      ok: true,
      registeredRemote: false,
      endpointUrl: originUri,
      message: 'Local endpoint recorded; set PAANAGAM_INTELLIGENCE_URL to register with Central Hub.',
    };
  }

  const bodyStr = JSON.stringify(registrationPayload);
  try {
    let resp = await fetchWithColdStartRetry(
      `${hubUrl}/api/ecosystem/register`,
      {
        method: 'POST',
        headers: buildSignedOutboundHeaders('POST', '/api/ecosystem/register', bodyStr),
        body: bodyStr,
      },
      15000
    );

    if (resp.status === 404) {
      const exchangeBody = JSON.stringify({
        sourceProjectId: 'paanagam-pos',
        posOriginUri: originUri,
        actionType: 'APP_REGISTER',
        payload: registrationPayload,
      });
      resp = await fetchWithColdStartRetry(
        `${hubUrl}/api/hub/exchange`,
        {
          method: 'POST',
          headers: buildSignedOutboundHeaders('POST', '/api/hub/exchange', exchangeBody),
          body: exchangeBody,
        },
        15000
      );
    }

    if (resp.ok) {
      serverIntelligenceState.lastRegisteredAt = new Date().toISOString();
      serverIntelligenceState.lastVerifiedAt = serverIntelligenceState.lastRegisteredAt;
      serverIntelligenceState.status = 'CONNECTED';
      serverIntelligenceState.registrationError = undefined;
      saveCachedIntelligenceMetadata(serverIntelligenceState);
      return {
        ok: true,
        registeredRemote: true,
        endpointUrl: originUri,
        message: `Registered ${originUri} with Paanagam Intelligence at ${hubUrl}.`,
      };
    }

    const msg = `Intelligence registration returned HTTP ${resp.status}.`;
    serverIntelligenceState.registrationError = msg;
    saveCachedIntelligenceMetadata(serverIntelligenceState);
    return { ok: false, registeredRemote: false, endpointUrl: originUri, message: msg };
  } catch (err) {
    const msg = safeProviderError(err, 'Unable to reach Paanagam Intelligence for registration.');
    serverIntelligenceState.registrationError = msg;
    saveCachedIntelligenceMetadata(serverIntelligenceState);
    return { ok: false, registeredRemote: false, endpointUrl: originUri, message: msg };
  }
}

app.post('/api/ecosystem/register', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators or ecosystem services may trigger registration.' });
    return;
  }
  const { endpointUrl, hubEndpointUrl } = req.body ?? {};
  if (typeof hubEndpointUrl === 'string' && hubEndpointUrl.trim()) {
    const check = validateSafeHttpsUrl(hubEndpointUrl);
    if (!check.ok || !check.normalized) {
      res.status(400).json({ error: check.error || 'Invalid hubEndpointUrl.' });
      return;
    }
    serverIntelligenceState.endpointUrl = check.normalized;
  }
  const result = await registerWithIntelligenceHub(
    typeof endpointUrl === 'string' && endpointUrl.trim() ? endpointUrl : undefined
  );
  res.status(result.ok ? 200 : 502).json({
    ...result,
    appId: 'paanagam-pos',
    firebaseProjectId: FIREBASE_APP_META.projectId,
    firestoreDatabaseId: FIREBASE_APP_META.firestoreDatabaseId,
    lastRegisteredAt: serverIntelligenceState.lastRegisteredAt,
  });
});

app.post('/api/ecosystem/heartbeat', async (req: Request, res: Response) => {
  const now = new Date().toISOString();
  serverIntelligenceState.lastHeartbeatAt = now;

  let remoteAck: { ok: boolean; status?: number } | null = null;
  const forward = req.body?.forward === true;
  if (forward && serverIntelligenceState.endpointUrl && getEffectiveIntelligenceSharedSecret()) {
    const hbBody = JSON.stringify({
      appId: 'paanagam-pos',
      endpointUrl: serverIntelligenceState.posOriginUri,
      firebaseProjectId: FIREBASE_APP_META.projectId,
      firestoreDatabaseId: FIREBASE_APP_META.firestoreDatabaseId,
      status: 'HEALTHY',
      timestamp: now,
    });
    try {
      const resp = await fetchWithColdStartRetry(
        `${serverIntelligenceState.endpointUrl}/api/ecosystem/heartbeat`,
        {
          method: 'POST',
          headers: buildSignedOutboundHeaders('POST', '/api/ecosystem/heartbeat', hbBody),
          body: hbBody,
        },
        10000
      );
      remoteAck = { ok: resp.ok, status: resp.status };
    } catch {
      remoteAck = { ok: false };
    }
  }

  res.json({
    ok: true,
    appId: 'paanagam-pos',
    aiStudioAppId: 'fe1fa3f9-6c42-491a-9794-17c6c0726ae3',
    firebaseProjectId: FIREBASE_APP_META.projectId,
    firestoreDatabaseId: FIREBASE_APP_META.firestoreDatabaseId,
    endpointUrl: serverIntelligenceState.posOriginUri,
    hubEndpointUrl: serverIntelligenceState.endpointUrl || null,
    hubStatus: serverIntelligenceState.status,
    uptimeSeconds: Math.round(process.uptime()),
    acknowledgedEventsCount: serverIntelligenceState.acknowledgedEventIds.size,
    lastRegisteredAt: serverIntelligenceState.lastRegisteredAt,
    lastSyncedAt: serverIntelligenceState.lastSyncedAt,
    lastHeartbeatAt: now,
    remoteHeartbeatAck: remoteAck,
  });
});

app.get('/api/intelligence/status', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role) && role !== 'BRANCH_MANAGER' && role !== 'ACCOUNTANT' && role !== 'AUDITOR') {
    res.status(403).json({ error: 'Intelligence hub status is restricted to management roles.' });
    return;
  }
  res.json({
    ok: true,
    hubProjectId: serverIntelligenceState.hubProjectId,
    hubAiStudioAppId: serverIntelligenceState.hubAiStudioAppId,
    endpointUrl: serverIntelligenceState.endpointUrl,
    knownEndpoints: serverIntelligenceState.knownEndpoints,
    posOriginUri: serverIntelligenceState.posOriginUri,
    connectionMethod: serverIntelligenceState.connectionMethod,
    status: serverIntelligenceState.status,
    autoReconnect: serverIntelligenceState.autoReconnect,
    lastVerifiedAt: serverIntelligenceState.lastVerifiedAt,
    lastSyncedAt: serverIntelligenceState.lastSyncedAt,
    lastError: serverIntelligenceState.lastError,
    secretConfigured: Boolean(getEffectiveIntelligenceSharedSecret()),
    datasetCounts: {
      MENU_CATALOG: serverIntelligenceState.datasetSnapshots.MENU_CATALOG.length,
      ONLINE_ORDERS: serverIntelligenceState.datasetSnapshots.ONLINE_ORDERS.length,
      SOP_RECIPES: serverIntelligenceState.datasetSnapshots.SOP_RECIPES.length,
    },
  });
});

app.post('/api/intelligence/connect', async (req: Request, res: Response) => {
  const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
  if (!checkIntelligenceRateLimit(`connect:${ip}`, 30)) {
    res.status(429).json({ error: 'Too many connection attempts. Try again shortly.' });
    return;
  }
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may connect POS to Paanagam Intelligence.' });
    return;
  }

  const {
    targetProjectId = 'paanagam-intelligence',
    endpointUrl,
    connectionMethod = 'MANUAL_URL',
    connectionCode,
    connectionSecret,
    posOriginUri,
    verifyRemote = true,
  } = req.body ?? {};

  const normalizedTarget = String(targetProjectId || '').trim().toLowerCase();
  if (containsDisallowedExternalTarget(normalizedTarget) || containsDisallowedExternalTarget(String(endpointUrl || ''))) {
    res.status(403).json({
      error: 'Standalone WhatsApp CRM is permanently excluded from the Paanagam ecosystem.',
    });
    return;
  }
  if (normalizedTarget !== 'paanagam-intelligence') {
    res.status(400).json({
      error: `Direct POS connection to '${normalizedTarget}' is blocked. POS connects only to Paanagam Intelligence.`,
    });
    return;
  }

  const urlCheck = validateSafeHttpsUrl(String(endpointUrl || ''));
  if (!urlCheck.ok || !urlCheck.normalized) {
    res.status(400).json({ error: urlCheck.error || 'Valid Paanagam Intelligence HTTPS URL is required.' });
    return;
  }

  if (typeof connectionSecret === 'string' && connectionSecret.trim()) {
    encryptedCredentialVault.intelligenceSharedSecret = sealSecret(connectionSecret.trim());
  }

  const currentOrigin = typeof posOriginUri === 'string' && posOriginUri.trim()
    ? posOriginUri.trim().replace(/\/$/, '')
    : resolveRequestOrigin(req);

  serverIntelligenceState.endpointUrl = urlCheck.normalized;
  if (!serverIntelligenceState.knownEndpoints.includes(urlCheck.normalized)) {
    serverIntelligenceState.knownEndpoints.unshift(urlCheck.normalized);
  }
  serverIntelligenceState.posOriginUri = currentOrigin;
  serverIntelligenceState.connectionMethod = (['CODE', 'QR', 'MANUAL_URL', 'CONFIG_JSON'].includes(String(connectionMethod))
    ? connectionMethod
    : 'MANUAL_URL') as ServerIntelligenceConnectionState['connectionMethod'];
  serverIntelligenceState.connectionCodeUsed = connectionCode ? String(connectionCode) : undefined;
  serverIntelligenceState.autoReconnect = true;


  if (!verifyRemote) {
    serverIntelligenceState.status = 'PENDING_VERIFICATION';
    serverIntelligenceState.lastError = undefined;
    saveCachedIntelligenceMetadata(serverIntelligenceState);
    res.json({
      ok: true,
      verified: false,
      status: serverIntelligenceState.status,
      endpointUrl: serverIntelligenceState.endpointUrl,
      message: 'Paanagam Intelligence address saved. Click Test Connection to verify live health.',
    });
    return;
  }

  const probe = await verifyRemoteIntelligenceHealth(urlCheck.normalized);
  serverIntelligenceState.status = probe.status;
  serverIntelligenceState.lastError = probe.verified ? undefined : probe.message;
  if (probe.verified) {
    serverIntelligenceState.lastVerifiedAt = new Date().toISOString();


    await registerWithIntelligenceHub(currentOrigin).catch(() => {});
  }
  saveCachedIntelligenceMetadata(serverIntelligenceState);

  res.json({
    ok: true,
    verified: probe.verified,
    status: serverIntelligenceState.status,
    endpointUrl: serverIntelligenceState.endpointUrl,
    posOriginUri: serverIntelligenceState.posOriginUri,
    lastVerifiedAt: serverIntelligenceState.lastVerifiedAt,
    lastRegisteredAt: serverIntelligenceState.lastRegisteredAt,
    message: probe.message,
  });
});

app.post('/api/intelligence/test', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role) && role !== 'BRANCH_MANAGER') {
    res.status(403).json({ error: 'Management role required to test Intelligence connection.' });
    return;
  }
  if (!serverIntelligenceState.endpointUrl) {
    serverIntelligenceState.status = 'DISCONNECTED';
    res.json({
      ok: false,
      verified: false,
      status: 'DISCONNECTED',
      message: 'Paanagam Intelligence address is not configured yet.',
    });
    return;
  }
  const probe = await verifyRemoteIntelligenceHealth(serverIntelligenceState.endpointUrl);
  serverIntelligenceState.status = probe.status;
  serverIntelligenceState.lastError = probe.verified ? undefined : probe.message;
  if (probe.verified) {
    serverIntelligenceState.lastVerifiedAt = new Date().toISOString();
  } else {

  }
  saveCachedIntelligenceMetadata(serverIntelligenceState);
  res.json({
    ok: probe.verified,
    verified: probe.verified,
    status: serverIntelligenceState.status,
    lastVerifiedAt: serverIntelligenceState.lastVerifiedAt,
    message: probe.message,
  });
});

app.post('/api/intelligence/reconnect', async (req: Request, res: Response) => {
  const { endpointUrl, posOriginUri } = req.body ?? {};
  const origin = typeof posOriginUri === 'string' && posOriginUri.trim()
    ? posOriginUri.trim().replace(/\/$/, '')
    : resolveRequestOrigin(req);
  serverIntelligenceState.posOriginUri = origin;

  const candidateUrl = typeof endpointUrl === 'string' && endpointUrl.trim()
    ? endpointUrl.trim()
    : serverIntelligenceState.endpointUrl;

  if (!candidateUrl) {
    res.json({
      ok: false,
      status: 'DISCONNECTED',
      message: 'No stored Paanagam Intelligence connection to reconnect.',
    });
    return;
  }
  const urlCheck = validateSafeHttpsUrl(candidateUrl);
  if (!urlCheck.ok || !urlCheck.normalized) {
    res.status(400).json({ ok: false, error: urlCheck.error });
    return;
  }
  serverIntelligenceState.endpointUrl = urlCheck.normalized;


  const probe = await verifyRemoteIntelligenceHealth(urlCheck.normalized);
  serverIntelligenceState.status = probe.status;
  serverIntelligenceState.lastError = probe.verified ? undefined : probe.message;
  if (probe.verified) {
    serverIntelligenceState.lastVerifiedAt = new Date().toISOString();
    await registerWithIntelligenceHub(origin).catch(() => {});
  }
  saveCachedIntelligenceMetadata(serverIntelligenceState);

  res.json({
    ok: probe.verified,
    status: serverIntelligenceState.status,
    endpointUrl: serverIntelligenceState.endpointUrl,
    posOriginUri: serverIntelligenceState.posOriginUri,
    lastVerifiedAt: serverIntelligenceState.lastVerifiedAt,
    lastRegisteredAt: serverIntelligenceState.lastRegisteredAt,
    message: probe.message,
  });
});

app.post('/api/intelligence/disconnect', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may disconnect Paanagam Intelligence.' });
    return;
  }
  serverIntelligenceState.endpointUrl = '';
  serverIntelligenceState.status = 'DISCONNECTED';
  serverIntelligenceState.lastVerifiedAt = null;
  serverIntelligenceState.lastError = undefined;
  serverIntelligenceState.autoReconnect = false;

  delete encryptedCredentialVault.intelligenceSharedSecret;
  try {
    if (fs.existsSync(INTELLIGENCE_LINK_CACHE_FILE)) {
      fs.unlinkSync(INTELLIGENCE_LINK_CACHE_FILE);
    }
  } catch {
    // Non-fatal
  }
  res.json({ ok: true, status: 'DISCONNECTED' });
});

app.post('/api/intelligence/sync', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (role === 'CUSTOMER') {
    res.status(403).json({ error: 'Customers cannot trigger Intelligence hub synchronization.' });
    return;
  }
  const {
    actionType = 'FULL',
    idempotencyKey = `sync_${Date.now()}`,
    payload = {},
  } = req.body ?? {};

  if (serverIntelligenceState.syncIdempotencySeen.has(String(idempotencyKey))) {
    res.json({
      ok: true,
      deduplicated: true,
      lastSyncedAt: serverIntelligenceState.lastSyncedAt,
      message: 'Sync already processed idempotently.',
    });
    return;
  }

  if (!serverIntelligenceState.endpointUrl) {
    res.status(503).json({
      ok: false,
      queued: true,
      error: 'Paanagam Intelligence is not connected. Sync queued safely for retry.',
    });
    return;
  }

  const exchangeBody = JSON.stringify({
    sourceProjectId: 'paanagam-pos',
    posOriginUri: serverIntelligenceState.posOriginUri,
    actionType,
    payload,
  });
  try {
    const resp = await fetchWithColdStartRetry(
      `${serverIntelligenceState.endpointUrl}/api/hub/exchange`,
      {
        method: 'POST',
        headers: {
          ...buildSignedOutboundHeaders('POST', '/api/hub/exchange', exchangeBody),
          'Idempotency-Key': String(idempotencyKey),
        },
        body: exchangeBody,
      },
      15000
    );
    if (!resp.ok) {
      res.status(502).json({
        ok: false,
        queued: true,
        error: `Paanagam Intelligence returned HTTP ${resp.status}; queued for automatic retry.`,
      });
      return;
    }
    const remoteData = await resp.json().catch(() => ({}));
    serverIntelligenceState.syncIdempotencySeen.add(String(idempotencyKey));
    serverIntelligenceState.lastSyncedAt = new Date().toISOString();
    serverIntelligenceState.status = 'CONNECTED';
    saveCachedIntelligenceMetadata(serverIntelligenceState);
    res.json({
      ok: true,
      lastSyncedAt: serverIntelligenceState.lastSyncedAt,
      remoteData,
    });
  } catch (err) {
    res.status(503).json({
      ok: false,
      queued: true,
      error: safeProviderError(err, 'Intelligence hub temporarily unreachable; queued for retry.'),
    });
  }
});

app.post('/api/intelligence/retry', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role) && role !== 'BRANCH_MANAGER') {
    res.status(403).json({ error: 'Management role required to retry failed Intelligence syncs.' });
    return;
  }
  const { idempotencyKey, actionType = 'MENU_CATALOG_PUSH', payload = {} } = req.body ?? {};
  if (!serverIntelligenceState.endpointUrl) {
    res.status(503).json({ ok: false, error: 'Connect Paanagam Intelligence before retrying.' });
    return;
  }
  const retryBody = JSON.stringify({
    sourceProjectId: 'paanagam-pos',
    posOriginUri: serverIntelligenceState.posOriginUri,
    actionType,
    payload,
  });
  try {
    const resp = await fetchWithColdStartRetry(
      `${serverIntelligenceState.endpointUrl}/api/hub/exchange`,
      {
        method: 'POST',
        headers: {
          ...buildSignedOutboundHeaders('POST', '/api/hub/exchange', retryBody),
          'Idempotency-Key': String(idempotencyKey || `retry_${Date.now()}`),
        },
        body: retryBody,
      },
      15000
    );
    if (!resp.ok) {
      res.status(502).json({ ok: false, error: `Retry failed with HTTP ${resp.status}.` });
      return;
    }
    serverIntelligenceState.lastSyncedAt = new Date().toISOString();
    saveCachedIntelligenceMetadata(serverIntelligenceState);
    res.json({ ok: true, lastSyncedAt: serverIntelligenceState.lastSyncedAt });
  } catch (err) {
    res.status(503).json({
      ok: false,
      error: safeProviderError(err, 'Retry network failure.'),
    });
  }
});

app.post('/api/intelligence/orders/inbound', (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) {
    res.status(403).json({ error: 'Administrator or authorized integration required.' });
    return;
  }
  const {
    externalOrderId,
    websiteOrderId,
    channel = 'WEBSITE',
    customerName = 'Online Guest',
    customerPhone,
    items,
    totalPaise,
    orderType = 'TAKEAWAY',
    tableNumber,
    notes,
    branchId = 'branch_valayapatty',
  } = req.body ?? {};

  const orderId = String(websiteOrderId || externalOrderId || '').trim();
  if (!orderId || !customerPhone || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'websiteOrderId/externalOrderId, customerPhone, and items[] are required.' });
    return;
  }
  const dedupeKey = `${String(channel)}:${orderId}`;
  if (serverIntelligenceState.inboundOrderDedupeIds.has(dedupeKey)) {
    res.json({ ok: true, deduplicated: true, websiteOrderId: orderId, externalOrderId: orderId });
    return;
  }
  serverIntelligenceState.inboundOrderDedupeIds.add(dedupeKey);
  const newOrder = {
    id: `onl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    externalOrderId: orderId,
    websiteOrderId: orderId,
    channel,
    sourceProjectId: 'paanagam-intelligence' as const,
    customerName,
    customerPhone,
    orderType,
    tableNumber,
    notes,
    branchId,
    items,
    totalPaise: Number(totalPaise || 0),
    // The inbox uses the POS domain status; keep the legacy POST acknowledgement unchanged.
    status: 'PENDING_REVIEW',
    createdAt: new Date().toISOString(),
  };
  serverIntelligenceState.inboundOrders.unshift(newOrder);

  res.status(201).json({
    ok: true,
    acceptedIntoInbox: true,
    routedVia: 'paanagam-intelligence',
    websiteOrderId: orderId,
    externalOrderId: orderId,
    channel,
    customerName,
    customerPhone,
    branchId,
    itemCount: items.length,
    status: 'PENDING_POS_REVIEW',
  });
});

app.get('/api/intelligence/orders/inbound', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role) && !['BRANCH_MANAGER', 'CASHIER'].includes(role)) {
    res.status(403).json({ error: 'Order inbox access denied.' });
    return;
  }
  res.json({
    ok: true,
    orders: serverIntelligenceState.inboundOrders.filter(order => isAdminRole(role) || order.branchId === getCallerBranch(req)),
  });
});

app.post('/api/intelligence/whatsapp-inbound', async (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) {
    res.status(403).json({ error: 'Administrator or authorized integration required.' });
    return;
  }
  const body = req.body ?? {};
  const resolvedPhone = String(body.senderPhone || body.fromPhone || '').trim();
  const resolvedMsgId = String(body.providerMessageId || `wa_in_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);
  const senderName = body.senderName || body.customerName || 'WhatsApp Guest';
  const messageText = String(body.messageText || '');
  const branchId = String(body.branchId || 'branch_valayapatty');

  if (!resolvedPhone) {
    res.status(400).json({ error: 'senderPhone or fromPhone is required.' });
    return;
  }
  if (serverIntelligenceState.inboundWhatsAppDedupeIds.has(resolvedMsgId)) {
    res.json({ deduplicated: true, providerMessageId: resolvedMsgId });
    return;
  }
  serverIntelligenceState.inboundWhatsAppDedupeIds.add(resolvedMsgId);

  const lower = messageText.toLowerCase();
  let intent: 'FAST_ORDER' | 'ORDER' | 'BOOKING' | 'MENU_QUERY' | 'FEEDBACK' | 'COMPLAINT' | 'GENERAL' = 'GENERAL';
  let sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE' = 'NEUTRAL';
  if (/order|parcel|send|cup|filter coffee|paanagam|vada|காபி|பானகம்|ஆர்டர்/.test(lower)) {
    intent = 'FAST_ORDER';
  } else if (/table|book|reserve|catering|party|மேசை/.test(lower)) {
    intent = 'BOOKING';
  } else if (/menu|price|rate|cost|available|விலை|மெனு/.test(lower)) {
    intent = 'MENU_QUERY';
  } else if (/bad|cold|late|wrong|refund|issue|complaint|புகார்/.test(lower)) {
    intent = 'COMPLAINT';
    sentiment = 'NEGATIVE';
  } else if (/good|great|love|nice|tasty|சூப்பர்|நல்ல/.test(lower)) {
    intent = 'FEEDBACK';
    sentiment = 'POSITIVE';
  }

  let suggestedReply = '';
  const ai = getGeminiClient();
  if (ai) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `Classify intent (${intent}) and draft a warm bilingual (Tamil + English) WhatsApp reply under 300 chars for Paanagam Cafe customer ${
          senderName || resolvedPhone
        } message: "${messageText}"`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      });
      suggestedReply = response.text || '';
    } catch {
      // Deterministic fallback without blocking POS
    }
  }

  res.status(201).json({
    ok: true,
    intent,
    sentiment,
    branchId,
    providerMessageId: resolvedMsgId,
    suggestedReply:
      suggestedReply ||
      `Vanakkam ${senderName}! Thank you for contacting Paanagam Cafe. Our team has logged your ${intent.toLowerCase().replace('_', ' ')} request and will respond via Paanagam Intelligence shortly.`,
  });
});

app.post('/api/intelligence/images/generate', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role) && role !== 'BRANCH_MANAGER' && role !== 'KITCHEN_STAFF') {
    res.status(403).json({ error: 'Role is not authorized to generate recipe imagery.' });
    return;
  }
  const { recipeTitle, category } = req.body ?? {};
  if (!recipeTitle) {
    res.status(400).json({ error: 'recipeTitle is required.' });
    return;
  }
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured in server secrets; cannot generate live AI recipe image.',
    });
    return;
  }
  try {
    const prompt = `Authentic South Indian cafe studio food photography of ${recipeTitle} (${
      category || 'Traditional Beverage & Tiffin'
    }) served in traditional brass or ceramic tableware on a warm cream & teak surface, natural daylight, appetizing presentation, no text or watermark.`;
    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite-image',
      contents: {
        parts: [{ text: prompt }],
      },
      config: {
        imageConfig: {
          aspectRatio: '1:1',
        },
      },
    });
    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        const mime = part.inlineData.mimeType || 'image/png';
        res.json({
          ok: true,
          imageUrl: `data:${mime};base64,${part.inlineData.data}`,
          approvalStatus: 'PENDING_APPROVAL',
          requiresSopApproval: true,
          model: 'gemini-3.1-flash-lite-image',
        });
        return;
      }
    }
    res.status(502).json({ error: 'Image model returned no image part.' });
  } catch (err) {
    res.status(502).json({
      error: safeProviderError(err, 'Recipe image generation failed.'),
    });
  }
});

app.post('/api/intelligence/data/snapshot', (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) {
    res.status(403).json({ error: 'Administrator or authorized integration required.' });
    return;
  }
  const role = getCallerRole(req);
  if (!isAdminRole(role) && role !== 'BRANCH_MANAGER') {
    res.status(403).json({ error: 'Management role required to update mediated data snapshot.' });
    return;
  }
  const body = req.body ?? {};
  if (Array.isArray(body.MENU_CATALOG)) {
    serverIntelligenceState.datasetSnapshots.MENU_CATALOG = body.MENU_CATALOG.slice(0, 500);
  }
  if (Array.isArray(body.ONLINE_ORDERS)) {
    serverIntelligenceState.datasetSnapshots.ONLINE_ORDERS = body.ONLINE_ORDERS.slice(0, 500);
  }
  if (Array.isArray(body.SOP_RECIPES)) {
    serverIntelligenceState.datasetSnapshots.SOP_RECIPES = body.SOP_RECIPES.slice(0, 500);
  }
  res.json({
    ok: true,
    counts: {
      MENU_CATALOG: serverIntelligenceState.datasetSnapshots.MENU_CATALOG.length,
      ONLINE_ORDERS: serverIntelligenceState.datasetSnapshots.ONLINE_ORDERS.length,
      SOP_RECIPES: serverIntelligenceState.datasetSnapshots.SOP_RECIPES.length,
    },
  });
});

app.post('/api/intelligence/data/download', (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) {
    res.status(403).json({ error: 'Administrator or authorized integration required.' });
    return;
  }
  const role = getCallerRole(req);
  if (!isAdminRole(role) && role !== 'BRANCH_MANAGER' && role !== 'AUDITOR') {
    res.status(403).json({ error: 'Management role required to download mediated datasets.' });
    return;
  }
  const { datasetName = 'MENU_CATALOG', format = 'json' } = req.body ?? {};
  const key = String(datasetName) as keyof typeof serverIntelligenceState.datasetSnapshots;
  const rows = serverIntelligenceState.datasetSnapshots[key];
  if (!rows) {
    res.status(404).json({ error: `Unknown dataset '${datasetName}'.` });
    return;
  }
  const fmt = String(format).toLowerCase() === 'csv' ? 'csv' : 'json';
  let content = '';
  let mimeType = 'application/json;charset=utf-8;';
  if (fmt === 'json') {
    content = JSON.stringify(rows, null, 2);
  } else {
    mimeType = 'text/csv;charset=utf-8;';
    const headers = Array.from(
      rows.reduce((s, r) => {
        Object.keys(r || {}).forEach((k) => s.add(k));
        return s;
      }, new Set<string>())
    );
    const esc = safeCsvCell;
    content = [headers.map(esc).join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
  }
  const checksum = crypto.createHash('sha256').update(content).digest('hex');
  res.json({
    ok: true,
    datasetName: key,
    format: fmt,
    mimeType,
    filename: `paanagam_${key.toLowerCase()}_${new Date().toISOString().slice(0, 10)}.${fmt}`,
    rowCount: rows.length,
    checksum,
    content,
  });
});

// =====================================================================
// PAANAGAM ECOSYSTEM CENTRAL MEDIATED STREAMS & TELEMETRY
// Operating exclusively through Paanagam Intelligence — Central Hub
// =====================================================================

const DEFAULT_APPROVED_SOP_RECIPES = CURATED_101_SOP_RECIPES;

// 4. Consume Approved SOP Recipes & BOM Read-Only via Intelligence
app.get('/api/intelligence/sop-recipes', async (_req: Request, res: Response) => {
  const secret = getEffectiveIntelligenceSharedSecret();
  if (serverIntelligenceState.endpointUrl && secret) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const resp = await fetch(`${serverIntelligenceState.endpointUrl}/api/hub/sop-recipes`, {
        method: 'GET',
        headers: {
          'X-Paanagam-Source': 'paanagam-pos',
          Authorization: `Bearer ${secret}`,
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (resp.ok) {
        const remoteData = (await resp.json()) as { recipes?: Record<string, unknown>[] };
        if (Array.isArray(remoteData.recipes) && remoteData.recipes.length > 0) {
          serverIntelligenceState.datasetSnapshots.SOP_RECIPES = remoteData.recipes;
          res.json({ ok: true, source: 'PAANAGAM_INTELLIGENCE_REMOTE', recipes: remoteData.recipes });
          return;
        }
      }
    } catch {
      // Offline fallback
    }
  }

  const existing = serverIntelligenceState.datasetSnapshots.SOP_RECIPES;
  const recipes = existing.length > 0 ? existing : DEFAULT_APPROVED_SOP_RECIPES;
  res.json({ ok: true, source: 'PAANAGAM_INTELLIGENCE_APPROVED_CACHE', recipes });
});

// 1. Feed the 6 Required POS Operational Telemetry Datasets to Intelligence (Read-Only Outbound)
app.post('/api/intelligence/telemetry/push', async (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) {
    res.status(403).json({ error: 'Administrator or authorized integration required.' });
    return;
  }
  const role = getCallerRole(req);
  if (!isAdminRole(role) && role !== 'BRANCH_MANAGER' && role !== 'CASHIER') {
    res.status(403).json({ error: 'Role is not authorized to submit POS operational telemetry.' });
    return;
  }
  const body = req.body ?? {};

  // Store full uncapped snapshots for analysis queries
  if (Array.isArray(body.pos_daily_sales_summaries)) {
    serverIntelligenceState.datasetSnapshots.pos_daily_sales_summaries = body.pos_daily_sales_summaries;
  }
  if (Array.isArray(body.pos_menu_item_sales_mix)) {
    serverIntelligenceState.datasetSnapshots.pos_menu_item_sales_mix = body.pos_menu_item_sales_mix;
  }
  if (Array.isArray(body.pos_cash_upi_reconciliation)) {
    serverIntelligenceState.datasetSnapshots.pos_cash_upi_reconciliation = body.pos_cash_upi_reconciliation;
  }
  if (Array.isArray(body.pos_fifo_purchase_lots)) {
    serverIntelligenceState.datasetSnapshots.pos_fifo_purchase_lots = body.pos_fifo_purchase_lots;
  }
  if (Array.isArray(body.pos_stock_movements_wastage)) {
    serverIntelligenceState.datasetSnapshots.pos_stock_movements_wastage = body.pos_stock_movements_wastage;
  }
  if (Array.isArray(body.pos_operating_labour_lpg_expenses)) {
    serverIntelligenceState.datasetSnapshots.pos_operating_labour_lpg_expenses = body.pos_operating_labour_lpg_expenses;
  }
  if (body.analysis_snapshot && typeof body.analysis_snapshot === 'object') {
    serverIntelligenceState.latestAnalysisSnapshot = body.analysis_snapshot;
  }
  if (Array.isArray(body.pos_public_menu_stock)) {
    // Sanitize live public menu stock records strictly removing any FIFO cost or gross profit margins
    serverIntelligenceState.datasetSnapshots.pos_public_menu_stock = body.pos_public_menu_stock.map((item: Record<string, unknown>) => ({
      itemId: String(item.itemId || item.id || ''),
      sku: String(item.sku || ''),
      name: String(item.name || ''),
      tamilName: String(item.tamilName || item.name || ''),
      category: String(item.category || 'General'),
      sellingPrice: Number(item.sellingPriceInr || (Number(item.pricePaise || 0) / 100).toFixed(2)),
      isAvailable: Boolean(item.isAvailable ?? item.available ?? false),
      availableStockCount: Math.max(0, Number(item.availableStockCount ?? 0)),
      lowStockBadge: Boolean(item.lowStockBadge ?? false),
      stockVerified: Boolean(item.stockVerified),
      dietaryTags: Array.isArray(item.dietaryTags) ? item.dietaryTags : [],
      approvedImageUrl: String(item.approvedImageUrl || item.imageUrl || ''),
    }));
  }

  // Locally staged snapshots are not authoritative sales or stock, and do not prove remote delivery.
  const secret = getEffectiveIntelligenceSharedSecret();
  const telemetryBody = JSON.stringify({
    sourceProjectId: 'paanagam-pos',
    posOriginUri: serverIntelligenceState.posOriginUri,
    telemetry: {
      pos_daily_sales_summaries: serverIntelligenceState.datasetSnapshots.pos_daily_sales_summaries,
      pos_menu_item_sales_mix: serverIntelligenceState.datasetSnapshots.pos_menu_item_sales_mix,
      pos_cash_upi_reconciliation: serverIntelligenceState.datasetSnapshots.pos_cash_upi_reconciliation,
      pos_fifo_purchase_lots: serverIntelligenceState.datasetSnapshots.pos_fifo_purchase_lots,
      pos_stock_movements_wastage: serverIntelligenceState.datasetSnapshots.pos_stock_movements_wastage,
      pos_operating_labour_lpg_expenses: serverIntelligenceState.datasetSnapshots.pos_operating_labour_lpg_expenses,
      pos_public_menu_stock: serverIntelligenceState.datasetSnapshots.pos_public_menu_stock,
    },
  });
  const delivery = await deliverLegacyTelemetry({
    endpointUrl: serverIntelligenceState.endpointUrl,
    configured: Boolean(secret),
    headers: buildSignedOutboundHeaders('POST', '/api/hub/telemetry', telemetryBody),
    body: telemetryBody,
  });
  if (!delivery.ok) {
    res.status(delivery.statusCode).json({ ok: false, deliveryStatus: delivery.deliveryStatus, locallyStaged: true, durable: false, authoritative: false, lastSyncedAt: serverIntelligenceState.lastSyncedAt, error: delivery.error });
    return;
  }
  serverIntelligenceState.lastSyncedAt = new Date().toISOString();
  saveCachedIntelligenceMetadata(serverIntelligenceState);

  res.json({
    ok: true,
    deliveryStatus: 'acknowledged',
    authoritative: false,
    lastSyncedAt: serverIntelligenceState.lastSyncedAt,
    counts: {
      salesSummaries: serverIntelligenceState.datasetSnapshots.pos_daily_sales_summaries.length,
      itemMix: serverIntelligenceState.datasetSnapshots.pos_menu_item_sales_mix.length,
      cashRecon: serverIntelligenceState.datasetSnapshots.pos_cash_upi_reconciliation.length,
      fifoLots: serverIntelligenceState.datasetSnapshots.pos_fifo_purchase_lots.length,
      stockWastage: serverIntelligenceState.datasetSnapshots.pos_stock_movements_wastage.length,
      operatingExpenses: serverIntelligenceState.datasetSnapshots.pos_operating_labour_lpg_expenses.length,
      publicMenuStock: serverIntelligenceState.datasetSnapshots.pos_public_menu_stock.length,
    },
  });
});

// Read-only outbound telemetry endpoints for Intelligence Central Hub (Paginated + Date Filtered)
app.get('/api/intelligence/telemetry/:dataset', (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) {
    res.status(403).json({ error: 'Administrator or authorized integration required.' });
    return;
  }
  const dataset = req.params.dataset;
  const validKeys = [
    'pos_daily_sales_summaries',
    'pos_menu_item_sales_mix',
    'pos_cash_upi_reconciliation',
    'pos_fifo_purchase_lots',
    'pos_stock_movements_wastage',
    'pos_operating_labour_lpg_expenses',
  ] as const;

  const match = validKeys.find((k) => k === dataset);
  if (!match) {
    res.status(404).json({ error: `Unknown operational telemetry dataset '${dataset}'.` });
    return;
  }
  let rows: Record<string, unknown>[];
  try {
    rows = filterLegacyTelemetry(serverIntelligenceState.datasetSnapshots[match] || [], {
      branchId: req.query.branchId, startDate: req.query.startDate, endDate: req.query.endDate,
    });
  } catch {
    res.status(400).json({ error: 'Invalid telemetry branch or IST date filter.' });
    return;
  }
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const pageSize = Math.max(1, Math.min(500, parseInt(String(req.query.pageSize || '100'), 10) || 100));
  const totalCount = rows.length;
  const totalPages = Math.ceil(totalCount / pageSize) || 1;
  const paginatedRows = rows.slice((page - 1) * pageSize, page * pageSize);

  res.json({
    ok: true,
    dataset: match,
    sourceProjectId: 'paanagam-pos',
    authoritative: false,
    source: 'legacy_staged_snapshot',
    totalCount,
    page,
    pageSize,
    totalPages,
    rowCount: paginatedRows.length,
    data: paginatedRows,
  });
});

// Real-time Event-Driven Analysis Dispatch & Acknowledgment
app.post('/api/intelligence/events/dispatch', async (req: Request, res: Response) => {
  const event = req.body;
  if (!event || typeof event !== 'object' || !event.eventId || !event.eventType) {
    res.status(400).json({ error: 'Invalid AnalysisSyncEvent payload.' });
    return;
  }

  if (event.schemaVersion !== '2.0') {
    res.status(400).json({ error: 'Unsupported schemaVersion. Expected 2.0.' });
    return;
  }

  // Record acknowledgment
  serverIntelligenceState.acknowledgedEventIds.add(event.eventId);
  serverIntelligenceState.latestAnalysisEvents.push(event);
  if (serverIntelligenceState.latestAnalysisEvents.length > 500) {
    serverIntelligenceState.latestAnalysisEvents.shift();
  }

  // If analysis snapshot payload is attached, update latest snapshot
  if (event.payload && typeof event.payload.analysisSnapshot === 'object') {
    serverIntelligenceState.latestAnalysisSnapshot = event.payload.analysisSnapshot as Record<string, unknown>;
  }

  // Forward to Intelligence Central Hub if endpoint is configured
  const secret = getEffectiveIntelligenceSharedSecret();
  let forwardedToHub = false;
  let destinationAcknowledged = false;
  if (serverIntelligenceState.endpointUrl && secret) {
    const eventBody = JSON.stringify(event);
    try {
      const resp = await fetchWithColdStartRetry(
        `${serverIntelligenceState.endpointUrl}/api/hub/events`,
        {
          method: 'POST',
          headers: buildSignedOutboundHeaders('POST', '/api/hub/events', eventBody),
          body: eventBody,
        },
        15000
      );
      forwardedToHub = true;
      destinationAcknowledged = resp.ok;
    } catch {
      // Non-blocking forwarding
    }
  }

  res.json({
    ok: true,
    acknowledged: true,
    forwardedToHub,
    destinationAcknowledged,
    eventId: event.eventId,
    eventType: event.eventType,
    idempotencyKey: event.idempotencyKey,
    receivedAt: new Date().toISOString(),
  });
});

// Retry / Batch Re-evaluation Endpoint
app.post('/api/intelligence/events/retry', async (req: Request, res: Response) => {
  const events = Array.isArray(req.body?.events) ? req.body.events : [];
  let successCount = 0;
  for (const evt of events) {
    if (evt?.eventId) {
      serverIntelligenceState.acknowledgedEventIds.add(evt.eventId);
      successCount++;
    }
  }
  res.json({
    ok: true,
    processed: events.length,
    acknowledgedCount: successCount,
    timestamp: new Date().toISOString(),
  });
});

// Read-only Deep Analysis Query Endpoint by Category (Paginated + Date Filtered)
app.get('/api/intelligence/analysis/:category', (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) {
    res.status(403).json({ error: 'Administrator or authorized integration required.' });
    return;
  }
  const category = String(req.params.category).toLowerCase();
  const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : 'ALL';
  const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
  const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const pageSize = Math.max(1, Math.min(500, parseInt(String(req.query.pageSize || '50'), 10) || 50));

  const snapshot = serverIntelligenceState.latestAnalysisSnapshot || {};

  let data: any = null;
  if (category === 'sales') data = (snapshot as any).salesAnalysis || {};
  else if (category === 'products' || category === 'product') data = (snapshot as any).productAnalysis || {};
  else if (category === 'financial') data = (snapshot as any).financialAnalysis || {};
  else if (category === 'inventory') data = (snapshot as any).inventoryAnalysis || {};
  else if (category === 'customers' || category === 'customer') data = (snapshot as any).customerAnalysis || {};
  else if (category === 'operational') data = (snapshot as any).operationalAnalysis || {};
  else if (category === 'all') data = snapshot;
  else {
    res.status(404).json({
      error: `Unknown analysis category '${category}'. Valid: sales, products, financial, inventory, customers, operational, all`,
    });
    return;
  }

  res.json({
    ok: true,
    category,
    sourceApplication: 'paanagam-pos',
    branchId,
    dateRange: {
      startDate: startDate || new Date().toISOString().slice(0, 10),
      endDate: endDate || new Date().toISOString().slice(0, 10),
    },
    pagination: {
      page,
      pageSize,
      totalRecords: Array.isArray(data) ? data.length : 1,
      totalPages: 1,
    },
    data,
  });
});

// 2. Publish Live Menu Stock Position for Website (Mediated Read-Only via Intelligence)
// Strictly ZERO FIFO purchase costs, profit margins, or register totals!
app.get('/api/intelligence/menu-stock', (_req: Request, res: Response) => {
  const stock = serverIntelligenceState.datasetSnapshots.pos_public_menu_stock.map((item) => ({
    itemId: item.itemId,
    sku: item.sku,
    name: item.name,
    tamilName: item.tamilName,
    category: item.category,
    sellingPrice: item.sellingPrice,
    isAvailable: item.isAvailable,
    availableStockCount: item.availableStockCount,
    lowStockBadge: item.lowStockBadge,
    dietaryTags: item.dietaryTags,
    approvedImageUrl: item.approvedImageUrl,
  }));
  res.json({
    ok: true,
    source: 'paanagam-pos',
    timestamp: new Date().toISOString(),
    count: stock.length,
    menuStock: stock,
  });
});

// 3. Route All POS WhatsApp Messages Exclusively Through Intelligence
app.post('/api/intelligence/whatsapp/outbox', (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) return res.status(403).json({ error: 'Administrator or authorized integration required.' });
  return res.status(410).json({ error: 'Use the POS WhatsApp receipts endpoint for consent-verified dispatch.' });
});

app.get('/api/intelligence/whatsapp/status/:messageId', (req: Request, res: Response) => {
  if (!isAdminRole(getCallerRole(req))) {
    res.status(403).json({ error: 'Administrator or authorized integration required.' });
    return;
  }
  const item = serverWhatsAppState.outbox.find((m) => m.idempotencyKey === req.params.messageId || m.id === req.params.messageId);
  if (!item) {
    res.status(404).json({ error: 'Message not found in outbox.' });
    return;
  }
  res.json({
    ok: true,
    messageId: item.idempotencyKey,
    status: item.status,
    providerMessageId: item.providerMessageId,
    errorMessage: item.errorMessage,
    updatedAt: item.updatedAt,
  });
});

// =====================================================================
// MULTI-LEVEL BOM VALIDATION & AI COST OPTIMIZATION ENDPOINTS
// =====================================================================
app.post('/api/bom/validate', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (role === 'CASHIER' || role === 'CUSTOMER') {
    res.status(403).json({ error: 'Role restriction: BOM editing & validation requires authorized management access.' });
    return;
  }
  const { recipes = [], candidateRecipe } = req.body ?? {};
  if (!candidateRecipe || !candidateRecipe.id) {
    res.status(400).json({ error: 'candidateRecipe with id is required.' });
    return;
  }

  const all = [
    ...(Array.isArray(recipes) ? recipes.filter((r: { id?: string }) => r?.id !== candidateRecipe.id) : []),
    candidateRecipe,
  ];
  const map = new Map<string, { id: string; semiFinishedIngredientId?: string; ingredients?: Array<{ ingredientId: string; semiFinishedRecipeId?: string }> }>();
  all.forEach((r) => {
    if (r?.id) map.set(r.id, r);
  });

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const findCycle = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    const rec = map.get(id);
    if (rec && Array.isArray(rec.ingredients)) {
      for (const line of rec.ingredients) {
        const subId =
          line.semiFinishedRecipeId ||
          all.find((r) => r.semiFinishedIngredientId === line.ingredientId)?.id;
        if (subId && findCycle(subId)) return true;
      }
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };

  if (findCycle(candidateRecipe.id)) {
    res.status(400).json({ ok: false, error: 'Circular BOM reference detected. Save blocked.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/ai/bom-analyze', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (role === 'CASHIER' || role === 'CUSTOMER') {
    res.status(403).json({
      error: 'Role restriction: Cashiers cannot view recipe costs, food cost percentages, or BOM profit optimizations.',
    });
    return;
  }

  const { bomSnapshot = {}, language = 'en' } = req.body ?? {};
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'GEMINI_API_KEY not configured on server; using deterministic BOM heuristic analysis.',
      offlineFallbackAvailable: true,
    });
    return;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analyze this cafe BOM, Recipe Costing, Wastage & Variance dataset (${language === 'ta' ? 'Tamil labels welcome' : 'English'}):\n${JSON.stringify(
        bomSnapshot
      )}\n\nProvide up to 6 structured, actionable recommendations across: Abnormal consumption, High food cost, Low margin products, Excess wastage, Production planning, Purchase planning, Ingredient price hikes, and Recipe optimization. Return concise plain JSON array with keys: category, severity (INFO|WARNING|CRITICAL), title, summary, rationale, impactPaise, proposedActionLabel.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are the Paanagam ERP Cost Accountant & Executive Chef AI. Use ONLY figures in the provided context. Never fabricate numbers. All recommendations require Administrator approval before applying.',
      },
    });
    res.json({
      analysisText: response.text || '',
      model: 'gemini-4-hydrogen',
      requiresAdminApproval: true,
    });
  } catch (err) {
    res.status(502).json({
      error: safeProviderError(err, 'BOM AI analysis failed.'),
      offlineFallbackAvailable: true,
    });
  }
});

app.post('/api/ai/analyze-sop-sheet', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (role === 'CASHIER' || role === 'CUSTOMER') {
    res.status(403).json({
      error: 'Role restriction: Cashiers and Customers cannot run Master SOP costing or AI import analysis.',
    });
    return;
  }

  const { auditPayload, language = 'en' } = req.body ?? {};
  if (!auditPayload || typeof auditPayload !== 'object') {
    res.status(400).json({ error: 'auditPayload object is required for SOP sheet analysis.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'GEMINI_API_KEY not configured on server; deterministic local SOP audit available.',
      offlineFallbackAvailable: true,
    });
    return;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Audit this parsed Paanagam Master SOP & Inventory CSV snapshot (${
        language === 'ta' ? 'Tamil summaries welcome alongside English names' : 'English'
      }):\n${JSON.stringify(auditPayload)}\n\nIdentify ingredient segregation actions (especially combined items like CAPSICUM & CABBAGE), supplier rate anomalies (like DECOTION, EGG, COFFEE POWDER, ITALIAN SEASONING, LEMON), food-cost menu pricing recommendations (35% target FC + 5% GST rounded to ₹5), duplicate/conflict recipe resolutions, inventory par recommendations, and unit normalization notes.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are the Paanagam Culinary Director & Cost Accountant AI. Analyze only the numbers and items provided in auditPayload. Never invent stock levels or unverified rates. Keep recommendations concise, practical for a South Indian Chai & Cafe kitchen, and ready for direct ERP application.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executiveSummary: { type: Type.STRING },
            segregationActions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  ingCode: { type: Type.STRING },
                  rawName: { type: Type.STRING },
                  action: { type: Type.STRING },
                  suggestedCanonicalNames: { type: Type.ARRAY, items: { type: Type.STRING } },
                  splitRatioNote: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ['ingCode', 'rawName', 'action', 'suggestedCanonicalNames', 'splitRatioNote', 'reason'],
              },
            },
            rateAnomalies: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  ingCode: { type: Type.STRING },
                  ingredientName: { type: Type.STRING },
                  rawRates: { type: Type.STRING },
                  recommendedRateInr: { type: Type.NUMBER },
                  recommendedUnit: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ['ingCode', 'ingredientName', 'rawRates', 'recommendedRateInr', 'recommendedUnit', 'reason'],
              },
            },
            menuPricingSuggestions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  sopId: { type: Type.STRING },
                  itemName: { type: Type.STRING },
                  currentPriceInr: { type: Type.NUMBER },
                  suggestedPriceInr: { type: Type.NUMBER },
                  estimatedFoodCostPct: { type: Type.NUMBER },
                  rationale: { type: Type.STRING },
                },
                required: ['sopId', 'itemName', 'currentPriceInr', 'suggestedPriceInr', 'estimatedFoodCostPct', 'rationale'],
              },
            },
            duplicateOrConflictRecipes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  primarySopId: { type: Type.STRING },
                  duplicateSopIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                  resolution: { type: Type.STRING },
                  note: { type: Type.STRING },
                },
                required: ['primarySopId', 'duplicateSopIds', 'resolution', 'note'],
              },
            },
            inventoryParRecommendations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  category: { type: Type.STRING },
                  suggestion: { type: Type.STRING },
                },
                required: ['category', 'suggestion'],
              },
            },
            unitNormalizationAudit: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: [
            'executiveSummary',
            'segregationActions',
            'rateAnomalies',
            'menuPricingSuggestions',
            'duplicateOrConflictRecipes',
            'inventoryParRecommendations',
            'unitNormalizationAudit',
          ],
        },
      },
    });

    const parsedJson = JSON.parse((response.text ?? '{}').trim());
    res.json({
      ...parsedJson,
      mode: 'GEMINI',
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(502).json({
      error: safeProviderError(err, 'Master SOP Gemini analysis failed.'),
      offlineFallbackAvailable: true,
    });
  }
});

const ALLOWED_DOC_EXTRACT_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/heic',
  'text/csv',
  'text/plain',
]);

app.post('/api/ai/extract-document', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (role === 'CASHIER' || role === 'CUSTOMER') {
    res.status(403).json({
      error: 'Role restriction: Cashiers and Customers cannot run financial or compliance document extraction.',
    });
    return;
  }

  const {
    fileName = 'document',
    mimeType = '',
    base64Data = '',
    textContent = '',
    documentType = 'AUTO',
  } = req.body ?? {};

  const normalizedMime = String(mimeType || '').trim().toLowerCase();
  if (!ALLOWED_DOC_EXTRACT_MIME_TYPES.has(normalizedMime)) {
    res.status(400).json({
      error: `Unsupported file type "${normalizedMime || 'unknown'}". Upload a PDF, PNG/JPG/WEBP scan, or CSV/TXT statement.`,
    });
    return;
  }

  const isTextDoc = normalizedMime === 'text/csv' || normalizedMime === 'text/plain';
  if (isTextDoc && (!textContent || typeof textContent !== 'string' || textContent.trim().length === 0)) {
    res.status(400).json({ error: 'textContent is required for CSV/TXT files.' });
    return;
  }
  if (!isTextDoc) {
    if (!base64Data || typeof base64Data !== 'string') {
      res.status(400).json({ error: 'base64Data is required for PDF or image scans.' });
      return;
    }
    const cleanedB64 = base64Data.trim();
    if (!/^[A-Za-z0-9+/=]+$/.test(cleanedB64)) {
      res.status(400).json({ error: 'Invalid base64 payload encoding.' });
      return;
    }
    const approxBytes = Math.floor((cleanedB64.length * 3) / 4);
    if (approxBytes > 9 * 1024 * 1024) {
      res.status(413).json({ error: 'File exceeds the 9 MB scan upload limit.' });
      return;
    }
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured in Settings > Secrets. Add your Gemini API key to extract PDFs and scanned images.',
    });
    return;
  }

  const promptText = `Extract structured South Indian Cafe / Hospitality ERP data from this uploaded file ("${String(
    fileName
  ).slice(0, 120)}"). Requested category hint: ${String(documentType)}.
If category is AUTO, determine which type matches best among:
1. BANK_STATEMENT (Bank name, masked account no, period, opening/closing balance in INR, and every transaction row with ISO YYYY-MM-DD date, UTR/Ref, description, amountInr positive float, direction CREDIT or DEBIT).
2. COMPLIANCE_LICENCE (FSSAI, GSTIN, TN Shops & Establishments, Fire NOC, Municipal Trade Licence, Legal Metrology — extract name, licenceNumber, authority, issueDate YYYY-MM-DD, expiryDate YYYY-MM-DD, renewalFeeInr, holderGstinOrAddress).
3. SUPPLIER_INVOICE_GRN (Vendor purchase bill/tax invoice — supplierName, supplierGstin, invoiceNumber, invoiceDate YYYY-MM-DD, totalAmountInr, line items with itemName, qty, unit in kg/g/l/ml/nos/pkt/box, rateInr, lineTotalInr, expiryDate).
4. EXPENSE_BILL (Electricity TNEB, Commercial LPG cylinder bill, Rent, Water, Repairs, Housekeeping, Marketing, Licences, Admin — extract category matching DAILY EXPENSE enum, payee, description, billNumber, billDate YYYY-MM-DD, amountInr).
5. FIXED_ASSET_INVOICE (Equipment, Kitchen machinery, Refrigeration, POS hardware invoice — name, category, qrLabel/serial, purchaseDate YYYY-MM-DD, purchaseCostInr, usefulLifeYears, depreciationMethod SLM or WDV, warrantyUntil YYYY-MM-DD).
Always convert Indian dates (DD/MM/YYYY or DD-MM-YYYY) cleanly to YYYY-MM-DD, strip currency commas/symbols so amounts are pure numbers in INR, and extract only facts clearly visible in the document without guessing missing values.`;

  const geminiMime = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;
  const parts = isTextDoc
    ? [{ text: `${promptText}\n\nDocument text content:\n${String(textContent).slice(0, 120000)}` }]
    : [
        {
          inlineData: {
            mimeType: geminiMime,
            data: String(base64Data).trim(),
          },
        },
        { text: promptText },
      ];

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are an accurate Indian Chartered Accountant & Operations OCR extraction engine for Paanagam Cafe ERP. Extract ONLY clearly legible numbers, dates (YYYY-MM-DD), GSTINs, UTR references, and line items. Leave unprinted optional fields empty rather than fabricating.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedType: { type: Type.STRING },
            confidence: { type: Type.NUMBER },
            summary: { type: Type.STRING },
            bankStatement: {
              type: Type.OBJECT,
              properties: {
                bankName: { type: Type.STRING },
                accountMasked: { type: Type.STRING },
                statementPeriod: { type: Type.STRING },
                openingBalanceInr: { type: Type.NUMBER },
                closingBalanceInr: { type: Type.NUMBER },
                transactions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      date: { type: Type.STRING },
                      utr: { type: Type.STRING },
                      description: { type: Type.STRING },
                      amountInr: { type: Type.NUMBER },
                      direction: { type: Type.STRING },
                    },
                    required: ['date', 'utr', 'description', 'amountInr', 'direction'],
                  },
                },
              },
            },
            licence: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                licenceNumber: { type: Type.STRING },
                authority: { type: Type.STRING },
                issueDate: { type: Type.STRING },
                expiryDate: { type: Type.STRING },
                renewalFeeInr: { type: Type.NUMBER },
                holderGstinOrAddress: { type: Type.STRING },
              },
            },
            supplierInvoice: {
              type: Type.OBJECT,
              properties: {
                supplierName: { type: Type.STRING },
                supplierGstin: { type: Type.STRING },
                invoiceNumber: { type: Type.STRING },
                invoiceDate: { type: Type.STRING },
                totalAmountInr: { type: Type.NUMBER },
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      itemName: { type: Type.STRING },
                      qty: { type: Type.NUMBER },
                      unit: { type: Type.STRING },
                      rateInr: { type: Type.NUMBER },
                      lineTotalInr: { type: Type.NUMBER },
                      expiryDate: { type: Type.STRING },
                    },
                    required: ['itemName', 'qty', 'unit', 'rateInr', 'lineTotalInr'],
                  },
                },
              },
            },
            expenseBill: {
              type: Type.OBJECT,
              properties: {
                category: { type: Type.STRING },
                payee: { type: Type.STRING },
                description: { type: Type.STRING },
                billNumber: { type: Type.STRING },
                billDate: { type: Type.STRING },
                amountInr: { type: Type.NUMBER },
              },
            },
            fixedAsset: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                category: { type: Type.STRING },
                qrLabel: { type: Type.STRING },
                purchaseDate: { type: Type.STRING },
                purchaseCostInr: { type: Type.NUMBER },
                usefulLifeYears: { type: Type.NUMBER },
                depreciationMethod: { type: Type.STRING },
                warrantyUntil: { type: Type.STRING },
              },
            },
          },
          required: ['detectedType', 'confidence', 'summary'],
        },
      },
    });

    const parsedJson = JSON.parse((response.text ?? '{}').trim());
    res.json({
      ...parsedJson,
      fileName: String(fileName),
      extractedAt: new Date().toISOString(),
    });
  } catch (err) {
    const errObj = err as { status?: number };
    const statusCode =
      typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status < 600
        ? errObj.status
        : 502;
    const rawMsg = safeProviderError(err, 'Document AI extraction failed.');
    const friendlyMsg = IS_PRODUCTION ? 'AI service request failed. Contact an administrator if the problem persists.' :
      statusCode === 400 || statusCode === 401 || statusCode === 403
        ? `Gemini API key/request issue (${statusCode}): Check GEMINI_API_KEY in Settings > Secrets. (${rawMsg})`
        : statusCode === 429
        ? `Gemini API quota or rate limit reached (429): ${rawMsg}`
        : rawMsg;
    res.status(statusCode).json({ error: friendlyMsg });
  }
});

// (Legacy /api/integration/v1/* multi-peer handshake routes removed — POS connects solely via /api/intelligence/*)

// =====================================================================
// VITE MIDDLEWARE (DEV) OR STATIC DIST SERVING (PROD)
// =====================================================================
// =====================================================================
// READ-ONLY HMAC INTELLIGENCE HANDSHAKE & EXPORT API (/api/v1/intelligence-export/*)
// =====================================================================
const verifyExportRequest = createIntelligenceExportVerifier();
// Default is the existing handshake-only behavior. Shared replay mode is an
// explicit runtime release gate; no fallback when its store is unavailable.
const exportReplayMode = process.env.POS_EXPORT_REPLAY_MODE || 'instance_local';
const verifySharedExportRequest = createSharedIntelligenceExportVerifier(claim =>
  createFirestoreExportNonceClaim(createFirestoreOutboxClient())(claim));

async function verifyIntelligenceExportHmac(req: Request, res: Response, next: NextFunction): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  if (exportReplayMode !== 'instance_local' && exportReplayMode !== 'firestore') {
    res.status(503).json({error:'Invalid export replay protection configuration.'});
    return;
  }
  const verify = exportReplayMode === 'firestore' ? verifySharedExportRequest : verifyExportRequest;
  const result = await verify({
    secret: process.env.INTELLIGENCE_HMAC_SECRET || '',
    headers: req.headers,
    method: req.method,
    path: req.originalUrl,
    body: (req as Request & { rawBody?: string }).rawBody || '',
  });
  if (result.ok === false) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  next();
}

app.get('/api/v1/web-handshake', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'paanagam-ai-pos',
    webDomain: '96degree.co.in',
    posDomain: 'pos.96degree.co.in',
    outletId: 'valayapatty-namakkal',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    timestamp: new Date().toISOString(),
  });
});

// Both production catalogue consumers read the same named-database collection.
function authoritativeCatalogueDb() {
  return IS_PRODUCTION
    ? createFirestoreOutboxClient(FIREBASE_APP_META.projectId, FIREBASE_APP_META.firestoreDatabaseId)
    : createFirestoreOutboxClient();
}

async function readAuthoritativeProductCatalogue() {
  const snapshot = await authoritativeCatalogueDb().collection('products').get();
  return validateProductCatalogue(snapshot.docs.map(doc => ({id: doc.id, data: doc.data()})));
}

app.get('/api/pos/catalogue', requireProtectedAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const claims = (req as AuthenticatedRequest).authClaims;
  if (!claims || claims.kind !== 'SCOPED_SESSION' || !claims.scopes.includes('pos:human') ||
      !claims.scopes.includes('pos:read') || claims.branchId !== 'branch_valayapatty' ||
      !['OWNER','SUPER_ADMIN','ADMIN','FRANCHISE_OWNER','BRANCH_MANAGER','CASHIER','KITCHEN_STAFF','INVENTORY_MANAGER','PURCHASE_MANAGER','ACCOUNTANT','AUDITOR'].includes(claims.role)) {
    res.status(403).json({error: 'Verified outlet staff session required.'});
    return;
  }
  try {
    const products = await readAuthoritativeProductCatalogue();
    res.json({ok:true, branchId:'branch_valayapatty', products});
  } catch {
    res.status(503).json({error:'Authoritative product catalogue unavailable.'});
  }
});

function catalogueRecoveryRepository() {
  return new PosCatalogueRecoveryRepository(authoritativeCatalogueDb());
}

app.get('/api/pos/catalogue/recovery', requireProtectedAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const claims = (req as AuthenticatedRequest).authClaims;
  if (!claims || claims.kind !== 'SCOPED_SESSION' || !claims.scopes.includes('pos:human') ||
      !claims.scopes.includes('pos:read') || claims.role !== 'OWNER' || claims.branchId !== 'branch_valayapatty') {
    res.status(403).json({error:'Verified outlet owner session required.'});
    return;
  }
  try {
    res.json(await catalogueRecoveryRepository().readStoredBatch({
      uid:claims.sub,role:claims.role,branchId:claims.branchId,
    }));
  } catch (error) {
    if (error instanceof CatalogueRecoveryError) {
      res.status(error.status).json({error:error.message});
      return;
    }
    res.status(503).json({error:'Stored catalogue evidence unavailable.'});
  }
});

// Owner-only dependency review. The write is intentionally default-disabled
// and bound to an operator-supplied release reference. It is not activation.
for(const preview of [true,false]){
 app.post(preview?'/api/pos/catalogue/master-preview':'/api/pos/catalogue/master-import',requireProtectedAuth,async(req:Request,res:Response)=>{
  res.setHeader('Cache-Control','private, no-store');
  const c=(req as AuthenticatedRequest).authClaims;
  if(!c||c.kind!=='SCOPED_SESSION'||!c.scopes.includes('pos:human')||!c.scopes.includes('pos:write')||c.role!=='OWNER'||c.branchId!=='branch_valayapatty'){
   res.status(403).json({error:'Verified outlet owner session required.'});return;
  }
  const releaseReference=process.env.POS_MASTER_BOOTSTRAP_RELEASE_REFERENCE||'';
  const enabled=process.env.POS_ENABLE_MASTER_BOOTSTRAP==='true'&&/^[A-Za-z0-9_.\/-]{1,100}$/.test(releaseReference);
  if(!preview&&(!enabled||req.body?.confirmMasterReview!==true||req.body?.releaseReference!==releaseReference)){
   res.status(503).json({error:'Master initialization is disabled or release confirmation is missing.'});return;
  }
  try{
   const result=await new PosMasterBootstrapRepository(authoritativeCatalogueDb()).initialize(
    {uid:c.sub,role:c.role,branchId:c.branchId},req.body?.review,
    preview?{preview:true}:{preview:false,releaseReference});
   res.status(preview||result.alreadyInitialized?200:201).json({...result,reviewOnly:preview,importEnabled:enabled});
  }catch(error){
   if(error instanceof CatalogueRecoveryError){res.status(error.status).json({error:error.message});return;}
   res.status(503).json({error:'Master recovery acknowledgement unavailable; reconcile the exact original review.'});
  }
 });
}

// A header match is not a billable recipe.
app.post('/api/pos/catalogue/recovery-preview', requireProtectedAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control','private, no-store');
  const c = (req as AuthenticatedRequest).authClaims;
  if (!c || c.kind !== 'SCOPED_SESSION' || !c.scopes.includes('pos:human') ||
      !c.scopes.includes('pos:write') || c.role !== 'OWNER' || c.branchId !== 'branch_valayapatty') {
    res.status(403).json({error:'Verified outlet owner session required.'}); return;
  }
  if (req.body?.recipes !== undefined) {
    try {
      const result = await catalogueRecoveryRepository().createInactiveBatch(
        {uid:c.sub,role:c.role,branchId:c.branchId},
        {products:req.body.products,recipes:req.body.recipes},
        {preview:true},
      );
      res.json({ok:true,reviewOnly:true,fullBomVerified:true,stockVerified:false,
        importEnabled:process.env.POS_ENABLE_INACTIVE_CATALOGUE_IMPORT==='true',approvalEnabled:process.env.POS_ENABLE_RECOVERY_BOM_APPROVAL==='true',...result});
    } catch (error) {
      if (error instanceof CatalogueRecoveryError) {
        res.status(error.status).json({error:error.message});
        return;
      }
      res.status(503).json({error:'Recovery preview unavailable.'});
    }
    return;
  }
  let proposed;
  try { proposed = validateFiveProductRecoveryPreview(req.body?.products, []); }
  catch { res.status(400).json({error:'Invalid five-product recovery preview.'}); return; }
  try {
    const existing = await readAuthoritativeProductCatalogue();
    try { validateFiveProductRecoveryPreview(proposed,existing); }
    catch { res.status(409).json({error:'Existing catalogue conflict; no overwrite permitted.'}); return; }
    const db = authoritativeCatalogueDb();
    const checks = await Promise.all(proposed.map(async p => {
      const snap = await db.collection('bomRecipes').doc(p.recipeId!).get();
      const r = snap.data();
      return {productId:p.id, recipeHeaderVerified:!!r && r.id===p.recipeId && r.productId===p.id &&
        r.targetType==='FINISHED_PRODUCT' && r.approved===true &&
        Number.isSafeInteger(r.version) && r.version>0 && Number.isSafeInteger(r.yieldPortions) && r.yieldPortions>0,
        fullBomVerified:false, stockVerified:false};
    }));
    res.json({ok:true,reviewOnly:true,productCount:proposed.length,checks,importAllowed:false,activationAllowed:false,productionClearance:false});
  } catch { res.status(503).json({error:'Recovery preview unavailable; no writes attempted.'}); }
});

app.post('/api/pos/catalogue/recovery-import', requireProtectedAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const claims = (req as AuthenticatedRequest).authClaims;
  if (!claims || claims.kind !== 'SCOPED_SESSION' || !claims.scopes.includes('pos:human') ||
      !claims.scopes.includes('pos:write') || claims.role !== 'OWNER' || claims.branchId !== 'branch_valayapatty') {
    res.status(403).json({ error: 'Verified outlet owner session required.' });
    return;
  }
  if (process.env.POS_ENABLE_INACTIVE_CATALOGUE_IMPORT !== 'true') {
    res.status(503).json({ error: 'Inactive catalogue import is disabled.' });
    return;
  }
  try {
    const result = await catalogueRecoveryRepository().createInactiveBatch(
      { uid: claims.sub, role: claims.role, branchId: claims.branchId },
      { products: req.body?.products, recipes: req.body?.recipes },
    );
    res.status(result.alreadyImported ? 200 : 201).json(result);
  } catch (error) {
    if (error instanceof CatalogueRecoveryError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    res.status(503).json({ error: 'Catalogue import acknowledgement unavailable. Retry the same batch.' });
  }
});

// Separately authorized review; never activates products or creates stock.
app.post('/api/pos/catalogue/recovery-approve', requireProtectedAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const c=(req as AuthenticatedRequest).authClaims;
  if(!c||c.kind!=='SCOPED_SESSION'||!c.scopes.includes('pos:human')||!c.scopes.includes('pos:write')||c.role!=='OWNER'||c.branchId!=='branch_valayapatty'){
    res.status(403).json({error:'Verified outlet owner session required.'});return;
  }
  if(process.env.POS_ENABLE_RECOVERY_BOM_APPROVAL!=='true'){
    res.status(503).json({error:'Recovery BOM approval is disabled.'});return;
  }
  if(req.body?.confirmBomReview!==true||typeof req.body?.reviewReference!=='string'){
    res.status(400).json({error:'Explicit BOM review confirmation and source reference required.'});return;
  }
  try {
    const result=await catalogueRecoveryRepository().createInactiveBatch(
      {uid:c.sub,role:c.role,branchId:c.branchId},
      {products:req.body.products,recipes:req.body.recipes},
      {approvalReference:req.body.reviewReference},
    );
    res.json(result);
  } catch(error) {
    if(error instanceof CatalogueRecoveryError){res.status(error.status).json({error:error.message});return;}
    res.status(503).json({error:'BOM approval acknowledgement unavailable. Reconcile the original review.'});
  }
});

app.get('/api/v1/public-menu', async (req: Request, res: Response) => {
  const outletId = String(req.query.outletId || 'valayapatty-namakkal').trim();
  if (outletId !== 'valayapatty-namakkal' && outletId !== 'branch_valayapatty') {
    res.status(400).json({ error: 'Invalid outletId.' });
    return;
  }

  let sourceProducts = IS_PRODUCTION ? [] : SEED_PRODUCTS;
  if (IS_PRODUCTION) {
    try {
      sourceProducts = await readAuthoritativeProductCatalogue();
    } catch {
      res.status(503).json({ status: 'unavailable', error: 'Firestore products unavailable.' });
      return;
    }
  } else if (firestoreOutboxRepo) {
    try {
      const db = (firestoreOutboxRepo as unknown as { db?: { collection: (n: string) => { get: () => Promise<{ docs: { data: () => Record<string, unknown> }[] }> } } }).db;
      if (db) {
        const snap = await db.collection('products').get();
        if (snap.docs.length > 0) {
          sourceProducts = snap.docs.map((d) => d.data() as unknown as (typeof SEED_PRODUCTS)[number]);
        }
      }
    } catch {
      // The development menu can fall back to seed products.
    }
  }

  const syncedAt = new Date().toISOString();
  const menu = sourceProducts.filter((p) => p.available !== false).map((p, idx) => ({
    id: p.id,
    name: p.name,
    tamilName: p.tamilName || p.name,
    hindiName: p.name,
    category: p.category,
    description: p.description || '',
    imageUrl: p.imageUrl || '',
    available: p.available !== false,
    availability: p.available !== false ? 'in_stock' : 'sold_out',
    dietary: p.isVeg ? 'veg' : 'non_veg',
    displayOrder: idx + 1,
    isPublic: true,
    outletId: 'valayapatty-namakkal',
  }));

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    status: 'ok',
    outletId: 'valayapatty-namakkal',
    syncedAt,
    menu,
  });
});

app.get('/api/v1/intelligence-export/handshake', verifyIntelligenceExportHmac, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    status: 'ok',
    service: 'paanagam-ai-pos',
    orgId: 'paanagam-cafe',
    outletId: 'valayapatty-namakkal',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    monetaryUnit: 'integer_paise',
    readOnly: true,
    exportContractVersion: 1,
    authentication: { scheme: 'HMAC-SHA256', keyId: 'pbos-pos-export-v1', timestampToleranceSeconds: 300, replayProtection: exportReplayMode === 'firestore' ? 'firestore_atomic' : 'instance_local' },
    salesExport: { status: 'unavailable', authoritative: false },
    inventoryExport: { status: 'unavailable', authoritative: false },
  });
});

// Never represent an unwired authoritative export as real zero sales or empty stock.
app.get('/api/v1/intelligence-export/sales', verifyIntelligenceExportHmac, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(503).json({ status: 'unavailable', error: 'Authoritative sales export is not connected.', dataset: 'sales' });
});

app.get('/api/v1/intelligence-export/inventory', verifyIntelligenceExportHmac, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(503).json({ status: 'unavailable', error: 'Authoritative inventory export is not connected.', dataset: 'inventory' });
});

// =====================================================================
// META WHATSAPP CLOUD API WEBHOOKS (GET challenge + POST signature-verified)
// =====================================================================

app.get('/api/webhooks/whatsapp', (req: Request, res: Response) => {
  const mode = String(req.query['hub.mode'] || '');
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = String(req.query['hub.challenge'] || '');
  const expectedToken = (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim();

  if (!expectedToken) {
    res.status(503).json({ error: 'WHATSAPP_WEBHOOK_VERIFY_TOKEN is not configured.' });
    return;
  }
  if (mode === 'subscribe' && constantTimeMatch(token, expectedToken)) {
    res.status(200).send(challenge);
    return;
  }
  res.status(403).json({ error: 'Webhook verification failed.' });
});

app.post('/api/webhooks/whatsapp', async (req: Request, res: Response) => {
  const appSecret = (process.env.META_APP_SECRET || '').trim();
  if (!appSecret) {
    res.status(503).json({ error: 'META_APP_SECRET is not configured.' });
    return;
  }
  const sigHeader = String(req.headers['x-hub-signature-256'] || '').trim();
  const rawBody = (req as Request & { rawBody?: string }).rawBody || '';
  const expectedSig = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  if (!sigHeader || !constantTimeMatch(sigHeader, expectedSig)) {
    res.status(401).json({ error: 'Invalid Meta webhook signature.' });
    return;
  }

  const sender = getConfiguredPosMetaSender();
  if (!sender || !firestoreOutboxRepo) {
    return res.status(503).json({ error: 'POS webhook sender or durable outbox is unavailable.' });
  }

  const entries = Array.isArray((req.body as { entry?: unknown[] })?.entry)
    ? ((req.body as { entry: Record<string, unknown>[] }).entry)
    : [];
  for (const entry of entries) {
    if (!entry || entry.id !== sender.wabaId) continue;
    const changes = Array.isArray(entry.changes) ? (entry.changes as Record<string, unknown>[]) : [];
    for (const change of changes) {
      if (!change || change.field !== 'messages') continue;
      const value = change.value as {
        metadata?: { phone_number_id?: string };
        statuses?: { id?: string; status?: string; biz_opaque_callback_data?: string }[];
        messages?: { id?: unknown; from?: unknown; type?: unknown; timestamp?: unknown; text?: { body?: unknown } }[];
      } | undefined;
      if (value?.metadata?.phone_number_id !== sender.phoneId) continue;
      for (const message of Array.isArray(value.messages) ? value.messages : []) {
        if (!message || typeof message.id !== 'string' || !message.id || message.id.length > 512 ||
            typeof message.from !== 'string' || !/^\d{7,20}$/.test(message.from) ||
            typeof message.type !== 'string' || !/^[a-z_]{1,40}$/.test(message.type)) continue;
        try {
          await firestoreOutboxRepo.saveInbound({
            providerMessageId: message.id,
            senderPhone: message.from,
            type: message.type,
            wabaId: sender.wabaId,
            phoneNumberId: sender.phoneId,
            ...(typeof message.timestamp === 'string' ? {providerTimestampSeconds:message.timestamp.slice(0,32)} : {}),
            ...(message.type === 'text' && typeof message.text?.body === 'string'
              ? { text: message.text.body.slice(0, 4096) } : {}),
            receivedAt: new Date().toISOString(),
          });
        } catch {
          return res.status(503).json({ error: 'Durable WhatsApp inbox is unavailable.' });
        }
      }
      const statuses = Array.isArray(value?.statuses) ? value.statuses : [];
      for (const st of statuses) {
        if (typeof st.id !== 'string' || !st.id || st.id.length > 512 || typeof st.status !== 'string') continue;

        const mapped =
          st.status === 'delivered'
            ? 'DELIVERED'
            : st.status === 'read'
              ? 'READ'
              : st.status === 'failed'
                ? 'FAILED'
                : st.status === 'sent'
                  ? 'SENT'
                  : null;
        if (mapped && firestoreOutboxRepo) {
          try {
            await firestoreOutboxRepo.reconcileProviderStatus(st.id, mapped, st.biz_opaque_callback_data);
          } catch {
            return res.status(503).json({ error: 'Delivery status reconciliation unavailable.' });
          }
        }
      }
    }
  }
  res.status(200).json({ ok: true });
});

async function startServer() {
  process.env.DISABLE_HMR = process.env.DISABLE_HMR || 'true';
  const httpServer = http.createServer(app);
  const hmrDisabled = process.env.DISABLE_HMR === 'true';

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: hmrDisabled
        ? {
            middlewareMode: true,
            port: PORT,
            hmr: false,
            ws: false,
          }
        : {
            middlewareMode: true,
            port: PORT,
            ws: {
              server: httpServer,
            },
          },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.all('/api/*', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found.' });
    });
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Paanagam Business OS server listening on http://0.0.0.0:${PORT} (mode=${
        IS_PRODUCTION ? 'production' : 'development'
      })`
    );
    if (serverIntelligenceState.endpointUrl && getEffectiveIntelligenceSharedSecret()) {
      registerWithIntelligenceHub().catch(() => {
        // Non-blocking startup registration; retries automatically on subsequent sync/heartbeat
      });
    }
  });
}

export { app, serverWhatsAppState };

if (!process.env.VITEST && process.env.NODE_ENV !== 'test') {
  startServer();
}
