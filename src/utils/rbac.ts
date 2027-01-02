import { ModuleId, UserRole } from '../types/domain';

const ALL_MODULES: ModuleId[] = [
  'executive_dashboard',
  'pos_billing',
  'orders_kitchen',
  'shift_cash',
  'petty_cash',
  'daily_expenses',
  'inventory',
  'procurement',
  'suppliers',
  'recipes_production',
  'menu_engineering',
  'finance_accounting',
  'investment_assets',
  'bank_reconciliation',
  'customers_loyalty',
  'employees_attendance',
  'housekeeping',
  'compliance_licences',
  'reports',
  'integration_control',
  'backup_recovery',
  'self_healing',
  'system_admin',
];

const OWNER_MODULES: ModuleId[] = [
  ...ALL_MODULES, 'marketing_intelligence', 'google_analytics', 'ai_advisor',
  'cctv_vision', 'workforce_intelligence', 'energy_management', 'equipment_maintenance',
  'branch_management', 'franchise_management',
];

const ROLE_MODULES: Record<UserRole, ModuleId[]> = {
  SUPER_ADMIN: OWNER_MODULES,
  OWNER: OWNER_MODULES,
  ADMIN: ALL_MODULES,
  FRANCHISE_OWNER: [
    'executive_dashboard',
    'pos_billing',
    'orders_kitchen',
    'shift_cash',
    'petty_cash',
    'daily_expenses',
    'inventory',
    'procurement',
    'recipes_production',
    'menu_engineering',
    'finance_accounting',
    'customers_loyalty',
    'employees_attendance',
    'housekeeping',
    'compliance_licences',
    'reports',
  ],
  BRANCH_MANAGER: [
    'executive_dashboard',
    'pos_billing',
    'orders_kitchen',
    'shift_cash',
    'petty_cash',
    'daily_expenses',
    'inventory',
    'procurement',
    'suppliers',
    'recipes_production',
    'menu_engineering',
    'customers_loyalty',
    'employees_attendance',
    'housekeeping',
    'compliance_licences',
    'reports',
  ],
  ACCOUNTANT: [
    'executive_dashboard',
    'shift_cash',
    'petty_cash',
    'daily_expenses',
    'inventory',
    'procurement',
    'suppliers',
    'finance_accounting',
    'investment_assets',
    'bank_reconciliation',
    'compliance_licences',
    'reports',
  ],
  INVENTORY_MANAGER: [
    'inventory',
    'procurement',
    'suppliers',
    'recipes_production',
    'orders_kitchen',
    'reports',
  ],
  PURCHASE_MANAGER: ['procurement', 'suppliers', 'inventory', 'reports'],
  MARKETING_MANAGER: [
    'customers_loyalty',
    'menu_engineering',
  ],
  CASHIER: [
    'pos_billing',
    'orders_kitchen',
    'shift_cash',
    'petty_cash',
  ],
  KITCHEN_STAFF: ['orders_kitchen', 'recipes_production', 'housekeeping'],
  HOUSEKEEPING_STAFF: ['housekeeping', 'employees_attendance'],
  MAINTENANCE_STAFF: ['employees_attendance'],
  AUDITOR: [
    'executive_dashboard',
    'finance_accounting',
    'investment_assets',
    'bank_reconciliation',
    'compliance_licences',
    'reports',
    'backup_recovery',
    'self_healing',
    'system_admin',
  ],
  CUSTOMER: ['customers_loyalty'],
};

export function canAccessModule(role: UserRole, moduleId: ModuleId): boolean {
  return ROLE_MODULES[role]?.includes(moduleId === 'production' ? 'recipes_production' : moduleId) ?? false;
}

export function getAllowedModules(role: UserRole): ModuleId[] {
  const modules = ROLE_MODULES[role] ?? [];
  return modules.includes('recipes_production') ? [...modules, 'production'] : modules;
}

export function canViewFinancialSecrets(role: UserRole): boolean {
  return [
    'SUPER_ADMIN',
    'OWNER',
    'ADMIN',
    'FRANCHISE_OWNER',
    'BRANCH_MANAGER',
    'ACCOUNTANT',
    'AUDITOR',
  ].includes(role);
}

export function canManageBomAndCosting(role: UserRole): boolean {
  return ['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(role);
}

export function canExecuteProduction(role: UserRole): boolean {
  return [
    'SUPER_ADMIN',
    'OWNER',
    'ADMIN',
    'FRANCHISE_OWNER',
    'BRANCH_MANAGER',
    'INVENTORY_MANAGER',
    'KITCHEN_STAFF',
  ].includes(role);
}

export function canManageWastageAndStock(role: UserRole): boolean {
  return [
    'SUPER_ADMIN',
    'OWNER',
    'ADMIN',
    'FRANCHISE_OWNER',
    'BRANCH_MANAGER',
    'INVENTORY_MANAGER',
  ].includes(role);
}

export function canApproveAiBomChanges(role: UserRole): boolean {
  return ['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(role);
}

export function canConfigureWhatsApp(role: UserRole): boolean {
  return ['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(role);
}

export function canSendOperationalWhatsApp(role: UserRole): boolean {
  return ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'BRANCH_MANAGER'].includes(role);
}

export function canSendCustomerReceiptWhatsApp(role: UserRole): boolean {
  return ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'BRANCH_MANAGER', 'CASHIER'].includes(role);
}

export function canRestoreBackups(role: UserRole): boolean {
  return ['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(role);
}

export function canManageCompliance(role: UserRole): boolean {
  return ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT'].includes(role);
}

export function canManageStaff(role: UserRole): boolean {
  return ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'FRANCHISE_OWNER', 'BRANCH_MANAGER'].includes(role);
}

export function requiresGeofence(role: UserRole): boolean {
  return ['BRANCH_MANAGER', 'CASHIER'].includes(role);
}

export function requiresStoreQR(role: UserRole): boolean {
  return role === 'CASHIER';
}

export function sanitizeBusinessSnapshotForRole<T extends Record<string, unknown>>(
  role: UserRole,
  snapshot: T
): Partial<T> {
  if (canViewFinancialSecrets(role)) {
    return snapshot;
  }
  const restrictedKeys = new Set([
    'todaySalesPaise',
    'yesterdaySalesPaise',
    'monthlySalesPaise',
    'annualSalesPaise',
    'grossProfitPaise',
    'netProfitPaise',
    'ebitdaPaise',
    'cashFlowPaise',
    'bankBalancePaise',
    'expectedSalesCashPaise',
    'drawerCapitalPaise',
    'expectedPettyCashPaise',
    'recipeCosts',
    'recipeCostPaise',
    'ingredientCostPaise',
    'foodCostPercent',
    'grossMarginPercent',
    'margins',
    'investments',
    'pnl',
    'ingredientPrices',
    'bomProfitability',
    'wastageLossPaise',
    'stockVariancePaise',
  ]);
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(snapshot)) {
    if (!restrictedKeys.has(key)) {
      safe[key] = value;
    }
  }
  return safe as Partial<T>;
}
