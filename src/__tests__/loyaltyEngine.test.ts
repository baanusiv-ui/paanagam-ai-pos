import { describe, expect, it } from 'vitest';
import {
  GREETING_PRESETS,
  calculatePointsEarned,
  composeOutboundWhatsAppMessage,
  createDefaultBrandLoyaltyConfig,
  formatCustomerLoyaltyStatus,
  formatGreetingHeader,
  formatPromotionalFooter,
  resolveCustomerTier,
} from '../engines/loyaltyEngine';
import { CustomerTier } from '../types/domain';

describe('Brand & Loyalty Engine', () => {
  const defaultConfig = createDefaultBrandLoyaltyConfig();

  it('creates valid default brand & loyalty configuration', () => {
    expect(defaultConfig.greetingHeader.enabled).toBe(true);
    expect(defaultConfig.greetingHeader.language).toBe('ta');
    expect(defaultConfig.promotionalFooter.enabled).toBe(true);
    expect(defaultConfig.promotionalFooter.promoCode).toBe('PAANAGAM15');
    expect(defaultConfig.promotionalFooter.discountPercent).toBe(15);
    expect(defaultConfig.loyaltyRule.enabled).toBe(true);
    expect(defaultConfig.loyaltyRule.pointsPerVisit).toBe(10);
    expect(defaultConfig.loyaltyRule.rewardThresholdPoints).toBe(50);
  });

  it('resolves correct customer tiers based on rule thresholds', () => {
    const rule = defaultConfig.loyaltyRule;
    expect(resolveCustomerTier(0, rule)).toBe('BRONZE');
    expect(resolveCustomerTier(49, rule)).toBe('BRONZE');
    expect(resolveCustomerTier(100, rule)).toBe('SILVER');
    expect(resolveCustomerTier(299, rule)).toBe('SILVER');
    expect(resolveCustomerTier(300, rule)).toBe('GOLD');
    expect(resolveCustomerTier(599, rule)).toBe('GOLD');
    expect(resolveCustomerTier(600, rule)).toBe('VIP');
    expect(resolveCustomerTier(1500, rule)).toBe('VIP');
  });

  it('calculates points earned on store visits and purchase spend', () => {
    const rule = defaultConfig.loyaltyRule; // 10 pts per visit, 0.05 pts per rupee (1 pt per ₹20)
    
    // ₹200 spend (20000 paise) with visit
    const res1 = calculatePointsEarned(20000, rule, true);
    expect(res1.visitPoints).toBe(10);
    expect(res1.spendPoints).toBe(10);
    expect(res1.totalEarned).toBe(20);

    // ₹500 spend (50000 paise) without visit
    const res2 = calculatePointsEarned(50000, rule, false);
    expect(res2.visitPoints).toBe(0);
    expect(res2.spendPoints).toBe(25);
    expect(res2.totalEarned).toBe(25);
  });

  it('formats personalized greeting header with variables', () => {
    const template = 'வணக்கம் {{name}}! உங்கள் நிலை: {{tier}}, புள்ளிகள்: {{points}}. அடுத்த பரிசு: {{next_reward}}';
    const output = formatGreetingHeader(template, {
      name: 'செல்வன் கார்த்திக்',
      tier: 'GOLD',
      points: 150,
      nextReward: 'Free Coffee Ready',
    });

    expect(output).toContain('செல்வன் கார்த்திக்');
    expect(output).toContain('GOLD');
    expect(output).toContain('150');
    expect(output).toContain('Free Coffee Ready');
  });

  it('formats promotional offer footer cleanly', () => {
    const footer = {
      enabled: true,
      title: 'Pongal Special Treat',
      promoCode: 'festive20',
      discountPercent: 20,
      expiryDate: '2026-12-31',
      termsAndConditions: 'Min order ₹200',
    };

    const text = formatPromotionalFooter(footer);
    expect(text).toContain('🎁 *Pongal Special Treat*');
    expect(text).toContain('FESTIVE20');
    expect(text).toContain('20% OFF');
    expect(text).toContain('2026-12-31');
    expect(text).toContain('Min order ₹200');

    // Returns empty string if disabled
    expect(formatPromotionalFooter({ ...footer, enabled: false })).toBe('');
  });

  it('formats customer loyalty balance for WhatsApp injection in multiple languages', () => {
    const customer = {
      name: 'மீனாட்சி',
      tier: 'SILVER' as CustomerTier,
      loyaltyPoints: 35,
    };
    const rule = defaultConfig.loyaltyRule; // threshold 50

    // Tamil
    const taText = formatCustomerLoyaltyStatus(customer, rule, 'ta');
    expect(taText).toContain('பானகம் லாயல்டி கிளப்');
    expect(taText).toContain('35 Points');
    expect(taText).toContain('இன்னும் 15 புள்ளிகள்');

    // Tanglish
    const tanglishText = formatCustomerLoyaltyStatus(customer, rule, 'tanglish');
    expect(tanglishText).toContain('Paanagam Loyalty Club');
    expect(tanglishText).toContain('35 Pts');
    expect(tanglishText).toContain('Innum 15 points');

    // English
    const enText = formatCustomerLoyaltyStatus(customer, rule, 'en');
    expect(enText).toContain('Paanagam Rewards Club');
    expect(enText).toContain('35 Points');
    expect(enText).toContain('15 more points');

    // Reward Unlocked milestone
    const rewardReadyCustomer = {
      name: 'மீனாட்சி',
      tier: 'GOLD' as CustomerTier,
      loyaltyPoints: 60,
    };
    const readyText = formatCustomerLoyaltyStatus(rewardReadyCustomer, rule, 'ta');
    expect(readyText).toContain('பரிசு தயார்');
  });

  it('composes full outbound WhatsApp message combining greeting, recipe, loyalty snippet, and promo footer', () => {
    const message = composeOutboundWhatsAppMessage({
      bodyContent: '🍵 Traditional Paanagam Recipe\nIngredients: Jaggery, Dry Ginger, Cardamom.',
      customer: {
        name: 'முருகன்',
        phone: '917871797171',
        tier: 'GOLD',
        loyaltyPoints: 120,
      },
      config: defaultConfig,
    });

    expect(message).toContain('வணக்கம் முருகன்!');
    expect(message).toContain('Traditional Paanagam Recipe');
    expect(message).toContain('பானகம் லாயல்டி கிளப்');
    expect(message).toContain('PAANAGAM15');
  });

  it('provides all 4 predefined greeting presets', () => {
    expect(GREETING_PRESETS.length).toBe(4);
    expect(GREETING_PRESETS.some((p) => p.language === 'ta')).toBe(true);
    expect(GREETING_PRESETS.some((p) => p.language === 'tanglish')).toBe(true);
    expect(GREETING_PRESETS.some((p) => p.language === 'en')).toBe(true);
  });
});
