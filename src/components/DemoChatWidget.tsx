import React, { useRef, useState, useEffect } from 'react';
import {
  Bot,
  ChevronDown,
  CornerDownRight,
  MessageSquare,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { PAANAGAM_DEMO_DATASET } from '../data/demoChatDataSource';

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  suggestions?: string[];
  timestamp: string;
}

export const DemoChatWidget: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'msg_init',
      sender: 'assistant',
      text: 'Vanakkam! I am your Paanagam Demo AI Assistant. I have loaded 30 days of sample data (sales, costs, stock, and 30 customer reviews across Google & Facebook). Ask me anything about our cafe performance in Tamil or English!',
      suggestions: [
        'What was our total revenue over the last 30 days?',
        'கடந்த 30 நாட்களில் நமது மொத்த விற்பனை என்ன?',
        'Show top customer feedback highlights',
        'Which stock items are running low?',
      ],
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [inputVal, setInputVal] = useState('');
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [isOpen, messages]);

  const handleSend = async (textToSend?: string) => {
    const query = (textToSend || inputVal).trim();
    if (!query || loading) return;

    const userMsg: ChatMessage = {
      id: `usr_${Date.now()}`,
      sender: 'user',
      text: query,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!textToSend) setInputVal('');
    setLoading(true);

    try {
      const resp = await fetch('/api/demo-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: query,
          datasetSummary: PAANAGAM_DEMO_DATASET.summaryMetrics,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Server error during demo chat query.');
      }

      const botMsg: ChatMessage = {
        id: `ast_${Date.now()}`,
        sender: 'assistant',
        text: data.reply || 'Here is the requested sample data insight.',
        suggestions: Array.isArray(data.suggestions) ? data.suggestions : ['Show summary metrics', 'Review Google feedback', 'Check stock levels'],
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch {
      // Fallback local response if server offline or GEMINI_API_KEY missing
      let fallbackReply = 'Based on our sample 30-day dataset: Total revenue is ₹7,84,500 across 3,120 orders with an average daily sales of ₹26,150 and net profit of ₹2,74,500. (தமிழ்: கடந்த 30 நாட்களில் மொத்த வருவாய் ₹7,84,500).';
      let fallbackSuggestions = ['Show sales breakdown', 'Check customer reviews', 'View low stock items'];

      const qLow = query.toLowerCase();
      if (qLow.includes('review') || qLow.includes('feedback') || qLow.includes('விமர்சனம்')) {
        fallbackReply = 'We have 15 Google reviews (avg 4.6/5) and 15 Facebook reviews (avg 4.5/5). Customers praise our traditional filter coffee, karupatti sweets, and clean ambiance. (தமிழ்: 15 கூகுள் & 15 பேஸ்புக் மதிப்புரைகள் கிடைக்கின்றன).';
        fallbackSuggestions = ['Show sales summary', 'Check stock inventory'];
      } else if (qLow.includes('stock') || qLow.includes('ingredient') || qLow.includes('பொருள்')) {
        fallbackReply = 'Current sample stock includes Palm Jaggery (85 kg), Coffee Beans (42 kg), Country Milk (120 l), and Ragi Flour (65 kg). All are well above reorder levels.';
        fallbackSuggestions = ['What is our total revenue?', 'Show customer reviews'];
      }

      const fallbackMsg: ChatMessage = {
        id: `ast_fb_${Date.now()}`,
        sender: 'assistant',
        text: fallbackReply,
        suggestions: fallbackSuggestions,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, fallbackMsg]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Floating Chat Button at Bottom-Right */}
      <div className="fixed bottom-6 right-6 z-50">
        <button
          type="button"
          onClick={() => setIsOpen((s) => !s)}
          className="px-4 py-3.5 rounded-xl bg-[#6B1D2F] text-white shadow-xl hover:bg-[#521523] transition flex items-center gap-2.5 font-semibold text-xs tracking-wide"
          aria-label="Toggle Demo AI Assistant"
        >
          <Bot className="w-5 h-5 text-[#EAB344]" />
          <span>Paanagam AI Demo</span>
          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-[10px] font-mono font-bold text-amber-300">
            DEMO DATA
          </span>
        </button>
      </div>

      {/* Chat Window Panel */}
      {isOpen && (
        <div className="fixed bottom-24 right-6 z-50 w-full max-w-md sm:w-[420px] h-[560px] rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] shadow-2xl flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200">
          {/* Header */}
          <div className="p-4 bg-[#FAF6F0] dark:bg-[#261E1D] border-b border-[#E6DDD0] dark:border-[#2E2422] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Bot className="w-5 h-5 text-[#6B1D2F] dark:text-[#EAB344]" />
              <div>
                <h3 className="text-sm font-bold">Paanagam AI Assistant</h3>
                <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">
                  Valayapatty Sample Dataset (30 Days)
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-[10px] font-mono font-bold text-amber-700 dark:text-amber-300">
                DEMO DATA
              </span>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-[#6B5D57]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Message List */}
          <div className="flex-1 p-4 overflow-y-auto space-y-3.5 text-xs">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.sender === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] p-3.5 rounded-xl leading-relaxed ${
                    m.sender === 'user'
                      ? 'bg-[#6B1D2F] text-white rounded-br-xs'
                      : 'bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] text-[#231917] dark:text-[#F7F1E8] rounded-bl-xs'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{m.text}</p>
                </div>
                <span className="text-[10px] text-[#6B5D57] dark:text-[#B6A9A2] font-mono-tabular mt-1 px-1">
                  {m.timestamp}
                </span>

                {/* Suggestions */}
                {Array.isArray(m.suggestions) && m.suggestions.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5 max-w-[90%]">
                    {m.suggestions.map((sug, sIdx) => (
                      <button
                        key={sIdx}
                        type="button"
                        onClick={() => handleSend(sug)}
                        className="px-2.5 py-1 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] text-[11px] font-medium text-[#6B1D2F] dark:text-[#EAB344] hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D] transition text-left flex items-center gap-1"
                      >
                        <CornerDownRight className="w-3 h-3 shrink-0 opacity-70" />
                        <span>{sug}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {loading && (
              <div className="flex items-center gap-2 text-xs text-[#6B5D57] dark:text-[#B6A9A2] italic p-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                Analyzing 30-day demo sample data (Bilingual EN/TA)...
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Input Footer */}
          <div className="p-3 bg-[#FAF6F0] dark:bg-[#261E1D] border-t border-[#E6DDD0] dark:border-[#2E2422] flex items-center gap-2">
            <input
              type="text"
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              placeholder="Ask in English or Tamil (எ.கா. வருவாய் என்ன?)..."
              className="flex-1 rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3.5 py-2.5 text-xs font-mono-tabular focus:outline-none"
            />
            <button
              type="button"
              onClick={() => handleSend()}
              disabled={loading || !inputVal.trim()}
              className="p-2.5 rounded-xl bg-[#6B1D2F] text-white hover:bg-[#521523] transition disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
};
