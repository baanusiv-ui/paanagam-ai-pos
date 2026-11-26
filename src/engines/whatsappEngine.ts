import {
  Customer,
  ReceiptLanguage,
  WhatsAppAutomationKey,
  WhatsAppConfig,
  WhatsAppOutboxItem,
  WhatsAppTemplate,
} from '../types/domain';
import { normalizeIndianPhone } from '../utils/formatters';

export const DEFAULT_WHATSAPP_TEMPLATES: WhatsAppTemplate[] = [
  {
    name: 'paanagam_pos_receipt_utility_v1',
    category: 'UTILITY',
    languages: ['en', 'ta'],
    status: 'APPROVED',
    sampleBody:
      'பானகம் | PAANAGAM CAFÉ — Bill {{1}} for ₹{{2}} ({{3}}). Thank you for visiting!',
  },
  {
    name: 'paanagam_order_ready_utility_v1',
    category: 'UTILITY',
    languages: ['en', 'ta'],
    status: 'APPROVED',
    sampleBody: 'Your Paanagam Cafe order {{1}} is ready for pickup at the counter.',
  },
  {
    name: 'paanagam_refund_notice_utility_v1',
    category: 'UTILITY',
    languages: ['en', 'ta'],
    status: 'APPROVED',
    sampleBody: 'Refund of ₹{{1}} for Bill {{2}} has been processed.',
  },
  {
    name: 'paanagam_admin_shift_summary_v1',
    category: 'UTILITY',
    languages: ['en'],
    status: 'APPROVED',
    sampleBody: 'Branch {{1}} Shift {{2}} closed. Cash Variance: ₹{{3}}.',
  },
  {
    name: 'paanagam_loyalty_festival_promo_v1',
    category: 'MARKETING',
    languages: ['en', 'ta'],
    status: 'APPROVED',
    sampleBody: 'Warm greetings from Paanagam Cafe! Enjoy your loyalty rewards on your next visit.',
  },
];

export function createDefaultWhatsAppConfig(): WhatsAppConfig {
  const mkPolicy = (
    key: WhatsAppAutomationKey,
    label: string,
    tamilLabel: string,
    category: 'TRANSACTIONAL' | 'MARKETING',
    recipientType: 'CUSTOMER' | 'ADMIN' | 'MANAGER',
    templateName: string,
    schedule: 'EVENT_TRIGGERED' | 'SHIFT_CLOSE' | 'DAILY_22_00' | 'DAILY_09_00' = 'EVENT_TRIGGERED'
  ) => ({
    key,
    label,
    tamilLabel,
    category,
    enabled: false, // ALL OFF BY DEFAULT
    recipientType,
    recipients: [],
    templateName,
    schedule,
    language: 'bilingual' as ReceiptLanguage,
    requiresApproval: recipientType !== 'CUSTOMER',
  });

  return {
    enabled: false, // DISABLED BY DEFAULT
    mockMode: true,
    backendUrl: 'https://whatsapp-ai-crm-api.onrender.com',
    mcpEndpoint: 'https://whatsapp-ai-crm-api.onrender.com/mcp',
    githubRepo: 'https://github.com/jothyexports-ai/whatsapp',
    backendBranch: 'whatsapp-ai-v2',
    phoneNumberId: '779454168588200',
    wabaId: '659350459843324',
    metaBusinessId: '5650861795028175',
    displayNumber: '+91 7871797171',
    apiVersion: 'v21.0',
    auth0Issuer: 'https://dev-majbi7q6xe7tzekc.us.auth0.com/',
    oauthResource: 'https://whatsapp-ai-crm-api.onrender.com/mcp',
    readScope: 'whatsapp:read',
    sendScope: 'whatsapp:send',
    selectedReceiptTemplate: 'paanagam_pos_receipt_utility_v1',
    defaultReceiptFormat: 'TEXT',
    defaultLanguage: 'bilingual',
    estimatedUtilityCostPaise: 13, // ~₹0.13 utility template benchmark (configurable)
    estimatedMarketingCostPaise: 82, // ~₹0.82 marketing template benchmark (configurable)
    automations: {
      customerReceiptSending: mkPolicy(
        'customerReceiptSending',
        'Customer receipt sending',
        'வாடிக்கையாளர் ரசீது அனுப்புதல்',
        'TRANSACTIONAL',
        'CUSTOMER',
        'paanagam_pos_receipt_utility_v1'
      ),
      paymentConfirmation: mkPolicy(
        'paymentConfirmation',
        'Payment confirmation',
        'கட்டண உறுதிப்படுத்தல்',
        'TRANSACTIONAL',
        'CUSTOMER',
        'paanagam_pos_receipt_utility_v1'
      ),
      refundConfirmation: mkPolicy(
        'refundConfirmation',
        'Refund confirmation',
        'பணம் திரும்பப் பெறுதல் உறுதி',
        'TRANSACTIONAL',
        'CUSTOMER',
        'paanagam_refund_notice_utility_v1'
      ),
      orderReadyNotification: mkPolicy(
        'orderReadyNotification',
        'Order ready notification',
        'ஆர்டர் தயார் அறிவிப்பு',
        'TRANSACTIONAL',
        'CUSTOMER',
        'paanagam_order_ready_utility_v1'
      ),
      pendingOrderNotification: mkPolicy(
        'pendingOrderNotification',
        'Pending order notification',
        'நிலுவை ஆர்டர் அறிவிப்பு',
        'TRANSACTIONAL',
        'CUSTOMER',
        'paanagam_order_ready_utility_v1'
      ),
      loyaltyPointsUpdates: mkPolicy(
        'loyaltyPointsUpdates',
        'Loyalty points updates',
        'விசுவாச புள்ளிகள் தகவல்',
        'MARKETING',
        'CUSTOMER',
        'paanagam_loyalty_festival_promo_v1'
      ),
      birthdayWishes: mkPolicy(
        'birthdayWishes',
        'Birthday wishes',
        'பிறந்தநாள் வாழ்த்துகள்',
        'MARKETING',
        'CUSTOMER',
        'paanagam_loyalty_festival_promo_v1',
        'DAILY_09_00'
      ),
      customerFeedbackRequests: mkPolicy(
        'customerFeedbackRequests',
        'Customer feedback requests',
        'வாடிக்கையாளர் கருத்து கோரிக்கை',
        'MARKETING',
        'CUSTOMER',
        'paanagam_loyalty_festival_promo_v1'
      ),
      dailySalesReportAdmin: mkPolicy(
        'dailySalesReportAdmin',
        'Daily sales report to administrator',
        'தினசரி விற்பனை அறிக்கை',
        'TRANSACTIONAL',
        'ADMIN',
        'paanagam_admin_shift_summary_v1',
        'DAILY_22_00'
      ),
      shiftClosingReportAdmin: mkPolicy(
        'shiftClosingReportAdmin',
        'Shift closing report to administrator',
        'ஷிப்ட் மூடல் அறிக்கை',
        'TRANSACTIONAL',
        'ADMIN',
        'paanagam_admin_shift_summary_v1',
        'SHIFT_CLOSE'
      ),
      cashVarianceNotification: mkPolicy(
        'cashVarianceNotification',
        'Cash variance notification',
        'பண வேறுபாடு எச்சரிக்கை',
        'TRANSACTIONAL',
        'ADMIN',
        'paanagam_admin_shift_summary_v1',
        'SHIFT_CLOSE'
      ),
      pettyCashExpenseReport: mkPolicy(
        'pettyCashExpenseReport',
        'Petty cash expense report',
        'சில்லறை செலவு அறிக்கை',
        'TRANSACTIONAL',
        'ADMIN',
        'paanagam_admin_shift_summary_v1',
        'SHIFT_CLOSE'
      ),
      lowStockAlerts: mkPolicy(
        'lowStockAlerts',
        'Low stock alerts',
        'குறைந்த சரக்கு எச்சரிக்கை',
        'TRANSACTIONAL',
        'MANAGER',
        'paanagam_admin_shift_summary_v1'
      ),
      equipmentFailureAlerts: mkPolicy(
        'equipmentFailureAlerts',
        'Equipment failure alerts',
        'உபகரண பழுது எச்சரிக்கை',
        'TRANSACTIONAL',
        'ADMIN',
        'paanagam_admin_shift_summary_v1'
      ),
      licenceRenewalAlerts: mkPolicy(
        'licenceRenewalAlerts',
        'Mandatory licence renewal alerts',
        'உரிமம் புதுப்பிப்பு எச்சரிக்கை',
        'TRANSACTIONAL',
        'ADMIN',
        'paanagam_admin_shift_summary_v1',
        'DAILY_09_00'
      ),
      bankReconciliationExceptions: mkPolicy(
        'bankReconciliationExceptions',
        'Bank reconciliation exceptions',
        'வங்கி சமரச விலக்குகள்',
        'TRANSACTIONAL',
        'ADMIN',
        'paanagam_admin_shift_summary_v1'
      ),
      dailyBusinessSummary: mkPolicy(
        'dailyBusinessSummary',
        'Daily business summary',
        'தினசரி வணிக சுருக்கம்',
        'TRANSACTIONAL',
        'ADMIN',
        'paanagam_admin_shift_summary_v1',
        'DAILY_22_00'
      ),
    },
  };
}

export function buildWhatsAppIdempotencyKey(params: {
  storeId: string;
  billId: string;
  recipientE164: string;
  purpose: string;
}): string {
  return `${params.storeId}:${params.billId}:${params.recipientE164}:${params.purpose}`;
}

export function isWithin24hCustomerWindow(lastInboundIso?: string): boolean {
  if (!lastInboundIso) return false;
  const elapsedMs = Date.now() - new Date(lastInboundIso).getTime();
  return elapsedMs >= 0 && elapsedMs <= 24 * 60 * 60 * 1000;
}

export function validateWhatsAppDispatchCompliance(params: {
  config: WhatsAppConfig;
  phoneInput: string;
  consentGiven: boolean;
  customer?: Customer;
  format: 'TEXT' | 'PDF' | 'LINK' | 'TEMPLATE';
  language: ReceiptLanguage;
  purposeCategory: 'TRANSACTIONAL' | 'MARKETING';
  templates?: WhatsAppTemplate[];
  existingOutbox?: WhatsAppOutboxItem[];
  idempotencyKey?: string;
}): {
  allowed: boolean;
  normalizedPhone: string;
  within24h: boolean;
  requiresTemplate: boolean;
  reason?: string;
} {
  const {
    config,
    phoneInput,
    consentGiven,
    customer,
    format,
    language,
    purposeCategory,
    templates = DEFAULT_WHATSAPP_TEMPLATES,
    existingOutbox = [],
    idempotencyKey,
  } = params;

  const phoneCheck = normalizeIndianPhone(phoneInput);
  if (!phoneCheck.valid) {
    return {
      allowed: false,
      normalizedPhone: '',
      within24h: false,
      requiresTemplate: false,
      reason: phoneCheck.error || 'Invalid Indian mobile number.',
    };
  }

  if (!consentGiven) {
    return {
      allowed: false,
      normalizedPhone: phoneCheck.e164,
      within24h: false,
      requiresTemplate: false,
      reason: 'Customer WhatsApp consent is required before sending.',
    };
  }

  if (customer?.optedOut) {
    return {
      allowed: false,
      normalizedPhone: phoneCheck.e164,
      within24h: false,
      requiresTemplate: false,
      reason: 'Customer has opted out of WhatsApp communications.',
    };
  }

  if (
    idempotencyKey &&
    existingOutbox.some(
      (item) =>
        item.idempotencyKey === idempotencyKey &&
        item.status !== 'FAILED' &&
        item.status !== 'CANCELLED'
    )
  ) {
    return {
      allowed: false,
      normalizedPhone: phoneCheck.e164,
      within24h: false,
      requiresTemplate: false,
      reason: 'Duplicate message prevented by idempotency key.',
    };
  }

  const within24h = isWithin24hCustomerWindow(customer?.lastInboundAt);
  const requiresTemplate = !within24h || purposeCategory === 'MARKETING' || format === 'TEMPLATE';

  if (requiresTemplate) {
    const tpl = templates.find((t) => t.name === config.selectedReceiptTemplate);
    if (!tpl || tpl.status !== 'APPROVED') {
      return {
        allowed: false,
        normalizedPhone: phoneCheck.e164,
        within24h,
        requiresTemplate: true,
        reason: 'Approved Meta WhatsApp utility template is required outside the 24-hour window.',
      };
    }
    const langBase: 'en' | 'ta' = language === 'ta' ? 'ta' : 'en';
    if (!tpl.languages.includes(langBase)) {
      return {
        allowed: false,
        normalizedPhone: phoneCheck.e164,
        within24h,
        requiresTemplate: true,
        reason: `Selected template does not support language '${langBase}'.`,
      };
    }
    if (purposeCategory === 'TRANSACTIONAL' && tpl.category !== 'UTILITY') {
      return {
        allowed: false,
        normalizedPhone: phoneCheck.e164,
        within24h,
        requiresTemplate: true,
        reason: 'Transactional receipts must use a UTILITY-classified template.',
      };
    }
  }

  return {
    allowed: true,
    normalizedPhone: phoneCheck.e164,
    within24h,
    requiresTemplate,
  };
}

export function canAutoRetryOutboxItem(item: WhatsAppOutboxItem): boolean {
  // Never automatically retry UNKNOWN ambiguous provider states until delivery reconciliation runs
  return item.status === 'FAILED' || item.status === 'QUEUED';
}
