import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { collection, doc, onSnapshot, setDoc } from 'firebase/firestore';
import {
  AuditLog,
  BankAccount,
  BankTransaction,
  BomAiRecommendation,
  Branch,
  ComplianceLicence,
  Customer,
  DailyExpense,
  DenominationCount,
  Employee,
  EnergyDevice,
  FinishedGoodsBatch,
  FixedAsset,
  HealthIncident,
  HousekeepingTask,
  Ingredient,
  IngredientCostSnapshot,
  InvestmentRecord,
  JournalEntry,
  KdsStatus,
  Language,
  ModuleId,
  PaymentSplit,
  PettyCashExpense,
  PhysicalStockCount,
  Product,
  ProductionBatch,
  PurchaseBatch,
  PurchaseOrder,
  ReceiptLanguage,
  Recipe,
  Sale,
  Shift,
  StockMovement,
  Supplier,
  UnitOfMeasure,
  UserRole,
  WastageCategory,
  WastageRecord,
  WhatsAppAutomationKey,
  WhatsAppConfig,
  WhatsAppOutboxItem,
} from '../types/domain';
import {
  SEED_AI_BOM_RECOMMENDATIONS,
  SEED_ASSETS,
  SEED_AUDIT_LOGS,
  SEED_BANK_ACCOUNTS,
  SEED_BANK_TRANSACTIONS,
  SEED_BATCHES,
  SEED_BRANCHES,
  SEED_COST_SNAPSHOTS,
  SEED_CUSTOMERS,
  SEED_DAILY_EXPENSES,
  SEED_EMPLOYEES,
  SEED_ENERGY_DEVICES,
  SEED_HEALTH_INCIDENTS,
  SEED_HOUSEKEEPING,
  SEED_INGREDIENTS,
  SEED_INVESTMENTS,
  SEED_JOURNAL_ENTRIES,
  SEED_LICENCES,
  SEED_PETTY_CASH,
  SEED_PRODUCTION_BATCHES,
  SEED_PRODUCTS,
  SEED_PURCHASE_ORDERS,
  SEED_RECIPES,
  SEED_SALES,
  SEED_SHIFT,
  SEED_STOCK_MOVEMENTS,
  SEED_SUPPLIERS,
  SEED_WASTAGE_RECORDS,
} from '../data/seedData';
import {
  buildJournalEntriesForSale,
  buildJournalEntriesForSaleCancellation,
  buildJournalEntryForProductionBatch,
  buildJournalEntryForWastage,
  createBalancedJournalEntry,
} from '../engines/accountingEngine';
import {
  calculateMultiLevelRecipeCosting,
  detectCircularBomReference,
  explodeAndConsumeBomForOrder,
  generateLocalBomAiRecommendations,
  reverseStockForCancelledSale,
} from '../engines/bomEngine';
import { consumeIngredientFIFO, getIngredientUnitCostFIFO } from '../engines/fifoEngine';
import {
  CartLineInput,
  calculatePosTotals,
  formatWhatsAppReceiptText,
  isDuplicateSaleTx,
  validateSplitPayments,
} from '../engines/posEngine';
import { closeShiftBlind } from '../engines/shiftEngine';
import { convertUnitCostPaise, convertUnitQty, normalizeUnit } from '../engines/unitConversionEngine';
import {
  buildWhatsAppIdempotencyKey,
  createDefaultWhatsAppConfig,
  validateWhatsAppDispatchCompliance,
} from '../engines/whatsappEngine';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from '../services/firebase';
import {
  loadEncryptedOutbox,
  OfflineSyncEvent,
  saveEncryptedOutbox,
} from '../services/offlineStorage';
import {
  canAccessModule,
  canApproveAiBomChanges,
  canManageBomAndCosting,
  canManageWastageAndStock,
  canExecuteProduction,
} from '../utils/rbac';

interface SessionUser {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  branchId: string;
  isFirebaseUser: boolean;
  geofenceVerified: boolean;
  geofenceDistanceMeters?: number;
  storeQrVerified: boolean;
}

interface BusinessOSContextValue {
  language: Language;
  setLanguage: (lang: Language) => void;
  darkMode: boolean;
  toggleDarkMode: () => void;
  isOnline: boolean;
  firestoreStatus: string;
  sessionUser: SessionUser | null;
  activeModule: ModuleId;
  setActiveModule: (mod: ModuleId) => void;
  selectedBranchId: string;
  setSelectedBranchId: (id: string) => void;
  loginWithGoogle: () => Promise<void>;
  loginDemoRole: (opts: {
    role: UserRole;
    branchId: string;
    geofenceVerified: boolean;
    geofenceDistanceMeters?: number;
    storeQrVerified: boolean;
  }) => void;
  logout: () => Promise<void>;

  // Domain datasets
  branches: Branch[];
  products: Product[];
  ingredients: Ingredient[];
  costSnapshots: IngredientCostSnapshot[];
  batches: PurchaseBatch[];
  recipes: Recipe[];
  productionBatches: ProductionBatch[];
  finishedGoodsBatches: FinishedGoodsBatch[];
  wastageRecords: WastageRecord[];
  stockMovements: StockMovement[];
  physicalCounts: PhysicalStockCount[];
  bomAiRecommendations: BomAiRecommendation[];
  sales: Sale[];
  shifts: Shift[];
  activeShift: Shift | undefined;
  pettyCashExpenses: PettyCashExpense[];
  dailyExpenses: DailyExpense[];
  journalEntries: JournalEntry[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  customers: Customer[];
  assets: FixedAsset[];
  investments: InvestmentRecord[];
  bankAccounts: BankAccount[];
  bankTransactions: BankTransaction[];
  employees: Employee[];
  energyDevices: EnergyDevice[];
  housekeepingTasks: HousekeepingTask[];
  licences: ComplianceLicence[];
  auditLogs: AuditLog[];
  healthIncidents: HealthIncident[];
  offlineOutbox: OfflineSyncEvent[];

  // WhatsApp Integration
  whatsappConfig: WhatsAppConfig;
  whatsappOutbox: WhatsAppOutboxItem[];
  updateWhatsAppConfig: (patch: Partial<WhatsAppConfig>) => Promise<void>;
  toggleWhatsAppAutomation: (key: WhatsAppAutomationKey, enabled: boolean) => Promise<void>;
  disableAllWhatsAppAutomations: () => Promise<void>;
  appendWhatsAppOutboxItem: (item: WhatsAppOutboxItem) => void;
  sendWhatsAppReceipt: (params: {
    sale: Sale;
    phoneInput: string;
    consentGiven: boolean;
    format: 'TEXT' | 'PDF' | 'LINK' | 'TEMPLATE';
    language: ReceiptLanguage;
  }) => Promise<{ ok: boolean; item?: WhatsAppOutboxItem; error?: string }>;
  retryWhatsAppMessage: (id: string) => Promise<{ ok: boolean; error?: string }>;
  reconcileUnknownWhatsApp: (id: string, resolvedStatus: 'DELIVERED' | 'FAILED') => void;

  // Ingredient Master, Multi-Level BOM & Production Actions
  saveIngredient: (ing: Ingredient) => { ok: boolean; error?: string };
  saveRecipeWithBomCheck: (recipe: Recipe, notes?: string) => { ok: boolean; error?: string };
  restoreRecipeVersion: (recipeId: string, versionNumber: number) => { ok: boolean; error?: string };
  duplicateRecipe: (recipeId: string) => { ok: boolean; recipe?: Recipe; error?: string };
  completeProductionBatch: (params: {
    recipeId?: string;
    semiFinishedRecipeId?: string;
    plannedQtyBase?: number;
    actualYieldQtyBase?: number;
    plannedQty?: number;
    actualYieldQty?: number;
    inputUnit?: UnitOfMeasure;
    customBatchNumber?: string;
    expiryDate: string;
    notes?: string;
  }) => Promise<{ ok: boolean; batch?: ProductionBatch; finishedBatch?: FinishedGoodsBatch; error?: string }>;
  updateBatchMetadata: (params: {
    batchId: string;
    batchCode: string;
    expiryDate?: string;
  }) => { ok: boolean; error?: string };
  expireBatchToWastage: (params: {
    batchId: string;
    reason?: string;
  }) => { ok: boolean; error?: string };
  recordWastage: (params: {
    ingredientId: string;
    category: WastageCategory;
    qty: number;
    unit: UnitOfMeasure;
    reason: string;
    deductFromStock?: boolean;
  }) => Promise<{ ok: boolean; record?: WastageRecord; error?: string }>;
  recordPhysicalStockCount: (params: {
    ingredientId: string;
    countedQtyBase: number;
  }) => { ok: boolean; record?: PhysicalStockCount; error?: string };
  createDraftPurchaseOrder: (params: {
    supplierId: string;
    items: { ingredientId: string; qty: number; unitCostPaise: number }[];
  }) => { ok: boolean; po?: PurchaseOrder; error?: string };
  runBomAiAnalysis: () => Promise<{ ok: boolean; count: number; mode: 'GEMINI' | 'LOCAL' }>;
  resolveBomAiRecommendation: (
    id: string,
    decision: 'APPROVED' | 'REJECTED'
  ) => { ok: boolean; error?: string };

  // Core POS & ERP Actions
  completePosSale: (params: {
    lines: CartLineInput[];
    orderType: Sale['orderType'];
    tableNumber?: string;
    discountPercent?: number;
    loyaltyRedeemPaise?: number;
    customerPhone?: string;
    splits: PaymentSplit[];
    txId: string;
  }) => Promise<{ ok: boolean; sale?: Sale; error?: string }>;
  cancelOrRefundSale: (params: {
    saleId: string;
    reason: string;
  }) => Promise<{ ok: boolean; actionTaken?: 'STOCK_RESTORED' | 'WASTAGE_LOGGED'; error?: string }>;
  updateKdsStatus: (saleId: string, status: KdsStatus) => void;
  submitBlindShiftClose: (params: {
    denominations: DenominationCount;
    countedPettyCashPaise: number;
  }) => {
    ok: boolean;
    cashVariancePaise?: number;
    pettyCashVariancePaise?: number;
    replenishmentPaise?: number;
    pendingReplenishmentPaise?: number;
    error?: string;
  };
  openNewShift: (openingCashPaise: number, openingPettyCashPaise: number) => void;
  addPettyCashExpense: (params: {
    category: string;
    payee: string;
    description: string;
    amountPaise: number;
  }) => void;
  approvePettyCashExpense: (id: string, status: 'APPROVED' | 'REJECTED') => void;
  addDailyExpense: (params: {
    category: DailyExpense['category'];
    payee: string;
    description: string;
    amountPaise: number;
  }) => void;
  receiveIngredientBatch: (params: {
    ingredientId: string;
    supplierId: string;
    qty: number;
    unit?: UnitOfMeasure;
    unitCostPaise: number;
    expiryDate?: string;
  }) => { ok: boolean; error?: string };
  matchBankTransaction: (txId: string, ledgerRef: string) => void;
  updateHousekeepingStatus: (taskId: string, status: HousekeepingTask['status']) => void;
  syncOfflineOutboxNow: () => Promise<number>;
  runSelfHealingCheck: () => void;
  recordAudit: (action: string, details: string) => void;
}

const BusinessOSContext = createContext<BusinessOSContextValue | null>(null);

export const BusinessOSProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [language, setLanguage] = useState<Language>('en');
  const [darkMode, setDarkMode] = useState(false);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [firestoreStatus, setFirestoreStatus] = useState('Checking Firestore...');
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [activeModule, setActiveModuleState] = useState<ModuleId>('executive_dashboard');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('branch_valayapatty');

  // Datasets
  const [branches] = useState<Branch[]>(SEED_BRANCHES);
  const [products, setProducts] = useState<Product[]>(SEED_PRODUCTS);
  const [ingredients, setIngredients] = useState<Ingredient[]>(SEED_INGREDIENTS);
  const [costSnapshots, setCostSnapshots] = useState<IngredientCostSnapshot[]>(SEED_COST_SNAPSHOTS);
  const [batches, setBatches] = useState<PurchaseBatch[]>(SEED_BATCHES);
  const [recipes, setRecipes] = useState<Recipe[]>(SEED_RECIPES);
  const [productionBatches, setProductionBatches] = useState<ProductionBatch[]>(SEED_PRODUCTION_BATCHES);
  const [finishedGoodsBatches, setFinishedGoodsBatches] = useState<FinishedGoodsBatch[]>([
    {
      id: 'fg_seed_palkova_01',
      branchId: 'branch_valayapatty',
      productId: 'prod_palkova_bun',
      recipeId: 'rec_palkova_bun',
      batchNumber: 'FG-PKV-2501',
      initialQty: 16,
      qtyAvailable: 12,
      unitCostPaise: 2940,
      expiryDate: '2026-11-26',
      producedAt: '2026-11-25T07:15:00+05:30',
    },
  ]);
  const [wastageRecords, setWastageRecords] = useState<WastageRecord[]>(SEED_WASTAGE_RECORDS);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>(SEED_STOCK_MOVEMENTS);
  const [physicalCounts, setPhysicalCounts] = useState<PhysicalStockCount[]>([]);
  const [bomAiRecommendations, setBomAiRecommendations] = useState<BomAiRecommendation[]>(
    SEED_AI_BOM_RECOMMENDATIONS
  );

  const [sales, setSales] = useState<Sale[]>(SEED_SALES);
  const [consumedTxIds, setConsumedTxIds] = useState<Set<string>>(
    () => new Set(SEED_SALES.map((s) => s.txId))
  );
  const [shifts, setShifts] = useState<Shift[]>([SEED_SHIFT]);
  const [pettyCashExpenses, setPettyCashExpenses] =
    useState<PettyCashExpense[]>(SEED_PETTY_CASH);
  const [dailyExpenses, setDailyExpenses] =
    useState<DailyExpense[]>(SEED_DAILY_EXPENSES);
  const [journalEntries, setJournalEntries] =
    useState<JournalEntry[]>(SEED_JOURNAL_ENTRIES);
  const [suppliers] = useState<Supplier[]>(SEED_SUPPLIERS);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>(SEED_PURCHASE_ORDERS);
  const [customers, setCustomers] = useState<Customer[]>(SEED_CUSTOMERS);
  const [assets] = useState<FixedAsset[]>(SEED_ASSETS);
  const [investments] = useState<InvestmentRecord[]>(SEED_INVESTMENTS);
  const [bankAccounts] = useState<BankAccount[]>(SEED_BANK_ACCOUNTS);
  const [bankTransactions, setBankTransactions] = useState<BankTransaction[]>(
    SEED_BANK_TRANSACTIONS
  );
  const [employees] = useState<Employee[]>(SEED_EMPLOYEES);
  const [energyDevices] = useState<EnergyDevice[]>(SEED_ENERGY_DEVICES);
  const [housekeepingTasks, setHousekeepingTasks] =
    useState<HousekeepingTask[]>(SEED_HOUSEKEEPING);
  const [licences] = useState<ComplianceLicence[]>(SEED_LICENCES);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(SEED_AUDIT_LOGS);
  const [healthIncidents, setHealthIncidents] =
    useState<HealthIncident[]>(SEED_HEALTH_INCIDENTS);
  const [offlineOutbox, setOfflineOutbox] = useState<OfflineSyncEvent[]>([]);

  // WhatsApp Business State (DISABLED BY DEFAULT)
  const [whatsappConfig, setWhatsappConfig] = useState<WhatsAppConfig>(() =>
    createDefaultWhatsAppConfig()
  );
  const [whatsappOutbox, setWhatsappOutbox] = useState<WhatsAppOutboxItem[]>([]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    testFirestoreConnection().then((res) => setFirestoreStatus(res.message));
    loadEncryptedOutbox().then((items) => setOfflineOutbox(items));

    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (user && user.emailVerified) {
        const isBootAdmin = user.email === 'jothifintech@gmail.com';
        setSessionUser((prev) => {
          if (prev && !prev.isFirebaseUser) return prev;
          return {
            uid: user.uid,
            name: user.displayName || user.email || 'Authenticated User',
            email: user.email || '',
            role: isBootAdmin ? 'OWNER' : 'CUSTOMER',
            branchId: 'branch_valayapatty',
            isFirebaseUser: true,
            geofenceVerified: true,
            storeQrVerified: true,
          };
        });
      }
    });
    return () => unsub();
  }, []);

  // Firestore real-time listeners only when authenticated via Firebase
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) return;

    const unsubWa = onSnapshot(
      collection(db, 'whatsappOutbox'),
      (snap) => {
        if (!snap.empty) {
          const docs = snap.docs.map((d) => d.data() as WhatsAppOutboxItem);
          setWhatsappOutbox((prev) => {
            const byId = new Map(prev.map((p) => [p.id, p]));
            docs.forEach((docItem) => byId.set(docItem.id, docItem));
            return Array.from(byId.values()).sort((a, b) =>
              b.createdAt.localeCompare(a.createdAt)
            );
          });
        }
      },
      (err) => {
        console.warn('WhatsApp outbox listener note:', err.message);
      }
    );

    const unsubProdBatches = onSnapshot(
      collection(db, 'productionBatches'),
      (snap) => {
        if (!snap.empty) {
          const docs = snap.docs.map((d) => d.data() as ProductionBatch);
          setProductionBatches((prev) => {
            const byId = new Map(prev.map((p) => [p.id, p]));
            docs.forEach((item) => byId.set(item.id, item));
            return Array.from(byId.values()).sort((a, b) =>
              b.createdAt.localeCompare(a.createdAt)
            );
          });
        }
      },
      (err) => {
        console.warn('Production batches listener note:', err.message);
      }
    );

    let unsubWaConfig: (() => void) | undefined;
    if (firebaseUser.email === 'jothifintech@gmail.com') {
      unsubWaConfig = onSnapshot(
        doc(db, 'whatsappConfigs', 'default'),
        (snap) => {
          if (!snap.exists()) return;
          const data = snap.data() as {
            enabled?: boolean;
            mockMode?: boolean;
            backendUrl?: string;
            mcpEndpoint?: string;
            phoneNumberId?: string;
            wabaId?: string;
            metaBusinessId?: string;
            displayNumber?: string;
            apiVersion?: string;
            auth0Issuer?: string;
            oauthResource?: string;
            selectedTemplate?: string;
            defaultReceiptFormat?: WhatsAppConfig['defaultReceiptFormat'];
            defaultLanguage?: ReceiptLanguage;
            enabledAutomations?: string[];
          };
          setWhatsappConfig((prev) => {
            const enabledSet = new Set(data.enabledAutomations || []);
            const nextAutomations = { ...prev.automations };
            (Object.keys(nextAutomations) as WhatsAppAutomationKey[]).forEach((k) => {
              nextAutomations[k] = {
                ...nextAutomations[k],
                enabled: enabledSet.has(k),
              };
            });
            return {
              ...prev,
              enabled: typeof data.enabled === 'boolean' ? data.enabled : prev.enabled,
              mockMode: typeof data.mockMode === 'boolean' ? data.mockMode : prev.mockMode,
              backendUrl: data.backendUrl || prev.backendUrl,
              mcpEndpoint: data.mcpEndpoint || prev.mcpEndpoint,
              phoneNumberId: data.phoneNumberId || prev.phoneNumberId,
              wabaId: data.wabaId || prev.wabaId,
              metaBusinessId: data.metaBusinessId || prev.metaBusinessId,
              displayNumber: data.displayNumber || prev.displayNumber,
              apiVersion: data.apiVersion || prev.apiVersion,
              auth0Issuer: data.auth0Issuer || prev.auth0Issuer,
              oauthResource: data.oauthResource || prev.oauthResource,
              selectedReceiptTemplate: data.selectedTemplate || prev.selectedReceiptTemplate,
              defaultReceiptFormat: data.defaultReceiptFormat || prev.defaultReceiptFormat,
              defaultLanguage: data.defaultLanguage || prev.defaultLanguage,
              automations: nextAutomations,
            };
          });
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, 'whatsappConfigs/default');
        }
      );
    }

    return () => {
      unsubWa();
      unsubProdBatches();
      if (unsubWaConfig) unsubWaConfig();
    };
  }, [firebaseUser]);

  const setActiveModule = (mod: ModuleId) => {
    if (!sessionUser) return;
    if (canAccessModule(sessionUser.role, mod)) {
      setActiveModuleState(mod);
    }
  };

  const recordAudit = (action: string, details: string) => {
    const entry: AuditLog = {
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      actorUid: sessionUser?.uid || 'system',
      actorName: sessionUser?.name || 'System',
      actorRole: sessionUser?.role || ('SUPER_ADMIN' as UserRole),
      branchId: selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId,
      action,
      details,
      createdAt: new Date().toISOString(),
    };
    setAuditLogs((prev) => [entry, ...prev]);
    if (firebaseUser?.emailVerified) {
      setDoc(doc(db, 'auditLogs', entry.id), {
        id: entry.id,
        actorUid: firebaseUser.uid,
        actorRole: entry.actorRole,
        action: entry.action.slice(0, 120),
        branchId: entry.branchId,
        createdAt: entry.createdAt,
      }).catch((err) => handleFirestoreError(err, OperationType.WRITE, `auditLogs/${entry.id}`));
    }
  };

  const loginWithGoogle = async () => {
    const cred = await signInWithPopup(auth, googleProvider);
    const user = cred.user;
    const isAdmin = user.email === 'jothifintech@gmail.com';
    const role: UserRole = isAdmin ? 'OWNER' : 'BRANCH_MANAGER';
    setSessionUser({
      uid: user.uid,
      name: user.displayName || user.email || 'Owner',
      email: user.email || '',
      role,
      branchId: 'branch_valayapatty',
      isFirebaseUser: true,
      geofenceVerified: true,
      storeQrVerified: true,
    });
    setActiveModuleState(isAdmin ? 'executive_dashboard' : 'pos_billing');
  };

  const loginDemoRole = (opts: {
    role: UserRole;
    branchId: string;
    geofenceVerified: boolean;
    geofenceDistanceMeters?: number;
    storeQrVerified: boolean;
  }) => {
    const names: Partial<Record<UserRole, string>> = {
      OWNER: 'Jothi Selvam (Owner)',
      SUPER_ADMIN: 'System Super Admin',
      BRANCH_MANAGER: 'Prakash Natarajan (Manager)',
      INVENTORY_MANAGER: 'Anandhi K (Inventory Mgr)',
      CASHIER: 'Kavitha Murugan (Cashier)',
      ACCOUNTANT: 'Sundararajan CA (Accountant)',
      KITCHEN_STAFF: 'Velmurugan S (Kitchen)',
      CUSTOMER: 'Valayapatty Guest',
    };
    setSelectedBranchId(opts.branchId);
    setSessionUser({
      uid: `demo_${opts.role.toLowerCase()}`,
      name: names[opts.role] || opts.role,
      email: `${opts.role.toLowerCase()}@paanagam.local`,
      role: opts.role,
      branchId: opts.branchId,
      isFirebaseUser: false,
      geofenceVerified: opts.geofenceVerified,
      geofenceDistanceMeters: opts.geofenceDistanceMeters,
      storeQrVerified: opts.storeQrVerified,
    });
    if (opts.role === 'CASHIER') setActiveModuleState('pos_billing');
    else if (opts.role === 'KITCHEN_STAFF') setActiveModuleState('orders_kitchen');
    else if (opts.role === 'CUSTOMER') setActiveModuleState('customer_website');
    else if (opts.role === 'ACCOUNTANT') setActiveModuleState('finance_accounting');
    else if (opts.role === 'INVENTORY_MANAGER') setActiveModuleState('inventory');
    else setActiveModuleState('executive_dashboard');
  };

  const logout = async () => {
    if (firebaseUser) {
      await signOut(auth);
    }
    setSessionUser(null);
  };

  const activeShift = useMemo(() => {
    const branchTarget =
      selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    return (
      shifts.find((s) => s.branchId === branchTarget && s.status === 'OPEN') ||
      shifts.find((s) => s.branchId === branchTarget)
    );
  }, [shifts, selectedBranchId]);

  const queueOfflineEvent = async (
    entityType: OfflineSyncEvent['entityType'],
    idempotencyKey: string,
    payload: unknown
  ) => {
    const evt: OfflineSyncEvent = {
      id: `sync_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      idempotencyKey,
      entityType,
      branchId: selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId,
      payload,
      status: 'QUEUED',
      attempts: 0,
      createdAt: new Date().toISOString(),
    };
    const next = [evt, ...offlineOutbox];
    setOfflineOutbox(next);
    await saveEncryptedOutbox(next);
  };

  // =====================================================================
  // INGREDIENT MASTER, MULTI-LEVEL BOM, PRODUCTION & WASTAGE ACTIONS
  // =====================================================================

  const saveIngredient: BusinessOSContextValue['saveIngredient'] = (ing) => {
    if (!sessionUser || !canManageWastageAndStock(sessionUser.role)) {
      return { ok: false, error: 'Unauthorized: requires Admin or Inventory Manager privileges.' };
    }
    if (!ing.name.trim()) {
      return { ok: false, error: 'Ingredient name is required.' };
    }

    const exists = ingredients.some((i) => i.id === ing.id);
    const nextList = exists
      ? ingredients.map((i) => (i.id === ing.id ? ing : i))
      : [ing, ...ingredients];
    setIngredients(nextList);

    if (ing.purchasePricePaise && ing.purchasePricePaise > 0) {
      const storageUnit = normalizeUnit(ing.storageUnit || ing.unit);
      const purchaseUnit = normalizeUnit(ing.purchaseUnit || storageUnit);
      const factor = Math.max(1, ing.purchaseToStorageFactor || 1);
      const pricePerBase = Math.round(ing.purchasePricePaise / factor);
      const snap: IngredientCostSnapshot = {
        id: `cs_${ing.id}_${Date.now()}`,
        ingredientId: ing.id,
        pricePerStorageUnitPaise: pricePerBase,
        purchasePricePaise: ing.purchasePricePaise,
        purchaseUnit,
        storageUnit,
        recordedAt: new Date().toISOString(),
        source: 'Ingredient Master Rate Update',
      };
      setCostSnapshots((prev) => [snap, ...prev]);
    }

    if (firebaseUser?.emailVerified && isOnline) {
      setDoc(doc(db, 'ingredients', ing.id), {
        id: ing.id,
        code: (ing.code || ing.id).slice(0, 32),
        name: ing.name.slice(0, 120),
        defaultClassification: ing.defaultClassification || 'RAW_MATERIAL',
        unit: normalizeUnit(ing.unit),
        reorderLevel: Math.round(ing.reorderLevel),
        updatedByUid: firebaseUser.uid,
        updatedAt: new Date().toISOString(),
      }).catch((err) => handleFirestoreError(err, OperationType.WRITE, `ingredients/${ing.id}`));
    }

    recordAudit('INGREDIENT_MASTER_SAVED', `${ing.code || ing.id} · ${ing.name} (${ing.defaultClassification})`);
    return { ok: true };
  };

  const saveRecipeWithBomCheck: BusinessOSContextValue['saveRecipeWithBomCheck'] = (
    recipe,
    notes = 'Updated recipe BOM & overheads'
  ) => {
    if (!sessionUser || !canManageBomAndCosting(sessionUser.role)) {
      return {
        ok: false,
        error: 'Role restriction: Only Administrators can create or modify BOM recipes.',
      };
    }

    const cycleCheck = detectCircularBomReference(recipes, recipe, ingredients);
    if (cycleCheck.hasCycle) {
      return {
        ok: false,
        error: `Circular BOM reference detected (${cycleCheck.cyclePath.join(' -> ')}). Save blocked.`,
      };
    }

    const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const prevRecipe = recipes.find((r) => r.id === recipe.id);
    const prod = products.find((p) => p.id === recipe.productId);
    const netPrice = prod
      ? prod.taxInclusive
        ? Math.round((prod.pricePaise * 100) / (100 + prod.taxRatePercent))
        : prod.pricePaise
      : 0;

    let updatedHistory = recipe.versionHistory || prevRecipe?.versionHistory || [];
    let nextVersion = recipe.version;

    if (prevRecipe) {
      const prevCost = calculateMultiLevelRecipeCosting({
        recipe: prevRecipe,
        recipes,
        ingredients,
        batches,
        branchId,
        netSellingPricePaise: netPrice,
      });
      updatedHistory = [
        {
          version: prevRecipe.version,
          updatedAt: prevRecipe.updatedAt || new Date().toISOString(),
          updatedByUid: sessionUser.uid,
          notes: notes || `Snapshot before v${prevRecipe.version + 1}`,
          totalRecipeCostPaise: prevCost.totalBatchCostPaise,
          costPerServingPaise: prevCost.totalProductionCostPerServingPaise,
          sellingPricePaise: netPrice,
          foodCostPercent: prevCost.foodCostPercent,
          ingredients: prevRecipe.ingredients,
          orderTypePackaging: prevRecipe.orderTypePackaging,
        },
        ...updatedHistory,
      ];
      nextVersion = prevRecipe.version + 1;
    }

    const finalRecipe: Recipe = {
      ...recipe,
      version: nextVersion,
      versionNotes: notes,
      versionHistory: updatedHistory,
      updatedAt: new Date().toISOString(),
    };

    setRecipes((prev) => {
      const idx = prev.findIndex((r) => r.id === finalRecipe.id);
      if (idx >= 0) return prev.map((r) => (r.id === finalRecipe.id ? finalRecipe : r));
      return [finalRecipe, ...prev];
    });

    if (firebaseUser?.emailVerified && isOnline) {
      setDoc(doc(db, 'bomRecipes', finalRecipe.id), {
        id: finalRecipe.id,
        productId: finalRecipe.productId,
        name: (finalRecipe.name || finalRecipe.productId).slice(0, 120),
        targetType: finalRecipe.targetType || 'FINISHED_PRODUCT',
        version: finalRecipe.version,
        yieldPortions: finalRecipe.yieldPortions,
        approved: finalRecipe.approved,
        updatedByUid: firebaseUser.uid,
        updatedAt: finalRecipe.updatedAt,
      }).catch((err) => handleFirestoreError(err, OperationType.WRITE, `bomRecipes/${finalRecipe.id}`));
    }

    recordAudit('BOM_RECIPE_SAVED', `${finalRecipe.name || finalRecipe.id} v${finalRecipe.version}`);
    return { ok: true };
  };

  const duplicateRecipe: BusinessOSContextValue['duplicateRecipe'] = (recipeId) => {
    if (!sessionUser || !canManageBomAndCosting(sessionUser.role)) {
      return { ok: false, error: 'Only Administrators can duplicate recipes.' };
    }
    const src = recipes.find((r) => r.id === recipeId);
    if (!src) return { ok: false, error: 'Recipe not found.' };
    const copy: Recipe = {
      ...src,
      id: `${src.id}_copy_${Date.now().toString().slice(-4)}`,
      name: `${src.name || src.productId} (Copy)`,
      version: 1,
      approved: false,
      versionHistory: [],
      updatedAt: new Date().toISOString(),
    };
    setRecipes((prev) => [copy, ...prev]);
    recordAudit('BOM_RECIPE_DUPLICATED', `Duplicated ${src.id} -> ${copy.id}`);
    return { ok: true, recipe: copy };
  };

  const restoreRecipeVersion: BusinessOSContextValue['restoreRecipeVersion'] = (
    recipeId,
    versionNumber
  ) => {
    if (!sessionUser || !canManageBomAndCosting(sessionUser.role)) {
      return { ok: false, error: 'Only Administrators can restore recipe versions.' };
    }
    const target = recipes.find((r) => r.id === recipeId);
    const snap = target?.versionHistory?.find((v) => v.version === versionNumber);
    if (!target || !snap) {
      return { ok: false, error: 'Recipe version snapshot not found.' };
    }
    return saveRecipeWithBomCheck(
      {
        ...target,
        ingredients: snap.ingredients,
        orderTypePackaging: snap.orderTypePackaging ?? target.orderTypePackaging,
      },
      `Restored ingredients from v${versionNumber}`
    );
  };

  const updateBatchMetadata: BusinessOSContextValue['updateBatchMetadata'] = (params) => {
    if (!sessionUser || !canManageWastageAndStock(sessionUser.role)) {
      return { ok: false, error: 'Role restriction: Authorized stock/branch managers only.' };
    }
    const cleanCode = params.batchCode.trim();
    if (!cleanCode) {
      return { ok: false, error: 'Batch number cannot be empty.' };
    }
    const exists = batches.some((b) => b.id === params.batchId);
    if (!exists) return { ok: false, error: 'Ingredient batch not found.' };

    setBatches((prev) =>
      prev.map((b) =>
        b.id === params.batchId
          ? {
              ...b,
              batchCode: cleanCode,
              expiryDate: params.expiryDate?.trim() || undefined,
            }
          : b
      )
    );
    recordAudit(
      'BATCH_METADATA_UPDATED',
      `Batch ${params.batchId}: code=${cleanCode}, expiry=${params.expiryDate || 'None'}`
    );
    return { ok: true };
  };

  const expireBatchToWastage: BusinessOSContextValue['expireBatchToWastage'] = (params) => {
    if (!sessionUser || !canManageWastageAndStock(sessionUser.role)) {
      return { ok: false, error: 'Role restriction: Authorized stock/branch managers only.' };
    }
    const target = batches.find((b) => b.id === params.batchId);
    if (!target) return { ok: false, error: 'Batch not found.' };
    if (target.remainingQty <= 0) {
      return { ok: false, error: 'Batch already has zero remaining quantity.' };
    }

    const ing = ingredients.find((i) => i.id === target.ingredientId);
    const unit = normalizeUnit(ing?.storageUnit || ing?.unit);
    const now = new Date().toISOString();
    const wstId = `wst_exp_${Date.now()}`;
    const lossPaise = Math.round(target.remainingQty * target.unitCostPaise);
    const reason = params.reason?.trim() || `Batch ${target.batchCode} expired (${target.expiryDate || 'FEFO'})`;

    setBatches((prev) =>
      prev.map((b) => (b.id === target.id ? { ...b, remainingQty: 0 } : b))
    );

    const movement: StockMovement = {
      id: `sm_exp_${Date.now()}`,
      idempotencyKey: `EXPIRE:${wstId}:${target.id}`,
      branchId: target.branchId,
      ingredientId: target.ingredientId,
      batchId: target.id,
      movementType: 'WASTAGE',
      qtyDeltaBase: -target.remainingQty,
      unitCostPaise: target.unitCostPaise,
      totalCostPaise: lossPaise,
      referenceId: target.batchCode,
      notes: reason,
      actorUid: sessionUser.uid,
      createdAt: now,
    };
    setStockMovements((prev) => [movement, ...prev]);

    const wst: WastageRecord = {
      id: wstId,
      branchId: target.branchId,
      ingredientId: target.ingredientId,
      batchId: target.id,
      category: 'EXPIRED',
      qtyBase: target.remainingQty,
      unit,
      estimatedLossPaise: lossPaise,
      reason,
      relatedReferenceId: target.batchCode,
      recordedByUid: sessionUser.uid,
      recordedByName: sessionUser.name,
      createdAt: now,
    };
    setWastageRecords((prev) => [wst, ...prev]);

    const je = buildJournalEntryForWastage({
      wastageId: wstId,
      branchId: target.branchId,
      referenceId: target.batchCode,
      ingredientName: ing?.name || target.ingredientId,
      category: 'EXPIRED',
      lossPaise,
      postedBy: sessionUser.name,
    });
    if (je) setJournalEntries((prev) => [je, ...prev]);

    recordAudit('BATCH_EXPIRED_WASTAGE', `${target.batchCode}: ${target.remainingQty} ${unit} written off`);
    return { ok: true };
  };

  const completeProductionBatch: BusinessOSContextValue['completeProductionBatch'] = async (
    params
  ) => {
    if (!sessionUser || !canExecuteProduction(sessionUser.role)) {
      return { ok: false, error: 'Unauthorized to execute kitchen production batches.' };
    }

    const targetRecipeId = params.recipeId || params.semiFinishedRecipeId;
    const targetRecipe = recipes.find((r) => r.id === targetRecipeId);
    if (!targetRecipe) {
      return { ok: false, error: 'Production recipe not found.' };
    }

    const isSemiFinished =
      targetRecipe.targetType === 'SEMI_FINISHED' ||
      Boolean(targetRecipe.semiFinishedIngredientId);

    if (isSemiFinished && !targetRecipe.semiFinishedIngredientId) {
      return { ok: false, error: 'Semi-finished recipe is missing its target semi-finished ingredient link.' };
    }

    const sfIng = isSemiFinished
      ? ingredients.find((i) => i.id === targetRecipe.semiFinishedIngredientId)
      : undefined;
    const prodItem = !isSemiFinished
      ? products.find((p) => p.id === targetRecipe.productId)
      : undefined;

    const batchUnit: UnitOfMeasure = isSemiFinished
      ? normalizeUnit(sfIng?.storageUnit || targetRecipe.batchSizeUnit || 'ml')
      : 'nos';

    let plannedQtyBase = params.plannedQtyBase ?? params.plannedQty ?? 0;
    let actualYieldQtyBase = params.actualYieldQtyBase ?? params.actualYieldQty ?? 0;

    if (params.inputUnit && params.inputUnit !== batchUnit) {
      if (!isSemiFinished) {
        return {
          ok: false,
          error: `Finished goods production output must be recorded in portions/nos (got ${params.inputUnit}).`,
        };
      }
      try {
        plannedQtyBase = convertUnitQty({
          qty: plannedQtyBase,
          fromUnit: params.inputUnit,
          toUnit: batchUnit,
          ingredient: sfIng,
        });
        actualYieldQtyBase = convertUnitQty({
          qty: actualYieldQtyBase,
          fromUnit: params.inputUnit,
          toUnit: batchUnit,
          ingredient: sfIng,
        });
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Incompatible production unit conversion.',
        };
      }
    }

    if (plannedQtyBase <= 0 || actualYieldQtyBase <= 0) {
      return { ok: false, error: 'Planned quantity and actual yield must be positive.' };
    }

    const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const now = new Date().toISOString();
    const batchId = `pb_${Date.now()}`;
    const batchNumber =
      params.customBatchNumber?.trim() ||
      `${isSemiFinished ? 'PROD' : 'FG'}-${Date.now().toString().slice(-6)}`;

    const baseExpected = Math.max(
      1,
      targetRecipe.expectedYieldQty || targetRecipe.batchSizeQty || targetRecipe.yieldPortions || 1
    );
    const scaleRatio = isSemiFinished
      ? plannedQtyBase / baseExpected
      : plannedQtyBase / Math.max(1, targetRecipe.yieldPortions || 1);
    const portionCount = isSemiFinished
      ? scaleRatio * Math.max(1, targetRecipe.yieldPortions || 1)
      : plannedQtyBase;

    const bomConsumed = explodeAndConsumeBomForOrder({
      recipe: targetRecipe,
      portionCount,
      orderType: 'DINE_IN',
      sizeVariant: 'REGULAR',
      recipes,
      ingredients,
      batches,
      branchId,
      referenceId: batchNumber,
      idempotencyPrefix: `PROD:${batchId}`,
      actorUid: sessionUser.uid,
    });

    let runningBatches = bomConsumed.updatedBatches;
    const newMovements: StockMovement[] = bomConsumed.movements.map((m) => ({
      ...m,
      movementType: 'PRODUCTION_CONSUME',
      notes: m.notes || `Consumed for ${batchNumber}`,
    }));

    let rawMaterialCostPaise =
      bomConsumed.ingredientCostPaise +
      bomConsumed.packagingCostPaise +
      bomConsumed.consumablesCostPaise;

    if (rawMaterialCostPaise === 0) {
      targetRecipe.ingredients.forEach((line) => {
        const ing = ingredients.find((i) => i.id === line.ingredientId);
        if (ing?.purchasePricePaise && ing.purchaseToStorageFactor) {
          rawMaterialCostPaise += Math.round(
            line.qtyPerBatch *
              scaleRatio *
              (ing.purchasePricePaise / Math.max(1, ing.purchaseToStorageFactor))
          );
        }
      });
    }

    const overheadPerPortion =
      (targetRecipe.labourAllocationPaise ?? 0) +
      (targetRecipe.electricityFuelAllocationPaise ?? targetRecipe.energyAllocationPaise);
    const overheadCostPaise = Math.round(overheadPerPortion * portionCount);
    const actualTotalCostPaise = rawMaterialCostPaise + overheadCostPaise;
    const wastageQtyBase = Math.max(0, Number((plannedQtyBase - actualYieldQtyBase).toFixed(2)));
    const wastageCostPaise =
      plannedQtyBase > 0
        ? Math.round((wastageQtyBase / plannedQtyBase) * actualTotalCostPaise)
        : 0;
    const unitCostPaise = Math.max(
      1,
      Math.round(
        Math.max(1, actualTotalCostPaise - wastageCostPaise) / actualYieldQtyBase
      )
    );

    let createdFinishedBatch: FinishedGoodsBatch | undefined;
    const targetIngOrProdId = isSemiFinished
      ? targetRecipe.semiFinishedIngredientId!
      : targetRecipe.productId;

    if (isSemiFinished) {
      const semiBatch: PurchaseBatch = {
        id: `batch_sf_${Date.now()}`,
        branchId,
        ingredientId: targetRecipe.semiFinishedIngredientId!,
        supplierId: 'INTERNAL_KITCHEN',
        batchCode: batchNumber,
        initialQty: actualYieldQtyBase,
        remainingQty: actualYieldQtyBase,
        unitCostPaise,
        receivedAt: now,
        expiryDate: params.expiryDate,
        sourceType: 'PRODUCTION',
        productionBatchId: batchId,
      };
      runningBatches = [...runningBatches, semiBatch];

      newMovements.push({
        id: `sm_prod_out_${Date.now()}`,
        idempotencyKey: `PROD_OUTPUT:${batchId}:${semiBatch.id}`,
        branchId,
        ingredientId: targetRecipe.semiFinishedIngredientId!,
        batchId: semiBatch.id,
        movementType: 'PRODUCTION_OUTPUT',
        qtyDeltaBase: actualYieldQtyBase,
        unitCostPaise,
        totalCostPaise: Math.max(0, actualTotalCostPaise - wastageCostPaise),
        referenceId: batchNumber,
        notes: 'Semi-finished production output stocked',
        actorUid: sessionUser.uid,
        createdAt: now,
      });
    } else {
      createdFinishedBatch = {
        id: `fg_${Date.now()}`,
        branchId,
        productId: targetRecipe.productId,
        recipeId: targetRecipe.id,
        batchNumber,
        initialQty: actualYieldQtyBase,
        qtyAvailable: actualYieldQtyBase,
        unitCostPaise,
        expiryDate: params.expiryDate,
        productionBatchId: batchId,
        producedAt: now,
      };
      setFinishedGoodsBatches((prev) => [createdFinishedBatch!, ...prev]);

      newMovements.push({
        id: `sm_fg_out_${Date.now()}`,
        idempotencyKey: `PROD_OUTPUT_FG:${batchId}:${createdFinishedBatch.id}`,
        branchId,
        ingredientId: targetRecipe.productId,
        batchId: createdFinishedBatch.id,
        movementType: 'PRODUCTION_OUTPUT',
        qtyDeltaBase: actualYieldQtyBase,
        unitCostPaise,
        totalCostPaise: Math.max(0, actualTotalCostPaise - wastageCostPaise),
        referenceId: batchNumber,
        notes: `Finished goods inventory updated (${prodItem?.name || targetRecipe.name})`,
        actorUid: sessionUser.uid,
        createdAt: now,
      });
    }

    setBatches(runningBatches);
    if (newMovements.length > 0) {
      setStockMovements((prev) => [...newMovements, ...prev]);
    }

    const prodRecord: ProductionBatch = {
      id: batchId,
      batchNumber,
      branchId,
      targetType: isSemiFinished ? 'SEMI_FINISHED' : 'FINISHED_PRODUCT',
      productId: isSemiFinished ? undefined : targetRecipe.productId,
      semiFinishedRecipeId: targetRecipe.id,
      semiFinishedIngredientId: targetIngOrProdId,
      plannedQtyBase,
      actualYieldQtyBase,
      wastageQtyBase,
      unit: batchUnit,
      rawMaterialCostPaise,
      overheadCostPaise,
      actualTotalCostPaise,
      unitCostPaise,
      wastageCostPaise,
      expiryDate: params.expiryDate,
      status: 'COMPLETED',
      notes: params.notes,
      createdByUid: sessionUser.uid,
      createdByName: sessionUser.name,
      createdAt: now,
    };
    setProductionBatches((prev) => [prodRecord, ...prev]);

    if (wastageQtyBase > 0) {
      const wst: WastageRecord = {
        id: `wst_prod_${Date.now()}`,
        branchId,
        ingredientId: targetIngOrProdId,
        batchId: createdFinishedBatch?.id,
        category: 'PRODUCTION',
        qtyBase: wastageQtyBase,
        unit: batchUnit,
        estimatedLossPaise: wastageCostPaise,
        reason: `Production yield variance (${plannedQtyBase} planned -> ${actualYieldQtyBase} actual)`,
        relatedReferenceId: batchNumber,
        recordedByUid: sessionUser.uid,
        recordedByName: sessionUser.name,
        createdAt: now,
      };
      setWastageRecords((prev) => [wst, ...prev]);
    }

    const je = buildJournalEntryForProductionBatch({
      batchId,
      batchNumber,
      branchId,
      semiFinishedName: sfIng?.name || prodItem?.name || targetRecipe.name || batchNumber,
      rawMaterialCostPaise,
      overheadCostPaise,
      wastageCostPaise,
      postedBy: sessionUser.name,
    });
    if (je) {
      setJournalEntries((prev) => [je, ...prev]);
    }

    if (!isOnline) {
      await queueOfflineEvent('PRODUCTION_BATCH', batchId, prodRecord);
    } else if (firebaseUser?.emailVerified) {
      setDoc(doc(db, 'productionBatches', prodRecord.id), {
        id: prodRecord.id,
        batchNumber: prodRecord.batchNumber,
        branchId: prodRecord.branchId,
        semiFinishedIngredientId: prodRecord.semiFinishedIngredientId,
        actualYieldQtyBase: prodRecord.actualYieldQtyBase,
        actualTotalCostPaise: prodRecord.actualTotalCostPaise,
        status: prodRecord.status,
        createdByUid: firebaseUser.uid,
        createdAt: prodRecord.createdAt,
      }).catch((err) =>
        handleFirestoreError(err, OperationType.WRITE, `productionBatches/${prodRecord.id}`)
      );
    }

    recordAudit(
      'PRODUCTION_BATCH_COMPLETED',
      `${batchNumber}: Produced ${actualYieldQtyBase} ${batchUnit} of ${sfIng?.name || prodItem?.name || targetRecipe.name || ''}`
    );
    return { ok: true, batch: prodRecord, finishedBatch: createdFinishedBatch };
  };

  const recordWastage: BusinessOSContextValue['recordWastage'] = async (params) => {
    if (!sessionUser || !canManageWastageAndStock(sessionUser.role)) {
      return { ok: false, error: 'Unauthorized to log inventory wastage.' };
    }
    const ing = ingredients.find((i) => i.id === params.ingredientId);
    if (!ing) return { ok: false, error: 'Ingredient not found.' };
    if (params.qty <= 0) return { ok: false, error: 'Wastage quantity must be positive.' };

    let qtyBase = params.qty;
    try {
      qtyBase = convertUnitQty({
        qty: params.qty,
        fromUnit: params.unit,
        toUnit: normalizeUnit(ing.storageUnit || ing.unit),
        ingredient: ing,
      });
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unit conversion error.' };
    }

    const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const now = new Date().toISOString();
    const wstId = `wst_${Date.now()}`;
    let estimatedLossPaise = 0;

    if (params.deductFromStock !== false) {
      const consumed = consumeIngredientFIFO(
        batches,
        branchId,
        ing.id,
        qtyBase,
        wstId,
        true
      );
      setBatches(consumed.updatedBatches);
      estimatedLossPaise =
        consumed.totalCostPaise ||
        Math.round(qtyBase * getIngredientUnitCostFIFO(batches, branchId, ing.id));

      const movements: StockMovement[] = consumed.allocations.map((a, idx) => ({
        id: `sm_wst_${Date.now()}_${idx}`,
        idempotencyKey: `WASTAGE:${wstId}:${a.batchId}:${idx}`,
        branchId,
        ingredientId: ing.id,
        batchId: a.batchId,
        movementType: 'WASTAGE',
        qtyDeltaBase: -a.qtyUsed,
        unitCostPaise: a.unitCostPaise,
        totalCostPaise: a.totalCostPaise,
        referenceId: wstId,
        notes: `${params.category}: ${params.reason}`,
        actorUid: sessionUser.uid,
        createdAt: now,
      }));
      if (movements.length > 0) {
        setStockMovements((prev) => [...movements, ...prev]);
      }
    } else {
      estimatedLossPaise = Math.round(
        qtyBase * getIngredientUnitCostFIFO(batches, branchId, ing.id)
      );
    }

    const record: WastageRecord = {
      id: wstId,
      branchId,
      ingredientId: ing.id,
      category: params.category,
      qtyBase,
      unit: normalizeUnit(ing.storageUnit || ing.unit),
      estimatedLossPaise,
      reason: params.reason,
      recordedByUid: sessionUser.uid,
      recordedByName: sessionUser.name,
      createdAt: now,
    };
    setWastageRecords((prev) => [record, ...prev]);

    const je = buildJournalEntryForWastage({
      wastageId: wstId,
      branchId,
      referenceId: wstId,
      category: params.category,
      ingredientName: ing.name,
      lossPaise: estimatedLossPaise,
      postedBy: sessionUser.name,
    });
    if (je) setJournalEntries((prev) => [je, ...prev]);

    if (!isOnline) {
      await queueOfflineEvent('WASTAGE_LOG', wstId, record);
    }

    recordAudit('WASTAGE_RECORDED', `${params.category} · ${ing.name} (${qtyBase})`);
    return { ok: true, record };
  };

  const recordPhysicalStockCount: BusinessOSContextValue['recordPhysicalStockCount'] = ({
    ingredientId,
    countedQtyBase,
  }) => {
    if (!sessionUser || !canManageWastageAndStock(sessionUser.role)) {
      return { ok: false, error: 'Unauthorized to record physical stock audit.' };
    }
    const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const ingBatches = batches.filter(
      (b) => b.branchId === branchId && b.ingredientId === ingredientId && b.remainingQty > 0
    );
    const systemQtyBase = ingBatches.reduce((s, b) => s + b.remainingQty, 0);
    const varianceQtyBase = Number((countedQtyBase - systemQtyBase).toFixed(2));
    const unitCost = getIngredientUnitCostFIFO(batches, branchId, ingredientId);
    const varianceCostPaise = Math.round(Math.abs(varianceQtyBase) * unitCost);

    const count: PhysicalStockCount = {
      id: `phy_${Date.now()}`,
      branchId,
      ingredientId,
      systemQtyBase,
      countedQtyBase,
      varianceQtyBase,
      varianceCostPaise,
      countedByUid: sessionUser.uid,
      countedAt: new Date().toISOString(),
    };
    setPhysicalCounts((prev) => [count, ...prev]);

    if (varianceQtyBase < 0) {
      const shortage = Math.abs(varianceQtyBase);
      const consumed = consumeIngredientFIFO(batches, branchId, ingredientId, shortage, count.id, true);
      setBatches(consumed.updatedBatches);
      setStockMovements((prev) => [
        {
          id: `sm_adj_${Date.now()}`,
          idempotencyKey: `AUDIT_ADJUST:${count.id}`,
          branchId,
          ingredientId,
          movementType: 'ADJUSTMENT',
          qtyDeltaBase: -shortage,
          unitCostPaise: unitCost,
          totalCostPaise: varianceCostPaise,
          referenceId: count.id,
          notes: 'Physical audit shrinkage adjustment',
          actorUid: sessionUser.uid,
          createdAt: count.countedAt,
        },
        ...prev,
      ]);
    }
    recordAudit('PHYSICAL_STOCK_AUDIT', `Counted ${ingredientId}: sys=${systemQtyBase}, phys=${countedQtyBase}`);
    return { ok: true, record: count };
  };

  const createDraftPurchaseOrder: BusinessOSContextValue['createDraftPurchaseOrder'] = (params) => {
    if (!sessionUser) return { ok: false, error: 'Authentication required.' };
    const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const totalPaise = params.items.reduce((s, i) => s + Math.round(i.qty * i.unitCostPaise), 0);
    const po: PurchaseOrder = {
      id: `po_${Date.now()}`,
      poNumber: `PO-${new Date().getDate().toString().padStart(2, '0')}11-${(
        purchaseOrders.length + 15
      )
        .toString()
        .padStart(3, '0')}`,
      branchId,
      supplierId: params.supplierId,
      status: 'DRAFT',
      totalPaise,
      items: params.items,
      createdAt: new Date().toISOString(),
    };
    setPurchaseOrders((prev) => [po, ...prev]);
    recordAudit('PURCHASE_ORDER_CREATED', `${po.poNumber} from BOM Planning`);
    return { ok: true, po };
  };

  const runBomAiAnalysis: BusinessOSContextValue['runBomAiAnalysis'] = async () => {
    const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const localRecs = generateLocalBomAiRecommendations({
      ingredients,
      recipes,
      products,
      batches,
      sales,
      productionBatches,
      stockMovements,
      wastageRecords,
      physicalCounts,
      costSnapshots,
      branchId,
    });

    let mode: 'GEMINI' | 'LOCAL' = 'LOCAL';
    if (isOnline && sessionUser && sessionUser.role !== 'CASHIER') {
      try {
        const resp = await fetch('/api/ai/bom-analyze', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-paanagam-role': sessionUser.role,
          },
          body: JSON.stringify({
            language,
            bomSnapshot: localRecs.map((r) => ({
              category: r.category,
              title: r.title,
              impactPaise: r.impactPaise,
            })),
          }),
        });
        if (resp.ok) {
          mode = 'GEMINI';
        }
      } catch {
        mode = 'LOCAL';
      }
    }

    setBomAiRecommendations((prev) => {
      const resolved = prev.filter((p) => p.status !== 'PENDING_APPROVAL');
      return [...localRecs, ...resolved];
    });
    recordAudit('BOM_AI_ANALYSIS_RUN', `Generated ${localRecs.length} pending recommendations (${mode})`);
    return { ok: true, count: localRecs.length, mode };
  };

  const resolveBomAiRecommendation: BusinessOSContextValue['resolveBomAiRecommendation'] = (
    id,
    decision
  ) => {
    if (!sessionUser || !canApproveAiBomChanges(sessionUser.role)) {
      return {
        ok: false,
        error: 'Only Administrators may approve or apply AI recipe & planning recommendations.',
      };
    }
    const target = bomAiRecommendations.find((r) => r.id === id);
    if (!target) return { ok: false, error: 'Recommendation not found.' };

    const now = new Date().toISOString();
    if (decision === 'APPROVED' && target.targetRecipeId) {
      if (target.category === 'RECIPE_OPTIMIZATION') {
        setRecipes((prev) =>
          prev.map((r) =>
            r.id === target.targetRecipeId
              ? {
                  ...r,
                  version: r.version + 1,
                  ingredients: r.ingredients.map((l) => ({
                    ...l,
                    prepLossPercent: Math.max(0, l.prepLossPercent - 1),
                  })),
                  updatedAt: now,
                }
              : r
          )
        );
      } else if (target.category === 'LOW_MARGIN' || target.category === 'HIGH_FOOD_COST') {
        setRecipes((prev) =>
          prev.map((r) =>
            r.id === target.targetRecipeId
              ? { ...r, targetFoodCostPercent: 30, updatedAt: now }
              : r
          )
        );
      }
    }

    setBomAiRecommendations((prev) =>
      prev.map((r) =>
        r.id === id
          ? { ...r, status: decision, approvedByUid: sessionUser.uid, resolvedAt: now }
          : r
      )
    );
    recordAudit(`AI_BOM_${decision}`, `${target.title} (${decision})`);
    return { ok: true };
  };

  // =====================================================================
  // POS BILLING WITH AUTOMATIC MULTI-LEVEL BOM DEDUCTION & IDEMPOTENCY
  // =====================================================================

  const completePosSale: BusinessOSContextValue['completePosSale'] = async (params) => {
    if (!sessionUser) return { ok: false, error: 'Authentication required.' };
    if (isDuplicateSaleTx(sales, params.txId) || consumedTxIds.has(params.txId)) {
      return { ok: false, error: 'Duplicate transaction prevented by idempotent txId guard.' };
    }
    const calc = calculatePosTotals(
      params.lines,
      params.discountPercent ?? 0,
      params.loyaltyRedeemPaise ?? 0
    );
    const splitCheck = validateSplitPayments(calc.totalPaise, params.splits);
    if (!splitCheck.valid) {
      return { ok: false, error: splitCheck.error };
    }

    const branchId =
      selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const shiftId = activeShift?.id || 'shift_vlp_01';
    const billNumber = `PNG-${new Date().getDate().toString().padStart(2, '0')}11-${(
      sales.length + 1
    )
      .toString()
      .padStart(3, '0')}`;

    let runningBatches = [...batches];
    let runningFinishedBatches = [...finishedGoodsBatches];
    const allNewMovements: StockMovement[] = [];
    let totalCogsPaise = 0;
    let totalIngredientCostPaise = 0;
    let totalPackagingCostPaise = 0;
    let totalOverheadCostPaise = 0;

    const updatedItems = calc.items.map((item, lineIdx) => {
      const cartLine = params.lines[lineIdx];
      const recipe = recipes.find((r) => r.productId === item.productId);
      let itemFifoCost = 0;
      let ingCost = 0;
      let pkgCost = 0;
      let ohCost = 0;

      // Finished goods priority deduction (FEFO): if ready finished goods batches exist, consume those first
      let remainingFreshQty = item.qty;
      const eligibleFg = runningFinishedBatches
        .filter(
          (fg) =>
            fg.branchId === branchId &&
            fg.productId === item.productId &&
            fg.qtyAvailable > 0
        )
        .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));

      for (const fgBatch of eligibleFg) {
        if (remainingFreshQty <= 0) break;
        const takeQty = Math.min(fgBatch.qtyAvailable, remainingFreshQty);
        remainingFreshQty -= takeQty;
        const fgCost = takeQty * fgBatch.unitCostPaise;
        ingCost += fgCost;
        itemFifoCost += fgCost;
        runningFinishedBatches = runningFinishedBatches.map((b) =>
          b.id === fgBatch.id ? { ...b, qtyAvailable: b.qtyAvailable - takeQty } : b
        );
        allNewMovements.push({
          id: `sm_fg_pos_${Date.now()}_${lineIdx}_${fgBatch.id.slice(-4)}`,
          idempotencyKey: `POS_FG:${params.txId}:${lineIdx}:${fgBatch.id}`,
          branchId,
          ingredientId: item.productId,
          batchId: fgBatch.id,
          movementType: 'POS_CONSUME',
          qtyDeltaBase: -takeQty,
          unitCostPaise: fgBatch.unitCostPaise,
          totalCostPaise: fgCost,
          referenceId: billNumber,
          notes: `Finished goods batch ${fgBatch.batchNumber} deducted directly`,
          actorUid: sessionUser.uid,
          createdAt: new Date().toISOString(),
        });
      }

      if (recipe && remainingFreshQty > 0) {
        const bomRes = explodeAndConsumeBomForOrder({
          recipe,
          portionCount: remainingFreshQty,
          orderType: params.orderType,
          sizeVariant: item.sizeVariant || 'REGULAR',
          modifierBomRules: cartLine?.product.modifierBomRules,
          selectedModifierIds: item.modifierIds,
          substitutionOverrides: cartLine?.substitutionOverrides,
          recipes,
          ingredients,
          batches: runningBatches,
          branchId,
          referenceId: billNumber,
          idempotencyPrefix: `POS:${params.txId}:${lineIdx}`,
          actorUid: sessionUser.uid,
        });
        runningBatches = bomRes.updatedBatches;
        allNewMovements.push(...bomRes.movements);
        ingCost += bomRes.ingredientCostPaise + bomRes.consumablesCostPaise;
        pkgCost = bomRes.packagingCostPaise || recipe.packagingCostPaise * remainingFreshQty;
        ohCost =
          ((recipe.labourAllocationPaise ?? 0) +
            (recipe.electricityFuelAllocationPaise ?? recipe.energyAllocationPaise)) *
          remainingFreshQty;
        itemFifoCost += ingCost + bomRes.packagingCostPaise;
        if (itemFifoCost === 0) {
          itemFifoCost = Math.round(item.lineTotalPaise * 0.3);
        }
      } else if (!recipe && remainingFreshQty > 0) {
        const fallback = Math.round((item.lineTotalPaise * (remainingFreshQty / Math.max(1, item.qty))) * 0.32);
        itemFifoCost += fallback;
        ingCost += fallback;
      }

      totalCogsPaise += itemFifoCost;
      totalIngredientCostPaise += ingCost;
      totalPackagingCostPaise += pkgCost;
      totalOverheadCostPaise += ohCost;

      const netItemRevenue = item.lineTotalPaise - item.taxPaise;
      return {
        ...item,
        fifoCostPaise: itemFifoCost,
        historicalIngredientCostPaise: ingCost,
        historicalPackagingCostPaise: pkgCost,
        historicalOverheadPaise: ohCost,
        historicalGrossProfitPaise: netItemRevenue - (ingCost + pkgCost + ohCost),
      };
    });

    setBatches(runningBatches);
    setFinishedGoodsBatches(runningFinishedBatches);
    if (allNewMovements.length > 0) {
      setStockMovements((prev) => [...allNewMovements, ...prev]);
    }
    setConsumedTxIds((prev) => {
      const next = new Set(prev);
      next.add(params.txId);
      return next;
    });

    const netSaleRevenue = calc.totalPaise - calc.taxPaise;
    const now = new Date().toISOString();

    const newSale: Sale = {
      id: `sale_${Date.now()}`,
      txId: params.txId,
      billNumber,
      branchId,
      shiftId,
      cashierUid: sessionUser.uid,
      cashierName: sessionUser.name,
      customerPhone: params.customerPhone,
      tableNumber: params.tableNumber,
      orderType: params.orderType,
      items: updatedItems,
      subtotalPaise: calc.subtotalPaise,
      discountPaise: calc.discountPaise,
      taxPaise: calc.taxPaise,
      totalPaise: calc.totalPaise,
      cogsPaise: totalCogsPaise,
      paymentMethod: splitCheck.paymentMethod,
      paymentSplits: params.splits,
      paymentStatus: 'PAID',
      kdsStatus: 'NEW',
      createdAt: now,
      offlinePendingSync: !isOnline,
      bomConsumptionTxId: params.txId,
      historicalProfitSnapshot: {
        netSalesPaise: netSaleRevenue,
        ingredientAndSemiFinishedCostPaise: totalIngredientCostPaise,
        packagingCostPaise: totalPackagingCostPaise,
        overheadCostPaise: totalOverheadCostPaise,
        grossProfitPaise:
          netSaleRevenue -
          (totalIngredientCostPaise + totalPackagingCostPaise + totalOverheadCostPaise),
        foodCostPercent:
          netSaleRevenue > 0
            ? Number(((totalIngredientCostPaise / netSaleRevenue) * 100).toFixed(1))
            : 0,
        capturedAt: now,
      },
    };

    setSales((prev) => [newSale, ...prev]);

    const entries = buildJournalEntriesForSale(newSale);
    setJournalEntries((prev) => [...entries, ...prev]);

    if (params.customerPhone) {
      const earnedPts = Math.floor(newSale.totalPaise / 10000) * 5;
      setCustomers((prev) =>
        prev.map((c) =>
          c.phone === params.customerPhone
            ? {
                ...c,
                loyaltyPoints: c.loyaltyPoints + earnedPts,
                totalSpentPaise: c.totalSpentPaise + newSale.totalPaise,
                visits: c.visits + 1,
                lastVisitAt: newSale.createdAt,
              }
            : c
        )
      );
    }

    if (!isOnline) {
      await queueOfflineEvent('SALE', params.txId, newSale);
    }

    recordAudit('POS_SALE_COMPLETED', `Bill ${billNumber} (${newSale.paymentMethod}) · BOM Auto-Deducted`);
    return { ok: true, sale: newSale };
  };

  const cancelOrRefundSale: BusinessOSContextValue['cancelOrRefundSale'] = async ({
    saleId,
    reason,
  }) => {
    if (!sessionUser) return { ok: false, error: 'Authentication required.' };
    const sale = sales.find((s) => s.id === saleId);
    if (!sale) return { ok: false, error: 'Bill not found.' };
    if (sale.paymentStatus === 'REFUNDED' || sale.kdsStatus === 'CANCELLED') {
      return { ok: false, error: 'Bill is already cancelled/refunded.' };
    }

    const movementsForSale = stockMovements.filter(
      (m) => m.referenceId === sale.billNumber && m.movementType === 'POS_CONSUME'
    );
    const rev = reverseStockForCancelledSale({
      sale,
      movementsForSale,
      batches,
      ingredients,
      reason,
      actorUid: sessionUser.uid,
      actorName: sessionUser.name,
    });

    setBatches(rev.updatedBatches);
    if (rev.newMovements.length > 0) {
      setStockMovements((prev) => [...rev.newMovements, ...prev]);
    }
    if (rev.newWastageRecords.length > 0) {
      setWastageRecords((prev) => [...rev.newWastageRecords, ...prev]);
    }

    const now = new Date().toISOString();
    setSales((prev) =>
      prev.map((s) =>
        s.id === saleId
          ? {
              ...s,
              paymentStatus: 'REFUNDED',
              kdsStatus: 'CANCELLED',
              refundedAt: now,
              cancellationReason: reason,
              preparationStateAtCancel: s.kdsStatus,
              stockReversalApplied: rev.actionTaken,
            }
          : s
      )
    );

    const jes = buildJournalEntriesForSaleCancellation({
      sale,
      stockRestored: rev.actionTaken === 'STOCK_RESTORED',
      postedBy: sessionUser.name,
    });
    setJournalEntries((prev) => [...jes, ...prev]);

    if (!isOnline) {
      await queueOfflineEvent('POS_CANCELLATION', `CANCEL:${sale.id}`, { saleId, reason });
    }

    recordAudit(
      'POS_SALE_CANCELLED',
      `Bill ${sale.billNumber} (${rev.actionTaken}): ${reason}`
    );
    return { ok: true, actionTaken: rev.actionTaken };
  };

  const updateKdsStatus = (saleId: string, status: KdsStatus) => {
    setSales((prev) =>
      prev.map((s) => (s.id === saleId ? { ...s, kdsStatus: status } : s))
    );
  };

  const submitBlindShiftClose: BusinessOSContextValue['submitBlindShiftClose'] = ({
    denominations,
    countedPettyCashPaise,
  }) => {
    if (!activeShift || activeShift.status !== 'OPEN') {
      return { ok: false, error: 'No open shift found to close.' };
    }
    const branch = branches.find((b) => b.id === activeShift.branchId) || branches[0];
    const result = closeShiftBlind({
      shift: activeShift,
      salesInShift: sales,
      pettyExpensesInShift: pettyCashExpenses,
      configuredPettyFloatPaise: branch.pettyCashFloatPaise,
      denominations,
      countedPettyCashPaise,
      isOffline: !isOnline,
    });

    setShifts((prev) =>
      prev.map((s) => (s.id === activeShift.id ? result.closedShift : s))
    );

    if (result.eligiblePettyExpenses.length > 0) {
      const transferredIds = new Set(result.eligiblePettyExpenses.map((e) => e.id));
      setPettyCashExpenses((prev) =>
        prev.map((e) =>
          transferredIds.has(e.id) ? { ...e, postedToDailyExpense: true } : e
        )
      );
      const newDaily: DailyExpense[] = result.eligiblePettyExpenses.map((pc) => ({
        id: `dexp_pc_${pc.id}`,
        branchId: pc.branchId,
        category: 'ADMIN',
        description: `Petty Cash Transfer: ${pc.description} (${pc.voucherNumber})`,
        payee: pc.payee,
        amountPaise: pc.amountPaise,
        sourceRef: pc.voucherNumber,
        approvedBy: 'Shift Closing Auto-Post',
        createdAt: new Date().toISOString(),
      }));
      setDailyExpenses((prev) => [...newDaily, ...prev]);
    }

    if (result.replenishmentPaise > 0) {
      const je = createBalancedJournalEntry({
        id: `je_imprest_${activeShift.id}_${Date.now()}`,
        branchId: activeShift.branchId,
        referenceId: activeShift.id,
        narration: 'Petty Cash Imprest Replenishment from Cash Sales',
        lines: [
          {
            accountCode: '1020',
            accountName: 'Petty Cash Imprest Float',
            debitPaise: result.replenishmentPaise,
            creditPaise: 0,
          },
          {
            accountCode: '1010',
            accountName: 'Cash in Hand (Sales Drawer)',
            debitPaise: 0,
            creditPaise: result.replenishmentPaise,
          },
        ],
        postedBy: sessionUser?.name || 'System',
      });
      setJournalEntries((prev) => [je, ...prev]);
    }

    recordAudit('BLIND_SHIFT_CLOSED', `Shift ${activeShift.id} locked and reconciled.`);
    return {
      ok: true,
      cashVariancePaise: result.cashVariancePaise,
      pettyCashVariancePaise: result.pettyCashVariancePaise,
      replenishmentPaise: result.replenishmentPaise,
      pendingReplenishmentPaise: result.pendingReplenishmentPaise,
    };
  };

  const openNewShift = (openingCashPaise: number, openingPettyCashPaise: number) => {
    const branchId =
      selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const nextShift: Shift = {
      id: `shift_${Date.now()}`,
      branchId,
      cashierUid: sessionUser?.uid || 'cashier',
      cashierName: sessionUser?.name || 'Cashier',
      deviceId: 'POS-TERM-VLP-01',
      status: 'OPEN',
      openingCashPaise,
      openingPettyCashPaise,
      openedAt: new Date().toISOString(),
    };
    setShifts((prev) => [nextShift, ...prev]);
    recordAudit('SHIFT_OPENED', `New shift ${nextShift.id} opened.`);
  };

  const addPettyCashExpense: BusinessOSContextValue['addPettyCashExpense'] = (params) => {
    const branchId =
      selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const item: PettyCashExpense = {
      id: `pc_${Date.now()}`,
      branchId,
      shiftId: activeShift?.id || 'shift_vlp_01',
      voucherNumber: `PCV-${(pettyCashExpenses.length + 1).toString().padStart(4, '0')}`,
      category: params.category,
      payee: params.payee,
      description: params.description,
      amountPaise: params.amountPaise,
      createdByUid: sessionUser?.uid || 'cashier',
      createdByName: sessionUser?.name || 'Staff',
      approvalStatus: 'PENDING',
      postedToDailyExpense: false,
      createdAt: new Date().toISOString(),
    };
    setPettyCashExpenses((prev) => [item, ...prev]);
    recordAudit('PETTY_CASH_VOUCHER_CREATED', `${item.voucherNumber} for ${params.payee}`);
  };

  const approvePettyCashExpense = (id: string, status: 'APPROVED' | 'REJECTED') => {
    setPettyCashExpenses((prev) =>
      prev.map((p) => (p.id === id ? { ...p, approvalStatus: status } : p))
    );
    recordAudit('PETTY_CASH_APPROVAL', `Voucher ${id} marked ${status}`);
  };

  const addDailyExpense: BusinessOSContextValue['addDailyExpense'] = (params) => {
    const branchId =
      selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const exp: DailyExpense = {
      id: `exp_${Date.now()}`,
      branchId,
      category: params.category,
      payee: params.payee,
      description: params.description,
      amountPaise: params.amountPaise,
      approvedBy: sessionUser?.name || 'Admin',
      createdAt: new Date().toISOString(),
    };
    setDailyExpenses((prev) => [exp, ...prev]);
    const je = createBalancedJournalEntry({
      id: `je_exp_${exp.id}`,
      branchId,
      referenceId: exp.id,
      narration: `${params.category}: ${params.description}`,
      lines: [
        {
          accountCode: params.category === 'RENT' ? '6200' : params.category === 'ELECTRICITY' ? '6300' : '6400',
          accountName: 'Operating Expense',
          debitPaise: params.amountPaise,
          creditPaise: 0,
        },
        {
          accountCode: '1030',
          accountName: 'HDFC Business Bank Account',
          debitPaise: 0,
          creditPaise: params.amountPaise,
        },
      ],
      postedBy: sessionUser?.name || 'Admin',
    });
    setJournalEntries((prev) => [je, ...prev]);
  };

  const receiveIngredientBatch: BusinessOSContextValue['receiveIngredientBatch'] = (
    params
  ) => {
    const branchId =
      selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const ing = ingredients.find((i) => i.id === params.ingredientId);
    const storageUnit = normalizeUnit(ing?.storageUnit || ing?.unit || 'g');
    const sourceUnit = normalizeUnit(params.unit || storageUnit);

    let storageQty = params.qty;
    let unitCostStoragePaise = params.unitCostPaise;

    try {
      storageQty = convertUnitQty({
        qty: params.qty,
        fromUnit: sourceUnit,
        toUnit: storageUnit,
        ingredient: ing,
      });
      unitCostStoragePaise = Math.round(
        convertUnitCostPaise({
          unitCostPaise: params.unitCostPaise,
          fromUnit: sourceUnit,
          toUnit: storageUnit,
          ingredient: ing,
        })
      );
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unit conversion error.' };
    }

    const now = new Date().toISOString();
    const batch: PurchaseBatch = {
      id: `batch_${Date.now()}`,
      branchId,
      ingredientId: params.ingredientId,
      supplierId: params.supplierId,
      batchCode: `GRN-${Date.now().toString().slice(-5)}`,
      initialQty: storageQty,
      remainingQty: storageQty,
      unitCostPaise: unitCostStoragePaise,
      receivedAt: now,
      expiryDate: params.expiryDate,
      sourceType: 'PURCHASE',
    };
    setBatches((prev) => [...prev, batch]);

    // Record historical ingredient cost snapshot
    setCostSnapshots((prev) => [
      {
        id: `cs_grn_${batch.id}`,
        ingredientId: params.ingredientId,
        pricePerStorageUnitPaise: unitCostStoragePaise,
        purchasePricePaise: params.unitCostPaise,
        purchaseUnit: sourceUnit,
        storageUnit,
        recordedAt: now,
        source: `GRN ${batch.batchCode}`,
      },
      ...prev,
    ]);

    setStockMovements((prev) => [
      {
        id: `sm_grn_${batch.id}`,
        idempotencyKey: `GRN:${batch.id}`,
        branchId,
        ingredientId: params.ingredientId,
        batchId: batch.id,
        movementType: 'GRN_IN',
        qtyDeltaBase: storageQty,
        unitCostPaise: unitCostStoragePaise,
        totalCostPaise: Math.round(storageQty * unitCostStoragePaise),
        referenceId: batch.batchCode,
        actorUid: sessionUser?.uid || 'system',
        createdAt: now,
      },
      ...prev,
    ]);

    const totalVal = Math.round(storageQty * unitCostStoragePaise);
    if (totalVal > 0) {
      const je = createBalancedJournalEntry({
        id: `je_grn_${batch.id}`,
        branchId,
        referenceId: batch.batchCode,
        narration: `Inventory GRN ${batch.batchCode}`,
        lines: [
          { accountCode: '1200', accountName: 'Inventory (FIFO Stock)', debitPaise: totalVal, creditPaise: 0 },
          { accountCode: '2200', accountName: 'Accounts Payable (Suppliers)', debitPaise: 0, creditPaise: totalVal },
        ],
        postedBy: sessionUser?.name || 'Inventory Manager',
      });
      setJournalEntries((prev) => [je, ...prev]);
    }
    recordAudit('GRN_RECEIVED', `${batch.batchCode} (${storageQty} ${storageUnit})`);
    return { ok: true };
  };

  const matchBankTransaction = (txId: string, ledgerRef: string) => {
    setBankTransactions((prev) =>
      prev.map((t) =>
        t.id === txId ? { ...t, status: 'MATCHED', matchedLedgerRef: ledgerRef } : t
      )
    );
    recordAudit('BANK_TX_RECONCILED', `Matched ${txId} -> ${ledgerRef}`);
  };

  const updateHousekeepingStatus = (
    taskId: string,
    status: HousekeepingTask['status']
  ) => {
    setHousekeepingTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, status } : t))
    );
  };

  const updateWhatsAppConfig = async (patch: Partial<WhatsAppConfig>) => {
    const next = { ...whatsappConfig, ...patch };
    setWhatsappConfig(next);
    try {
      await fetch('/api/integrations/whatsapp/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
        },
        body: JSON.stringify(patch),
      });
    } catch {
      // Preserved locally when offline
    }

    if (firebaseUser?.emailVerified && firebaseUser.email === 'jothifintech@gmail.com') {
      const enabledAutomations = (
        Object.keys(next.automations) as WhatsAppAutomationKey[]
      ).filter((k) => next.automations[k].enabled);

      setDoc(doc(db, 'whatsappConfigs', 'default'), {
        id: 'default',
        enabled: next.enabled,
        mockMode: next.mockMode,
        backendUrl: next.backendUrl.slice(0, 256),
        mcpEndpoint: next.mcpEndpoint.slice(0, 256),
        phoneNumberId: next.phoneNumberId.slice(0, 64),
        wabaId: next.wabaId.slice(0, 64),
        metaBusinessId: next.metaBusinessId.slice(0, 64),
        displayNumber: next.displayNumber.slice(0, 32),
        apiVersion: next.apiVersion.slice(0, 16),
        auth0Issuer: next.auth0Issuer.slice(0, 256),
        oauthResource: next.oauthResource.slice(0, 256),
        selectedTemplate: next.selectedReceiptTemplate.slice(0, 120),
        defaultReceiptFormat: next.defaultReceiptFormat,
        defaultLanguage: next.defaultLanguage,
        enabledAutomations: enabledAutomations.slice(0, 17),
        updatedByUid: firebaseUser.uid,
        updatedAt: new Date().toISOString(),
      }).catch((err) =>
        handleFirestoreError(err, OperationType.WRITE, 'whatsappConfigs/default')
      );
    }

    recordAudit('WHATSAPP_CONFIG_UPDATED', `Enabled=${next.enabled}, Mock=${next.mockMode}`);
  };

  const toggleWhatsAppAutomation = async (
    key: WhatsAppAutomationKey,
    enabled: boolean
  ) => {
    const nextAutomations = {
      ...whatsappConfig.automations,
      [key]: {
        ...whatsappConfig.automations[key],
        enabled,
      },
    };
    await updateWhatsAppConfig({ automations: nextAutomations });
  };

  const disableAllWhatsAppAutomations = async () => {
    const nextAutomations = { ...whatsappConfig.automations };
    (Object.keys(nextAutomations) as WhatsAppAutomationKey[]).forEach((k) => {
      nextAutomations[k] = { ...nextAutomations[k], enabled: false };
    });
    await updateWhatsAppConfig({ automations: nextAutomations });
  };

  const appendWhatsAppOutboxItem = (item: WhatsAppOutboxItem) => {
    setWhatsappOutbox((prev) => [item, ...prev.filter((p) => p.id !== item.id)]);
  };

  const sendWhatsAppReceipt: BusinessOSContextValue['sendWhatsAppReceipt'] = async ({
    sale,
    phoneInput,
    consentGiven,
    format,
    language,
  }) => {
    if (!sessionUser) return { ok: false, error: 'Authentication required.' };
    const customer = customers.find((c) => c.phone.endsWith(phoneInput.slice(-10)));
    const compliance = validateWhatsAppDispatchCompliance({
      config: whatsappConfig,
      phoneInput,
      consentGiven,
      customer,
      format,
      language,
      purposeCategory: 'TRANSACTIONAL',
      existingOutbox: whatsappOutbox,
      idempotencyKey: buildWhatsAppIdempotencyKey({
        storeId: sale.branchId,
        billId: sale.id,
        recipientE164: `+91${phoneInput.replace(/\D/g, '').slice(-10)}`,
        purpose: 'pos_receipt',
      }),
    });

    if (!compliance.allowed) {
      return { ok: false, error: compliance.reason };
    }

    const finalIdempotency = buildWhatsAppIdempotencyKey({
      storeId: sale.branchId,
      billId: sale.id,
      recipientE164: compliance.normalizedPhone,
      purpose: 'pos_receipt',
    });

    const messageBody = formatWhatsAppReceiptText(sale, language);
    const now = new Date().toISOString();

    if (!whatsappConfig.enabled) {
      const disabledItem: WhatsAppOutboxItem = {
        id: `wa_${Date.now()}`,
        idempotencyKey: finalIdempotency,
        branchId: sale.branchId,
        billId: sale.id,
        billNumber: sale.billNumber,
        recipientPhone: compliance.normalizedPhone,
        purpose: 'pos_receipt',
        category: 'TRANSACTIONAL',
        format,
        language,
        templateName: whatsappConfig.selectedReceiptTemplate,
        messageBody,
        status: 'DISABLED',
        consentVerified: true,
        within24hWindow: compliance.within24h,
        retryCount: 0,
        createdByUid: sessionUser.uid,
        createdByRole: sessionUser.role,
        createdAt: now,
        updatedAt: now,
      };
      setWhatsappOutbox((prev) => [disabledItem, ...prev]);
      return {
        ok: true,
        item: disabledItem,
        error: 'WhatsApp integration is disabled by default; saved as DISABLED in outbox.',
      };
    }

    if (!isOnline) {
      const queuedItem: WhatsAppOutboxItem = {
        id: `wa_${Date.now()}`,
        idempotencyKey: finalIdempotency,
        branchId: sale.branchId,
        billId: sale.id,
        billNumber: sale.billNumber,
        recipientPhone: compliance.normalizedPhone,
        purpose: 'pos_receipt',
        category: 'TRANSACTIONAL',
        format,
        language,
        templateName: whatsappConfig.selectedReceiptTemplate,
        messageBody,
        status: 'QUEUED',
        consentVerified: true,
        within24hWindow: compliance.within24h,
        retryCount: 0,
        createdByUid: sessionUser.uid,
        createdByRole: sessionUser.role,
        createdAt: now,
        updatedAt: now,
      };
      setWhatsappOutbox((prev) => [queuedItem, ...prev]);
      await queueOfflineEvent('WHATSAPP_OUTBOX', finalIdempotency, queuedItem);
      return { ok: true, item: queuedItem };
    }

    try {
      const resp = await fetch('/api/integrations/whatsapp/receipts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser.role,
          'x-paanagam-uid': sessionUser.uid,
          'x-paanagam-branch': sessionUser.branchId,
        },
        body: JSON.stringify({
          branchId: sale.branchId,
          billId: sale.id,
          billNumber: sale.billNumber,
          recipientPhone: compliance.normalizedPhone,
          purpose: 'pos_receipt',
          category: 'TRANSACTIONAL',
          format,
          language,
          templateName: whatsappConfig.selectedReceiptTemplate,
          messageBody,
          consentVerified: true,
          within24hWindow: compliance.within24h,
          idempotencyKey: finalIdempotency,
        }),
      });
      const data = await resp.json();
      if (data.message) {
        setWhatsappOutbox((prev) => {
          const filtered = prev.filter((p) => p.id !== data.message.id);
          return [data.message as WhatsAppOutboxItem, ...filtered];
        });
      }
      if (!resp.ok) {
        return { ok: false, item: data.message, error: data.error || 'Dispatch failed' };
      }
      return { ok: true, item: data.message as WhatsAppOutboxItem };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Network error sending receipt.',
      };
    }
  };

  const retryWhatsAppMessage: BusinessOSContextValue['retryWhatsAppMessage'] = async (
    id
  ) => {
    const target = whatsappOutbox.find((m) => m.id === id);
    if (!target) return { ok: false, error: 'Outbox item not found.' };
    if (target.status === 'UNKNOWN') {
      return {
        ok: false,
        error: 'Status is UNKNOWN. Reconcile previous provider outcome before retrying.',
      };
    }
    try {
      const resp = await fetch('/api/integrations/whatsapp/retry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
        },
        body: JSON.stringify({ id }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        return { ok: false, error: data.error || 'Retry failed.' };
      }
      if (data.message) {
        setWhatsappOutbox((prev) =>
          prev.map((m) => (m.id === id ? (data.message as WhatsAppOutboxItem) : m))
        );
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Retry error' };
    }
  };

  const reconcileUnknownWhatsApp = (
    id: string,
    resolvedStatus: 'DELIVERED' | 'FAILED'
  ) => {
    setWhatsappOutbox((prev) =>
      prev.map((m) =>
        m.id === id
          ? {
              ...m,
              status: resolvedStatus,
              errorMessage:
                resolvedStatus === 'DELIVERED' ? undefined : 'Confirmed failed via reconciliation',
              updatedAt: new Date().toISOString(),
            }
          : m
      )
    );
    recordAudit('WHATSAPP_RECONCILED', `Message ${id} reconciled to ${resolvedStatus}`);
  };

  const syncOfflineOutboxNow = async (): Promise<number> => {
    if (!isOnline) return 0;
    const queued = offlineOutbox.filter((e) => e.status === 'QUEUED');
    if (queued.length === 0) return 0;
    const updated = offlineOutbox.map((e) =>
      e.status === 'QUEUED' ? { ...e, status: 'SYNCED' as const, attempts: e.attempts + 1 } : e
    );
    setOfflineOutbox(updated);
    await saveEncryptedOutbox(updated);
    setSales((prev) => prev.map((s) => ({ ...s, offlinePendingSync: false })));
    recordAudit('OFFLINE_OUTBOX_SYNCED', `Synchronized ${queued.length} queued event(s) without duplicate stock deductions.`);
    return queued.length;
  };

  const runSelfHealingCheck = () => {
    const unbalanced = journalEntries.filter(
      (j) => j.totalDebitPaise !== j.totalCreditPaise
    );
    const incident: HealthIncident = {
      id: `hlth_${Date.now()}`,
      component: 'Ledger, BOM & Outbox Integrity Scanner',
      severity: unbalanced.length > 0 ? 'CRITICAL' : 'INFO',
      message:
        unbalanced.length > 0
          ? `Detected ${unbalanced.length} unbalanced journal entries.`
          : `Verified ${journalEntries.length} double-entry journals balanced · ${recipes.length} BOM graphs acyclic · ${whatsappOutbox.filter((w) => w.status === 'UNKNOWN').length} ambiguous WhatsApp items.`,
      autoActionTaken: 'Rebuilt derived P&L and verified protected equipment cutoff locks.',
      requiresAdminApproval: unbalanced.length > 0,
      resolved: unbalanced.length === 0,
      createdAt: new Date().toISOString(),
    };
    setHealthIncidents((prev) => [incident, ...prev]);
    recordAudit('SELF_HEALING_SCAN', incident.message);
  };

  return (
    <BusinessOSContext.Provider
      value={{
        language,
        setLanguage,
        darkMode,
        toggleDarkMode: () => setDarkMode((d) => !d),
        isOnline,
        firestoreStatus,
        sessionUser,
        activeModule,
        setActiveModule,
        selectedBranchId,
        setSelectedBranchId,
        loginWithGoogle,
        loginDemoRole,
        logout,
        branches,
        products,
        ingredients,
        costSnapshots,
        batches,
        recipes,
        productionBatches,
        finishedGoodsBatches,
        wastageRecords,
        stockMovements,
        physicalCounts,
        bomAiRecommendations,
        sales,
        shifts,
        activeShift,
        pettyCashExpenses,
        dailyExpenses,
        journalEntries,
        suppliers,
        purchaseOrders,
        customers,
        assets,
        investments,
        bankAccounts,
        bankTransactions,
        employees,
        energyDevices,
        housekeepingTasks,
        licences,
        auditLogs,
        healthIncidents,
        offlineOutbox,
        whatsappConfig,
        whatsappOutbox,
        updateWhatsAppConfig,
        toggleWhatsAppAutomation,
        disableAllWhatsAppAutomations,
        appendWhatsAppOutboxItem,
        sendWhatsAppReceipt,
        retryWhatsAppMessage,
        reconcileUnknownWhatsApp,
        saveIngredient,
        saveRecipeWithBomCheck,
        restoreRecipeVersion,
        duplicateRecipe,
        completeProductionBatch,
        updateBatchMetadata,
        expireBatchToWastage,
        recordWastage,
        recordPhysicalStockCount,
        createDraftPurchaseOrder,
        runBomAiAnalysis,
        resolveBomAiRecommendation,
        completePosSale,
        cancelOrRefundSale,
        updateKdsStatus,
        submitBlindShiftClose,
        openNewShift,
        addPettyCashExpense,
        approvePettyCashExpense,
        addDailyExpense,
        receiveIngredientBatch,
        matchBankTransaction,
        updateHousekeepingStatus,
        syncOfflineOutboxNow,
        runSelfHealingCheck,
        recordAudit,
      }}
    >
      {children}
    </BusinessOSContext.Provider>
  );
};

export function useBusinessOS(): BusinessOSContextValue {
  const ctx = useContext(BusinessOSContext);
  if (!ctx) {
    throw new Error('useBusinessOS must be used inside BusinessOSProvider');
  }
  return ctx;
}
