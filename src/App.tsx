import React, { useMemo, useState } from 'react';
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
  PlugZap,
  ReceiptIndianRupee,
  RefreshCw,
  Scale,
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
import { ModuleId } from './types/domain';
import { canAccessModule } from './utils/rbac';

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

function renderActiveModule(activeModule: ModuleId): React.ReactNode {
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
    logout,
  } = useBusinessOS();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const visibleGroups = useMemo(() => {
    if (!sessionUser) return [];
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((m) => canAccessModule(sessionUser.role, m)),
    })).filter((g) => g.items.length > 0);
  }, [sessionUser]);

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
          className="lg:hidden p-1.5 rounded-lg hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Branch Scope Control */}
      <div className="px-3 pt-3 pb-2 border-b border-[#E6DDD0]/60 dark:border-[#2E2422] space-y-2">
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
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
        {visibleGroups.map((group) => (
          <div key={group.id} className="space-y-1">
            <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-[#6B5D57] dark:text-[#B6A9A2]">
              {language === 'ta' ? group.ta : group.en}
            </p>
            <div className="space-y-0.5">
              {group.items.map((modId) => {
                const Icon = MODULE_ICONS[modId] || Cpu;
                const active = activeModule === modId;
                return (
                  <button
                    key={modId}
                    onClick={() => {
                      setActiveModule(modId);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition text-left ${
                      active
                        ? 'bg-[#6B1D2F] text-white'
                        : 'text-[#231917] dark:text-[#F7F1E8] hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{labelModule(modId, language)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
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
      <aside className="hidden lg:block w-[260px] shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[270px] h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-black/50"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean 3-Zone Top Header Bar */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 border-b border-[#E6DDD0] dark:border-[#2E2422] bg-white/90 dark:bg-[#1D1716]/90 backdrop-blur flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422]"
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
          {renderActiveModule(activeModule)}
        </main>
      </div>

      <OfflineOutboxBanner />
    </div>
  );
}
