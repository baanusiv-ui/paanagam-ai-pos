import React from 'react';
import { ArrowRight, LayoutDashboard } from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { canViewFinancialSecrets } from '../utils/rbac';
import { getQuickModules, isNavigableModule, istDateKey, visibleSales } from '../utils/navigation';
import { labelModule } from '../i18n/translations';
import { formatINR } from '../utils/formatters';

export const DashboardOverview: React.FC = () => {
  const { sessionUser, selectedBranchId, sales, language, setActiveModule } = useBusinessOS();
  if (!sessionUser) return null;
  const { role, branchId, uid } = sessionUser;
  const today = istDateKey(new Date().toISOString());
  const recorded = visibleSales(sales, role, branchId, selectedBranchId, uid)
    .filter(s => istDateKey(s.createdAt) === today && s.paymentStatus !== 'REFUNDED' && s.kdsStatus !== 'CANCELLED');
  const total = recorded.reduce((sum, s) => sum + s.totalPaise, 0);
  const shortcuts = [...new Set(['pos_billing', 'procurement', 'inventory', 'menu_engineering', 'recipes_production', 'daily_expenses', 'finance_accounting', 'reports', ...getQuickModules(role)] as const)]
    .filter(id => id !== 'executive_dashboard' && isNavigableModule(role, id));
  return <div className="space-y-5">
    <div className="rounded-2xl bg-[#35271E] text-white p-5 sm:p-7">
      <div className="flex items-center gap-2 text-xs font-semibold text-[#F4C15E] mb-3"><LayoutDashboard aria-hidden="true" className="w-4 h-4" /> Paanagam Café · POS</div>
      <h1 className="text-2xl sm:text-3xl font-bold">{language === 'ta' ? 'நிர்வாக முகப்பு' : 'Your café workspace'}</h1>
      <p className="text-sm text-[#F8F5EF] mt-2">{today} · IST · {language === 'ta' ? 'பதிவான விற்பனை' : 'Recorded sales'}</p>
    </div>
    {canViewFinancialSecrets(role) && <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {[
        [language === 'ta' ? 'இன்றைய விற்பனை' : 'Today’s recorded sales (incl. GST)', formatINR(total)],
        [language === 'ta' ? 'ரசீதுகள்' : 'Bills', String(recorded.length)],
        [language === 'ta' ? 'சராசரி ரசீது' : 'Average bill', formatINR(recorded.length ? Math.round(total / recorded.length) : 0)]
      ].map(([label,value]) => <div key={label} className="rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-4"><p className="text-xs opacity-70">{label}</p><p className="text-2xl font-bold tabular-nums mt-2">{value}</p></div>)}
    </div>}
    <h2 className="font-semibold">{language === 'ta' ? 'விரைவு செயல்கள்' : 'Quick actions'}</h2>
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">{shortcuts.map(id => <button key={id} type="button" onClick={() => setActiveModule(id)} className="rounded-xl min-h-[64px] bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-4 text-left text-sm font-semibold flex items-center justify-between gap-3 hover:border-[#6B1D2F] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D99B26]"><span>{labelModule(id, language)}</span><ArrowRight aria-hidden="true" className="w-4 h-4 shrink-0" /></button>)}</div>
    <p className="text-xs opacity-70">{language === 'ta' ? 'விரிவான கணக்குகளுக்கு அறிக்கைகளைப் பார்க்கவும்.' : 'Open authorized finance and reports pages for detailed accounting. This summary is not a ledger or a projection.'}</p>
  </div>;
};
