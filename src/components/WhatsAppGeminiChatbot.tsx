import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  MessageCircle,
  Phone,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
  Zap,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { getApiAuthHeaders } from '../lib/apiClient';
import {
  GeminiChatModel,
  GeminiChatRolePreset,
  GeminiChatTurn,
  WhatsAppOutboxItem,
} from '../types/domain';
import {
  buildWhatsAppIdempotencyKey,
  isWithin24hCustomerWindow,
  validateWhatsAppDispatchCompliance,
} from '../engines/whatsappEngine';
import { formatISTTime, normalizeIndianPhone } from '../utils/formatters';
import { sanitizeBusinessSnapshotForRole } from '../utils/rbac';

const ROLE_PRESET_META: Record<
  GeminiChatRolePreset,
  {
    label: string;
    tamilLabel: string;
    defaultInstruction: string;
    defaultModel: GeminiChatModel;
  }
> = {
  WHATSAPP_CONCIERGE: {
    label: 'WhatsApp Customer Concierge',
    tamilLabel: 'வாடிக்கையாளர் வாட்ஸ்அப் உதவியாளர்',
    defaultModel: 'gemini-4-hydrogen',
    defaultInstruction:
      'Greet politely as Paanagam Cafe (Valayapatty, Namakkal). Reply in warm, concise WhatsApp formatting matching the customer language (English or Tamil). Mention real menu items & prices only from context.',
  },
  WHATSAPP_FAST_ORDERS: {
    label: 'Fast Order & Receipt Assistant',
    tamilLabel: 'விரைவு ஆர்டர் & ரசீது உதவி',
    defaultModel: 'gemini-3.1-flash-lite',
    defaultInstruction:
      'Provide ultra-fast, concise WhatsApp answers on order status, menu availability, packaging, and pickup readiness. Keep responses under 4 lines.',
  },
  OPERATIONS_ANALYST: {
    label: 'Operations & BOM Analyst',
    tamilLabel: 'செயல்பாடு & BOM பகுப்பாய்வாளர்',
    defaultModel: 'gemini-4-hydrogen',
    defaultInstruction:
      'Analyze authorized cafe operations, BOM alerts, inventory batches, and statutory licences. Cite exact records and state that human approval is required before price or accounting changes.',
  },
  CUSTOM: {
    label: 'Custom System Role',
    tamilLabel: 'தனிப்பயன் பாத்திரம்',
    defaultModel: 'gemini-4-hydrogen',
    defaultInstruction:
      'Act as a specialist assistant for Paanagam Cafe. Follow the specific instructions entered here while staying strictly grounded in authorized cafe data.',
  },
};

interface WhatsAppGeminiChatbotProps {
  defaultPreset?: GeminiChatRolePreset;
  onOpenWhatsAppSettings?: () => void;
  onOpenDeliveryLogs?: () => void;
}

export const WhatsAppGeminiChatbot: React.FC<WhatsAppGeminiChatbotProps> = ({
  defaultPreset = 'WHATSAPP_CONCIERGE',
  onOpenWhatsAppSettings,
  onOpenDeliveryLogs,
}) => {
  const {
    language,
    sessionUser,
    selectedBranchId,
    branches,
    products,
    sales,
    dailyExpenses,
    batches,
    licences,
    customers,
    whatsappConfig,
    whatsappOutbox,
    appendWhatsAppOutboxItem,
  } = useBusinessOS();

  const [rolePreset, setRolePreset] = useState<GeminiChatRolePreset>(defaultPreset);
  const [model, setModel] = useState<GeminiChatModel>(
    ROLE_PRESET_META[defaultPreset].defaultModel
  );
  const [customInstruction, setCustomInstruction] = useState<string>(
    ROLE_PRESET_META[defaultPreset].defaultInstruction
  );
  const [showSystemEditor, setShowSystemEditor] = useState<boolean>(false);

  const storageKey = `paanagam_gemini_chat_v1_${rolePreset}`;
  const [turns, setTurns] = useState<GeminiChatTurn[]>(() => {
    try {
      const saved = sessionStorage.getItem(`paanagam_gemini_chat_v1_${defaultPreset}`);
      if (saved) return JSON.parse(saved) as GeminiChatTurn[];
    } catch {
      // ignore storage access issues
    }
    return [];
  });

  const [inputMessage, setInputMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  // Selected customer for WhatsApp context & quick reply dispatch
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(customers[0]?.id || '');
  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId),
    [customers, selectedCustomerId]
  );

  // Per-bubble WhatsApp dispatch drawer state
  const [activeDispatchTurnId, setActiveDispatchTurnId] = useState<string | null>(null);
  const [dispatchPhone, setDispatchPhone] = useState<string>(customers[0]?.phone || '+91 ');
  const [dispatchMessageDraft, setDispatchMessageDraft] = useState<string>('');
  const [dispatchConsent, setDispatchConsent] = useState<boolean>(
    Boolean(customers[0]?.whatsappConsent && !customers[0]?.optedOut)
  );
  const [dispatching, setDispatching] = useState<boolean>(false);
  const [dispatchFeedback, setDispatchFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(turns.slice(-40)));
    } catch {
      // ignore storage quota errors
    }
  }, [storageKey, turns]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, loading]);

  const handlePresetChange = (nextPreset: GeminiChatRolePreset) => {
    setRolePreset(nextPreset);
    setModel(ROLE_PRESET_META[nextPreset].defaultModel);
    setCustomInstruction(ROLE_PRESET_META[nextPreset].defaultInstruction);
    setChatError(null);
    setActiveDispatchTurnId(null);
    try {
      const saved = sessionStorage.getItem(`paanagam_gemini_chat_v1_${nextPreset}`);
      setTurns(saved ? (JSON.parse(saved) as GeminiChatTurn[]) : []);
    } catch {
      setTurns([]);
    }
  };

  const handleSelectCustomer = (customerId: string) => {
    setSelectedCustomerId(customerId);
    const cust = customers.find((c) => c.id === customerId);
    if (cust) {
      setDispatchPhone(cust.phone);
      setDispatchConsent(Boolean(cust.whatsappConsent && !cust.optedOut));
    }
  };

  const clearConversation = () => {
    setTurns([]);
    setChatError(null);
    setActiveDispatchTurnId(null);
    setDispatchFeedback(null);
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
  };

  const quickPrompts = useMemo(() => {
    if (rolePreset === 'OPERATIONS_ANALYST') {
      return language === 'ta'
        ? [
            'அடுத்த மாதம் காலாவதியாகும் உரிமங்கள் எவை?',
            'குறைந்த சரக்கு பேட்ச்கள் எவை என்பதை வாட்ஸ்அப் சுருக்கமாக எழுதுங்கள்.',
            'எங்கள் இன்றைய ஆர்டர் நிலை மற்றும் செயல்பாட்டு முன்னுரிமைகள் என்ன?',
          ]
        : [
            'Which statutory licences expire next month?',
            'Summarize low-stock ingredient batches for a WhatsApp manager alert.',
            'What operational priorities should we review for Valayapatty branch?',
          ];
    }
    return language === 'ta'
      ? [
          'வாடிக்கையாளர் கேட்கிறார்: "இன்று சூடான கும்பகோணம் பில்டர் காபி மற்றும் கருப்பட்டி பானகம் உள்ளதா?" — வாட்ஸ்அப் பதில் தயார் செய்யவும்.',
          'வாடிக்கையாளர் ஆர்டர் தயாராக உள்ளது என்ற இனிமையான தமிழ் + ஆங்கில வாட்ஸ்அப் செய்தி எழுதவும்.',
          'கஸ்டமர்: "What are your signature traditional drinks and timings?" — WhatsApp reply.',
        ]
      : [
          'Customer asks on WhatsApp: "Do you have Karupatti Paanagam and Filter Coffee available right now?" Draft a reply.',
          'Draft a warm bilingual (EN + தமிழ்) WhatsApp update letting a guest know their counter pickup order is ready.',
          'Customer asks: "Can I get a GST copy of my cafe bill on WhatsApp?" Reply clearly.',
        ];
  }, [language, rolePreset]);

  const buildAuthorizedContext = () => {
    const rawSnapshot = {
      activeBranch:
        branches.find((b) => b.id === selectedBranchId)?.name || 'Paanagam Valayapatty',
      branches: branches.map((b) => b.name),
      menuHighlights: products
        .filter((p) => p.available)
        .slice(0, 12)
        .map((p) => ({
          name: p.name,
          tamilName: p.tamilName,
          category: p.category,
          priceINR: (p.pricePaise / 100).toFixed(2),
        })),
      todaySalesPaise: sales.reduce((sum, s) => sum + s.totalPaise, 0),
      orderCount: sales.length,
      dailyExpensesCount: dailyExpenses.length,
      lowStockBatches: batches
        .filter((b) => b.remainingQty < 1000)
        .slice(0, 10)
        .map((b) => b.batchCode),
      expiringLicences: licences
        .filter((l) => l.status !== 'ACTIVE')
        .map((l) => `${l.name} (${l.expiryDate})`),
      whatsappChannel: {
        displayNumber: whatsappConfig.displayNumber,
        integrationEnabled: whatsappConfig.enabled,
        selectedTemplate: whatsappConfig.selectedReceiptTemplate,
      },
      selectedGuest: selectedCustomer
        ? {
            name: selectedCustomer.name,
            tier: selectedCustomer.tier,
            within24hWhatsAppWindow: isWithin24hCustomerWindow(selectedCustomer.lastInboundAt),
            optedOut: selectedCustomer.optedOut,
          }
        : undefined,
    };
    return sanitizeBusinessSnapshotForRole(sessionUser?.role || 'CASHIER', rawSnapshot);
  };

  const sendMessage = async (textOverride?: string) => {
    const trimmed = (textOverride ?? inputMessage).trim();
    if (!trimmed || loading) return;

    const userTurn: GeminiChatTurn = {
      id: `turn_u_${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toISOString(),
    };

    const historyForServer = turns.map((t) => ({
      role: t.role,
      text: t.text,
    }));

    setTurns((prev) => [...prev, userTurn]);
    if (!textOverride) setInputMessage('');
    setChatError(null);
    setLoading(true);

    try {
      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
          'x-paanagam-uid': sessionUser?.uid || 'anonymous',
          'x-paanagam-branch': selectedBranchId,
        }),
        body: JSON.stringify({
          message: trimmed,
          history: historyForServer,
          model,
          rolePreset,
          customSystemInstruction: customInstruction,
          language,
          businessContext: buildAuthorizedContext(),
        }),
      });

      const data = (await resp.json()) as {
        reply?: string;
        model?: GeminiChatModel;
        error?: string;
      };

      if (!resp.ok || !data.reply) {
        setChatError(
          data.error || `Gemini API returned HTTP ${resp.status}. Please inspect your API configuration.`
        );
        return;
      }

      const modelTurn: GeminiChatTurn = {
        id: `turn_m_${Date.now()}`,
        role: 'model',
        text: data.reply,
        model: data.model || model,
        timestamp: new Date().toISOString(),
      };
      setTurns((prev) => [...prev, modelTurn]);
    } catch (err) {
      setChatError(
        err instanceof Error
          ? `Network error contacting /api/ai/chat: ${err.message}`
          : 'Network error contacting /api/ai/chat.'
      );
    } finally {
      setLoading(false);
    }
  };

  const openWhatsAppDispatch = (turn: GeminiChatTurn) => {
    setActiveDispatchTurnId(turn.id);
    setDispatchMessageDraft(turn.text);
    setDispatchFeedback(null);
    if (selectedCustomer) {
      setDispatchPhone(selectedCustomer.phone);
      setDispatchConsent(Boolean(selectedCustomer.whatsappConsent && !selectedCustomer.optedOut));
    }
  };

  const handleSendReplyToWhatsApp = async (turn: GeminiChatTurn) => {
    const cleanBody = dispatchMessageDraft.trim();
    if (!cleanBody) {
      setDispatchFeedback({ ok: false, text: 'Reply text cannot be empty.' });
      return;
    }

    const phoneNorm = normalizeIndianPhone(dispatchPhone);
    const matchedCustomer = customers.find((c) =>
      phoneNorm.valid ? c.phone.endsWith(phoneNorm.e164.slice(-10)) : false
    );
    const within24h = isWithin24hCustomerWindow(matchedCustomer?.lastInboundAt);
    const dispatchFormat: 'TEXT' | 'TEMPLATE' = within24h ? 'TEXT' : 'TEMPLATE';

    const idempotencyKey = buildWhatsAppIdempotencyKey({
      storeId: selectedBranchId,
      billId: turn.id,
      recipientE164: phoneNorm.valid ? phoneNorm.e164 : dispatchPhone.trim(),
      purpose: 'whatsapp_gemini_reply',
    });

    const compliance = validateWhatsAppDispatchCompliance({
      config: whatsappConfig,
      phoneInput: dispatchPhone,
      consentGiven: dispatchConsent,
      customer: matchedCustomer,
      format: dispatchFormat,
      language: language === 'ta' ? 'ta' : 'bilingual',
      purposeCategory: 'TRANSACTIONAL',
      existingOutbox: whatsappOutbox,
      idempotencyKey,
    });

    if (!compliance.allowed) {
      setDispatchFeedback({
        ok: false,
        text: compliance.reason || 'WhatsApp dispatch compliance check failed.',
      });
      return;
    }

    setDispatching(true);
    setDispatchFeedback(null);

    try {
      const resp = await fetch('/api/integrations/whatsapp/receipts', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
          'x-paanagam-uid': sessionUser?.uid || 'anonymous',
          'x-paanagam-branch': selectedBranchId,
        }),
        body: JSON.stringify({
          branchId: selectedBranchId,
          billId: turn.id,
          billNumber: `AI-WA-${turn.id.slice(-4).toUpperCase()}`,
          recipientPhone: compliance.normalizedPhone,
          purpose: 'whatsapp_gemini_reply',
          category: 'TRANSACTIONAL',
          format: dispatchFormat,
          language: language === 'ta' ? 'ta' : 'bilingual',
          templateName: whatsappConfig.selectedReceiptTemplate,
          messageBody: cleanBody,
          consentVerified: true,
          within24hWindow: compliance.within24h,
          idempotencyKey,
        }),
      });

      const data = (await resp.json()) as {
        message?: WhatsAppOutboxItem;
        note?: string;
        error?: string;
      };

      if (!resp.ok && resp.status !== 202) {
        setDispatchFeedback({
          ok: false,
          text: data.error || `WhatsApp dispatch failed (${resp.status}).`,
        });
        return;
      }

      if (data.message) {
        appendWhatsAppOutboxItem(data.message);
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turn.id
              ? {
                  ...t,
                  dispatchedPhone: data.message!.recipientPhone,
                  dispatchedStatus: data.message!.status,
                }
              : t
          )
        );
        setDispatchFeedback({
          ok: true,
          text:
            data.message.status === 'DISABLED'
              ? `Saved to Delivery Logs as DISABLED for ${data.message.recipientPhone}. Enable WhatsApp Business in Settings to send live.`
              : `Dispatched to ${data.message.recipientPhone} (${data.message.status}${
                  whatsappConfig.mockMode ? ' · Mock Safe Mode' : ''
                }).`,
        });
      }
    } catch (err) {
      setDispatchFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to reach WhatsApp dispatch endpoint.',
      });
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div className="space-y-4 max-w-5xl">
      {/* Header & Integration Status */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold flex items-center gap-2">
            <Bot className="w-5 h-5 text-[#6B1D2F]" />
            Paanagam Gemini × WhatsApp Chatbot
          </h2>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Multi-turn Gemini 4 conversation history · Configurable system role · Direct WhatsApp Business dispatch ({whatsappConfig.displayNumber})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`px-2.5 py-1 rounded-md border font-semibold ${
              whatsappConfig.enabled
                ? 'border-[#1E4D3B]/40 bg-[#1E4D3B]/10 text-[#1E4D3B] dark:text-emerald-300'
                : 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
            }`}
          >
            WhatsApp: {whatsappConfig.enabled ? (whatsappConfig.mockMode ? 'ON (Mock Mode)' : 'ON (Live)') : 'DISABLED (Default)'}
          </span>
          {onOpenWhatsAppSettings && (
            <button
              type="button"
              onClick={onOpenWhatsAppSettings}
              className="px-2.5 py-1 rounded-md border border-[#E6DDD0] dark:border-[#2E2422] hover:border-[#6B1D2F]"
            >
              WhatsApp Settings
            </button>
          )}
          {onOpenDeliveryLogs && (
            <button
              type="button"
              onClick={onOpenDeliveryLogs}
              className="px-2.5 py-1 rounded-md border border-[#E6DDD0] dark:border-[#2E2422] hover:border-[#6B1D2F]"
            >
              Delivery Logs ({whatsappOutbox.length})
            </button>
          )}
        </div>
      </div>

      {/* Role Preset, Model & System Instruction Controls */}
      <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-[#6B5D57] dark:text-[#B6A9A2] mb-1">
              Chatbot Role Preset
            </label>
            <select
              value={rolePreset}
              onChange={(e) => handlePresetChange(e.target.value as GeminiChatRolePreset)}
              className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-xs font-medium"
            >
              {(Object.keys(ROLE_PRESET_META) as GeminiChatRolePreset[]).map((key) => (
                <option key={key} value={key}>
                  {ROLE_PRESET_META[key].label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-[#6B5D57] dark:text-[#B6A9A2] mb-1">
              Gemini Model
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setModel('gemini-4-hydrogen')}
                className={`px-2.5 py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 ${
                  model === 'gemini-4-hydrogen'
                    ? 'border-[#6B1D2F] bg-[#6B1D2F] text-white'
                    : 'border-[#E6DDD0] dark:border-[#2E2422]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" /> Hydrogen
              </button>
              <button
                type="button"
                onClick={() => setModel('gemini-3.1-flash-lite')}
                className={`px-2.5 py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 ${
                  model === 'gemini-3.1-flash-lite'
                    ? 'border-[#1E4D3B] bg-[#1E4D3B] text-white'
                    : 'border-[#E6DDD0] dark:border-[#2E2422]'
                }`}
              >
                <Zap className="w-3.5 h-3.5" /> Flash-Lite
              </button>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-[#6B5D57] dark:text-[#B6A9A2] mb-1">
              WhatsApp Guest Context
            </label>
            <select
              value={selectedCustomerId}
              onChange={(e) => handleSelectCustomer(e.target.value)}
              className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-xs"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.phone}) {c.optedOut ? '· OPTED OUT' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E6DDD0]/70 dark:border-[#2E2422]">
          <button
            type="button"
            onClick={() => setShowSystemEditor((v) => !v)}
            className="text-xs font-semibold text-[#6B1D2F] dark:text-[#EAB344] flex items-center gap-1.5"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {showSystemEditor ? 'Hide System Instructions' : 'Edit System Instructions'}
          </button>

          <div className="flex items-center gap-3 text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">
            <span>{turns.length} turn(s) in active memory</span>
            <button
              type="button"
              onClick={clearConversation}
              disabled={turns.length === 0}
              className="px-2.5 py-1 rounded border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium flex items-center gap-1 disabled:opacity-40 hover:border-red-500 hover:text-red-700"
            >
              <Trash2 className="w-3 h-3" /> New Chat
            </button>
          </div>
        </div>

        {showSystemEditor && (
          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-[#6B5D57] dark:text-[#B6A9A2]">
              System Instruction (sent to Gemini on every turn for this role)
            </label>
            <textarea
              rows={3}
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              placeholder="Define how Paanagam Gemini Chatbot should behave..."
              className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-xs"
            />
          </div>
        )}
      </div>

      {/* Quick Prompts */}
      <div className="flex flex-wrap gap-2">
        {quickPrompts.map((p) => (
          <button
            key={p}
            type="button"
            disabled={loading}
            onClick={() => sendMessage(p)}
            className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs text-left hover:border-[#6B1D2F] disabled:opacity-50"
          >
            {p}
          </button>
        ))}
      </div>

      {/* Scrollable Multi-Turn Conversation Thread */}
      <div className="rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-hidden">
        <div className="h-[380px] overflow-y-auto p-4 space-y-3 bg-[#FAF6F0]/60 dark:bg-[#161110]">
          {turns.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 text-[#6B5D57] dark:text-[#B6A9A2] space-y-2">
              <MessageCircle className="w-8 h-8 text-[#6B1D2F]/60" />
              <p className="text-sm font-semibold text-[#1D1716] dark:text-[#FAF6F0]">
                Start a multi-turn Gemini × WhatsApp conversation
              </p>
              <p className="text-xs max-w-md">
                Ask in English or Tamil, refine the draft over multiple turns, and click{' '}
                <strong>Send to WhatsApp</strong> on any assistant reply to dispatch via Paanagam
                WhatsApp Business ({whatsappConfig.displayNumber}).
              </p>
            </div>
          ) : (
            turns.map((turn) => (
              <div
                key={turn.id}
                className={`flex flex-col ${
                  turn.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm space-y-2 shadow-xs ${
                    turn.role === 'user'
                      ? 'bg-[#6B1D2F] text-white rounded-br-sm'
                      : 'bg-white dark:bg-[#231B1A] border border-[#E6DDD0] dark:border-[#2E2422] rounded-bl-sm'
                  }`}
                >
                  <div className="flex items-center justify-between gap-4 text-[11px] opacity-80">
                    <span className="font-semibold">
                      {turn.role === 'user'
                        ? sessionUser?.name || 'Staff'
                        : `Gemini (${turn.model || model})`}
                    </span>
                    <span className="font-mono-tabular">{formatISTTime(turn.timestamp)}</span>
                  </div>

                  <div className="whitespace-pre-wrap leading-relaxed">{turn.text}</div>

                  {turn.role === 'model' && (
                    <div className="pt-2 border-t border-[#E6DDD0]/70 dark:border-[#2E2422] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          activeDispatchTurnId === turn.id
                            ? setActiveDispatchTurnId(null)
                            : openWhatsAppDispatch(turn)
                        }
                        className="px-2.5 py-1 rounded-md bg-[#1E4D3B] text-white font-semibold flex items-center gap-1.5 hover:opacity-95"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        {activeDispatchTurnId === turn.id ? 'Close WhatsApp' : 'Send to WhatsApp'}
                      </button>

                      {turn.dispatchedStatus && (
                        <span className="text-[11px] font-mono-tabular text-[#1E4D3B] dark:text-emerald-400 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {turn.dispatchedPhone} · {turn.dispatchedStatus}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Inline WhatsApp Dispatch Panel */}
                {turn.role === 'model' && activeDispatchTurnId === turn.id && (
                  <div className="mt-2 w-full max-w-[85%] p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#1E4D3B]/40 space-y-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-[#1E4D3B] dark:text-emerald-400 flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5" />
                        Dispatch Gemini Reply to WhatsApp
                      </p>
                      <span className="text-[11px] text-[#6B5D57]">
                        Template: {whatsappConfig.selectedReceiptTemplate}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block font-semibold text-[#6B5D57] mb-1">
                          Recipient Mobile (+91)
                        </label>
                        <input
                          value={dispatchPhone}
                          onChange={(e) => setDispatchPhone(e.target.value)}
                          placeholder="+91 98765 43210"
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-1.5 font-mono-tabular"
                        />
                      </div>
                      <div className="flex items-end">
                        <label className="flex items-center gap-2 cursor-pointer py-1.5">
                          <input
                            type="checkbox"
                            checked={dispatchConsent}
                            onChange={(e) => setDispatchConsent(e.target.checked)}
                          />
                          <span className="flex items-center gap-1 font-medium">
                            <UserCheck className="w-3.5 h-3.5 text-[#1E4D3B]" />
                            Customer WhatsApp consent verified
                          </span>
                        </label>
                      </div>
                    </div>

                    <div>
                      <label className="block font-semibold text-[#6B5D57] mb-1">
                        Message Preview (editable before sending)
                      </label>
                      <textarea
                        rows={3}
                        value={dispatchMessageDraft}
                        onChange={(e) => setDispatchMessageDraft(e.target.value)}
                        className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-xs"
                      />
                    </div>

                    {dispatchFeedback && (
                      <div
                        className={`p-2.5 rounded-lg border ${
                          dispatchFeedback.ok
                            ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                            : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
                        }`}
                      >
                        {dispatchFeedback.text}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveDispatchTurnId(null)}
                        className="px-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={dispatching}
                        onClick={() => handleSendReplyToWhatsApp(turn)}
                        className="px-4 py-1.5 rounded-lg bg-[#1E4D3B] text-white font-semibold flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {dispatching ? 'Sending...' : 'Confirm & Send to WhatsApp'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}

          {loading && (
            <div className="flex items-center gap-2 text-xs text-[#6B5D57] dark:text-[#B6A9A2] px-2">
              <Sparkles className="w-3.5 h-3.5 animate-pulse text-[#6B1D2F]" />
              Thinking with {model}...
            </div>
          )}
          <div ref={threadEndRef} />
        </div>

        {/* Honest Error Banner */}
        {chatError && (
          <div className="px-4 py-2.5 bg-red-50 dark:bg-red-950/30 border-t border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-300 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{chatError}</span>
            </div>
            <button
              type="button"
              onClick={() => setChatError(null)}
              className="underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Chat Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="p-3 border-t border-[#E6DDD0] dark:border-[#2E2422] flex gap-2 bg-white dark:bg-[#1D1716]"
        >
          <input
            value={inputMessage}
            onChange={(e) => setInputMessage(e.target.value)}
            placeholder={
              language === 'ta'
                ? 'வாடிக்கையாளர் கேள்வி அல்லது கட்டளையை தட்டச்சு செய்க...'
                : 'Type a customer WhatsApp message or follow-up instruction...'
            }
            className="flex-1 rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-4 py-2.5 text-sm"
          />
          <button
            type="submit"
            disabled={loading || !inputMessage.trim()}
            className="px-5 py-2.5 rounded-xl bg-[#6B1D2F] text-white text-sm font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Send className="w-4 h-4" /> Send
          </button>
        </form>
      </div>
    </div>
  );
};
