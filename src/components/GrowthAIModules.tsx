import React, { useState } from 'react';
import { ShoppingBag, Sparkles, Store } from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { formatINR } from '../utils/formatters';
import { WhatsAppGeminiChatbot } from './WhatsAppGeminiChatbot';
import { BrandLoyaltyConfigModule } from './BrandLoyaltyConfigModule';
import { getApiAuthHeaders } from '../lib/apiClient';

export const CustomerStorefrontModule: React.FC = () => {
  const { products, branches, completePosSale } = useBusinessOS();
  const [branchId, setBranchId] = useState(branches[0]?.id || 'branch_valayapatty');
  const [orderType, setOrderType] = useState<'QR_TABLE' | 'TAKEAWAY' | 'DELIVERY'>('QR_TABLE');
  const [tableNo, setTableNo] = useState('T-02');
  const [cart, setCart] = useState<{ productId: string; qty: number }[]>([]);
  const [orderConfirmed, setOrderConfirmed] = useState<string | null>(null);

  const addItem = (id: string) => {
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === id);
      if (idx >= 0) return prev.map((i, k) => (k === idx ? { ...i, qty: i.qty + 1 } : i));
      return [...prev, { productId: id, qty: 1 }];
    });
  };

  const cartTotalPaise = cart.reduce((sum, c) => {
    const p = products.find((x) => x.id === c.productId);
    return sum + (p ? p.pricePaise * c.qty : 0);
  }, 0);

  const handleCheckout = async () => {
    if (cart.length === 0) return;
    const lines = cart
      .map((c) => {
        const product = products.find((p) => p.id === c.productId);
        return product ? { product, qty: c.qty, selectedModifiers: [] } : null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const res = await completePosSale({
      lines,
      orderType,
      tableNumber: orderType === 'QR_TABLE' ? tableNo : undefined,
      splits: [{ method: 'ONLINE', amountPaise: cartTotalPaise }],
      txId: `web_${Date.now()}`,
    });
    if (res.ok && res.sale) {
      setOrderConfirmed(res.sale.billNumber);
      setCart([]);
    }
  };

  return (
    <div className="space-y-8">
      {/* Storefront Hero */}
      <div className="rounded-2xl overflow-hidden border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-6 p-6 sm:p-8 flex flex-col justify-center space-y-4">
          <p className="text-xs font-semibold text-[#6B1D2F] dark:text-[#EAB344]">
            பானகம் கஃபே · காபியும் கதையும்
          </p>
          <h1 className="text-3xl font-bold leading-tight">
            Authentic Tamil Beverages & Heritage Tiffin, Freshly Brewed
          </h1>
          <p className="text-sm text-[#6B5D57] dark:text-[#B6A9A2]">
            Order directly from your table QR or schedule takeaway across Valayapatty, Salem Fairlands, and Madurai.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <select
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-xs font-medium"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} — {b.city}
                </option>
              ))}
            </select>
            <select
              value={orderType}
              onChange={(e) => setOrderType(e.target.value as 'QR_TABLE' | 'TAKEAWAY' | 'DELIVERY')}
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-xs font-medium"
            >
              <option value="QR_TABLE">QR Table Order ({tableNo})</option>
              <option value="TAKEAWAY">Self Takeaway</option>
              <option value="DELIVERY">Local Delivery</option>
            </select>
          </div>
        </div>
        <div className="lg:col-span-6 min-h-[260px]">
          <img
            src="/src/assets/images/hero_paanagam_cafe_1795600410583.jpg"
            alt="Paanagam Cafe traditional counter"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
      </div>

      {orderConfirmed && (
        <div className="p-4 rounded-xl bg-[#1E4D3B] text-white text-sm flex items-center justify-between">
          <span>Order {orderConfirmed} confirmed and routed to Kitchen Display!</span>
          <button onClick={() => setOrderConfirmed(null)} className="underline text-xs">
            Close
          </button>
        </div>
      )}

      {/* Featured Menu Grid + Bag */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {products.map((p) => (
            <div
              key={p.id}
              className="rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-hidden flex flex-col justify-between"
            >
              {p.imageUrl && (
                <img
                  src={p.imageUrl}
                  alt={p.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-44 object-cover"
                />
              )}
              <div className="p-4 space-y-2 flex-1 flex flex-col justify-between">
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-[#6B5D57]">{p.category}</p>
                  <h3 className="font-semibold text-base mt-0.5">{p.name}</h3>
                  <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] mt-1">{p.description}</p>
                </div>
                <div className="flex items-center justify-between pt-3">
                  <span className="font-mono-tabular font-bold text-[#6B1D2F] dark:text-[#EAB344]">
                    {formatINR(p.pricePaise)}
                  </span>
                  <button
                    onClick={() => addItem(p.id)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold"
                  >
                    Add to Bag
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="lg:col-span-4 p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] h-fit space-y-4">
          <h3 className="font-bold flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#6B1D2F]" />
            Your Order Bag
          </h3>
          {cart.length === 0 ? (
            <p className="text-xs text-[#6B5D57]">Select items from the digital menu to order.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {cart.map((c) => {
                const prod = products.find((x) => x.id === c.productId);
                if (!prod) return null;
                return (
                  <div key={c.productId} className="flex justify-between">
                    <span>
                      {c.qty}× {prod.name}
                    </span>
                    <span className="font-mono-tabular">{formatINR(prod.pricePaise * c.qty)}</span>
                  </div>
                );
              })}
              <div className="border-t border-[#E6DDD0] dark:border-[#2E2422] pt-2 flex justify-between font-bold text-sm">
                <span>Total (Incl. GST)</span>
                <span className="font-mono-tabular">{formatINR(cartTotalPaise)}</span>
              </div>
              <button
                onClick={handleCheckout}
                className="w-full py-2.5 rounded-xl bg-[#1E4D3B] text-white text-xs font-semibold mt-2"
              >
                Place Order to Kitchen
              </button>
            </div>
          )}

          <div className="pt-4 border-t border-[#E6DDD0] dark:border-[#2E2422] text-xs text-[#6B5D57] space-y-1">
            <p className="font-semibold text-[#231917] dark:text-[#F7F1E8] flex items-center gap-1.5">
              <Store className="w-3.5 h-3.5" /> Branch Locator
            </p>
            <p>Valayapatty Flagship · Main Road, Namakkal 637020</p>
            <p>Privacy · Terms · Cancellation & Refund Policy</p>
          </div>
        </div>
      </div>
    </div>
  );
};

export const CustomersMarketingGAModule: React.FC<{
  mode: 'customers_loyalty' | 'marketing_intelligence' | 'google_analytics';
}> = ({ mode }) => {
  const {
    customers,
    customerFeedback,
    replyToFeedback,
    addOrSyncFeedback,
    receiveIncomingOnlineOrder,
    products,
    selectedBranchId,
    sessionUser,
  } = useBusinessOS();
  const [ga4MeasurementId, setGa4MeasurementId] = useState('G-PAANAGAM01');
  const [ga4PropertyId, setGa4PropertyId] = useState('482910331');
  const [loyaltyView, setLoyaltyView] = useState<'ENGINE' | 'ROSTER'>('ENGINE');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [inboundText, setInboundText] = useState('2 filter coffee parcel order');
  const [inboundPhone, setInboundPhone] = useState('+919842211001');
  const [inboundFeedback, setInboundFeedback] = useState<string | null>(null);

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
              className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-xs font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs text-[#6B5D57] mb-1">GA4 Property ID</label>
            <input
              value={ga4PropertyId}
              onChange={(e) => setGa4PropertyId(e.target.value)}
              className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-xs font-mono-tabular"
            />
          </div>
        </div>
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs space-y-2">
          <p className="font-semibold">Configured PII-Safe Events</p>
          <p className="font-mono-tabular text-[#6B5D57]">
            view_item_list · view_item · add_to_cart · begin_checkout · purchase · refund · qr_menu_scan · loyalty_redeem · branch_selected · whatsapp_click
          </p>
        </div>
      </div>
    );
  }

  const handleSimulateInbound = async () => {
    setInboundFeedback(null);
    try {
      const resp = await fetch('/api/intelligence/whatsapp-inbound', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'ADMIN',
        }),
        body: JSON.stringify({
          senderPhone: inboundPhone,
          fromPhone: inboundPhone,
          messageText: inboundText,
          customerName: 'WhatsApp Guest',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setInboundFeedback(data.error || 'Could not classify inbound WhatsApp payload.');
        return;
      }
      if (data.intent === 'FAST_ORDER' && products[0]) {
        const prod = products[0];
        receiveIncomingOnlineOrder({
          externalOrderId: `WA-${Date.now().toString().slice(-5)}`,
          sourceProjectId: 'paanagam-intelligence',
          channel: 'WHATSAPP',
          branchId: selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId,
          customerName: 'WhatsApp Guest',
          customerPhone: inboundPhone,
          orderType: 'TAKEAWAY',
          items: [
            {
              productId: prod.id,
              sku: prod.sku,
              name: prod.name,
              qty: 1,
              pricePaise: prod.pricePaise,
            },
          ],
          totalPaise: prod.pricePaise,
          notes: `Routed via Paanagam Intelligence (${inboundText})`,
        });
      }
      addOrSyncFeedback({
        sourceProjectId: 'paanagam-intelligence',
        channel: 'WHATSAPP',
        customerName: 'WhatsApp Guest',
        customerPhone: inboundPhone,
        rating: data.sentiment === 'NEGATIVE' ? 2 : 5,
        sentiment: data.sentiment || 'NEUTRAL',
        comment: `[${data.intent}] ${inboundText}`,
        status: 'NEW',
      });
      setInboundFeedback(
        `Intent: ${data.intent} (${data.sentiment}) · Suggested reply: ${data.suggestedReply}`
      );
    } catch {
      setInboundFeedback('Network error contacting Paanagam Intelligence gateway.');
    }
  };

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

      {/* Inbound Intent Classifier via Paanagam Intelligence Gateway */}
      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
        <h2 className="text-sm font-bold">Paanagam Intelligence Inbound WhatsApp Intent Router</h2>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
          <input
            value={inboundPhone}
            onChange={(e) => setInboundPhone(e.target.value)}
            placeholder="+91..."
            className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
          />
          <input
            value={inboundText}
            onChange={(e) => setInboundText(e.target.value)}
            placeholder="Customer WhatsApp message (EN / தமிழ் / Tanglish)..."
            className="sm:col-span-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
          />
          <button
            type="button"
            onClick={handleSimulateInbound}
            className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white font-semibold"
          >
            Route via Intelligence
          </button>
        </div>
        {inboundFeedback && (
          <p className="text-xs p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
            {inboundFeedback}
          </p>
        )}
      </div>

      {/* Customer Feedback & Review Sentiment Inbox */}
      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold">Customer Reviews & Sentiment Inbox ({customerFeedback.length})</h2>
        </div>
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
