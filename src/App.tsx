import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  BarChart3,
  Bot,
  Boxes,
  Briefcase,
  Building2,
  Calculator,
  Camera,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Coins,
  Cpu,
  CreditCard,
  FileSpreadsheet,
  Globe,
  HardDrive,
  Landmark,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  PackageCheck,
  Pin,
  PlugZap,
  ReceiptIndianRupee,
  RefreshCw,
  Scale,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Store,
  Sun,
  Truck,
  Users,
  Wallet,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { DashboardOverview } from './components/DashboardOverview';
import { getQuickModules, isNavigableModule, rehearsalNavigable, rehearsalQuickModules, NAVIGABLE_MODULES, visibleSales, branchRecords, canReviewIncomingOrders } from './utils/navigation';
import {
  FinanceAccountingModule,
  InvestmentAssetsModule,
  BankReconciliationModule,
} from './components/FinanceModules';
import {
  BackupSelfHealingAdminModule,
  ComplianceBranchesFranchiseModule,
  IntegrationControlModule,
  ReportsModule,
} from './components/GovernanceSystemModules';
import {
  AIAdvisorModule,
  CustomersMarketingGAModule,
} from './components/GrowthAIModules';
import {
  DailyExpensesModule,
  SalesRecordsModule,
  PettyCashModule,
  ShiftCashModule,
} from './components/OperationsModules';
import { LiveProcurementWorkspace } from './components/LiveProcurementWorkspace';
import { LiveStockAuditWorkspace } from './components/LiveStockAuditWorkspace';
import { SharedProductionRehearsal } from './components/SharedProductionRehearsal';
import { SharedSalesReviewRehearsal } from './components/SharedSalesReviewRehearsal';
import { SharedFinancialRehearsal } from './components/SharedFinancialRehearsal';
import { SharedCheckoutRehearsal } from './components/SharedCheckoutRehearsal';
import { PosBillingModule } from './components/PosBillingModule';
import { OfflineOutboxBanner, PWAInstallButton } from './components/PWAInstallBanner';
import {
  InventoryModule,
  MenuEngineeringModule,
  ProcurementSuppliersModule,
  RecipesProductionModule,
} from './components/SupplyMenuModules';
import {
  EmployeesAttendanceModule,
} from './components/WorkforceFacilitiesModules';
import { labelModule, NAV_GROUPS, UI_COPY } from './i18n/translations';
import { useBusinessOS } from './store/BusinessOSContext';
import { ModuleId, UserRole } from './types/domain';
import { canAccessModule } from './utils/rbac';
import { usesExpressCashier } from './plugins/express-cashier';
import { LegacyRegister } from './plugins/express-cashier/LegacyRegister';

const MODULE_ICONS: Record<ModuleId, React.ComponentType<{ className?: string }>> = {
  executive_dashboard: LayoutDashboard,
  pos_billing: CreditCard,
  orders_kitchen: ReceiptIndianRupee,
  shift_cash: Coins,
  petty_cash: Wallet,
  daily_expenses: ReceiptIndianRupee,
  inventory: Boxes,
  procurement: PackageCheck,
  suppliers: Truck,
  recipes_production: ClipboardCheck,
  production: PackageCheck,
  menu_engineering: BarChart3,
  finance_accounting: Calculator,
  investment_assets: Briefcase,
  bank_reconciliation: Landmark,
  customers_loyalty: Award,
  marketing_intelligence: Megaphone,
  google_analytics: Activity,
  ai_advisor: Bot,
  employees_attendance: Users,
  cctv_vision: Camera,
  workforce_intelligence: Sparkles,
  energy_management: Zap,
  equipment_maintenance: Wrench,
  housekeeping: RefreshCw,
  compliance_licences: Scale,
  branch_management: Building2,
  franchise_management: Store,
  reports: FileSpreadsheet,
  integration_control: PlugZap,
  backup_recovery: HardDrive,
  self_healing: ShieldAlert,
  system_admin: Settings,
};

const sharedRehearsal=import.meta.env.VITE_POS_SHARED_REHEARSAL==='true';
const navigationAllowed=sharedRehearsal?rehearsalNavigable:isNavigableModule;
const quickForRole=sharedRehearsal?rehearsalQuickModules:getQuickModules;

function renderActiveModule(activeModule: ModuleId, role?: UserRole, salesFocus?: { billId?: string; online?: boolean; revision: number }): React.ReactNode {
  if (role && !canAccessModule(role, activeModule)) {
    return (
      <div className="p-8 text-center bg-white dark:bg-[#1D1716] rounded-2xl border border-red-200 dark:border-red-900 shadow-sm space-y-2">
        <ShieldAlert className="w-12 h-12 text-red-500 mx-auto" />
        <h3 className="text-lg font-bold text-red-700 dark:text-red-400">Access Restricted</h3>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Your role ({role.replace('_', ' ')}) does not have permission to view this module.
        </p>
      </div>
    );
  }
  // Rehearsal builds must not silently switch to the browser-local transaction writers.
  if(import.meta.env.VITE_POS_SHARED_REHEARSAL==='true'){
    if(!import.meta.env.DEV)return <p>Shared checkout rehearsal is unavailable in production builds.</p>;
    if(!role||!rehearsalNavigable(role,activeModule))return <p>Choose an authorized shared rehearsal module.</p>;
    if(activeModule==='pos_billing')return <SharedCheckoutRehearsal/>;
    if(activeModule==='orders_kitchen')return <SharedSalesReviewRehearsal/>;
    if(activeModule==='procurement'||activeModule==='suppliers')return <LiveProcurementWorkspace mode={activeModule} rehearsal/>;
    if(activeModule==='inventory')return <LiveStockAuditWorkspace rehearsal/>;
    if(activeModule==='production')return <SharedProductionRehearsal/>;
    if(activeModule==='reports')return <SharedFinancialRehearsal mode="report"/>;
    if(activeModule==='shift_cash')return <SharedFinancialRehearsal mode="shift"/>;
    return <p>Legacy module disabled in shared transaction rehearsal. Select Billing, Purchases, Suppliers, Inventory or Production according to your role.</p>;
  }
  switch (activeModule) {
    case 'executive_dashboard':
      return <DashboardOverview />;
    case 'pos_billing':
      return <PosBillingModule />;
    case 'orders_kitchen':
      return <SalesRecordsModule key={salesFocus?.revision ?? 0} initialBillId={salesFocus?.billId} openOnline={salesFocus?.online} />;
    case 'shift_cash':
      return <ShiftCashModule />;
    case 'petty_cash':
      return <PettyCashModule />;
    case 'daily_expenses':
      return <DailyExpensesModule />;
    case 'inventory':
      return <InventoryModule />;
    case 'procurement':
      return <ProcurementSuppliersModule mode="procurement" />;
    case 'suppliers':
      return <ProcurementSuppliersModule mode="suppliers" />;
    case 'recipes_production':
      return <RecipesProductionModule key="recipes" workspace="recipes" />;
    case 'production':
      return <RecipesProductionModule key="production" workspace="production" />;
    case 'menu_engineering':
      return <MenuEngineeringModule />;
    case 'finance_accounting':
      return <FinanceAccountingModule />;
    case 'investment_assets':
      return <InvestmentAssetsModule />;
    case 'bank_reconciliation':
      return <BankReconciliationModule />;
    case 'customers_loyalty':
      return <CustomersMarketingGAModule mode="customers_loyalty" />;
    case 'marketing_intelligence':
      return <CustomersMarketingGAModule mode="marketing_intelligence" />;
    case 'google_analytics':
      return <CustomersMarketingGAModule mode="google_analytics" />;
    case 'ai_advisor':
      return <AIAdvisorModule />;
    case 'employees_attendance':
      return <EmployeesAttendanceModule />;
    case 'branch_management':
      return <ComplianceBranchesFranchiseModule mode="branch_management" />;
    case 'franchise_management':
      return <ComplianceBranchesFranchiseModule mode="franchise_management" />;
    case 'reports':
      return <ReportsModule />;
    case 'integration_control':
      return <IntegrationControlModule />;
    case 'backup_recovery':
      return <BackupSelfHealingAdminModule mode="backup_recovery" />;
    case 'self_healing':
      return <BackupSelfHealingAdminModule mode="self_healing" />;
    case 'system_admin':
      return <BackupSelfHealingAdminModule mode="system_admin" />;
    default:
      return <div role="status" className="p-6">This workspace is not available in the current navigation.</div>;
  }
}

export default function App() {
  const {
    language,
    setLanguage,
    darkMode,
    toggleDarkMode,
    isOnline,
    sessionUser,
    activeModule,
    setActiveModule,
    selectedBranchId,
    setSelectedBranchId,
    branches,
    products,
    sales,
    customers,
    recipes,
    onlineOrderRequests,
    logout,
  } = useBusinessOS();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [salesFocus, setSalesFocus] = useState<{ billId?: string; online?: boolean; revision: number }>({ revision: 0 });
  const [expandedGroupId, setExpandedGroupId] = useState<string>('dashboard');
  const [pinnedModules, setPinnedModules] = useState<ModuleId[]>(() => {
    try {
      const saved = localStorage.getItem('paanagam_pinned_modules');
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed)) return [...new Set(parsed.filter((id): id is ModuleId => typeof id === 'string' && NAVIGABLE_MODULES.has(id as ModuleId) && id !== 'orders_kitchen'))].slice(0, 6);
      }
    } catch {
      // ignore
    }
    return ['executive_dashboard', 'pos_billing', 'inventory', 'recipes_production'];
  });

  // Auto-collapse inactive groups when switching activeModule
  useEffect(() => {
    const ownerGroup = NAV_GROUPS.find((g) => g.items.includes(activeModule));
    if (ownerGroup) {
      setExpandedGroupId(ownerGroup.id);
    }
  }, [activeModule]);

  // Ensure activeModule is authorized for the current user role
  useEffect(() => {
    if (sessionUser && !navigationAllowed(sessionUser.role, activeModule)) {
      const allowed = quickForRole(sessionUser.role);
      if (allowed.length > 0) {
        setActiveModule(allowed[0]);
      }
    }
  }, [sessionUser, activeModule, setActiveModule]);

  const togglePinModule = (modId: ModuleId) => {
    setPinnedModules((prev) => {
      const next = prev.includes(modId)
        ? prev.filter((m) => m !== modId)
        : [modId, ...prev].slice(0, 6);
      try {
        localStorage.setItem('paanagam_pinned_modules', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const visibleGroups = useMemo(() => {
    if (!sessionUser) return [];
    const q = globalQuery.trim().toLowerCase();
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((m) => {
        if (!navigationAllowed(sessionUser.role, m)) return false;
        if (!q) return true;
        return (
          labelModule(m, 'en').toLowerCase().includes(q) ||
          labelModule(m, 'ta').toLowerCase().includes(q)
        );
      }),
    })).filter((g) => g.items.length > 0);
  }, [sessionUser, globalQuery]);

  // Global cross-entity search results (Bills, SKUs, Customers, SOPs)
  const globalDataMatches = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (sharedRehearsal || q.length < 2 || !sessionUser) return [];
    const hits: { id: string; title: string; subtitle: string; target: ModuleId }[] = [];

    products
      .filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((p) =>
        hits.push({
          id: `sku_${p.id}`,
          title: `${p.name} (${p.sku})`,
          subtitle: 'Menu SKU -> POS Billing',
          target: 'pos_billing',
        })
      );

    visibleSales(sales, sessionUser.role, sessionUser.branchId, selectedBranchId, sessionUser.uid)
      .filter((s) => s.billNumber.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((s) =>
        hits.push({
          id: `bill_${s.id}`,
          title: `Bill ${s.billNumber}`,
          subtitle: `${s.orderType} · ₹${(s.totalPaise / 100).toFixed(0)} -> Sales Records`,
          target: 'orders_kitchen',
        })
      );

    customers
      .filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q))
      .slice(0, 3)
      .forEach((c) =>
        hits.push({
          id: `cust_${c.id}`,
          title: c.name,
          subtitle: `${c.phone} (${c.tier}) -> Loyalty`,
          target: 'customers_loyalty',
        })
      );

    recipes
      .filter((r) => (r.name || r.productId).toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((r) =>
        hits.push({
          id: `sop_${r.id}`,
          title: r.name || r.productId,
          subtitle: `Recipe/SOP v${r.version} -> Kitchen SOPs`,
          target: 'recipes_production',
        })
      );

    return hits.filter((h) => canAccessModule(sessionUser.role, h.target)).slice(0, 6);
  }, [globalQuery, sessionUser, products, sales, customers, recipes, selectedBranchId]);

  if (!sessionUser) {
    return <AuthGate />;
  }

  if (usesExpressCashier(sessionUser.role, sharedRehearsal)) {
    return <LegacyRegister key={`${sessionUser.uid}:${sessionUser.role}:${sessionUser.branchId}:${selectedBranchId}`} />;
  }

  const copy = UI_COPY[language];
  const canMultiBranch = !sharedRehearsal && (
    sessionUser.role === 'OWNER' ||
    sessionUser.role === 'SUPER_ADMIN' ||
    sessionUser.role === 'ACCOUNTANT' ||
    sessionUser.role === 'AUDITOR');

  const currentModuleTitle = labelModule(activeModule, language);
  const canOpenPos = canAccessModule(sessionUser.role, 'pos_billing');
  const pendingOnlineCount = !sharedRehearsal && canReviewIncomingOrders(sessionUser.role) ? branchRecords(onlineOrderRequests, sessionUser.role, sessionUser.branchId, selectedBranchId).filter(o => o.status === 'PENDING_REVIEW').length : 0;

  const visiblePinned = pinnedModules.filter((m) => navigationAllowed(sessionUser.role, m));
  const quickModules = quickForRole(sessionUser.role);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#1D1716] border-r border-[#E6DDD0] dark:border-[#2E2422]">
      <div className="px-4 py-4 border-b border-[#E6DDD0] dark:border-[#2E2422] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/src/assets/images/paanagam_brand_logo_1795600408911.jpg"
            alt="Paanagam emblem"
            referrerPolicy="no-referrer"
            className="w-8 h-8 rounded-lg object-cover border border-[#D99B26]/40 shrink-0"
          />
          <div className="min-w-0">
            <p className="font-display text-sm font-bold text-[#6B1D2F] dark:text-[#EAB344] truncate">
              {copy.brandName}
            </p>
            <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] truncate">
              {sessionUser.role.replace('_', ' ')}
            </p>
          </div>
        </div>
        <button
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-2 rounded-lg hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D] min-h-[40px] min-w-[40px] flex items-center justify-center"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Branch Scope + Global Quick Search */}
      <div className="px-3 pt-3 pb-2.5 border-b border-[#E6DDD0]/60 dark:border-[#2E2422] space-y-2">
        {canMultiBranch && branches.length > 1 ? (
          <select
            aria-label="Active Branch Scope"
            value={selectedBranchId}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="ALL">All Paanagam Branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        ) : (
          <div className="px-2.5 py-1.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] text-xs font-medium truncate">
            {branches.find((b) => b.id === selectedBranchId)?.name || selectedBranchId}
          </div>
        )}

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#6B5D57] absolute left-2.5 top-2.5" />
          <input
            type="search"
            value={globalQuery}
            onChange={(e) => setGlobalQuery(e.target.value)}
            placeholder="Search modules, SKUs, bills..."
            aria-label="Global OS Search"
            className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] pl-8 pr-2.5 py-1.5 text-xs"
          />
        </div>

        {globalDataMatches.length > 0 && (
          <div className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] p-1.5 space-y-1">
            <p className="px-1.5 text-[10px] font-semibold uppercase text-[#6B5D57]">
              Records Found
            </p>
            {globalDataMatches.map((hit) => (
              <button
                key={hit.id}
                type="button"
                onClick={() => {
                  if (hit.target === 'orders_kitchen' && hit.id.startsWith('bill_')) setSalesFocus(prev => ({ billId: hit.id.slice(5), revision: prev.revision + 1 }));
                  setActiveModule(hit.target);
                  setGlobalQuery('');
                  setMobileNavOpen(false);
                }}
                className="w-full text-left px-2 py-1 rounded hover:bg-white dark:hover:bg-[#1D1716] text-xs"
              >
                <div className="font-semibold truncate">{hit.title}</div>
                <div className="text-[10px] text-[#6B5D57] truncate">{hit.subtitle}</div>
              </button>
            ))}
          </div>
        )}
      </div>

      <nav aria-label={language === 'ta' ? 'முதன்மை வழிசெலுத்தல்' : 'Main navigation'} className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
        {/* Pinned Favorite Shortcuts */}
        {!globalQuery.trim() && visiblePinned.length > 0 && (
          <div className="pb-2 border-b border-[#E6DDD0]/60 dark:border-[#2E2422] space-y-1">
            <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#6B5D57] dark:text-[#B6A9A2]">
              Pinned
            </p>
            <div className="grid grid-cols-1 gap-1">
              {visiblePinned.map((modId) => {
                const Icon = MODULE_ICONS[modId] || Cpu;
                const active = activeModule === modId;
                return (
                  <button
                    key={`pin_${modId}`}
                    type="button"
                    onClick={() => {
                      setActiveModule(modId);
                      setMobileNavOpen(false);
                    }}
                    className={`flex items-center gap-2 px-3 py-2 min-h-[44px] rounded-lg text-sm font-medium truncate transition ${
                      active
                        ? 'bg-[#6B1D2F] text-white'
                        : 'bg-[#FAF6F0] dark:bg-[#261E1D] hover:bg-[#F3ECE1]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{labelModule(modId, language)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Single-workspace groups open directly; multi-workspace groups expand. */}
        {visibleGroups.map((group) => {
          if (group.items.length === 1) {
            const id = group.items[0];
            const Icon = MODULE_ICONS[id] || Cpu;
            return <button key={group.id} type="button" aria-current={activeModule === id ? 'page' : undefined} onClick={() => { setActiveModule(id); setMobileNavOpen(false); }} className={`w-full min-h-[44px] flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-left ${activeModule === id ? 'bg-[#6B1D2F] text-white' : 'hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]'}`}><Icon className="w-4 h-4 shrink-0"/><span className="truncate">{language === 'ta' ? group.ta : group.en}</span></button>;
          }
          const isSearching = globalQuery.trim().length > 0;
          const isOpen = isSearching || expandedGroupId === group.id;
          return (
            <div key={group.id} className="space-y-1">
              <button
                type="button"
                onClick={() =>
                  setExpandedGroupId((prev) => (prev === group.id ? '' : group.id))
                }
                aria-expanded={isOpen}
                className="w-full min-h-[44px] flex items-center justify-between px-3 py-2 rounded-lg text-sm font-semibold text-[#6B5D57] dark:text-[#B6A9A2] hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]"
              >
                <span className="truncate">{language === 'ta' ? group.ta : group.en}</span>
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>

              {isOpen && (
                <div className="space-y-0.5 pl-1">
                  {group.items.map((modId) => {
                    const Icon = MODULE_ICONS[modId] || Cpu;
                    const active = activeModule === modId;
                    const isPinned = pinnedModules.includes(modId);
                    return (
                      <div key={modId} className="flex items-center gap-1 group">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveModule(modId);
                            setMobileNavOpen(false);
                          }}
                          aria-current={active ? 'page' : undefined}
                          className={`flex-1 min-w-0 min-h-[44px] flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium transition text-left ${
                            active
                              ? 'bg-[#6B1D2F] text-white'
                              : 'text-[#231917] dark:text-[#F7F1E8] hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{labelModule(modId, language)}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => togglePinModule(modId)}
                          aria-label={`${isPinned ? 'Unpin' : 'Pin'} ${labelModule(modId, language)}`}
                          aria-pressed={isPinned}
                          className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D] ${
                            isPinned ? 'text-[#D99B26]' : 'text-[#6B5D57] dark:text-[#B6A9A2]'
                          }`}
                        >
                          <Pin className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Utility Footer */}
      <div className="p-3 border-t border-[#E6DDD0] dark:border-[#2E2422] space-y-2 bg-[#FAF6F0]/60 dark:bg-[#141010]/60">
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => setLanguage(language === 'en' ? 'ta' : 'en')}
            className="flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] text-xs font-medium"
          >
            <Globe className="w-3.5 h-3.5" />
            {copy.switchLang}
          </button>
          <button
            onClick={toggleDarkMode}
            className="flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] text-xs font-medium"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {darkMode ? 'Light' : 'Dark'}
          </button>
        </div>
        <button
          onClick={() => logout()}
          className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] text-xs font-semibold text-[#6B1D2F] dark:text-[#EAB344] hover:bg-[#6B1D2F]/5"
        >
          <LogOut className="w-3.5 h-3.5" />
          {copy.signOut}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FAF6F0] dark:bg-[#141010] text-[#231917] dark:text-[#F7F1E8] flex">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-[272px] shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[280px] h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-black/50"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col pb-16 lg:pb-0">
        {/* Clean Top Header Bar */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 border-b border-[#E6DDD0] dark:border-[#2E2422] bg-white/90 dark:bg-[#1D1716]/90 backdrop-blur flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] min-h-[44px] min-w-[44px] flex items-center justify-center"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
              <span className="font-semibold text-[#6B1D2F] dark:text-[#EAB344] whitespace-nowrap">
                {copy.osTitle}
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-[#6B5D57] shrink-0" />
              <span className="font-medium truncate">{currentModuleTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {pendingOnlineCount > 0 && canAccessModule(sessionUser.role, 'orders_kitchen') && (
              <button
                type="button"
                onClick={() => { setSalesFocus(prev => ({ online: true, revision: prev.revision + 1 })); setActiveModule('orders_kitchen'); }}
                className="hidden sm:flex items-center gap-1.5 rounded-lg bg-[#D99B26]/15 border border-[#D99B26]/40 px-2.5 py-1.5 text-xs font-semibold text-[#231917] dark:text-[#F7F1E8]"
              >
                {pendingOnlineCount} Online Order(s)
              </button>
            )}
            <span className="hidden md:inline text-xs text-[#6B5D57] dark:text-[#B6A9A2] whitespace-nowrap">
              {isOnline ? copy.online : copy.offline}
            </span>
            {!sharedRehearsal&&<PWAInstallButton />}
            {canOpenPos && activeModule !== 'pos_billing' && (
              <button
                onClick={() => setActiveModule('pos_billing')}
                className="flex items-center gap-1.5 rounded-lg bg-[#6B1D2F] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-95 whitespace-nowrap shrink-0"
              >
                <CreditCard className="w-3.5 h-3.5" />
                Open POS
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          <React.Fragment key={JSON.stringify([sessionUser?.uid,sessionUser?.role,sessionUser?.branchId,selectedBranchId])}>{renderActiveModule(activeModule, sessionUser?.role, salesFocus)}</React.Fragment>
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation Bar (44px+ touch targets) */}
      <nav
        aria-label="Mobile quick navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-white dark:bg-[#1D1716] border-t border-[#E6DDD0] dark:border-[#2E2422] grid items-center px-1"
        style={{ gridTemplateColumns: `repeat(${quickModules.length + 1}, minmax(0, 1fr))` }}
      >
        {quickModules.map((id) => {
          const active = activeModule === id;
          const Icon = MODULE_ICONS[id] || Cpu;
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => setActiveModule(id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium disabled:opacity-30 ${
                active
                  ? 'text-[#6B1D2F] dark:text-[#EAB344] font-semibold'
                  : 'text-[#6B5D57] dark:text-[#B6A9A2]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="max-w-full truncate">{labelModule(id, language)}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileNavOpen(true)}
          className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-[#6B5D57] dark:text-[#B6A9A2]"
        >
          <Menu className="w-4 h-4" />
          <span>More</span>
        </button>
      </nav>

      {!sharedRehearsal&&<OfflineOutboxBanner />}
    </div>
  );
}
