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
  Home,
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
  ShoppingBag,
  Sparkles,
  Store,
  Sun,
  Truck,
  Users,
  UtensilsCrossed,
  Wallet,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { ExecutiveDashboard } from './components/ExecutiveDashboard';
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
  CustomerStorefrontModule,
} from './components/GrowthAIModules';
import {
  DailyExpensesModule,
  OrdersKitchenModule,
  PettyCashModule,
  ShiftCashModule,
} from './components/OperationsModules';
import { PosBillingModule } from './components/PosBillingModule';
import { OfflineOutboxBanner, PWAInstallButton } from './components/PWAInstallBanner';
import {
  InventoryModule,
  MenuEngineeringModule,
  ProcurementSuppliersModule,
  RecipesProductionModule,
} from './components/SupplyMenuModules';
import {
  CctvWorkforceModule,
  EmployeesAttendanceModule,
  EnergyEquipmentModule,
  HousekeepingModule,
} from './components/WorkforceFacilitiesModules';
import { labelModule, NAV_GROUPS, UI_COPY } from './i18n/translations';
import { useBusinessOS } from './store/BusinessOSContext';
import { ModuleId, UserRole } from './types/domain';
import { canAccessModule, getAllowedModules } from './utils/rbac';

const MODULE_ICONS: Record<ModuleId, React.ComponentType<{ className?: string }>> = {
  executive_dashboard: LayoutDashboard,
  pos_billing: CreditCard,
  orders_kitchen: UtensilsCrossed,
  shift_cash: Coins,
  petty_cash: Wallet,
  daily_expenses: ReceiptIndianRupee,
  inventory: Boxes,
  procurement: PackageCheck,
  suppliers: Truck,
  recipes_production: ClipboardCheck,
  menu_engineering: BarChart3,
  finance_accounting: Calculator,
  investment_assets: Briefcase,
  bank_reconciliation: Landmark,
  customers_loyalty: Award,
  marketing_intelligence: Megaphone,
  google_analytics: Activity,
  ai_advisor: Bot,
  customer_website: ShoppingBag,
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

function renderActiveModule(activeModule: ModuleId, role?: UserRole): React.ReactNode {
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
  switch (activeModule) {
    case 'executive_dashboard':
      return <ExecutiveDashboard />;
    case 'pos_billing':
      return <PosBillingModule />;
    case 'orders_kitchen':
      return <OrdersKitchenModule />;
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
      return <RecipesProductionModule />;
    case 'menu_engineering':
      return <MenuEngineeringModule />;
    case 'finance_accounting':
      return <FinanceAccountingModule />;
    case 'investment_assets':
      return <InvestmentAssetsModule />;
    case 'bank_reconciliation':
      return <BankReconciliationModule />;
    case 'customer_website':
      return <CustomerStorefrontModule />;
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
    case 'cctv_vision':
      return <CctvWorkforceModule mode="cctv_vision" />;
    case 'workforce_intelligence':
      return <CctvWorkforceModule mode="workforce_intelligence" />;
    case 'energy_management':
      return <EnergyEquipmentModule mode="energy_management" />;
    case 'equipment_maintenance':
      return <EnergyEquipmentModule mode="equipment_maintenance" />;
    case 'housekeeping':
      return <HousekeepingModule />;
    case 'compliance_licences':
      return <ComplianceBranchesFranchiseModule mode="compliance_licences" />;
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
      return <ExecutiveDashboard />;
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
  const [expandedGroupId, setExpandedGroupId] = useState<string>('executive');
  const [pinnedModules, setPinnedModules] = useState<ModuleId[]>(() => {
    try {
      const saved = localStorage.getItem('paanagam_pinned_modules');
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return ['executive_dashboard', 'pos_billing', 'orders_kitchen', 'recipes_production'];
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
    if (sessionUser && !canAccessModule(sessionUser.role, activeModule)) {
      const allowed = getAllowedModules(sessionUser.role);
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
        if (!canAccessModule(sessionUser.role, m)) return false;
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
    if (q.length < 2 || !sessionUser) return [];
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

    sales
      .filter((s) => s.billNumber.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((s) =>
        hits.push({
          id: `bill_${s.id}`,
          title: `Bill ${s.billNumber}`,
          subtitle: `${s.orderType} · ₹${(s.totalPaise / 100).toFixed(0)} -> Orders`,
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
  }, [globalQuery, sessionUser, products, sales, customers, recipes]);

  if (!sessionUser) {
    return <AuthGate />;
  }

  const copy = UI_COPY[language];
  const canMultiBranch =
    sessionUser.role === 'OWNER' ||
    sessionUser.role === 'SUPER_ADMIN' ||
    sessionUser.role === 'ACCOUNTANT' ||
    sessionUser.role === 'AUDITOR';

  const currentModuleTitle = labelModule(activeModule, language);
  const canOpenPos = canAccessModule(sessionUser.role, 'pos_billing');
  const pendingOnlineCount = onlineOrderRequests.filter((o) => o.status === 'PENDING_REVIEW').length;

  const visiblePinned = pinnedModules.filter((m) => canAccessModule(sessionUser.role, m));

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
        {canMultiBranch ? (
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
            {branches.find((b) => b.id === selectedBranchId)?.name || 'Valayapatty Flagship'}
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

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {/* Pinned Favorite Shortcuts */}
        {!globalQuery.trim() && visiblePinned.length > 0 && (
          <div className="pb-2 border-b border-[#E6DDD0]/60 dark:border-[#2E2422] space-y-1">
            <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#6B5D57] dark:text-[#B6A9A2]">
              Pinned
            </p>
            <div className="grid grid-cols-2 gap-1">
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
                    className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium truncate transition ${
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

        {/* 8 Collapsible Navigation Groups (Auto-collapse inactive groups) */}
        {visibleGroups.map((group) => {
          const isSearching = globalQuery.trim().length > 0;
          const isOpen = isSearching || expandedGroupId === group.id;
          return (
            <div key={group.id} className="space-y-1">
              <button
                type="button"
                onClick={() =>
                  setExpandedGroupId((prev) => (prev === group.id ? '' : group.id))
                }
                className="w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-[11px] font-semibold uppercase tracking-wider text-[#6B5D57] dark:text-[#B6A9A2] hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]"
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
                          className={`flex-1 min-w-0 flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition text-left ${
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
                          aria-label={isPinned ? 'Unpin module' : 'Pin module'}
                          className={`p-1.5 rounded hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D] ${
                            isPinned ? 'text-[#D99B26]' : 'text-[#6B5D57]/40 opacity-0 group-hover:opacity-100'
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
                onClick={() => setActiveModule('orders_kitchen')}
                className="hidden sm:flex items-center gap-1.5 rounded-lg bg-[#D99B26]/15 border border-[#D99B26]/40 px-2.5 py-1.5 text-xs font-semibold text-[#231917] dark:text-[#F7F1E8]"
              >
                {pendingOnlineCount} Online Order(s)
              </button>
            )}
            <span className="hidden md:inline text-xs text-[#6B5D57] dark:text-[#B6A9A2] whitespace-nowrap">
              {isOnline ? copy.online : copy.offline}
            </span>
            <PWAInstallButton />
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
          {renderActiveModule(activeModule, sessionUser?.role)}
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation Bar (44px+ touch targets) */}
      <nav
        aria-label="Mobile quick navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-white dark:bg-[#1D1716] border-t border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-5 items-center px-1"
      >
        {[
          { id: 'executive_dashboard' as ModuleId, label: 'Home', icon: Home },
          { id: 'pos_billing' as ModuleId, label: 'Billing', icon: CreditCard },
          { id: 'orders_kitchen' as ModuleId, label: 'Orders', icon: ShoppingBag },
          { id: 'recipes_production' as ModuleId, label: 'Kitchen', icon: UtensilsCrossed },
        ].map((item) => {
          const allowed = canAccessModule(sessionUser.role, item.id);
          const active = activeModule === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              disabled={!allowed}
              onClick={() => setActiveModule(item.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium disabled:opacity-30 ${
                active
                  ? 'text-[#6B1D2F] dark:text-[#EAB344] font-semibold'
                  : 'text-[#6B5D57] dark:text-[#B6A9A2]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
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

      <OfflineOutboxBanner />
    </div>
  );
}
