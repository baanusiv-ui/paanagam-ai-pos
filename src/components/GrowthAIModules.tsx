import React, { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { formatINR } from '../utils/formatters';
import { WhatsAppGeminiChatbot } from './WhatsAppGeminiChatbot';
import { BrandLoyaltyConfigModule } from './BrandLoyaltyConfigModule';

export const CustomersMarketingGAModule: React.FC<{
  mode: 'customers_loyalty' | 'marketing_intelligence' | 'google_analytics';
}> = ({ mode }) => {
  const {
    customers,
    customerFeedback,
    replyToFeedback,
  } = useBusinessOS();
  const [ga4MeasurementId, setGa4MeasurementId] = useState(()=>localStorage.getItem('pos.ga.measurement') || '');
  const [tagId,setTagId]=useState(()=>localStorage.getItem('pos.ga.tag') || '');
  const [ga4PropertyId, setGa4PropertyId] = useState(()=>localStorage.getItem('pos.ga.property') || '');
  const [loyaltyView, setLoyaltyView] = useState<'ENGINE' | 'ROSTER'>('ENGINE');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  if (mode === 'customers_loyalty') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">Customers, CRM & Loyalty Consent</h1>
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              Multilingual greetings, promo footers, loyalty rules engine & customer ledger
            </p>
          </div>
          <div className="flex gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
            <button
              onClick={() => setLoyaltyView('ENGINE')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                loyaltyView === 'ENGINE'
                  ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                  : 'text-[#6B5D57] dark:text-[#B6A9A2]'
              }`}
            >
              Brand & Loyalty Engine
            </button>
            <button
              onClick={() => setLoyaltyView('ROSTER')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                loyaltyView === 'ROSTER'
                  ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                  : 'text-[#6B5D57] dark:text-[#B6A9A2]'
              }`}
            >
              CRM Roster ({customers.length})
            </button>
          </div>
        </div>

        {loyaltyView === 'ENGINE' ? (
          <BrandLoyaltyConfigModule />
        ) : (
          <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57]">
                <th className="py-2">Customer</th>
                <th className="py-2">Tier</th>
                <th className="py-2 text-right">Points</th>
                <th className="py-2 text-right">Lifetime Value</th>
                <th className="py-2">WhatsApp Consent</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
              {customers.map((c) => (
                <tr key={c.id}>
                  <td className="py-2.5 text-xs">
                    <div className="font-semibold">{c.name}</div>
                    <div className="font-mono-tabular text-[#6B5D57]">{c.phone}</div>
                  </td>
                  <td className="py-2.5 text-xs font-semibold">{c.tier}</td>
                  <td className="py-2.5 text-right font-mono-tabular text-xs">{c.loyaltyPoints}</td>
                  <td className="py-2.5 text-right font-mono-tabular text-xs font-semibold">
                    {formatINR(c.totalSpentPaise)}
                  </td>
                  <td className="py-2.5 text-xs">
                    {c.optedOut
                      ? 'Opted Out (Blocked)'
                      : c.whatsappConsent
                      ? 'Consent Verified'
                      : 'No Consent'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </div>
    );
  }

  if (mode === 'google_analytics') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold">Google Analytics 4 & Attribution</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            PII-safe ecommerce telemetry (names, phones & emails strictly excluded from GA4 events)
          </p>
        </div>
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-[#6B5D57] mb-1">GA4 Measurement ID</label>
            <input
              value={ga4MeasurementId}
              onChange={(e) => setGa4MeasurementId(e.target.value)}
              placeholder="G-XXXXXXXXXX"
              className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-xs font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs text-[#6B5D57] mb-1">GA4 Property ID</label>
            <input
              value={ga4PropertyId}
              onChange={(e) => setGa4PropertyId(e.target.value)}
              placeholder="Numeric GA4 Property ID (optional)"
              className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-xs font-mono-tabular"
            />
          </div>
        </div>
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs space-y-2">
          <label>Google Tag Manager <input className="border p-2" value={tagId} placeholder="GTM-XXXX" onChange={e=>setTagId(e.target.value)}/></label>
          <p className="font-semibold"><button className="border p-2 rounded" onClick={()=>{
            if(!/^G-[A-Z0-9]+$/.test(ga4MeasurementId)||!/^\d*$/.test(ga4PropertyId)||(tagId && !/^GTM-[A-Z0-9]+$/.test(tagId)))return alert('Check the measurement and property IDs.');
            localStorage.setItem('pos.ga.measurement',ga4MeasurementId);
            localStorage.setItem('pos.ga.tag',tagId);
            localStorage.setItem('pos.ga.property',ga4PropertyId);
            alert('Saved on this register.');
          }}>Save IDs locally</button> · Event plan only. No events sent.</p>
          <p className="font-mono-tabular text-[#6B5D57]">
            view_item_list · view_item · add_to_cart · begin_checkout · purchase · refund · qr_menu_scan · loyalty_redeem · branch_selected · whatsapp_click
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Paanagam Intelligence — Official Meta WhatsApp, Reviews & Campaigns</h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Unified LocalBoost, Google Business Profile & Meta WhatsApp Cloud API routing (Standalone CRM excluded)
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57]">WhatsApp Gateway Route</p>
          <p className="text-sm font-bold mt-1 text-[#1E4D3B] dark:text-[#6EE7B7]">
            Paanagam Intelligence Cloud API
          </p>
          <p className="text-xs text-[#6B5D57] mt-1">
            Official Meta Cloud API · Tamil, Tanglish & English intent classification.
          </p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57]">Local Keyword Focus</p>
          <p className="text-sm font-semibold mt-1">Filter Coffee Namakkal · Paanagam Valayapatty</p>
          <p className="text-xs text-[#6B5D57] mt-1">GEO & Schema.org structured menu metadata active.</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57]">Marketing Consent Pool</p>
          <p className="text-lg font-bold font-mono-tabular mt-1">
            {customers.filter((c) => c.whatsappConsent && !c.optedOut).length} Verified Contacts
          </p>
        </div>
      </div>

      {/* Customer Feedback & Review Sentiment Inbox */}
      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold">Customer Reviews & Sentiment Inbox ({customerFeedback.length})</h2>
        </div>
        {customerFeedback.length === 0 ? (
          <p className="text-xs text-[#6B5D57]">No customer reviews or inbound feedback recorded yet.</p>
        ) : (
          <div className="space-y-2.5 text-xs">
            {customerFeedback.map((fb) => (
            <div
              key={fb.id}
              className="p-3.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold">
                  {fb.customerName} · <span className="font-mono">{fb.channel}</span> · Rating {fb.rating}/5
                </div>
                <span className="font-mono text-[11px]">
                  {fb.sentiment} · {fb.status}
                </span>
              </div>
              <p>{fb.comment}</p>
              {fb.replyText ? (
                <p className="text-[#1E4D3B] dark:text-[#6EE7B7] font-medium">
                  Reply sent: {fb.replyText}
                </p>
              ) : (
                <div className="flex gap-2">
                  <input
                    value={replyDrafts[fb.id] || ''}
                    onChange={(e) =>
                      setReplyDrafts((prev) => ({ ...prev, [fb.id]: e.target.value }))
                    }
                    placeholder="Write response to customer..."
                    className="flex-1 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const txt = (replyDrafts[fb.id] || '').trim() || 'Thank you for visiting Paanagam Cafe!';
                      replyToFeedback(fb.id, txt);
                    }}
                    className="px-3 py-1.5 rounded bg-[#1E4D3B] text-white font-semibold"
                  >
                    Mark Responded
                  </button>
                </div>
              )}
            </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const AIAdvisorModule: React.FC = () => {
  const { language, sessionUser, setActiveModule } = useBusinessOS();

  return (
    <div className="space-y-5 max-w-5xl">
      <div>
        <h1 className="text-xl font-bold flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-[#6B1D2F]" />
          Paanagam AI Business Advisor & WhatsApp Chatbot ({language === 'ta' ? 'தமிழ் / EN' : 'English / தமிழ்'})
        </h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Server-side Gemini 4 multi-turn chat · Role-isolated context ({sessionUser?.role}) · Direct WhatsApp dispatch
        </p>
      </div>

      <WhatsAppGeminiChatbot
        defaultPreset="OPERATIONS_ANALYST"
        onOpenWhatsAppSettings={() => setActiveModule('integration_control')}
      />
    </div>
  );
};
