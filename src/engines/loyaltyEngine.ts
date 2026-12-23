import {istDateKey} from '../utils/navigation';
import type {Sale} from '../types/domain';
import {
  BrandLoyaltyConfig,
  Customer,
  CustomerTier,
  GreetingHeaderConfig,
  LoyaltyLedgerActivity,
  LoyaltyPointsRuleConfig,
  PromotionalFooterConfig,
} from '../types/domain';

export interface GreetingPreset {
  id: string;
  label: string;
  language: 'ta' | 'tanglish' | 'en';
  template: string;
  description: string;
}

export const GREETING_PRESETS: GreetingPreset[] = [
  {
    id: 'ta_heritage',
    label: 'தமிழ் பாரம்பரிய வரவேற்பு (Tamil Heritage)',
    language: 'ta',
    template: 'வணக்கம் {{name}}! பானகம் வழங்கும் இன்றைய சிறப்பு சமையல் குறிப்பு & பாரம்பரிய சுவை 🌿',
    description: 'அன்பான பாரம்பரிய தமிழ் வரவேற்பு வாசகம்',
  },
  {
    id: 'tanglish_modern',
    label: 'தங்கிலீஷ் கேஷுவல் (Tanglish Modern)',
    language: 'tanglish',
    template: 'Vanakkam {{name}}! Paanagam-oda today special recipe & exclusive offers ungalukaga ☕',
    description: 'இளைய தலைமுறைக்கான தங்கிலீஷ் வரவேற்பு',
  },
  {
    id: 'en_classic',
    label: 'English Classic Signature',
    language: 'en',
    template: 'Warm greetings {{name}}! Here is your exclusive Paanagam recipe & loyalty treat today ✨',
    description: 'Classic polite English brand greeting',
  },
  {
    id: 'ta_festival',
    label: 'திருவிழா / பொங்கல் வாழ்த்து (Festival Special)',
    language: 'ta',
    template: 'இனிய நல்வாழ்த்துகள் {{name}}! பானகம் குடும்பத்தின் சிறப்பு பாரம்பரிய குறிப்பு & சுவை விருந்து 🍯',
    description: 'பண்டிகைகள் மற்றும் சிறப்பு நாட்களுக்கான வாழ்த்து',
  },
];

export function createDefaultBrandLoyaltyConfig(): BrandLoyaltyConfig {
  return {
    greetingHeader: {
      enabled: true,
      language: 'ta',
      template: 'வணக்கம் {{name}}! பானகம் வழங்கும் இன்றைய சிறப்பு சமையல் குறிப்பு & சலுகைகள் ☕',
    },
    promotionalFooter: {
      enabled: true,
      title: 'வாரம் முழுவதும் சிறப்பு தள்ளுபடி / Weekend Heritage Feast',
      promoCode: 'PAANAGAM15',
      discountPercent: 15,
      expiryDate: '2026-12-31',
      termsAndConditions: 'குறைந்தபட்ச ஆர்டர் ₹150 · நேரடி உணவு & பார்சலுக்கு பொருந்தும் (Min spend ₹150)',
    },
    loyaltyRule: {
      enabled: true,
      pointsPerVisit: 10,
      pointsPerRupeeSpent: 0.05, // 1 point per ₹20 spent (5 pts per ₹100)
      rewardThresholdPoints: 50,
      rewardDescription: 'Free Traditional Paanagam or Kumbakonam Filter Coffee (இலவச பானகம் / காபி)',
      silverMinPoints: 100,
      goldMinPoints: 300,
      vipMinPoints: 600,
      redemptionRatePaisePerPoint: 100, // 1 pt = ₹1
      injectInWhatsAppReceipt: true,
      injectInRecipeMessages: true,
    },
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Calculates customer loyalty tier based on active points
 */
export function resolveCustomerTier(
  points: number,
  rule: LoyaltyPointsRuleConfig
): CustomerTier {
  if (points >= rule.vipMinPoints) return 'VIP';
  if (points >= rule.goldMinPoints) return 'GOLD';
  if (points >= rule.silverMinPoints) return 'SILVER';
  return 'BRONZE';
}

/**
 * Evaluates points earned on a purchase transaction
 */
export function calculatePointsEarned(
  spendPaise: number,
  rule: LoyaltyPointsRuleConfig,
  isVisit = true
): { visitPoints: number; spendPoints: number; totalEarned: number } {
  const visitPoints = isVisit ? rule.pointsPerVisit : 0;
  const rupees = Math.max(0, Math.floor(spendPaise / 100));
  const spendPoints = Math.floor(rupees * rule.pointsPerRupeeSpent);
  return {
    visitPoints,
    spendPoints,
    totalEarned: visitPoints + spendPoints,
  };
}

/**
 * Formats greeting header template with customer placeholders
 */
export function formatGreetingHeader(
  template: string,
  customer: {
    name?: string;
    phone?: string;
    tier?: string;
    points?: number;
    nextReward?: string;
  }
): string {
  const name = customer.name?.trim() || 'அன்பார்ந்த வாடிக்கையாளர் / Valued Guest';
  const tier = customer.tier || 'BRONZE';
  const points = customer.points !== undefined ? String(customer.points) : '0';
  const phone = customer.phone || '';
  const nextReward = customer.nextReward || '';

  return template
    .replace(/\{\{\s*name\s*\}\}/gi, name)
    .replace(/\{\{\s*tier\s*\}\}/gi, tier)
    .replace(/\{\{\s*points\s*\}\}/gi, points)
    .replace(/\{\{\s*phone\s*\}\}/gi, phone)
    .replace(/\{\{\s*next_reward\s*\}\}/gi, nextReward);
}

/**
 * Formats promotional offer footer text
 */
export function formatPromotionalFooter(footer: PromotionalFooterConfig): string {
  if (!footer.enabled) return '';
  const lines: string[] = [
    `━━━━━━━━━━━━━━━━━━━━`,
    `🎁 *${footer.title.trim()}*`,
    `🏷️ குறியீடு / Code: *${footer.promoCode.trim().toUpperCase()}* (${footer.discountPercent}% OFF)`,
  ];
  if (footer.expiryDate) {
    lines.push(`⏳ செல்லுபடியாகும் நாள் / Valid Until: ${footer.expiryDate}`);
  }
  if (footer.termsAndConditions) {
    lines.push(`ℹ️ ${footer.termsAndConditions.trim()}`);
  }
  return lines.join('\n');
}

/**
 * Formats live customer loyalty status snippet for WhatsApp injection
 */
export function formatCustomerLoyaltyStatus(
  customer: {
    name: string;
    tier: CustomerTier;
    loyaltyPoints: number;
  },
  rule: LoyaltyPointsRuleConfig,
  language: 'ta' | 'tanglish' | 'en' = 'ta'
): string {
  if (!rule.enabled) return '';
  const points = customer.loyaltyPoints;
  const threshold = rule.rewardThresholdPoints;
  const hasReward = points >= threshold;
  const ptsNeeded = Math.max(0, threshold - points);

  if (language === 'en') {
    const statusLine = hasReward
      ? `🎉 REWARD UNLOCKED: You have eligible points for a ${rule.rewardDescription}!`
      : `⭐ Progress: ${ptsNeeded} more points to unlock your ${rule.rewardDescription}.`;
    return [
      `🏅 *Paanagam Rewards Club* [${customer.tier} TIER]`,
      `💰 Current Balance: *${points} Points*`,
      statusLine,
    ].join('\n');
  }

  if (language === 'tanglish') {
    const statusLine = hasReward
      ? `🎉 Reward Ready: Ungalukku ${rule.rewardDescription} free-ah kidaikkum!`
      : `⭐ Innum ${ptsNeeded} points edutha ${rule.rewardDescription} free reward unlock aagum.`;
    return [
      `🏅 *Paanagam Loyalty Club* [${customer.tier} TIER]`,
      `💰 Points Balance: *${points} Pts*`,
      statusLine,
    ].join('\n');
  }

  // Tamil default
  const statusLine = hasReward
    ? `🎉 பரிசு தயார்: உங்களிடம் ${rule.rewardDescription} பெறுவதற்கான புள்ளிகள் உள்ளன!`
    : `⭐ இன்னும் ${ptsNeeded} புள்ளிகள் சேர்த்தால் ${rule.rewardDescription} இலவச பரிசு கிடைக்கும்.`;
  return [
    `🏅 *பானகம் லாயல்டி கிளப்* [${customer.tier} நிலை]`,
    `💰 சேமித்த புள்ளிகள்: *${points} Points*`,
    statusLine,
  ].join('\n');
}

/**
 * Composes a full structured outbound WhatsApp message
 */
export function composeOutboundWhatsAppMessage(params: {
  bodyContent: string;
  customer?: {
    name: string;
    phone?: string;
    tier: CustomerTier;
    loyaltyPoints: number;
  };
  config: BrandLoyaltyConfig;
}): string {
  const parts: string[] = [];

  // 1. Greeting Header
  if (params.config.greetingHeader.enabled && params.config.greetingHeader.template) {
    const nextReward = params.customer
      ? params.customer.loyaltyPoints >= params.config.loyaltyRule.rewardThresholdPoints
        ? 'Reward Ready!'
        : `${params.config.loyaltyRule.rewardThresholdPoints - params.customer.loyaltyPoints} pts to reward`
      : '';
    const greeting = formatGreetingHeader(params.config.greetingHeader.template, {
      name: params.customer?.name,
      phone: params.customer?.phone,
      tier: params.customer?.tier,
      points: params.customer?.loyaltyPoints,
      nextReward,
    });
    if (greeting.trim()) parts.push(greeting.trim());
  }

  // 2. Main Body Content (e.g. Recipe / Offer details)
  if (params.bodyContent.trim()) {
    parts.push(params.bodyContent.trim());
  }

  // 3. Customer Loyalty Snippet
  if (
    params.customer &&
    params.config.loyaltyRule.enabled &&
    params.config.loyaltyRule.injectInRecipeMessages
  ) {
    const loyaltyText = formatCustomerLoyaltyStatus(
      params.customer,
      params.config.loyaltyRule,
      params.config.greetingHeader.language
    );
    if (loyaltyText.trim()) parts.push(loyaltyText.trim());
  }

  // 4. Promotional Offer Footer
  if (params.config.promotionalFooter.enabled) {
    const footerText = formatPromotionalFooter(params.config.promotionalFooter);
    if (footerText.trim()) parts.push(footerText.trim());
  }

  return parts.join('\n\n');
}

// Private, independently verified POS evidence. Links cover the complete commercial
// ledger through close, including explicit nulls for anonymous purchases.
export type LoyaltyClose = {
  memberIds: string[];
  links: {saleId: string; customerId: string | null}[];
  redemptions: (Pick<LoyaltyLedgerActivity,'id'|'date'|'type'|'points'|'balanceAfter'> & {
    customerId: string; saleId?: string; status: 'POSTED'|'REVERSED'|'FAILED';
  })[];
};

export function loyaltyAtClose(day:string, today:string, close:LoyaltyClose, sales:Sale[]) {
  const date=(s:string)=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
  if(!date(day)||!date(today)||day>=today)throw Error('Completed IST day required');
  const invalid=():never=>{throw Error('Incomplete loyalty close evidence')};
  const id=(s:string)=>typeof s==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s) &&
    !/^(anonymous|guest|unknown|walk[-_]?in|null|undefined)$/i.test(s);
  if(!close||![close.memberIds,close.links,close.redemptions].every(Array.isArray))return invalid();
  const members=new Set(close.memberIds);
  if(members.size!==close.memberIds.length||close.memberIds.some(x=>!id(x)))return invalid();
  const links=new Map<string,string|null>();
  for(const l of close.links){
    if(!l||!id(l.saleId)||links.has(l.saleId)||(l.customerId!==null&&!id(l.customerId)))return invalid();
    links.set(l.saleId,l.customerId);
  }
  const verifiedLinks=new Map(links);
  const prior=new Set<string>(),current=new Set<string>(),retained=new Map<string,string>();
  for(const s of sales){
    if(typeof s.createdAt!=='string'||!/T.*(Z|[+-]\d\d:\d\d)$/.test(s.createdAt))return invalid();
    const sold=istDateKey(s.createdAt);
    if(!sold)return invalid();
    if(sold>day)continue;
    if(!links.has(s.id)||links.get(s.id)!==(s.customerId??null))return invalid();
    links.delete(s.id);
    if(!s.customerId||s.branchId!=='branch_valayapatty'||s.offlinePendingSync||
       s.paymentStatus!=='PAID'||s.kdsStatus==='CANCELLED'||s.cancellationReason||s.refundedAt||
       !(s.totalPaise>0)||(s.sharedRefundSummary&&s.sharedRefundSummary.netPaise+s.sharedRefundSummary.taxPaise>=s.totalPaise)||('trial' in s&&s.trial)||('isTrial' in s&&s.isTrial))continue;
    (sold===day?current:prior).add(s.customerId);
    retained.set(s.id,s.customerId);
  }
  if(links.size)return invalid();
  let redemptions=0;
  const seen=new Set<string>();
  for(const event of close.redemptions){
    if(!event||!id(event.id)||seen.has(event.id)||!id(event.customerId)||event.type!=='REDEEM'||
       !['POSTED','REVERSED','FAILED'].includes(event.status)||typeof event.date!=='string'||
       !/T.*(Z|[+-]\d\d:\d\d)$/.test(event.date)||istDateKey(event.date)!==day)return invalid();
    seen.add(event.id);
    if(event.status!=='POSTED')continue;
    if(!Number.isSafeInteger(event.points)||event.points>=0||
       !Number.isSafeInteger(event.balanceAfter)||event.balanceAfter<0)return invalid();
    if(event.saleId!==undefined){
      if(verifiedLinks.get(event.saleId)!==event.customerId)return invalid();
      if(!retained.has(event.saleId))continue;
    }
    redemptions++;
  }
  return {members:members.size,redemptions,customers:current.size,
    returningCustomers:[...current].filter(customer=>prior.has(customer)).length};
}
