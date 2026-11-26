import 'dotenv/config';
import express, { Request, Response } from 'express';
import crypto from 'crypto';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const app = express();
app.use(express.json({ limit: '2mb' }));

const PORT = Number(process.env.PORT || 3000);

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

const serverWhatsAppState = {
  enabled: process.env.WHATSAPP_INTEGRATION_ENABLED === 'true', // false by default
  mockMode: process.env.WHATSAPP_MOCK_MODE !== 'false', // true by default for safe dev/testing
  backendUrl:
    process.env.WHATSAPP_BACKEND_URL || 'https://whatsapp-ai-crm-api.onrender.com',
  mcpEndpoint:
    process.env.WHATSAPP_MCP_ENDPOINT ||
    'https://whatsapp-ai-crm-api.onrender.com/mcp',
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '779454168588200',
  wabaId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '659350459843324',
  metaBusinessId: process.env.META_BUSINESS_ID || '5650861795028175',
  displayNumber: process.env.WHATSAPP_DISPLAY_NUMBER || '+91 7871797171',
  apiVersion: process.env.WHATSAPP_API_VERSION || 'v21.0',
  auth0Issuer:
    process.env.AUTH0_ISSUER || 'https://dev-majbi7q6xe7tzekc.us.auth0.com/',
  oauthResource:
    process.env.AUTH0_AUDIENCE || 'https://whatsapp-ai-crm-api.onrender.com/mcp',
  selectedReceiptTemplate: 'paanagam_pos_receipt_utility_v1',
  lastHealthCheckAt: null as string | null,
  backendReachable: false,
  tokenStatus: 'NOT_CONFIGURED' as 'NOT_CONFIGURED' | 'VALID' | 'EXPIRED' | 'MOCK',
  cachedTokenExpiresAt: 0,
  cachedAccessToken: null as string | null,
  outbox: [] as ServerWhatsAppOutboxRecord[],
  auditLog: [] as { id: string; actorRole: string; action: string; at: string }[],
};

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
  Record<
    'auth0ClientId' | 'auth0ClientSecret' | 'whatsappApiKey' | 'metaAppSecret' | 'webhookVerifyToken',
    EncryptedSecretBox
  >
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

function getEffectiveAuth0ClientId(): string | undefined {
  return process.env.AUTH0_POS_CLIENT_ID || unsealSecret(encryptedCredentialVault.auth0ClientId);
}

function getEffectiveAuth0ClientSecret(): string | undefined {
  return process.env.AUTH0_POS_CLIENT_SECRET || unsealSecret(encryptedCredentialVault.auth0ClientSecret);
}

function getEffectiveWhatsAppApiKey(): string | undefined {
  return process.env.WHATSAPP_CLOUD_API_KEY || unsealSecret(encryptedCredentialVault.whatsappApiKey);
}

function getEffectiveMetaAppSecret(): string | undefined {
  return process.env.META_APP_SECRET || unsealSecret(encryptedCredentialVault.metaAppSecret);
}

function getEffectiveWebhookVerifyToken(): string | undefined {
  return process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || unsealSecret(encryptedCredentialVault.webhookVerifyToken);
}

function validateSafeHttpsUrl(rawUrl: string): { ok: boolean; normalized?: string; error?: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only HTTPS endpoint URLs are permitted.' };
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

function hasServerAuth0Credentials(): boolean {
  return Boolean(getEffectiveAuth0ClientId() && getEffectiveAuth0ClientSecret());
}

async function fetchAuth0M2MToken(): Promise<{
  ok: boolean;
  token?: string;
  error?: string;
}> {
  const clientId = getEffectiveAuth0ClientId();
  const clientSecret = getEffectiveAuth0ClientSecret();
  if (!clientId || !clientSecret) {
    return {
      ok: false,
      error:
        'Dedicated Auth0 POS M2M credentials (AUTH0_POS_CLIENT_ID / AUTH0_POS_CLIENT_SECRET) are not configured on the server.',
    };
  }
  if (
    serverWhatsAppState.cachedAccessToken &&
    Date.now() < serverWhatsAppState.cachedTokenExpiresAt - 30000
  ) {
    return { ok: true, token: serverWhatsAppState.cachedAccessToken };
  }
  try {
    const issuerCheck = validateSafeHttpsUrl(serverWhatsAppState.auth0Issuer);
    if (!issuerCheck.ok || !issuerCheck.normalized) {
      return { ok: false, error: issuerCheck.error || 'Invalid Auth0 issuer URL.' };
    }
    const tokenUrl = new URL('oauth/token', `${issuerCheck.normalized}/`).toString();
    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        audience: serverWhatsAppState.oauthResource,
        grant_type: 'client_credentials',
        scope: 'whatsapp:read whatsapp:send',
      }),
    });
    if (!res.ok) {
      serverWhatsAppState.tokenStatus = 'EXPIRED';
      return { ok: false, error: `Auth0 token exchange failed (${res.status}).` };
    }
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) {
      return { ok: false, error: 'Auth0 returned empty access_token.' };
    }
    serverWhatsAppState.cachedAccessToken = data.access_token;
    serverWhatsAppState.cachedTokenExpiresAt =
      Date.now() + (data.expires_in ?? 3600) * 1000;
    serverWhatsAppState.tokenStatus = 'VALID';
    return { ok: true, token: data.access_token };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Auth0 request failed.',
    };
  }
}

function getCallerRole(req: Request): string {
  return String(req.headers['x-paanagam-role'] || 'CASHIER').toUpperCase();
}

function getCallerUid(req: Request): string {
  return String(req.headers['x-paanagam-uid'] || 'anonymous');
}

function getCallerBranch(req: Request): string {
  return String(req.headers['x-paanagam-branch'] || 'branch_valayapatty');
}

function isAdminRole(role: string): boolean {
  return ['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(role);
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
// HEALTH & SELF-HEALING ENDPOINT
// =====================================================================
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'paanagam-business-os',
    timestampIST: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
    geminiConfigured: Boolean(getGeminiClient()),
    whatsappEnabled: serverWhatsAppState.enabled,
    whatsappMockMode: serverWhatsAppState.mockMode,
    auth0CredentialsConfigured: hasServerAuth0Credentials(),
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
    const message = err instanceof Error ? err.message : 'Gemini AI request failed.';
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
    const rawMsg = err instanceof Error ? err.message : 'Gemini chat request failed.';
    const friendlyMsg =
      statusCode === 400 || statusCode === 401 || statusCode === 403
        ? `Gemini API authentication/request error (${statusCode}): Check GEMINI_API_KEY in Settings > Secrets. (${rawMsg})`
        : statusCode === 429
        ? `Gemini API quota or paid-tier limit reached (429): ${rawMsg}`
        : rawMsg;
    res.status(statusCode).json({ error: friendlyMsg });
  }
});

// =====================================================================
// WHATSAPP BUSINESS INTEGRATION ENDPOINTS
// =====================================================================
app.get('/api/integrations/whatsapp/status', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const canSeeFull = isAdminRole(role) || role === 'BRANCH_MANAGER';
  const adminOnly = isAdminRole(role);
  const clientId = getEffectiveAuth0ClientId();
  res.json({
    enabled: serverWhatsAppState.enabled,
    mockMode: serverWhatsAppState.mockMode,
    backendUrl: canSeeFull ? serverWhatsAppState.backendUrl : undefined,
    mcpEndpoint: canSeeFull ? serverWhatsAppState.mcpEndpoint : undefined,
    phoneNumberId: canSeeFull ? serverWhatsAppState.phoneNumberId : undefined,
    wabaId: canSeeFull ? serverWhatsAppState.wabaId : undefined,
    metaBusinessId: canSeeFull ? serverWhatsAppState.metaBusinessId : undefined,
    displayNumber: serverWhatsAppState.displayNumber,
    apiVersion: serverWhatsAppState.apiVersion,
    auth0Issuer: canSeeFull ? serverWhatsAppState.auth0Issuer : undefined,
    oauthResource: canSeeFull ? serverWhatsAppState.oauthResource : undefined,
    credentialsConfigured: hasServerAuth0Credentials() || Boolean(getEffectiveWhatsAppApiKey()),
    readPermissionReady: serverWhatsAppState.mockMode || hasServerAuth0Credentials(),
    sendPermissionReady: serverWhatsAppState.mockMode || hasServerAuth0Credentials(),
    tokenStatus: hasServerAuth0Credentials()
      ? serverWhatsAppState.tokenStatus
      : serverWhatsAppState.mockMode
      ? 'MOCK'
      : 'NOT_CONFIGURED',
    backendReachable: serverWhatsAppState.backendReachable,
    lastHealthCheckAt: serverWhatsAppState.lastHealthCheckAt,
    vaultFlags: adminOnly
      ? {
          auth0ClientIdConfigured: Boolean(clientId),
          auth0ClientIdMask: clientId
            ? clientId.length > 4
              ? `••••${clientId.slice(-4)}`
              : '••••'
            : undefined,
          auth0ClientSecretConfigured: Boolean(getEffectiveAuth0ClientSecret()),
          whatsappApiKeyConfigured: Boolean(getEffectiveWhatsAppApiKey()),
          metaAppSecretConfigured: Boolean(getEffectiveMetaAppSecret()),
          webhookVerifyTokenConfigured: Boolean(getEffectiveWebhookVerifyToken()),
        }
      : undefined,
    mcpToolsExpected: [
      'whatsapp_status',
      'list_conversations',
      'read_messages',
      'send_message',
      'send_template',
    ],
    pdfDocumentSupport: 'REQUIRES_BACKEND_EXTENSION',
  });
});

app.post('/api/integrations/whatsapp/config', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may modify WhatsApp integration settings.' });
    return;
  }
  const body = req.body ?? {};
  for (const urlField of ['backendUrl', 'mcpEndpoint', 'auth0Issuer', 'oauthResource'] as const) {
    if (typeof body[urlField] === 'string' && body[urlField].trim()) {
      const check = validateSafeHttpsUrl(body[urlField]);
      if (!check.ok) {
        res.status(400).json({ error: `${urlField}: ${check.error}` });
        return;
      }
      serverWhatsAppState[urlField] = check.normalized!;
    }
  }
  if (typeof body.enabled === 'boolean') serverWhatsAppState.enabled = body.enabled;
  if (typeof body.mockMode === 'boolean') serverWhatsAppState.mockMode = body.mockMode;
  if (typeof body.phoneNumberId === 'string') serverWhatsAppState.phoneNumberId = body.phoneNumberId.trim();
  if (typeof body.wabaId === 'string') serverWhatsAppState.wabaId = body.wabaId.trim();
  if (typeof body.metaBusinessId === 'string') serverWhatsAppState.metaBusinessId = body.metaBusinessId.trim();
  if (typeof body.displayNumber === 'string') serverWhatsAppState.displayNumber = body.displayNumber.trim();
  if (typeof body.apiVersion === 'string') serverWhatsAppState.apiVersion = body.apiVersion.trim();
  if (typeof body.selectedReceiptTemplate === 'string') {
    serverWhatsAppState.selectedReceiptTemplate = body.selectedReceiptTemplate.trim();
  }
  serverWhatsAppState.auditLog.unshift({
    id: `wa_aud_${Date.now()}`,
    actorRole: role,
    action: `CONFIG_UPDATED (enabled=${serverWhatsAppState.enabled}, mockMode=${serverWhatsAppState.mockMode})`,
    at: new Date().toISOString(),
  });
  res.json({ ok: true, enabled: serverWhatsAppState.enabled, mockMode: serverWhatsAppState.mockMode });
});

app.post('/api/integrations/whatsapp/credentials', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may store API keys or OAuth secrets.' });
    return;
  }
  const body = req.body ?? {};
  const updatedFields: string[] = [];
  const fields = [
    'auth0ClientId',
    'auth0ClientSecret',
    'whatsappApiKey',
    'metaAppSecret',
    'webhookVerifyToken',
  ] as const;

  for (const field of fields) {
    const val = body[field];
    if (typeof val === 'string' && val.trim().length > 0) {
      encryptedCredentialVault[field] = sealSecret(val.trim());
      updatedFields.push(field);
    }
  }

  serverWhatsAppState.cachedAccessToken = null;
  serverWhatsAppState.cachedTokenExpiresAt = 0;

  if (updatedFields.length === 0) {
    res.status(400).json({ error: 'Provide at least one non-empty credential field to update.' });
    return;
  }

  serverWhatsAppState.auditLog.unshift({
    id: `wa_aud_${Date.now()}`,
    actorRole: role,
    action: `CREDENTIALS_VAULT_UPDATED (${updatedFields.length} encrypted field(s))`,
    at: new Date().toISOString(),
  });

  const clientId = getEffectiveAuth0ClientId();
  res.json({
    ok: true,
    vaultFlags: {
      auth0ClientIdConfigured: Boolean(clientId),
      auth0ClientIdMask: clientId
        ? clientId.length > 4
          ? `••••${clientId.slice(-4)}`
          : '••••'
        : undefined,
      auth0ClientSecretConfigured: Boolean(getEffectiveAuth0ClientSecret()),
      whatsappApiKeyConfigured: Boolean(getEffectiveWhatsAppApiKey()),
      metaAppSecretConfigured: Boolean(getEffectiveMetaAppSecret()),
      webhookVerifyTokenConfigured: Boolean(getEffectiveWebhookVerifyToken()),
    },
  });
});

app.delete('/api/integrations/whatsapp/credentials', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may clear vaulted credentials.' });
    return;
  }
  delete encryptedCredentialVault.auth0ClientId;
  delete encryptedCredentialVault.auth0ClientSecret;
  delete encryptedCredentialVault.whatsappApiKey;
  delete encryptedCredentialVault.metaAppSecret;
  delete encryptedCredentialVault.webhookVerifyToken;
  serverWhatsAppState.cachedAccessToken = null;
  serverWhatsAppState.cachedTokenExpiresAt = 0;
  serverWhatsAppState.tokenStatus = hasServerAuth0Credentials() ? 'VALID' : 'NOT_CONFIGURED';
  serverWhatsAppState.auditLog.unshift({
    id: `wa_aud_${Date.now()}`,
    actorRole: role,
    action: 'CREDENTIALS_VAULT_CLEARED',
    at: new Date().toISOString(),
  });
  res.json({ ok: true });
});

app.post('/api/integrations/whatsapp/reconnect', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may reconnect WhatsApp authorization.' });
    return;
  }
  serverWhatsAppState.cachedAccessToken = null;
  serverWhatsAppState.cachedTokenExpiresAt = 0;

  if (serverWhatsAppState.mockMode) {
    serverWhatsAppState.tokenStatus = 'MOCK';
    res.json({
      ok: true,
      mode: 'MOCK_SANDBOX',
      tokenStatus: 'MOCK',
      message: 'Sandbox authorization refreshed. Switch off Mock Safe Mode for live Auth0 M2M handshake.',
    });
    return;
  }

  const tokenResult = await fetchAuth0M2MToken();
  if (!tokenResult.ok) {
    res.status(401).json({ ok: false, tokenStatus: serverWhatsAppState.tokenStatus, error: tokenResult.error });
    return;
  }
  res.json({
    ok: true,
    mode: 'LIVE_AUTH0',
    tokenStatus: 'VALID',
    message: 'Auth0 M2M token refreshed cleanly for whatsapp:read and whatsapp:send.',
  });
});

app.post('/api/integrations/whatsapp/send-test', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const uid = getCallerUid(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may send approved test messages.' });
    return;
  }
  const { recipientPhone, consentVerified } = req.body ?? {};
  if (!consentVerified) {
    res.status(400).json({ error: 'Explicit recipient consent is required before sending a test message.' });
    return;
  }
  if (!recipientPhone || !/^\+91[6-9]\d{9}$/.test(String(recipientPhone))) {
    res.status(400).json({ error: 'Enter a valid +91 Indian mobile number for test dispatch.' });
    return;
  }

  const now = new Date().toISOString();
  const record: ServerWhatsAppOutboxRecord = {
    id: `wa_test_${Date.now()}`,
    idempotencyKey: `test:${serverWhatsAppState.phoneNumberId}:${recipientPhone}:${Date.now()}`,
    branchId: 'branch_valayapatty',
    billNumber: 'TEST-VERIFY',
    recipientPhone: String(recipientPhone),
    purpose: 'admin_test_message',
    category: 'TRANSACTIONAL',
    format: 'TEMPLATE',
    language: 'bilingual',
    templateName: serverWhatsAppState.selectedReceiptTemplate,
    messageBody: 'பானகம் | PAANAGAM CAFÉ — Approved Utility Template Connection Verification ☕',
    status: !serverWhatsAppState.enabled ? 'DISABLED' : serverWhatsAppState.mockMode ? 'SENT' : 'QUEUED',
    consentVerified: true,
    within24hWindow: false,
    providerMessageId:
      serverWhatsAppState.enabled && serverWhatsAppState.mockMode
        ? `wamid.test.${Date.now()}`
        : undefined,
    retryCount: 0,
    createdByUid: uid,
    createdByRole: role,
    createdAt: now,
    updatedAt: now,
  };

  serverWhatsAppState.outbox.unshift(record);
  res.status(201).json({ ok: true, message: record });
});

app.post('/api/integrations/whatsapp/test', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may test WhatsApp backend connectivity.' });
    return;
  }
  serverWhatsAppState.lastHealthCheckAt = new Date().toISOString();

  if (serverWhatsAppState.mockMode) {
    res.json({
      ok: true,
      mode: 'MOCK_SANDBOX',
      message:
        'Mock sandbox verification passed. No live Meta WhatsApp message was sent.',
      mcpTools: ['whatsapp_status', 'list_conversations', 'read_messages', 'send_message', 'send_template'],
    });
    return;
  }

  const urlCheck = validateSafeHttpsUrl(serverWhatsAppState.backendUrl);
  if (!urlCheck.ok || !urlCheck.normalized) {
    res.status(400).json({ ok: false, error: urlCheck.error || 'Unsafe backend URL.' });
    return;
  }

  const tokenResult = await fetchAuth0M2MToken();
  if (!tokenResult.ok) {
    serverWhatsAppState.backendReachable = false;
    res.status(401).json({ ok: false, error: tokenResult.error });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const probe = await fetch(urlCheck.normalized, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenResult.token}` },
      signal: controller.signal,
    });
    clearTimeout(timer);
    serverWhatsAppState.backendReachable = probe.ok;
    res.json({
      ok: probe.ok,
      status: probe.status,
      mode: 'LIVE_RENDER',
      message: probe.ok
        ? 'Connected to authenticated Render WhatsApp backend.'
        : `Render backend responded with HTTP ${probe.status}.`,
    });
  } catch (err) {
    serverWhatsAppState.backendReachable = false;
    res.status(502).json({
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to reach Render WhatsApp backend.',
    });
  }
});

app.get('/api/integrations/whatsapp/templates', (_req: Request, res: Response) => {
  res.json({
    templates: [
      {
        name: 'paanagam_pos_receipt_utility_v1',
        category: 'UTILITY',
        languages: ['en', 'ta'],
        status: 'APPROVED',
      },
      {
        name: 'paanagam_order_ready_utility_v1',
        category: 'UTILITY',
        languages: ['en', 'ta'],
        status: 'APPROVED',
      },
      {
        name: 'paanagam_refund_notice_utility_v1',
        category: 'UTILITY',
        languages: ['en', 'ta'],
        status: 'APPROVED',
      },
      {
        name: 'paanagam_admin_shift_summary_v1',
        category: 'UTILITY',
        languages: ['en'],
        status: 'APPROVED',
      },
      {
        name: 'paanagam_loyalty_festival_promo_v1',
        category: 'MARKETING',
        languages: ['en', 'ta'],
        status: 'APPROVED',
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
    language = 'bilingual',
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

  if (!consentVerified) {
    res.status(400).json({ error: 'Customer WhatsApp consent is required.' });
    return;
  }

  if (!recipientPhone || !/^\+91[6-9]\d{9}$/.test(String(recipientPhone))) {
    res.status(400).json({ error: 'Valid +91 Indian mobile number is required.' });
    return;
  }

  if (format === 'PDF' && !serverWhatsAppState.mockMode) {
    res.status(501).json({
      error:
        'PDF document media upload requires extending the existing Render backend with a dedicated POS receipt PDF endpoint.',
    });
    return;
  }

  if (!idempotencyKey || typeof idempotencyKey !== 'string') {
    res.status(400).json({ error: 'Unique idempotencyKey is required.' });
    return;
  }

  const existing = serverWhatsAppState.outbox.find(
    (m) => m.idempotencyKey === idempotencyKey && m.status !== 'FAILED' && m.status !== 'CANCELLED'
  );
  if (existing) {
    res.status(200).json({ deduplicated: true, message: existing });
    return;
  }

  const now = new Date().toISOString();
  const record: ServerWhatsAppOutboxRecord = {
    id: `wa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    idempotencyKey,
    branchId: branchId || callerBranch,
    billId,
    billNumber,
    recipientPhone,
    purpose,
    category,
    format,
    language,
    templateName,
    messageBody: String(messageBody || ''),
    status: serverWhatsAppState.enabled ? 'QUEUED' : 'DISABLED',
    consentVerified: Boolean(consentVerified),
    within24hWindow: Boolean(within24hWindow),
    retryCount: 0,
    createdByUid: uid,
    createdByRole: role,
    createdAt: now,
    updatedAt: now,
  };

  if (!serverWhatsAppState.enabled) {
    serverWhatsAppState.outbox.unshift(record);
    res.status(202).json({
      message: record,
      note: 'WhatsApp integration is disabled by default. Saved with DISABLED status without blocking POS.',
    });
    return;
  }

  // Mock / Sandbox safe execution unless live Render + Auth0 configured & mockMode=false
  if (serverWhatsAppState.mockMode) {
    record.status = 'SENT';
    record.providerMessageId = `wamid.mock.${Date.now()}`;
    record.updatedAt = new Date().toISOString();
    serverWhatsAppState.outbox.unshift(record);
    res.status(201).json({ message: record, mode: 'MOCK_SANDBOX' });
    return;
  }

  const tokenResult = await fetchAuth0M2MToken();
  if (!tokenResult.ok) {
    record.status = 'FAILED';
    record.errorMessage = tokenResult.error;
    serverWhatsAppState.outbox.unshift(record);
    res.status(401).json({ error: tokenResult.error, message: record });
    return;
  }

  try {
    // Dispatch via authenticated backend (dedicated POS endpoint or MCP send_template tool)
    const response = await fetch(`${serverWhatsAppState.backendUrl}/api/pos/receipts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenResult.token}`,
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        phoneNumberId: serverWhatsAppState.phoneNumberId,
        to: recipientPhone,
        templateName: within24hWindow ? undefined : templateName,
        language,
        body: messageBody,
      }),
    });

    if (response.status >= 500 || response.status === 504) {
      // Ambiguous timeout/5xx: mark UNKNOWN and prohibit blind auto-retry until reconciled
      record.status = 'UNKNOWN';
      record.errorMessage = `Ambiguous provider response (${response.status}). Awaiting reconciliation.`;
      serverWhatsAppState.outbox.unshift(record);
      res.status(202).json({ message: record });
      return;
    }

    if (!response.ok) {
      record.status = 'FAILED';
      record.errorMessage = `Backend rejected dispatch (${response.status}).`;
      serverWhatsAppState.outbox.unshift(record);
      res.status(response.status).json({ message: record, error: record.errorMessage });
      return;
    }

    const result = (await response.json()) as { messageId?: string };
    record.status = 'SENT';
    record.providerMessageId = result.messageId || `wamid.live.${Date.now()}`;
    serverWhatsAppState.outbox.unshift(record);
    res.status(201).json({ message: record });
  } catch (err) {
    // Network interruption after dispatch intent -> mark UNKNOWN to prevent duplicate receipts
    record.status = 'UNKNOWN';
    record.errorMessage =
      err instanceof Error ? err.message : 'Network ambiguity — reconcile before retry.';
    serverWhatsAppState.outbox.unshift(record);
    res.status(202).json({ message: record });
  }
});

app.get('/api/integrations/whatsapp/messages', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const callerBranch = getCallerBranch(req);
  const items = serverWhatsAppState.outbox.filter((item) => {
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

app.get('/api/integrations/whatsapp/messages/:id', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const callerBranch = getCallerBranch(req);
  const msg = serverWhatsAppState.outbox.find((m) => m.id === req.params.id);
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

app.post('/api/integrations/whatsapp/retry', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const { id } = req.body ?? {};
  const msg = serverWhatsAppState.outbox.find((m) => m.id === id);
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  if (
    role === 'CASHIER' &&
    !['pos_receipt', 'customerReceiptSending'].includes(msg.purpose)
  ) {
    res.status(403).json({ error: 'Cashiers may only retry eligible customer receipts.' });
    return;
  }
  if (msg.status === 'UNKNOWN') {
    res.status(409).json({
      error:
        'Retry blocked: status is UNKNOWN. Run delivery reconciliation first to confirm previous outcome.',
    });
    return;
  }
  if (msg.status !== 'FAILED' && msg.status !== 'QUEUED') {
    res.status(400).json({ error: `Cannot retry message in state ${msg.status}.` });
    return;
  }
  msg.retryCount += 1;
  msg.status = serverWhatsAppState.enabled
    ? serverWhatsAppState.mockMode
      ? 'SENT'
      : 'QUEUED'
    : 'DISABLED';
  msg.errorMessage = undefined;
  msg.updatedAt = new Date().toISOString();
  res.json({ message: msg });
});

app.get('/api/integrations/whatsapp/webhook', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expected = getEffectiveWebhookVerifyToken();
  if (mode === 'subscribe' && expected && token === expected) {
    res.status(200).send(challenge);
    return;
  }
  res.status(403).json({ error: 'Webhook verification failed.' });
});

app.post('/api/integrations/whatsapp/webhook', (req: Request, res: Response) => {
  const appSecret = getEffectiveMetaAppSecret();
  if (appSecret) {
    const sig = String(req.headers['x-hub-signature-256'] || '');
    const expected =
      'sha256=' +
      crypto
        .createHmac('sha256', appSecret)
        .update(JSON.stringify(req.body))
        .digest('hex');
    if (sig !== expected) {
      res.status(403).json({ error: 'Invalid Meta webhook signature.' });
      return;
    }
  }
  const { providerMessageId, status } = req.body ?? {};
  if (providerMessageId && status) {
    const target = serverWhatsAppState.outbox.find(
      (m) => m.providerMessageId === providerMessageId
    );
    if (target) {
      target.status = status;
      target.updatedAt = new Date().toISOString();
    }
  }
  res.json({ ok: true });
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
      error: err instanceof Error ? err.message : 'BOM AI analysis failed.',
      offlineFallbackAvailable: true,
    });
  }
});

// =====================================================================
// VITE MIDDLEWARE (DEV) OR STATIC DIST SERVING (PROD)
// =====================================================================
async function startServer() {
  const httpServer = http.createServer(app);
  const hmrDisabled = process.env.DISABLE_HMR === 'true';

  if (process.env.NODE_ENV !== 'production') {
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
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Paanagam Business OS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
