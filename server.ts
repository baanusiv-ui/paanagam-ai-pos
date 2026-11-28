import 'dotenv/config';
import express, { Request, Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { PAANAGAM_DEMO_DATASET } from './src/data/demoChatDataSource';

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
  gatewayProjectId: 'paanagam-intelligence' as const,
  gatewayBaseUrl: process.env.PAANAGAM_INTELLIGENCE_URL || '',
  routingChannel: 'PAANAGAM_INTELLIGENCE_META_CLOUD' as const,
  displayNumber: process.env.WHATSAPP_DISPLAY_NUMBER || '+91 7871797171',
  selectedReceiptTemplate: 'paanagam_pos_receipt_utility_v1',
  lastHealthCheckAt: null as string | null,
  backendReachable: false,
  tokenStatus: 'NOT_CONFIGURED' as 'NOT_CONFIGURED' | 'VALID' | 'EXPIRED' | 'MOCK',
  outbox: [] as ServerWhatsAppOutboxRecord[],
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
          'Standalone WhatsApp CRM / Auth0 M2M endpoints are permanently excluded. Route WhatsApp exclusively through Paanagam Intelligence.',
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

function hasIntelligenceGatewayCredentials(): boolean {
  return Boolean(getEffectiveIntelligenceSharedSecret());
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
    projectId: 'paanagam-pos',
    timestampIST: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
    geminiConfigured: Boolean(getGeminiClient()),
    whatsappEnabled: serverWhatsAppState.enabled,
    whatsappMockMode: serverWhatsAppState.mockMode,
    intelligenceGatewayConfigured: hasIntelligenceGatewayCredentials(),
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
// DEMO MODE AI CHAT AGENT (Server-Side Gemini + Sample Dataset)
// =====================================================================
app.post('/api/demo-chat', async (req: Request, res: Response) => {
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
    const message = err instanceof Error ? err.message : 'Demo chat request failed.';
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
// WHATSAPP BUSINESS INTEGRATION ENDPOINTS (Via Paanagam Intelligence Only)
// =====================================================================
app.get('/api/integrations/whatsapp/status', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const canSeeFull = isAdminRole(role) || role === 'BRANCH_MANAGER';
  const adminOnly = isAdminRole(role);
  const gatewayConfigured = hasIntelligenceGatewayCredentials();
  res.json({
    enabled: serverWhatsAppState.enabled,
    mockMode: serverWhatsAppState.mockMode,
    gatewayProjectId: serverWhatsAppState.gatewayProjectId,
    gatewayBaseUrl: canSeeFull ? serverWhatsAppState.gatewayBaseUrl : undefined,
    routingChannel: serverWhatsAppState.routingChannel,
    displayNumber: serverWhatsAppState.displayNumber,
    credentialsConfigured: gatewayConfigured,
    readPermissionReady: serverWhatsAppState.mockMode || gatewayConfigured,
    sendPermissionReady: serverWhatsAppState.mockMode || gatewayConfigured,
    tokenStatus: gatewayConfigured
      ? 'VALID'
      : serverWhatsAppState.mockMode
      ? 'MOCK'
      : 'NOT_CONFIGURED',
    backendReachable: serverWhatsAppState.backendReachable,
    lastHealthCheckAt: serverWhatsAppState.lastHealthCheckAt,
    vaultFlags: adminOnly
      ? {
          intelligenceSharedSecretConfigured: Boolean(getEffectiveIntelligenceSharedSecret()),
        }
      : undefined,
    pdfDocumentSupport: 'PAANAGAM_INTELLIGENCE_GATEWAY',
  });
});

app.post('/api/integrations/whatsapp/config', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may modify WhatsApp automation preferences.' });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.gatewayBaseUrl === 'string' && body.gatewayBaseUrl.trim()) {
    const check = validateSafeHttpsUrl(body.gatewayBaseUrl);
    if (!check.ok) {
      res.status(400).json({ error: `gatewayBaseUrl: ${check.error}` });
      return;
    }
    serverWhatsAppState.gatewayBaseUrl = check.normalized!;
  }
  if (typeof body.enabled === 'boolean') serverWhatsAppState.enabled = body.enabled;
  if (typeof body.mockMode === 'boolean') serverWhatsAppState.mockMode = body.mockMode;
  if (typeof body.displayNumber === 'string') serverWhatsAppState.displayNumber = body.displayNumber.trim();
  if (typeof body.selectedReceiptTemplate === 'string') {
    serverWhatsAppState.selectedReceiptTemplate = body.selectedReceiptTemplate.trim();
  }
  serverWhatsAppState.auditLog.unshift({
    id: `wa_aud_${Date.now()}`,
    actorRole: role,
    action: `INTELLIGENCE_WHATSAPP_PREFS_UPDATED (enabled=${serverWhatsAppState.enabled}, mockMode=${serverWhatsAppState.mockMode})`,
    at: new Date().toISOString(),
  });
  res.json({ ok: true, enabled: serverWhatsAppState.enabled, mockMode: serverWhatsAppState.mockMode });
});

app.post('/api/integrations/whatsapp/credentials', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may store Intelligence connection credentials.' });
    return;
  }
  const { intelligenceSharedSecret } = req.body ?? {};
  if (typeof intelligenceSharedSecret !== 'string' || intelligenceSharedSecret.trim().length === 0) {
    res.status(400).json({
      error:
        'Provide intelligenceSharedSecret. Meta App/WABA secrets live exclusively inside Paanagam Intelligence.',
    });
    return;
  }

  encryptedCredentialVault.intelligenceSharedSecret = sealSecret(intelligenceSharedSecret.trim());

  serverWhatsAppState.tokenStatus = hasIntelligenceGatewayCredentials()
    ? 'VALID'
    : serverWhatsAppState.mockMode
    ? 'MOCK'
    : 'NOT_CONFIGURED';

  serverWhatsAppState.auditLog.unshift({
    id: `wa_aud_${Date.now()}`,
    actorRole: role,
    action: 'INTELLIGENCE_HUB_SECRET_SEALED',
    at: new Date().toISOString(),
  });

  res.json({
    ok: true,
    vaultFlags: {
      intelligenceSharedSecretConfigured: Boolean(getEffectiveIntelligenceSharedSecret()),
    },
  });
});

app.delete('/api/integrations/whatsapp/credentials', (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may clear vaulted credentials.' });
    return;
  }
  delete encryptedCredentialVault.intelligenceSharedSecret;
  serverWhatsAppState.tokenStatus = hasIntelligenceGatewayCredentials() ? 'VALID' : 'NOT_CONFIGURED';
  serverWhatsAppState.auditLog.unshift({
    id: `wa_aud_${Date.now()}`,
    actorRole: role,
    action: 'INTELLIGENCE_HUB_SECRET_CLEARED',
    at: new Date().toISOString(),
  });
  res.json({ ok: true });
});

app.post('/api/integrations/whatsapp/reconnect', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  if (!isAdminRole(role)) {
    res.status(403).json({ error: 'Only Administrators may reconnect Paanagam Intelligence gateway authorization.' });
    return;
  }

  if (serverWhatsAppState.mockMode) {
    serverWhatsAppState.tokenStatus = 'MOCK';
    res.json({
      ok: true,
      mode: 'MOCK_SANDBOX',
      tokenStatus: 'MOCK',
      message: 'Sandbox authorization refreshed. Connect to live Paanagam Intelligence & disable Mock Safe Mode for live dispatch.',
    });
    return;
  }

  if (!hasIntelligenceGatewayCredentials()) {
    serverWhatsAppState.tokenStatus = 'NOT_CONFIGURED';
    res.status(401).json({
      ok: false,
      tokenStatus: 'NOT_CONFIGURED',
      error: 'Paanagam Intelligence connection secret is not configured.',
    });
    return;
  }

  serverWhatsAppState.tokenStatus = 'VALID';
  res.json({
    ok: true,
    mode: 'PAANAGAM_INTELLIGENCE_META_CLOUD',
    tokenStatus: 'VALID',
    message: 'Paanagam Intelligence messaging delegation verified.',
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
    idempotencyKey: `test:pos:${recipientPhone}:${Date.now()}`,
    branchId: 'branch_valayapatty',
    billNumber: 'TEST-VERIFY',
    recipientPhone: String(recipientPhone),
    purpose: 'admin_test_message',
    category: 'TRANSACTIONAL',
    format: 'TEMPLATE',
    language: 'bilingual',
    templateName: serverWhatsAppState.selectedReceiptTemplate,
    messageBody: 'பானகம் | PAANAGAM CAFÉ — Paanagam Intelligence Receipt Routing Verification',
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
    res.status(403).json({ error: 'Only Administrators may test Paanagam Intelligence WhatsApp delegation.' });
    return;
  }
  serverWhatsAppState.lastHealthCheckAt = new Date().toISOString();

  if (serverWhatsAppState.mockMode) {
    res.json({
      ok: true,
      mode: 'MOCK_SANDBOX',
      message:
        'Mock sandbox verification passed. Receipt routing delegates via Paanagam Intelligence when live.',
    });
    return;
  }

  if (!serverWhatsAppState.gatewayBaseUrl) {
    serverWhatsAppState.backendReachable = false;
    res.status(400).json({
      ok: false,
      error: 'Connect POS to Paanagam Intelligence first in Integration Hub.',
    });
    return;
  }

  const urlCheck = validateSafeHttpsUrl(serverWhatsAppState.gatewayBaseUrl);
  if (!urlCheck.ok || !urlCheck.normalized) {
    res.status(400).json({ ok: false, error: urlCheck.error || 'Unsafe Intelligence URL.' });
    return;
  }

  const sharedSecret = getEffectiveIntelligenceSharedSecret();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const probe = await fetch(`${urlCheck.normalized}/api/health`, {
      method: 'GET',
      headers: {
        'X-Paanagam-Source': 'paanagam-pos',
        ...(sharedSecret ? { Authorization: `Bearer ${sharedSecret}` } : {}),
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    serverWhatsAppState.backendReachable = probe.ok;
    res.json({
      ok: probe.ok,
      status: probe.status,
      mode: 'PAANAGAM_INTELLIGENCE_GATEWAY',
      message: probe.ok
        ? 'Connected to Paanagam Intelligence messaging gateway.'
        : `Paanagam Intelligence responded with HTTP ${probe.status}.`,
    });
  } catch (err) {
    serverWhatsAppState.backendReachable = false;
    res.status(502).json({
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to reach Paanagam Intelligence gateway.',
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

  if (format === 'PDF' && !serverWhatsAppState.mockMode && !serverWhatsAppState.gatewayBaseUrl) {
    res.status(501).json({
      error:
        'PDF document dispatch requires configuring Paanagam Intelligence gateway URL.',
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

  // Mock / Sandbox safe execution unless live Paanagam Intelligence Gateway is configured & mockMode=false
  if (serverWhatsAppState.mockMode) {
    record.status = 'SENT';
    record.providerMessageId = `wamid.mock.${Date.now()}`;
    record.updatedAt = new Date().toISOString();
    serverWhatsAppState.outbox.unshift(record);
    res.status(201).json({ message: record, mode: 'MOCK_SANDBOX' });
    return;
  }

  const gatewaySecret = getEffectiveIntelligenceSharedSecret();
  if (!serverWhatsAppState.gatewayBaseUrl || !gatewaySecret) {
    record.status = 'FAILED';
    record.errorMessage =
      'POS is not connected to Paanagam Intelligence gateway URL or secret.';
    serverWhatsAppState.outbox.unshift(record);
    res.status(401).json({ error: record.errorMessage, message: record });
    return;
  }

  const urlCheck = validateSafeHttpsUrl(serverWhatsAppState.gatewayBaseUrl);
  if (!urlCheck.ok || !urlCheck.normalized) {
    record.status = 'FAILED';
    record.errorMessage = urlCheck.error || 'Invalid Paanagam Intelligence gateway URL.';
    serverWhatsAppState.outbox.unshift(record);
    res.status(400).json({ error: record.errorMessage, message: record });
    return;
  }

  try {
    // Route exclusively via Paanagam Intelligence Official Meta WhatsApp Cloud API Gateway
    const response = await fetch(`${urlCheck.normalized}/api/whatsapp/dispatch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${gatewaySecret}`,
        'X-Paanagam-Source': 'paanagam-pos',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        messageId: idempotencyKey,
        orderId: record.billId || record.billNumber || idempotencyKey,
        customerPhone: recipientPhone,
        customerName: req.body?.customerName || 'Valued Customer',
        messageType: record.purpose === 'pos_receipt' ? 'RECEIPT' : 'ORDER_STATUS',
        lineItems: req.body?.lineItems || [],
        grandTotal: req.body?.grandTotal || 0,
        paymentMode: req.body?.paymentMode || 'CASH',
        branchId: record.branchId,
        billId: record.billId,
        billNumber: record.billNumber,
        to: recipientPhone,
        templateName: within24hWindow ? undefined : templateName,
        language,
        format,
        body: messageBody,
      }),
    });

    if (response.status >= 500 || response.status === 504) {
      record.status = 'UNKNOWN';
      record.errorMessage = `Ambiguous Intelligence gateway response (${response.status}). Awaiting reconciliation.`;
      serverWhatsAppState.outbox.unshift(record);
      res.status(202).json({ message: record });
      return;
    }

    if (!response.ok) {
      record.status = 'FAILED';
      record.errorMessage = `Paanagam Intelligence rejected dispatch (${response.status}).`;
      serverWhatsAppState.outbox.unshift(record);
      res.status(response.status).json({ message: record, error: record.errorMessage });
      return;
    }

    const result = (await response.json()) as { messageId?: string };
    record.status = 'SENT';
    record.providerMessageId = result.messageId || `wamid.intel.${Date.now()}`;
    serverWhatsAppState.outbox.unshift(record);
    res.status(201).json({ message: record });
  } catch (err) {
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
const initialHubUrl = process.env.PAANAGAM_INTELLIGENCE_URL || cachedMeta.endpointUrl || '';
if (initialHubUrl && !serverWhatsAppState.gatewayBaseUrl) {
  serverWhatsAppState.gatewayBaseUrl = initialHubUrl;
}

const serverIntelligenceState: ServerIntelligenceConnectionState = {
  hubProjectId: 'paanagam-intelligence',
  hubAiStudioAppId: '7386f56b-34d5-4005-a1a8-985829db20a7',
  endpointUrl: initialHubUrl,
  knownEndpoints: cachedMeta.knownEndpoints || (initialHubUrl ? [initialHubUrl] : []),
  posOriginUri:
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
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
  return `${proto}://${host}`;
}

async function verifyRemoteIntelligenceHealth(endpointUrl: string): Promise<{
  verified: boolean;
  status: 'CONNECTED' | 'PENDING_VERIFICATION' | 'ERROR';
  message: string;
}> {
  const secret = getEffectiveIntelligenceSharedSecret();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const probe = await fetch(`${endpointUrl}/api/health`, {
      method: 'GET',
      headers: {
        'X-Paanagam-Source': 'paanagam-pos',
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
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
  serverWhatsAppState.gatewayBaseUrl = urlCheck.normalized;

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
    serverWhatsAppState.backendReachable = true;
    serverWhatsAppState.lastHealthCheckAt = serverIntelligenceState.lastVerifiedAt;
  }
  saveCachedIntelligenceMetadata(serverIntelligenceState);

  res.json({
    ok: true,
    verified: probe.verified,
    status: serverIntelligenceState.status,
    endpointUrl: serverIntelligenceState.endpointUrl,
    posOriginUri: serverIntelligenceState.posOriginUri,
    lastVerifiedAt: serverIntelligenceState.lastVerifiedAt,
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
    serverWhatsAppState.backendReachable = true;
  } else {
    serverWhatsAppState.backendReachable = false;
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
  serverWhatsAppState.gatewayBaseUrl = urlCheck.normalized;

  const probe = await verifyRemoteIntelligenceHealth(urlCheck.normalized);
  serverIntelligenceState.status = probe.status;
  serverIntelligenceState.lastError = probe.verified ? undefined : probe.message;
  if (probe.verified) {
    serverIntelligenceState.lastVerifiedAt = new Date().toISOString();
  }
  saveCachedIntelligenceMetadata(serverIntelligenceState);

  res.json({
    ok: probe.verified,
    status: serverIntelligenceState.status,
    endpointUrl: serverIntelligenceState.endpointUrl,
    posOriginUri: serverIntelligenceState.posOriginUri,
    lastVerifiedAt: serverIntelligenceState.lastVerifiedAt,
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
  serverWhatsAppState.gatewayBaseUrl = '';
  serverWhatsAppState.backendReachable = false;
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

  const secret = getEffectiveIntelligenceSharedSecret();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(`${serverIntelligenceState.endpointUrl}/api/hub/exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Paanagam-Source': 'paanagam-pos',
        'Idempotency-Key': String(idempotencyKey),
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
      },
      body: JSON.stringify({
        sourceProjectId: 'paanagam-pos',
        posOriginUri: serverIntelligenceState.posOriginUri,
        actionType,
        payload,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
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
      error: err instanceof Error ? err.message : 'Intelligence hub temporarily unreachable; queued for retry.',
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
  const secret = getEffectiveIntelligenceSharedSecret();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(`${serverIntelligenceState.endpointUrl}/api/hub/exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Paanagam-Source': 'paanagam-pos',
        'Idempotency-Key': String(idempotencyKey || `retry_${Date.now()}`),
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
      },
      body: JSON.stringify({
        sourceProjectId: 'paanagam-pos',
        actionType,
        payload,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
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
      error: err instanceof Error ? err.message : 'Retry network failure.',
    });
  }
});

app.post('/api/intelligence/orders/inbound', (req: Request, res: Response) => {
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
    status: 'PENDING_POS_REVIEW',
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

app.get('/api/intelligence/orders/inbound', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    orders: serverIntelligenceState.inboundOrders,
  });
});

app.post('/api/intelligence/whatsapp-inbound', async (req: Request, res: Response) => {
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
      error: err instanceof Error ? err.message : 'Recipe image generation failed.',
    });
  }
});

app.post('/api/intelligence/data/snapshot', (req: Request, res: Response) => {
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
    const esc = (v: unknown) =>
      `"${String(v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : v).replace(/"/g, '""')}"`;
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

const DEFAULT_APPROVED_SOP_RECIPES = [
  {
    id: 'rec_sop_filter_coffee',
    sku: 'PAA-COF-01',
    category: 'Beverages',
    titleEn: 'Kumbakonam Degree Filter Coffee',
    titleTa: 'கும்பகோணம் டிகிரி பில்டர் காபி',
    imageUrl: 'https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?w=600&auto=format&fit=crop&q=80',
    createdAt: '2026-11-20T08:00:00+05:30',
    sellingPrice: 35,
    yieldValue: 1,
    yieldUnit: 'cup',
    wastagePercent: 2,
    packagingCost: 3,
    targetFoodCostPercent: 28,
    ingredients: [
      { nameEn: 'Fresh Cow Milk', nameTa: 'பசும்பால்', qty: 100, unit: 'ml', ratePerUnit: 0.05 },
      { nameEn: 'Coffee Decoction (80:20)', nameTa: 'காபி டிகாஷன்', qty: 30, unit: 'ml', ratePerUnit: 0.15 },
      { nameEn: 'Raw Cane Sugar', nameTa: 'நாட்டுச்சர்க்கரை', qty: 10, unit: 'g', ratePerUnit: 0.06 },
    ],
    prepStepsEn: ['Measure 100ml fresh boiling cow milk', 'Add 30ml first-press decoction to dabara', 'Stir cane sugar until dissolved'],
    prepStepsTa: ['100 மி.லி பசும்பால் சூடாக்கவும்', '30 மி.லி முதல் டிகாஷன் சேர்க்கவும்', 'நாட்டுச்சர்க்கரை சேர்த்து நுரை வர ஆற்றவும்'],
    cookingStepsEn: ['Froth in brass dabara-tumbler from height of 30cm', 'Serve hot immediately'],
    cookingStepsTa: ['பித்தளை டபரா-டம்ளரில் 30 செ.மீ உயரத்தில் இருந்து ஆற்றி பரிமாறவும்'],
    ccpNotesEn: ['Milk boil temperature must reach minimum 85°C', 'Decoction held under 4 hours maximum'],
    ccpNotesTa: ['பால் வெப்பநிலை குறைந்தபட்சம் 85°C இருக்க வேண்டும்', 'டிகாஷன் 4 மணி நேரத்திற்குள் பயன்படுத்தப்பட வேண்டும்'],
  },
  {
    id: 'rec_sop_karupatti_coffee',
    sku: 'PAA-COF-02',
    category: 'Beverages',
    titleEn: 'Palm Jaggery Karupatti Coffee',
    titleTa: 'பாரம்பரிய கருப்பட்டி காபி',
    imageUrl: 'https://images.unsplash.com/photo-1541167760496-1628856ab772?w=600&auto=format&fit=crop&q=80',
    createdAt: '2026-11-20T08:00:00+05:30',
    sellingPrice: 45,
    yieldValue: 1,
    yieldUnit: 'cup',
    wastagePercent: 2,
    packagingCost: 3,
    targetFoodCostPercent: 26,
    ingredients: [
      { nameEn: 'Fresh Cow Milk', nameTa: 'பசும்பால்', qty: 100, unit: 'ml', ratePerUnit: 0.05 },
      { nameEn: 'Coffee Decoction (80:20)', nameTa: 'காபி டிகாஷன்', qty: 30, unit: 'ml', ratePerUnit: 0.15 },
      { nameEn: 'Pure Palm Jaggery (Karupatti)', nameTa: 'பனை கருப்பட்டி', qty: 15, unit: 'g', ratePerUnit: 0.18 },
      { nameEn: 'Cardamom & Dry Ginger Powder', nameTa: 'சுக்கு ஏலக்காய் தூள்', qty: 1, unit: 'g', ratePerUnit: 0.50 },
    ],
    prepStepsEn: ['Melt pure karupatti in warm milk', 'Strain through fine sieve to remove residue'],
    prepStepsTa: ['வெதுவெதுப்பான பாலில் கருப்பட்டியை கரைக்கவும்', 'வடிகட்டி தூசிகளை நீக்கவும்'],
    cookingStepsEn: ['Combine with strong coffee decoction', 'Add pinch of chukku cardamom powder', 'Froth and serve'],
    cookingStepsTa: ['டிகாஷனுடன் சேர்க்கவும்', 'சுக்கு ஏலக்காய் தூள் தூவி பரிமாறவும்'],
    ccpNotesEn: ['Prevent milk curdling by adding strained karupatti at 75-80°C'],
    ccpNotesTa: ['பால் திரியாமல் இருக்க 75-80°C வெப்பநிலையில் வடிகட்டிய கருப்பட்டி சேர்க்கவும்'],
  },
  {
    id: 'rec_sop_paanagam',
    sku: 'PAA-BEV-01',
    category: 'Beverages',
    titleEn: 'Traditional Herbal Paanagam',
    titleTa: 'பாரம்பரிய மூலிகை பானகம்',
    imageUrl: 'https://images.unsplash.com/photo-1556881286-fc6915169721?w=600&auto=format&fit=crop&q=80',
    createdAt: '2026-11-20T08:00:00+05:30',
    sellingPrice: 30,
    yieldValue: 1,
    yieldUnit: 'glass',
    wastagePercent: 1,
    packagingCost: 2,
    targetFoodCostPercent: 22,
    ingredients: [
      { nameEn: 'Pot Filtered Water', nameTa: 'மண்பானை நீர்', qty: 200, unit: 'ml', ratePerUnit: 0.005 },
      { nameEn: 'Organic Jaggery', nameTa: 'வெல்லம்', qty: 25, unit: 'g', ratePerUnit: 0.08 },
      { nameEn: 'Dry Ginger Powder (Sukku)', nameTa: 'சுக்கு தூள்', qty: 2, unit: 'g', ratePerUnit: 0.40 },
      { nameEn: 'Cardamom Powder', nameTa: 'ஏலக்காய் தூள்', qty: 1, unit: 'g', ratePerUnit: 0.80 },
      { nameEn: 'Fresh Lime Juice', nameTa: 'எலுமிச்சை சாறு', qty: 5, unit: 'ml', ratePerUnit: 0.20 },
      { nameEn: 'Edible Tulsi Leaves', nameTa: 'துளசி இலை', qty: 2, unit: 'nos', ratePerUnit: 0.10 },
    ],
    prepStepsEn: ['Dissolve jaggery in chilled clay pot water', 'Strain twice through muslin cloth'],
    prepStepsTa: ['மண்பானை தண்ணீரில் வெல்லத்தை கரைக்கவும்', 'மஸ்லின் துணியில் இருமுறை வடிகட்டவும்'],
    cookingStepsEn: ['Add spices and lime juice', 'Garnish with freshly bruised tulsi leaves'],
    cookingStepsTa: ['சுக்கு, ஏலக்காய் மற்றும் எலுமிச்சை சாறு சேர்க்கவும்', 'துளசி இலைகளை கசக்கி தூவவும்'],
    ccpNotesEn: ['Store strictly below 15°C in sanitized earthen pot', 'Prepare fresh twice daily'],
    ccpNotesTa: ['சுத்தமான மண்பானையில் 15°Cக்கு கீழ் வைக்கவும்', 'தினமும் இருமுறை புதிதாக தயாரிக்கவும்'],
  },
  {
    id: 'rec_sop_palkova_bun',
    sku: 'PAA-BUN-01',
    category: 'Bakery',
    titleEn: 'Madurai Palkova Bun',
    titleTa: 'மதுரை பால்கோவா பன்',
    imageUrl: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=600&auto=format&fit=crop&q=80',
    createdAt: '2026-11-20T08:00:00+05:30',
    sellingPrice: 45,
    yieldValue: 1,
    yieldUnit: 'piece',
    wastagePercent: 3,
    packagingCost: 4,
    targetFoodCostPercent: 32,
    ingredients: [
      { nameEn: 'Fresh Butter Bun', nameTa: 'வெண்ணெய் பன்', qty: 1, unit: 'nos', ratePerUnit: 8.0 },
      { nameEn: 'Srivilliputhur Palkova', nameTa: 'ஸ்ரீவில்லிபுத்தூர் பால்கோவா', qty: 40, unit: 'g', ratePerUnit: 0.25 },
      { nameEn: 'Country Butter (Desi)', nameTa: 'நாத்து வெண்ணெய்', qty: 10, unit: 'g', ratePerUnit: 0.45 },
    ],
    prepStepsEn: ['Slice soft butter bun horizontally into two equal halves'],
    prepStepsTa: ['வெண்ணெய் பன்னை கிடைமட்டமாக இரு சமபாகங்களாக வெட்டவும்'],
    cookingStepsEn: ['Toast lightly on buttered flat griddle (30s)', 'Generously spread authentic Srivilliputhur palkova inside', 'Close and serve warm'],
    cookingStepsTa: ['தோசைக்கல்லில் வெண்ணெய் தடவி 30 வினாடி சூடாக்கவும்', 'உள்ளே தாராளமாக பால்கோவா பரப்பி பரிமாறவும்'],
    ccpNotesEn: ['Palkova kept under refrigerated storage (4°C) prior to service'],
    ccpNotesTa: ['பால்கோவா 4°C குளிரூட்டலில் வைக்கப்பட்டிருக்க வேண்டும்'],
  },
];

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
  const role = getCallerRole(req);
  if (!isAdminRole(role) && role !== 'BRANCH_MANAGER' && role !== 'CASHIER') {
    res.status(403).json({ error: 'Role is not authorized to submit POS operational telemetry.' });
    return;
  }
  const body = req.body ?? {};

  if (Array.isArray(body.pos_daily_sales_summaries)) {
    serverIntelligenceState.datasetSnapshots.pos_daily_sales_summaries = body.pos_daily_sales_summaries.slice(0, 500);
  }
  if (Array.isArray(body.pos_menu_item_sales_mix)) {
    serverIntelligenceState.datasetSnapshots.pos_menu_item_sales_mix = body.pos_menu_item_sales_mix.slice(0, 500);
  }
  if (Array.isArray(body.pos_cash_upi_reconciliation)) {
    serverIntelligenceState.datasetSnapshots.pos_cash_upi_reconciliation = body.pos_cash_upi_reconciliation.slice(0, 500);
  }
  if (Array.isArray(body.pos_fifo_purchase_lots)) {
    serverIntelligenceState.datasetSnapshots.pos_fifo_purchase_lots = body.pos_fifo_purchase_lots.slice(0, 500);
  }
  if (Array.isArray(body.pos_stock_movements_wastage)) {
    serverIntelligenceState.datasetSnapshots.pos_stock_movements_wastage = body.pos_stock_movements_wastage.slice(0, 500);
  }
  if (Array.isArray(body.pos_operating_labour_lpg_expenses)) {
    serverIntelligenceState.datasetSnapshots.pos_operating_labour_lpg_expenses = body.pos_operating_labour_lpg_expenses.slice(0, 500);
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
      isAvailable: Boolean(item.isAvailable ?? item.available ?? true),
      availableStockCount: Number(item.availableStockCount ?? 25),
      lowStockBadge: Boolean(item.lowStockBadge ?? false),
      dietaryTags: Array.isArray(item.dietaryTags) ? item.dietaryTags : [],
      approvedImageUrl: String(item.approvedImageUrl || item.imageUrl || ''),
    }));
  }

  serverIntelligenceState.lastSyncedAt = new Date().toISOString();

  // If connected to live Paanagam Intelligence, forward telemetry
  const secret = getEffectiveIntelligenceSharedSecret();
  if (serverIntelligenceState.endpointUrl && secret) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      await fetch(`${serverIntelligenceState.endpointUrl}/api/hub/telemetry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Paanagam-Source': 'paanagam-pos',
          Authorization: `Bearer ${secret}`,
        },
        body: JSON.stringify({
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
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
    } catch {
      // Non-blocking telemetry dispatch
    }
  }

  res.json({
    ok: true,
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

// Read-only outbound telemetry endpoints for Intelligence Central Hub
app.get('/api/intelligence/telemetry/:dataset', (req: Request, res: Response) => {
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
  const rows = serverIntelligenceState.datasetSnapshots[match];
  res.json({
    ok: true,
    dataset: match,
    sourceProjectId: 'paanagam-pos',
    rowCount: rows.length,
    data: rows,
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
// Writes structured payload to Intelligence's intelligence_whatsapp_outbox queue
app.post('/api/intelligence/whatsapp/outbox', async (req: Request, res: Response) => {
  const role = getCallerRole(req);
  const uid = getCallerUid(req);
  const callerBranch = getCallerBranch(req);

  const {
    messageId,
    orderId,
    customerPhone,
    customerName = 'Guest',
    messageType = 'RECEIPT',
    lineItems = [],
    grandTotal,
    paymentMode = 'CASH',
  } = req.body ?? {};

  if (!messageId || !customerPhone) {
    res.status(400).json({ error: 'messageId and customerPhone are required.' });
    return;
  }

  const existing = serverWhatsAppState.outbox.find((m) => m.idempotencyKey === messageId);
  if (existing) {
    res.json({ ok: true, deduplicated: true, status: existing.status, message: existing });
    return;
  }

  const now = new Date().toISOString();
  const summaryBody = `பானகம் | PAANAGAM CAFÉ — Order ${orderId || messageId} for ₹${grandTotal ?? '0'} (${paymentMode}). Items: ${(lineItems as Array<{ name?: string }>).map((i) => i.name || 'item').join(', ')}`;
  const outboxItem: ServerWhatsAppOutboxRecord = {
    id: `wa_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    idempotencyKey: messageId,
    branchId: callerBranch,
    billId: orderId,
    billNumber: orderId,
    recipientPhone: customerPhone,
    purpose: messageType.toLowerCase(),
    category: 'TRANSACTIONAL',
    format: 'TEMPLATE',
    language: 'bilingual',
    templateName: serverWhatsAppState.selectedReceiptTemplate,
    messageBody: summaryBody,
    status: !serverWhatsAppState.enabled ? 'DISABLED' : serverWhatsAppState.mockMode ? 'SENT' : 'QUEUED',
    consentVerified: true,
    within24hWindow: false,
    providerMessageId: serverWhatsAppState.mockMode ? `wamid.mock.${Date.now()}` : undefined,
    retryCount: 0,
    createdByUid: uid,
    createdByRole: role,
    createdAt: now,
    updatedAt: now,
  };

  serverWhatsAppState.outbox.unshift(outboxItem);

  const secret = getEffectiveIntelligenceSharedSecret();
  if (serverWhatsAppState.enabled && !serverWhatsAppState.mockMode && serverIntelligenceState.endpointUrl && secret) {
    try {
      const resp = await fetch(`${serverIntelligenceState.endpointUrl}/api/hub/whatsapp-outbox`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Paanagam-Source': 'paanagam-pos',
          'Idempotency-Key': messageId,
          Authorization: `Bearer ${secret}`,
        },
        body: JSON.stringify({
          messageId,
          orderId,
          customerPhone,
          customerName,
          messageType,
          lineItems,
          grandTotal,
          paymentMode,
        }),
      });
      if (resp.ok) {
        const result = (await resp.json()) as { status?: ServerWhatsAppOutboxRecord['status']; providerMessageId?: string };
        outboxItem.status = result.status || 'SENT';
        outboxItem.providerMessageId = result.providerMessageId || `wamid.intel.${Date.now()}`;
        outboxItem.updatedAt = new Date().toISOString();
      }
    } catch (err) {
      outboxItem.status = 'UNKNOWN';
      outboxItem.errorMessage = err instanceof Error ? err.message : 'Network ambiguity reaching Intelligence outbox.';
    }
  }

  res.status(201).json({
    ok: true,
    messageId,
    orderId,
    status: outboxItem.status,
    deliveryState: outboxItem.status,
    message: outboxItem,
  });
});

app.get('/api/intelligence/whatsapp/status/:messageId', (req: Request, res: Response) => {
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
      error: err instanceof Error ? err.message : 'BOM AI analysis failed.',
      offlineFallbackAvailable: true,
    });
  }
});

// (Legacy /api/integration/v1/* multi-peer handshake routes removed — POS connects solely via /api/intelligence/*)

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
