import React, { useState } from 'react';
import {
  Sparkles,
  Gift,
  Award,
  Users,
  CheckCircle2,
  Save,
  Plus,
  MinusCircle,
  Clock,
  History,
  Phone,
  MessageSquare,
  Search,
  Filter,
  Check,
  AlertCircle,
  Percent,
  Calendar,
  X,
  ChevronRight,
  TrendingUp,
  Tag,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import {
  BrandLoyaltyConfig,
  Customer,
  CustomerTier,
  LoyaltyLedgerActivity,
} from '../types/domain';
import {
  GREETING_PRESETS,
  composeOutboundWhatsAppMessage,
  formatCustomerLoyaltyStatus,
  formatGreetingHeader,
  formatPromotionalFooter,
  resolveCustomerTier,
} from '../engines/loyaltyEngine';

type ActiveTab = 'GREETINGS' | 'OFFERS' | 'RULES' | 'LEDGER';

export const BrandLoyaltyConfigModule: React.FC = () => {
  const {
    brandLoyaltyConfig,
    updateBrandLoyaltyConfig,
    customers,
    addCustomerLoyaltyPoints,
    redeemLoyaltyReward,
    registerLoyaltyCustomer,
  } = useBusinessOS();

  const [activeTab, setActiveTab] = useState<ActiveTab>('GREETINGS');

  // Draft state for immediate editing
  const [draftConfig, setDraftConfig] = useState<BrandLoyaltyConfig>(brandLoyaltyConfig);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Search & Filter state for Customer Ledger
  const [searchQuery, setSearchQuery] = useState('');
  const [tierFilter, setTierFilter] = useState<'ALL' | CustomerTier>('ALL');

  // Modals state
  const [pointsModalCustomer, setPointsModalCustomer] = useState<Customer | null>(null);
  const [pointsDelta, setPointsDelta] = useState<number>(10);
  const [pointsReason, setPointsReason] = useState<LoyaltyLedgerActivity['type']>('MANUAL_ADJUST');
  const [pointsNote, setPointsNote] = useState('');

  const [redeemModalCustomer, setRedeemModalCustomer] = useState<Customer | null>(null);
  const [historyModalCustomer, setHistoryModalCustomer] = useState<Customer | null>(null);

  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustConsent, setNewCustConsent] = useState(true);
  const [newCustInitPoints, setNewCustInitPoints] = useState<number>(draftConfig.loyaltyRule.pointsPerVisit);
  const [registerError, setRegisterError] = useState<string | null>(null);

  // Save handler
  const handleSaveConfig = async () => {
    await updateBrandLoyaltyConfig(draftConfig);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 3000);
  };

  // Sample customer for WhatsApp real-time preview
  const sampleCustomer = {
    name: 'கார்த்திக் சுப்ரமணியன் (Karthik S)',
    phone: '917871797171',
    tier: 'GOLD' as CustomerTier,
    loyaltyPoints: 180,
  };

  // Live preview message for the current settings
  const sampleLiveMessage = composeOutboundWhatsAppMessage({
    bodyContent:
      '🍵 *சிறப்பு மூலிகை பானகம் செய்முறை / Traditional Herbal Paanagam*\n\n' +
      '⏱️ தயாரிப்பு நேரம்: 10 நிமிடங்கள் (Prep: 10 mins)\n' +
      '🥄 தேவையான பொருட்கள்: வெல்லம் 100g, உலர் சுக்குத்தூள் 1/2 ஸ்பூன், ஏலக்காய் 3, எலுமிச்சம்பழம் 1, துளசி இலைகள்.\n\n' +
      '👨‍🍳 குறிப்பு: மண் பாண்டத்தில் 2 மணி நேரம் ஊறவைத்து அருந்தினால் உடலுக்கு புத்துணர்ச்சி தரும்!',
    customer: sampleCustomer,
    config: draftConfig,
  });

  // Filtered customer list
  const filteredCustomers = customers.filter((c) => {
    const matchesSearch =
      c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.phone.replace(/\D/g, '').includes(searchQuery.replace(/\D/g, ''));
    const matchesTier = tierFilter === 'ALL' || c.tier === tierFilter;
    return matchesSearch && matchesTier;
  });

  // Aggregate stats
  const totalPointsInCirculation = customers.reduce((sum, c) => sum + (c.loyaltyPoints || 0), 0);
  const totalVisitsCount = customers.reduce((sum, c) => sum + (c.visits || 0), 0);
  const vipGoldCount = customers.filter((c) => c.tier === 'VIP' || c.tier === 'GOLD').length;

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="bg-[#FAF6F0] dark:bg-stone-900 border border-amber-200/80 dark:border-stone-800 p-6 rounded-none shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs uppercase tracking-widest font-semibold text-[#8C2D19] dark:text-amber-400">
                Paanagam WhatsApp Engine
              </span>
              <span className="text-stone-300 dark:text-stone-700">·</span>
              <span className="text-xs text-stone-500 dark:text-stone-400">Cloud API v21.0</span>
            </div>
            <h1 className="text-2xl font-serif font-bold text-stone-900 dark:text-stone-100 tracking-tight">
              Brand & Loyalty Config
            </h1>
            <p className="text-sm text-stone-600 dark:text-stone-400 mt-1 max-w-2xl">
              Configure personalized multilingual greeting headers, promotional offer footers, and loyalty reward rules for automated WhatsApp dispatches and customer ledger management.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {saveSuccess && (
              <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-3 py-2 border border-emerald-200 dark:border-emerald-800">
                <CheckCircle2 className="w-4 h-4" />
                <span>Settings Saved Locally & Audited</span>
              </div>
            )}
            <button
              onClick={handleSaveConfig}
              className="flex items-center gap-2 bg-[#6B1D2F] hover:bg-[#521523] text-white px-5 py-2.5 text-sm font-medium transition shadow-sm"
            >
              <Save className="w-4 h-4" />
              <span>Save Configuration</span>
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-stone-200 dark:border-stone-800 mt-6 -mb-6 overflow-x-auto">
          <button
            onClick={() => setActiveTab('GREETINGS')}
            className={`flex items-center gap-2 px-5 py-3 text-sm font-medium border-b-2 transition whitespace-nowrap ${
              activeTab === 'GREETINGS'
                ? 'border-[#6B1D2F] text-[#6B1D2F] dark:border-amber-400 dark:text-amber-400'
                : 'border-transparent text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>Greeting Headers</span>
          </button>

          <button
            onClick={() => setActiveTab('OFFERS')}
            className={`flex items-center gap-2 px-5 py-3 text-sm font-medium border-b-2 transition whitespace-nowrap ${
              activeTab === 'OFFERS'
                ? 'border-[#6B1D2F] text-[#6B1D2F] dark:border-amber-400 dark:text-amber-400'
                : 'border-transparent text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
            }`}
          >
            <Gift className="w-4 h-4" />
            <span>Promotional Footers</span>
          </button>

          <button
            onClick={() => setActiveTab('RULES')}
            className={`flex items-center gap-2 px-5 py-3 text-sm font-medium border-b-2 transition whitespace-nowrap ${
              activeTab === 'RULES'
                ? 'border-[#6B1D2F] text-[#6B1D2F] dark:border-amber-400 dark:text-amber-400'
                : 'border-transparent text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
            }`}
          >
            <Award className="w-4 h-4" />
            <span>Loyalty Rules Engine</span>
          </button>

          <button
            onClick={() => setActiveTab('LEDGER')}
            className={`flex items-center gap-2 px-5 py-3 text-sm font-medium border-b-2 transition whitespace-nowrap ${
              activeTab === 'LEDGER'
                ? 'border-[#6B1D2F] text-[#6B1D2F] dark:border-amber-400 dark:text-amber-400'
                : 'border-transparent text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Customer Loyalty Ledger ({customers.length})</span>
          </button>
        </div>
      </div>

      {/* TAB 1: GREETING HEADERS */}
      {activeTab === 'GREETINGS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-6">
              <div className="flex items-center justify-between pb-4 border-b border-stone-100 dark:border-stone-800">
                <div>
                  <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                    Outbound Greeting Customization
                  </h2>
                  <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                    Automatically prepended to all recipes, offers, and loyalty notification messages.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftConfig.greetingHeader.enabled}
                    onChange={(e) =>
                      setDraftConfig({
                        ...draftConfig,
                        greetingHeader: {
                          ...draftConfig.greetingHeader,
                          enabled: e.target.checked,
                        },
                      })
                    }
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-stone-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-stone-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#1E4D3B]"></div>
                </label>
              </div>

              {/* Language Selection */}
              <div className="mt-5">
                <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-2">
                  Greeting Language Mode
                </label>
                <div className="grid grid-cols-3 gap-3">
                  {[
                    { id: 'ta', label: 'தமிழ் (Tamil)', sub: 'பாரம்பரிய நடை' },
                    { id: 'tanglish', label: 'Tanglish', sub: 'Vanakkam & Modern' },
                    { id: 'en', label: 'English', sub: 'Classic Signature' },
                  ].map((lang) => (
                    <button
                      key={lang.id}
                      type="button"
                      onClick={() =>
                        setDraftConfig({
                          ...draftConfig,
                          greetingHeader: {
                            ...draftConfig.greetingHeader,
                            language: lang.id as 'ta' | 'tanglish' | 'en',
                          },
                        })
                      }
                      className={`text-left p-3 border transition ${
                        draftConfig.greetingHeader.language === lang.id
                          ? 'border-[#6B1D2F] bg-amber-50/50 dark:bg-stone-800 dark:border-amber-400 text-stone-900 dark:text-stone-100'
                          : 'border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300'
                      }`}
                    >
                      <div className="text-sm font-medium">{lang.label}</div>
                      <div className="text-[11px] text-stone-500 dark:text-stone-400">{lang.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Preset Gallery */}
              <div className="mt-6">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400">
                    Quick Cultural Presets
                  </label>
                  <span className="text-[11px] text-stone-400">Click to apply template</span>
                </div>
                <div className="space-y-2">
                  {GREETING_PRESETS.map((preset) => (
                    <div
                      key={preset.id}
                      onClick={() =>
                        setDraftConfig({
                          ...draftConfig,
                          greetingHeader: {
                            ...draftConfig.greetingHeader,
                            language: preset.language,
                            template: preset.template,
                          },
                        })
                      }
                      className="p-3 border border-stone-200 dark:border-stone-800 hover:border-[#6B1D2F] dark:hover:border-amber-400 cursor-pointer transition text-left bg-stone-50/40 dark:bg-stone-900/50"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                          {preset.label}
                        </span>
                        <span className="text-[10px] uppercase text-stone-400">{preset.language}</span>
                      </div>
                      <p className="text-xs text-stone-600 dark:text-stone-400 mt-1 font-sans">
                        "{preset.template}"
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Template Editor */}
              <div className="mt-6">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400">
                    Greeting Template Text
                  </label>
                  <span className="text-[11px] text-stone-400">
                    {draftConfig.greetingHeader.template.length} characters
                  </span>
                </div>
                <textarea
                  rows={3}
                  value={draftConfig.greetingHeader.template}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      greetingHeader: {
                        ...draftConfig.greetingHeader,
                        template: e.target.value,
                      },
                    })
                  }
                  className="w-full text-sm border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-3 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#6B1D2F]"
                  placeholder="Enter greeting template..."
                />

                {/* Insertion variable buttons */}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-stone-500 mr-1">Insert Variable:</span>
                  {[
                    { token: '{{name}}', label: 'Name' },
                    { token: '{{tier}}', label: 'Loyalty Tier' },
                    { token: '{{points}}', label: 'Points Balance' },
                    { token: '{{next_reward}}', label: 'Next Reward' },
                  ].map((v) => (
                    <button
                      key={v.token}
                      type="button"
                      onClick={() =>
                        setDraftConfig({
                          ...draftConfig,
                          greetingHeader: {
                            ...draftConfig.greetingHeader,
                            template: `${draftConfig.greetingHeader.template} ${v.token}`,
                          },
                        })
                      }
                      className="px-2 py-1 text-[11px] font-mono bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-700 transition border border-stone-300 dark:border-stone-700"
                    >
                      +{v.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: WhatsApp Live Message Preview */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-[#EFEAE2] dark:bg-stone-950 border border-stone-300 dark:border-stone-800 p-5">
              <div className="flex items-center justify-between pb-3 border-b border-stone-300 dark:border-stone-800 mb-3">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full bg-[#1E4D3B] text-white flex items-center justify-center font-bold text-xs">
                    P
                  </div>
                  <div>
                    <div className="text-xs font-bold text-stone-900 dark:text-stone-100">
                      Paanagam Heritage
                    </div>
                    <div className="text-[10px] text-stone-500">Official Cloud API · +91 78717 97171</div>
                  </div>
                </div>
                <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 font-mono">
                  LIVE PREVIEW
                </span>
              </div>

              {/* Chat Bubble */}
              <div className="bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 p-4 shadow-sm border-l-4 border-emerald-600 text-xs font-sans leading-relaxed whitespace-pre-line">
                {sampleLiveMessage}
                <div className="mt-3 text-right text-[10px] text-stone-400 font-mono">
                  {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ✓✓
                </div>
              </div>

              <div className="mt-4 p-3 bg-white/70 dark:bg-stone-900/60 border border-stone-200 dark:border-stone-800 text-[11px] text-stone-600 dark:text-stone-400">
                <div className="font-semibold text-stone-800 dark:text-stone-200 mb-1">
                  Simulation Patron:
                </div>
                <div>Name: {sampleCustomer.name}</div>
                <div>Tier: {sampleCustomer.tier} · Balance: {sampleCustomer.loyaltyPoints} Points</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PROMOTIONAL FOOTERS */}
      {activeTab === 'OFFERS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-6">
              <div className="flex items-center justify-between pb-4 border-b border-stone-100 dark:border-stone-800">
                <div>
                  <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                    Promotional Offer Footer
                  </h2>
                  <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                    Toggleable promo block automatically appended to the bottom of outbound recipes.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftConfig.promotionalFooter.enabled}
                    onChange={(e) =>
                      setDraftConfig({
                        ...draftConfig,
                        promotionalFooter: {
                          ...draftConfig.promotionalFooter,
                          enabled: e.target.checked,
                        },
                      })
                    }
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-stone-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-stone-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#1E4D3B]"></div>
                </label>
              </div>

              <div className="mt-5 space-y-4">
                {/* Offer Title */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                    Offer Title / Banner Text
                  </label>
                  <input
                    type="text"
                    value={draftConfig.promotionalFooter.title}
                    onChange={(e) =>
                      setDraftConfig({
                        ...draftConfig,
                        promotionalFooter: {
                          ...draftConfig.promotionalFooter,
                          title: e.target.value,
                        },
                      })
                    }
                    className="w-full text-sm border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2.5 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#6B1D2F]"
                    placeholder="e.g. உழவர் திருநாள் சிறப்பு சலுகை / Weekend Special"
                  />
                </div>

                {/* Promo Code & Discount % */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                      Promo Code (Auto-Uppercase)
                    </label>
                    <div className="relative">
                      <Tag className="w-4 h-4 absolute left-3 top-3 text-stone-400" />
                      <input
                        type="text"
                        value={draftConfig.promotionalFooter.promoCode}
                        onChange={(e) =>
                          setDraftConfig({
                            ...draftConfig,
                            promotionalFooter: {
                              ...draftConfig.promotionalFooter,
                              promoCode: e.target.value.toUpperCase().replace(/\s+/g, ''),
                            },
                          })
                        }
                        className="w-full pl-9 text-sm font-mono uppercase tracking-wider border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2.5 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#6B1D2F]"
                        placeholder="PAANAGAM15"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                      Discount Percentage (%)
                    </label>
                    <div className="relative">
                      <Percent className="w-4 h-4 absolute left-3 top-3 text-stone-400" />
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={draftConfig.promotionalFooter.discountPercent}
                        onChange={(e) =>
                          setDraftConfig({
                            ...draftConfig,
                            promotionalFooter: {
                              ...draftConfig.promotionalFooter,
                              discountPercent: Math.max(1, parseInt(e.target.value) || 0),
                            },
                          })
                        }
                        className="w-full pl-9 text-sm border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2.5 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#6B1D2F]"
                      />
                    </div>
                  </div>
                </div>

                {/* Expiry Date */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                    Offer Expiration Date
                  </label>
                  <div className="relative">
                    <Calendar className="w-4 h-4 absolute left-3 top-3 text-stone-400" />
                    <input
                      type="date"
                      value={draftConfig.promotionalFooter.expiryDate}
                      onChange={(e) =>
                        setDraftConfig({
                          ...draftConfig,
                          promotionalFooter: {
                            ...draftConfig.promotionalFooter,
                            expiryDate: e.target.value,
                          },
                        })
                      }
                      className="w-full pl-9 text-sm border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2.5 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#6B1D2F]"
                    />
                  </div>
                </div>

                {/* Terms and Conditions */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                    Terms & Conditions Note
                  </label>
                  <textarea
                    rows={2}
                    value={draftConfig.promotionalFooter.termsAndConditions || ''}
                    onChange={(e) =>
                      setDraftConfig({
                        ...draftConfig,
                        promotionalFooter: {
                          ...draftConfig.promotionalFooter,
                          termsAndConditions: e.target.value,
                        },
                      })
                    }
                    className="w-full text-sm border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2.5 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#6B1D2F]"
                    placeholder="e.g. குறைந்தபட்ச ஆர்டர் ₹150 · ஒரு வாடிக்கையாளருக்கு ஒருமுறை மட்டுமே (Min spend ₹150)"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Footer Live Preview */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-[#FAF6F0] dark:bg-stone-900 border border-stone-300 dark:border-stone-800 p-5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-3">
                Live Promotional Footer Output
              </h3>

              <div className="bg-white dark:bg-stone-950 p-4 border border-stone-200 dark:border-stone-800 font-mono text-xs whitespace-pre-line text-stone-800 dark:text-stone-200">
                {formatPromotionalFooter(draftConfig.promotionalFooter) || '(Promotional footer is disabled)'}
              </div>

              <div className="mt-4 text-xs text-stone-500 leading-relaxed">
                When enabled, this offer block will append cleanly at the end of outbound WhatsApp recipe dispatches, driving high conversion directly into POS sales.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LOYALTY RULES ENGINE */}
      {activeTab === 'RULES' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-6">
              <div className="flex items-center justify-between pb-4 border-b border-stone-100 dark:border-stone-800">
                <div>
                  <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                    Loyalty Points & Rewards Engine
                  </h2>
                  <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                    Define point accrual per store visit and billing spend, reward unlock thresholds, and tier progressions.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftConfig.loyaltyRule.enabled}
                    onChange={(e) =>
                      setDraftConfig({
                        ...draftConfig,
                        loyaltyRule: {
                          ...draftConfig.loyaltyRule,
                          enabled: e.target.checked,
                        },
                      })
                    }
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-stone-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-stone-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#1E4D3B]"></div>
                </label>
              </div>

              <div className="mt-5 space-y-5">
                {/* Points Accrual */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                      Points Per Store Visit
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={draftConfig.loyaltyRule.pointsPerVisit}
                      onChange={(e) =>
                        setDraftConfig({
                          ...draftConfig,
                          loyaltyRule: {
                            ...draftConfig.loyaltyRule,
                            pointsPerVisit: Math.max(0, parseInt(e.target.value) || 0),
                          },
                        })
                      }
                      className="w-full text-sm border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2.5 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#6B1D2F]"
                    />
                    <span className="text-[11px] text-stone-500 mt-1 block">
                      Credited automatically on POS bill settlement
                    </span>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                      Points Per ₹100 Spent
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={Math.round(draftConfig.loyaltyRule.pointsPerRupeeSpent * 100)}
                      onChange={(e) => {
                        const val = Math.max(0, parseFloat(e.target.value) || 0);
                        setDraftConfig({
                          ...draftConfig,
                          loyaltyRule: {
                            ...draftConfig.loyaltyRule,
                            pointsPerRupeeSpent: val / 100,
                          },
                        });
                      }}
                      className="w-full text-sm border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2.5 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#6B1D2F]"
                    />
                    <span className="text-[11px] text-stone-500 mt-1 block">
                      e.g., 5 points per ₹100 = 1 point per ₹20
                    </span>
                  </div>
                </div>

                {/* Reward Unlock Threshold & Reward Description */}
                <div className="p-4 bg-amber-50/60 dark:bg-stone-950 border border-amber-200 dark:border-stone-800 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#8C2D19] dark:text-amber-400 uppercase tracking-wider">
                    <Gift className="w-4 h-4" />
                    <span>Free Reward Milestone</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1">
                        Unlock Threshold (Pts)
                      </label>
                      <input
                        type="number"
                        min={10}
                        value={draftConfig.loyaltyRule.rewardThresholdPoints}
                        onChange={(e) =>
                          setDraftConfig({
                            ...draftConfig,
                            loyaltyRule: {
                              ...draftConfig.loyaltyRule,
                              rewardThresholdPoints: Math.max(1, parseInt(e.target.value) || 1),
                            },
                          })
                        }
                        className="w-full text-sm border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 p-2 text-stone-900 dark:text-stone-100"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1">
                        Complimentary Reward Item Description
                      </label>
                      <input
                        type="text"
                        value={draftConfig.loyaltyRule.rewardDescription}
                        onChange={(e) =>
                          setDraftConfig({
                            ...draftConfig,
                            loyaltyRule: {
                              ...draftConfig.loyaltyRule,
                              rewardDescription: e.target.value,
                            },
                          })
                        }
                        className="w-full text-sm border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 p-2 text-stone-900 dark:text-stone-100"
                        placeholder="e.g. Free Traditional Paanagam or Kumbakonam Filter Coffee"
                      />
                    </div>
                  </div>
                </div>

                {/* Tier Thresholds */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-2">
                    Customer Tier Thresholds (Points Required)
                  </label>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="p-3 border border-stone-200 dark:border-stone-800 bg-stone-50/50 dark:bg-stone-900/50">
                      <div className="text-xs font-semibold text-stone-700 dark:text-stone-300">SILVER</div>
                      <input
                        type="number"
                        value={draftConfig.loyaltyRule.silverMinPoints}
                        onChange={(e) =>
                          setDraftConfig({
                            ...draftConfig,
                            loyaltyRule: {
                              ...draftConfig.loyaltyRule,
                              silverMinPoints: parseInt(e.target.value) || 0,
                            },
                          })
                        }
                        className="w-full mt-1.5 text-xs border border-stone-300 dark:border-stone-700 p-1.5 bg-white dark:bg-stone-950"
                      />
                      <span className="text-[10px] text-stone-400 mt-1 block">Min points</span>
                    </div>

                    <div className="p-3 border border-amber-200 dark:border-amber-900/60 bg-amber-50/30 dark:bg-amber-950/20">
                      <div className="text-xs font-semibold text-amber-800 dark:text-amber-400">GOLD</div>
                      <input
                        type="number"
                        value={draftConfig.loyaltyRule.goldMinPoints}
                        onChange={(e) =>
                          setDraftConfig({
                            ...draftConfig,
                            loyaltyRule: {
                              ...draftConfig.loyaltyRule,
                              goldMinPoints: parseInt(e.target.value) || 0,
                            },
                          })
                        }
                        className="w-full mt-1.5 text-xs border border-stone-300 dark:border-stone-700 p-1.5 bg-white dark:bg-stone-950"
                      />
                      <span className="text-[10px] text-stone-400 mt-1 block">Min points</span>
                    </div>

                    <div className="p-3 border border-purple-200 dark:border-purple-900/60 bg-purple-50/30 dark:bg-purple-950/20">
                      <div className="text-xs font-semibold text-purple-800 dark:text-purple-400">VIP</div>
                      <input
                        type="number"
                        value={draftConfig.loyaltyRule.vipMinPoints}
                        onChange={(e) =>
                          setDraftConfig({
                            ...draftConfig,
                            loyaltyRule: {
                              ...draftConfig.loyaltyRule,
                              vipMinPoints: parseInt(e.target.value) || 0,
                            },
                          })
                        }
                        className="w-full mt-1.5 text-xs border border-stone-300 dark:border-stone-700 p-1.5 bg-white dark:bg-stone-950"
                      />
                      <span className="text-[10px] text-stone-400 mt-1 block">Min points</span>
                    </div>
                  </div>
                </div>

                {/* Automated Injection Toggles */}
                <div className="pt-2 border-t border-stone-100 dark:border-stone-800 space-y-3">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftConfig.loyaltyRule.injectInWhatsAppReceipt}
                      onChange={(e) =>
                        setDraftConfig({
                          ...draftConfig,
                          loyaltyRule: {
                            ...draftConfig.loyaltyRule,
                            injectInWhatsAppReceipt: e.target.checked,
                          },
                        })
                      }
                      className="w-4 h-4 text-[#6B1D2F] border-stone-300 rounded focus:ring-0"
                    />
                    <div>
                      <div className="text-xs font-medium text-stone-900 dark:text-stone-100">
                        Inject loyalty status into POS WhatsApp digital receipts
                      </div>
                      <div className="text-[11px] text-stone-500">
                        Shows customer points balance and points earned on their current bill.
                      </div>
                    </div>
                  </label>

                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftConfig.loyaltyRule.injectInRecipeMessages}
                      onChange={(e) =>
                        setDraftConfig({
                          ...draftConfig,
                          loyaltyRule: {
                            ...draftConfig.loyaltyRule,
                            injectInRecipeMessages: e.target.checked,
                          },
                        })
                      }
                      className="w-4 h-4 text-[#6B1D2F] border-stone-300 rounded focus:ring-0"
                    />
                    <div>
                      <div className="text-xs font-medium text-stone-900 dark:text-stone-100">
                        Inject loyalty balance into WhatsApp recipes & marketing drops
                      </div>
                      <div className="text-[11px] text-stone-500">
                        Reminds patrons of their reward progress right under culinary content.
                      </div>
                    </div>
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Rules Live Snippet Preview */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-[#FAF6F0] dark:bg-stone-900 border border-stone-300 dark:border-stone-800 p-5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-3">
                Live WhatsApp Loyalty Snippet
              </h3>

              <div className="space-y-4">
                <div>
                  <div className="text-[11px] font-semibold text-stone-700 dark:text-stone-300 mb-1">
                    Tamil Format:
                  </div>
                  <div className="bg-white dark:bg-stone-950 p-3 border border-stone-200 dark:border-stone-800 text-xs whitespace-pre-line font-mono text-stone-800 dark:text-stone-200">
                    {formatCustomerLoyaltyStatus(sampleCustomer, draftConfig.loyaltyRule, 'ta')}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold text-stone-700 dark:text-stone-300 mb-1">
                    Tanglish Format:
                  </div>
                  <div className="bg-white dark:bg-stone-950 p-3 border border-stone-200 dark:border-stone-800 text-xs whitespace-pre-line font-mono text-stone-800 dark:text-stone-200">
                    {formatCustomerLoyaltyStatus(sampleCustomer, draftConfig.loyaltyRule, 'tanglish')}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold text-stone-700 dark:text-stone-300 mb-1">
                    English Format:
                  </div>
                  <div className="bg-white dark:bg-stone-950 p-3 border border-stone-200 dark:border-stone-800 text-xs whitespace-pre-line font-mono text-stone-800 dark:text-stone-200">
                    {formatCustomerLoyaltyStatus(sampleCustomer, draftConfig.loyaltyRule, 'en')}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: CUSTOMER LOYALTY LEDGER */}
      {activeTab === 'LEDGER' && (
        <div className="space-y-6">
          {/* Key Metrics Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-4">
              <div className="text-xs text-stone-500 uppercase tracking-wider font-semibold">
                Enrolled Patrons
              </div>
              <div className="text-2xl font-serif font-bold text-stone-900 dark:text-stone-100 mt-1">
                {customers.length}
              </div>
              <div className="text-[11px] text-stone-400 mt-0.5">Active loyalty members</div>
            </div>

            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-4">
              <div className="text-xs text-stone-500 uppercase tracking-wider font-semibold">
                Points in Circulation
              </div>
              <div className="text-2xl font-serif font-bold text-[#6B1D2F] dark:text-amber-400 mt-1">
                {totalPointsInCirculation.toLocaleString()}
              </div>
              <div className="text-[11px] text-stone-400 mt-0.5">Accumulated rewards</div>
            </div>

            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-4">
              <div className="text-xs text-stone-500 uppercase tracking-wider font-semibold">
                Total Visits
              </div>
              <div className="text-2xl font-serif font-bold text-stone-900 dark:text-stone-100 mt-1">
                {totalVisitsCount}
              </div>
              <div className="text-[11px] text-stone-400 mt-0.5">Footfalls recorded</div>
            </div>

            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-4">
              <div className="text-xs text-stone-500 uppercase tracking-wider font-semibold">
                VIP & Gold Patrons
              </div>
              <div className="text-2xl font-serif font-bold text-purple-700 dark:text-purple-400 mt-1">
                {vipGoldCount}
              </div>
              <div className="text-[11px] text-stone-400 mt-0.5">High-frequency members</div>
            </div>
          </div>

          {/* Search, Filter & Register Customer Toolbar */}
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-1 items-center gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 absolute left-3 top-3 text-stone-400" />
                <input
                  type="text"
                  placeholder="Search patron by name or mobile number..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 text-xs border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#6B1D2F]"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-stone-400" />
                <select
                  value={tierFilter}
                  onChange={(e) => setTierFilter(e.target.value as 'ALL' | CustomerTier)}
                  className="text-xs border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950 py-2 px-3 text-stone-700 dark:text-stone-300 focus:outline-none"
                >
                  <option value="ALL">All Tiers ({customers.length})</option>
                  <option value="BRONZE">Bronze</option>
                  <option value="SILVER">Silver</option>
                  <option value="GOLD">Gold</option>
                  <option value="VIP">VIP</option>
                </select>
              </div>
            </div>

            <button
              onClick={() => {
                setRegisterError(null);
                setNewCustName('');
                setNewCustPhone('');
                setNewCustInitPoints(draftConfig.loyaltyRule.pointsPerVisit);
                setShowRegisterModal(true);
              }}
              className="flex items-center gap-2 bg-[#1E4D3B] hover:bg-[#16382b] text-white px-4 py-2 text-xs font-medium transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Enroll New Customer</span>
            </button>
          </div>

          {/* Loyalty Ledger Members Table */}
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-stone-50 dark:bg-stone-950 border-b border-stone-200 dark:border-stone-800 uppercase tracking-wider text-[11px] text-stone-500 font-semibold">
                <tr>
                  <th className="py-3 px-4">Patron Details</th>
                  <th className="py-3 px-4">Loyalty Tier</th>
                  <th className="py-3 px-4">Points Balance</th>
                  <th className="py-3 px-4">Visits & Spend</th>
                  <th className="py-3 px-4">WhatsApp Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-stone-400">
                      No customer loyalty records matched your criteria.
                    </td>
                  </tr>
                ) : (
                  filteredCustomers.map((cust) => {
                    const hasRewardUnlocked =
                      cust.loyaltyPoints >= draftConfig.loyaltyRule.rewardThresholdPoints;
                    return (
                      <tr key={cust.id} className="hover:bg-amber-50/20 dark:hover:bg-stone-800/40 transition">
                        <td className="py-3 px-4">
                          <div className="font-medium text-stone-900 dark:text-stone-100">
                            {cust.name}
                          </div>
                          <div className="text-[11px] text-stone-500 font-mono mt-0.5">
                            {cust.phone}
                          </div>
                        </td>

                        <td className="py-3 px-4">
                          <span
                            className={`inline-block px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase border ${
                              cust.tier === 'VIP'
                                ? 'bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800'
                                : cust.tier === 'GOLD'
                                ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                                : cust.tier === 'SILVER'
                                ? 'bg-slate-50 text-slate-700 border-slate-300 dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700'
                                : 'bg-stone-50 text-stone-600 border-stone-200 dark:bg-stone-900 dark:text-stone-400 dark:border-stone-800'
                            }`}
                          >
                            {cust.tier}
                          </span>
                        </td>

                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-serif font-bold text-sm text-[#6B1D2F] dark:text-amber-400">
                              {cust.loyaltyPoints} pts
                            </span>
                            {hasRewardUnlocked && (
                              <span className="text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 px-1.5 py-0.5">
                                REWARD READY
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-stone-400 mt-0.5">
                            {hasRewardUnlocked
                              ? 'Eligible for complimentary item'
                              : `${draftConfig.loyaltyRule.rewardThresholdPoints - cust.loyaltyPoints} pts to next reward`}
                          </div>
                        </td>

                        <td className="py-3 px-4">
                          <div className="text-stone-800 dark:text-stone-200">
                            {cust.visits} visits
                          </div>
                          <div className="text-[11px] text-stone-500">
                            ₹{(cust.totalSpentPaise / 100).toLocaleString('en-IN')} lifetime
                          </div>
                        </td>

                        <td className="py-3 px-4">
                          {cust.whatsappConsent ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                              <Check className="w-3.5 h-3.5" /> Consented
                            </span>
                          ) : (
                            <span className="text-[11px] text-stone-400">No consent</span>
                          )}
                          {cust.lastVisitAt && (
                            <div className="text-[10px] text-stone-400 mt-0.5">
                              Last: {new Date(cust.lastVisitAt).toLocaleDateString()}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => {
                                setPointsModalCustomer(cust);
                                setPointsDelta(10);
                                setPointsReason('MANUAL_ADJUST');
                                setPointsNote('');
                              }}
                              title="Add or Adjust Points"
                              className="px-2 py-1 text-[11px] border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 hover:bg-stone-100 text-stone-700 dark:text-stone-300"
                            >
                              +/- Points
                            </button>

                            {hasRewardUnlocked && (
                              <button
                                onClick={() => setRedeemModalCustomer(cust)}
                                title="Redeem Complimentary Reward"
                                className="px-2 py-1 text-[11px] bg-emerald-700 hover:bg-emerald-800 text-white font-medium"
                              >
                                Redeem
                              </button>
                            )}

                            <button
                              onClick={() => setHistoryModalCustomer(cust)}
                              title="View Ledger Audit History"
                              className="p-1 text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL 1: ADD / ADJUST LOYALTY POINTS */}
      {pointsModalCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-stone-100 dark:border-stone-800">
              <h3 className="text-base font-serif font-bold text-stone-900 dark:text-stone-100">
                Adjust Loyalty Points
              </h3>
              <button
                onClick={() => setPointsModalCustomer(null)}
                className="text-stone-400 hover:text-stone-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-stone-600 dark:text-stone-400">
              Patron: <strong className="text-stone-900 dark:text-stone-100">{pointsModalCustomer.name}</strong> ({pointsModalCustomer.phone})
              <br />
              Current Balance: <strong className="text-[#6B1D2F] dark:text-amber-400">{pointsModalCustomer.loyaltyPoints} Points</strong>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                Points Adjustment (+ or -)
              </label>
              <input
                type="number"
                value={pointsDelta}
                onChange={(e) => setPointsDelta(parseInt(e.target.value) || 0)}
                className="w-full text-sm border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2.5"
                placeholder="e.g. 20 (or -10 to deduct)"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                Activity Type
              </label>
              <select
                value={pointsReason}
                onChange={(e) => setPointsReason(e.target.value as LoyaltyLedgerActivity['type'])}
                className="w-full text-xs border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2"
              >
                <option value="MANUAL_ADJUST">Manual Store Adjustment</option>
                <option value="EARN_VISIT">Store Visit Credit</option>
                <option value="EARN_SPEND">Purchase Spend Accrual</option>
                <option value="REDEEM">Points Redemption</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                Note / Justification
              </label>
              <input
                type="text"
                value={pointsNote}
                onChange={(e) => setPointsNote(e.target.value)}
                placeholder="e.g. Festival goodwill greeting reward"
                className="w-full text-xs border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-stone-100 dark:border-stone-800">
              <button
                type="button"
                onClick={() => setPointsModalCustomer(null)}
                className="px-4 py-2 text-xs border border-stone-300 dark:border-stone-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  addCustomerLoyaltyPoints(
                    pointsModalCustomer.id,
                    pointsDelta,
                    pointsReason,
                    pointsNote
                  );
                  setPointsModalCustomer(null);
                }}
                className="px-4 py-2 text-xs bg-[#6B1D2F] text-white hover:bg-[#521523] font-medium"
              >
                Apply Adjustment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: REDEEM REWARD */}
      {redeemModalCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-stone-100 dark:border-stone-800">
              <h3 className="text-base font-serif font-bold text-stone-900 dark:text-stone-100">
                Redeem Customer Reward
              </h3>
              <button
                onClick={() => setRedeemModalCustomer(null)}
                className="text-stone-400 hover:text-stone-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs">
              <div className="font-semibold text-emerald-900 dark:text-emerald-200">
                Reward: {draftConfig.loyaltyRule.rewardDescription}
              </div>
              <div className="text-emerald-700 dark:text-emerald-400 mt-1">
                Required Points: {draftConfig.loyaltyRule.rewardThresholdPoints} pts · Patron Balance: {redeemModalCustomer.loyaltyPoints} pts
              </div>
            </div>

            <p className="text-xs text-stone-600 dark:text-stone-400">
              Confirming will deduct {draftConfig.loyaltyRule.rewardThresholdPoints} points from <strong>{redeemModalCustomer.name}</strong>'s balance and record the redemption in their audit ledger.
            </p>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-stone-100 dark:border-stone-800">
              <button
                type="button"
                onClick={() => setRedeemModalCustomer(null)}
                className="px-4 py-2 text-xs border border-stone-300 dark:border-stone-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  redeemLoyaltyReward(
                    redeemModalCustomer.id,
                    draftConfig.loyaltyRule.rewardThresholdPoints,
                    `Redeemed: ${draftConfig.loyaltyRule.rewardDescription}`
                  );
                  setRedeemModalCustomer(null);
                }}
                className="px-4 py-2 text-xs bg-emerald-700 text-white hover:bg-emerald-800 font-medium"
              >
                Confirm Reward Redemption
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: ACTIVITY HISTORY TIMELINE */}
      {historyModalCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-stone-100 dark:border-stone-800">
              <div>
                <h3 className="text-base font-serif font-bold text-stone-900 dark:text-stone-100">
                  Loyalty Ledger Activity
                </h3>
                <div className="text-xs text-stone-500">
                  {historyModalCustomer.name} · {historyModalCustomer.phone}
                </div>
              </div>
              <button
                onClick={() => setHistoryModalCustomer(null)}
                className="text-stone-400 hover:text-stone-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
              {(!historyModalCustomer.loyaltyHistory || historyModalCustomer.loyaltyHistory.length === 0) ? (
                <div className="text-xs text-stone-400 text-center py-6">
                  No historical ledger activity recorded yet.
                </div>
              ) : (
                historyModalCustomer.loyaltyHistory.map((act) => (
                  <div
                    key={act.id}
                    className="p-3 border border-stone-100 dark:border-stone-800 bg-stone-50/50 dark:bg-stone-950/50 flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-medium text-stone-800 dark:text-stone-200">
                        {act.note || act.type}
                      </div>
                      <div className="text-[10px] text-stone-400 mt-0.5">
                        {new Date(act.date).toLocaleString()} · Type: {act.type}
                      </div>
                    </div>
                    <div className="text-right">
                      <div
                        className={`font-mono font-bold ${
                          act.points >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {act.points >= 0 ? `+${act.points}` : act.points} pts
                      </div>
                      <div className="text-[10px] text-stone-400">
                        Bal: {act.balanceAfter} pts
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="flex justify-end pt-3 border-t border-stone-100 dark:border-stone-800">
              <button
                onClick={() => setHistoryModalCustomer(null)}
                className="px-4 py-2 text-xs border border-stone-300 dark:border-stone-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: ENROLL NEW CUSTOMER */}
      {showRegisterModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-stone-100 dark:border-stone-800">
              <h3 className="text-base font-serif font-bold text-stone-900 dark:text-stone-100">
                Enroll New Loyalty Patron
              </h3>
              <button
                onClick={() => setShowRegisterModal(false)}
                className="text-stone-400 hover:text-stone-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {registerError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                {registerError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                Full Name
              </label>
              <input
                type="text"
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                placeholder="e.g. செல்வி மீனாட்சி (Meenakshi S)"
                className="w-full text-xs border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2.5"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                Mobile Number (10 digits)
              </label>
              <input
                type="tel"
                value={newCustPhone}
                onChange={(e) => setNewCustPhone(e.target.value)}
                placeholder="9876543210"
                className="w-full text-xs font-mono border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2.5"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                Welcome Initial Points
              </label>
              <input
                type="number"
                min={0}
                value={newCustInitPoints}
                onChange={(e) => setNewCustInitPoints(parseInt(e.target.value) || 0)}
                className="w-full text-xs border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-2.5"
              />
            </div>

            <label className="flex items-center gap-2 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={newCustConsent}
                onChange={(e) => setNewCustConsent(e.target.checked)}
                className="w-4 h-4 text-[#1E4D3B] border-stone-300 rounded"
              />
              <span className="text-xs text-stone-700 dark:text-stone-300">
                WhatsApp Messaging Consent Confirmed
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-stone-100 dark:border-stone-800">
              <button
                type="button"
                onClick={() => setShowRegisterModal(false)}
                className="px-4 py-2 text-xs border border-stone-300 dark:border-stone-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = registerLoyaltyCustomer({
                    name: newCustName,
                    phone: newCustPhone,
                    whatsappConsent: newCustConsent,
                    initialPoints: newCustInitPoints,
                  });
                  if (!res.ok) {
                    setRegisterError(res.error || 'Registration failed');
                  } else {
                    setShowRegisterModal(false);
                  }
                }}
                className="px-4 py-2 text-xs bg-[#1E4D3B] text-white hover:bg-[#16382b] font-medium"
              >
                Complete Enrollment
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
