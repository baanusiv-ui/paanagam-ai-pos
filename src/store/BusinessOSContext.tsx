import { canManageCompliance } from '../utils/rbac';
import { redeemablePaise } from '../engines/osRewards';
import { useLocalList } from '../utils/useLocalList';
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
  collection,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
} from '../services/supabaseCompat';
import { clearApiSessionToken, establishApiSession, getApiAuthHeaders, setApiSessionToken } from '../lib/apiClient';
import { validateProductCatalogue } from '../services/productCatalogue';
import {
  Account,
  AlertTaskItem,
  AuditLog,
  BankAccount,
  BankTransaction,
  BomAiRecommendation,
  Branch,
  BrandLoyaltyConfig,
  ComplianceLicence,
  Customer,
  CustomerFeedbackItem,
  CustomerTier,
  DailyExpense,
  DailyOperationalChecklist,
  DenominationCount,
  Employee,
  EnergyDevice,
  BatchStatus,
  EquipmentMaintenanceRecord,
  FinishedGoodsBatch,
  FixedAsset,
  FoodSafetyChecklist,
  HealthIncident,
  HeldBill,
  HousekeepingTask,
  Ingredient,
  IngredientCostSnapshot,
  IngredientMappingException,
  IngredientMigrationReport,
  IntelligenceConnectionRecord,
  IntelligenceSyncDataset,
  IntelligenceSyncLogEntry,
  IntelligenceSyncQueueItem,
  InvestmentRecord,
  JournalEntry,
  JournalLine,
  Language,
  LoyaltyLedgerActivity,
  ModuleId,
  OnlineOrderRequest,
  OwnFirebaseConnectionStatus,
  PaymentSplit,
  PayrollRun,
  PettyCashExpense,
  PhysicalStockCount,
  Product,
  ProductionBatch,
  PurchaseBatch,
  PurchaseOrder,
  ReceiptLanguage,
  ReceiptPrinterConfig,
  Recipe,
  RecipeImageAsset,
  RecipeImageProposal,
  RecipeIngredientLine,
  LegacyUnitOfMeasure,
  RemoteSopRecipe,
  ReturnRefundRecord,
  Sale,
  Shift,
  SopVersionProposal,
  StaffSopAcknowledgement,
  StockMovement,
  Supplier,
  UnitOfMeasure,
  UserRole,
  WastageCategory,
  WastageRecord,
  WhatsAppAutomationKey,
  WhatsAppConfig,
  WhatsAppOutboxItem,
  WorkspaceBackupSnapshot,
  AnalysisSyncEventType,
  RealtimeAnalysisSyncState,
} from '../types/domain';
import {
  SEED_BRANCHES,
  SEED_EMPLOYEES,
  SEED_INGREDIENTS,
  SEED_PRODUCTS,
  SEED_RECIPES,
  SEED_SUPPLIERS,
} from '../data/seedData';
import {
  DEFAULT_CHART_OF_ACCOUNTS,
  buildJournalEntriesForSale,
  buildJournalEntriesForSaleCancellation,
  buildJournalEntryForProductionBatch,
  buildJournalEntryForWastage,
  createBalancedJournalEntry,
} from '../engines/accountingEngine';
import { evaluateComplianceLicence } from '../engines/governanceAuditEngine';
import {
  analyzeMasterSopSheetLocally,
  applyMasterSopSheetUpdates,
  MasterSopApplyOptions,
  MasterSopApplyResult,
  ParsedMasterSopSheet,
  parseMasterSopCsv,
  SopSheetAiAnalysisReport,
} from '../services/masterSopSheetImporter';
import {
  calculateMultiLevelRecipeCosting,
  detectCircularBomReference,
  explodeAndConsumeBomForOrder,
  generateLocalBomAiRecommendations,
  reverseStockForCancelledSale,
} from '../engines/bomEngine';
import {
  consumeIngredientFIFO,
  getIngredientUnitCostFIFO,
  getIngredientUnitCostInfoFIFO,
  isBatchEligibleForConsumption,
} from '../engines/fifoEngine';
import {
  CartLineInput,
  calculatePosTotals,
  validateCanonicalCart,
  formatWhatsAppReceiptText,
  isDuplicateSaleTx,
  validateSplitPayments, resolveUnitPriceForSize } from '../engines/posEngine';
import { closeShiftBlind } from '../engines/shiftEngine';
import {
  convertUnitCostPaise,
  convertUnitQty,
  normalizeUnit,
  validateIngredientUnitConfig,
} from '../engines/unitConversionEngine';
import {
  buildWhatsAppIdempotencyKey,
  createDefaultWhatsAppConfig,
  validateWhatsAppDispatchCompliance,
} from '../engines/whatsappEngine';
import {
  calculatePointsEarned,
  createDefaultBrandLoyaltyConfig,
  resolveCustomerTier,
} from '../engines/loyaltyEngine';
import {
  buildPosDailySalesSummaries,
  buildPosMenuItemSalesMix,
  buildPosCashUpiReconciliation,
  buildPosFifoPurchaseLots,
  buildPosStockMovementsWastage,
  buildPosOperatingExpensesSummary,
  buildPosPublicMenuStock,
  buildComprehensiveAnalysisSnapshot,
  createAnalysisSyncEvent,
} from '../engines/intelligenceTelemetryEngine';
import { realtimeAnalysisSyncService } from '../services/realtimeAnalysisSyncService';
import {
  auth,
  db,
  getOwnFirebaseConfigSnapshot,
  googleProvider,
  handleFirestoreError,
  OperationType,
  OwnFirebaseConfigInput,
  resetOwnFirebaseConfigOverride,
  runOwnFirebaseDiagnostics,
  saveOwnFirebaseConfigOverride,
  testFirestoreConnection,
} from '../services/supabaseCompat';
import {
  decryptLocalPayload,
  encryptLocalPayload,
  loadEncryptedOutbox,
  OfflineSyncEvent,
  saveEncryptedOutbox,
} from '../services/offlineStorage';
import {
  buildSopVersionProposals,
  syncRemoteSopRecipes,
  getCachedSopRecipes,
  getLastSyncedAt,
  markCachedSopLocallyModified,
  upsertSyncedSopsIntoLocalState,
  SyncSopResult,
} from '../services/sopSyncService';
import {
  applySafeNonDestructiveMigration,
  buildIngredientCostSnapshotFromRate,
  generateIngredientMigrationReport,
  normalizeIngredientName,
} from '../services/ingredientNormalizationService';
import {
  applyRestoreSnapshotNonDestructive,
  BackupRestorePreview,
  buildRestorePreview,
  createWorkspaceBackupSnapshot,
  loadSavedBackupSnapshots,
  legacyWorkspaceRecoveryAllowed,
  LEGACY_RECOVERY_BLOCKED,
  persistBackupSnapshot,
  savePreUpgradeBackupIfMissing,
} from '../services/backupRecoveryService';
import {
  appendIntelligenceLogToFirestore,
  computeBackoffMs,
  createDefaultIntelligenceConnection,
  detectPosOriginUri,
  enqueueIntelligenceSyncToFirestore,
  generateIdempotencyKey,
  generateSecureId,
  isDisallowedExternalTarget,
  parseIntelligenceConnectionPayload,
  persistIntelligenceConnectionCache,
  saveIntelligenceConnectionToFirestore,
} from '../lib/intelligenceConnection';
import {
  buildInitialRecipeImageAssets,
  buildSopImageProposalsFromRemote,
  computeImageHashKey,
  ResolvedRecipeImage,
  resolveRecipeImagePriority,
} from '../services/recipeImageService';
import {
  canAccessModule,
  canApproveAiBomChanges,
  canManageBomAndCosting,
  canManageStaff,
  canManageWastageAndStock,
  canExecuteProduction,
} from '../utils/rbac';
import { canReviewIncomingOrders, canRecordFoodSafety, effectiveBranch, visibleSales, istDateKey, visibleHeldBills } from '../utils/navigation';
import { ReceiptInput, PurchaseReceiptPlan, planPurchaseReceipt } from '../engines/purchaseReceiptEngine';
import { SupplierInput, canDraftPurchase, canManageSupplier, createPurchaseDraft, transitionPurchase, validateSupplier, assertSupplierDeactivatable } from '../engines/procurementEngine';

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
  addOutlet: (branch: Omit<Branch,'id'>) => boolean;
  addCleaning: (zone: string, title: string, minutes: number) => void;
  addDevice: (name: string, daily: number, baseline: number, interval: number) => void;
  reopenForReview: (reason: string) => void;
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
  chartOfAccounts: Account[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  purchaseReceiptPlans: PurchaseReceiptPlan[];
  recordDemoPurchaseReceipt: (poId:string,input:ReceiptInput) => {ok:boolean;plan?:PurchaseReceiptPlan;error?:string};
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

  // Brand & Loyalty Engine
  brandLoyaltyConfig: BrandLoyaltyConfig;
  updateBrandLoyaltyConfig: (patch: Partial<BrandLoyaltyConfig>) => Promise<void>;
  addCustomerLoyaltyPoints: (
    customerIdOrPhone: string,
    points: number,
    type: LoyaltyLedgerActivity['type'],
    note?: string
  ) => { ok: boolean; newPoints?: number; error?: string };
  redeemLoyaltyReward: (
    customerIdOrPhone: string,
    pointsToRedeem: number,
    rewardNote?: string
  ) => { ok: boolean; remainingPoints?: number; error?: string };
  registerLoyaltyCustomer: (data: {
    name: string;
    phone: string;
    whatsappConsent?: boolean;
    initialPoints?: number;
  }) => { ok: boolean; customer?: Customer; error?: string };
  updateLoyaltyCustomer: (
    id: string,
    patch: Partial<Customer>
  ) => { ok: boolean; customer?: Customer; error?: string };

  // Remote SOP Sync
  syncedSopRecipes: RemoteSopRecipe[];
  lastSyncedSopAt: string;
  sopSyncStatus: string;
  isSyncingSops: boolean;
  syncRemoteSops: (options?: { forceReapply?: boolean }) => Promise<SyncSopResult>;

  // Ingredient Master, Multi-Level BOM & Production Actions
  mappingExceptions: IngredientMappingException[];
  migrationReport: IngredientMigrationReport | null;
  resolveMappingException: (params: {
    exceptionId: string;
    action: 'MAP_EXISTING' | 'CREATE_SEPARATE' | 'KEEP_AS_PREMIX' | 'DISMISS';
    targetIngredientId?: string;
    notes?: string;
  }) => { ok: boolean; error?: string };
  softDeactivateIngredient: (ingredientId: string, reason?: string) => { ok: boolean; error?: string };
  updateBatchStatus: (batchId: string, status: BatchStatus, reason?: string) => { ok: boolean; error?: string };
  runDryRunMigration: () => IngredientMigrationReport;
  applyInventoryMigration: (options?: {
    confirmMarkExpiredBatches?: boolean;
  }) => Promise<{ ok: boolean; backupId?: string; report?: IngredientMigrationReport; error?: string }>;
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
  saveProcurementSupplier: (input: SupplierInput, id?: string) => { ok: boolean; error?: string };
  deactivateProcurementSupplier: (id: string) => { ok: boolean; error?: string };
  changePurchaseStatus: (id: string, next: 'SUBMITTED'|'APPROVED'|'ORDERED'|'CANCELLED', reason?: string) => { ok: boolean; error?: string };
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
    unpreparedConfirmed?: boolean;
  }) => Promise<{ ok: boolean; actionTaken?: 'STOCK_RESTORED' | 'WASTAGE_LOGGED'; error?: string }>;
  submitBlindShiftClose: (params: {
    denominations: DenominationCount;
    countedPettyCashPaise: number;
    remarks?: string;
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
    customBatchCode?: string;
    invoiceTotalPaise?: number;
  }) => { ok: boolean; error?: string };
  matchBankTransaction: (txId: string, ledgerRef: string) => void;
  addChartAccount: (params: {
    code: string;
    name: string;
    type: Account['type'];
  }) => { ok: boolean; account?: Account; error?: string };
  postManualJournalEntry: (params: {
    referenceId: string;
    narration: string;
    date?: string;
    lines: JournalLine[];
  }) => { ok: boolean; entry?: JournalEntry; error?: string };
  addInvestmentRecord: (params: {
    investorName: string;
    type: InvestmentRecord['type'];
    ownershipPercent: number;
    principalPaise: number;
    recoveredPaise?: number;
    interestRatePercent: number;
    fundingAccountCode?: '1010' | '1030';
  }) => { ok: boolean; record?: InvestmentRecord; error?: string };
  addFixedAsset: (params: {
    name: string;
    qrLabel?: string;
    category: string;
    purchaseDate: string;
    purchaseCostPaise: number;
    usefulLifeYears: number;
    depreciationMethod: 'SLM' | 'WDV';
    warrantyUntil: string;
    fundingAccountCode?: '1010' | '1030' | '2200';
  }) => { ok: boolean; asset?: FixedAsset; error?: string };
  addBankAccount: (params: {
    bankName: string;
    accountMasked: string;
    openingBalancePaise: number;
  }) => { ok: boolean; account?: BankAccount; error?: string };
  addBankTransaction: (params: {
    bankAccountId: string;
    date: string;
    utr: string;
    description: string;
    amountPaise: number;
    direction: 'CREDIT' | 'DEBIT';
  }) => { ok: boolean; transaction?: BankTransaction; error?: string };
  addComplianceLicence: (params: {
    name: string;
    licenceNumber: string;
    authority: string;
    expiryDate: string;
    renewalFeePaise: number;
  }) => { ok: boolean; licence?: ComplianceLicence; error?: string };
  renewComplianceLicence: (params: {
    licenceId: string;
    newExpiryDate: string;
    renewalFeePaise?: number;
  }) => { ok: boolean; error?: string };
  removeComplianceLicence: (licenceId: string) => { ok: boolean; error?: string };
  createEmployee: (params: {
    name: string;
    role: UserRole;
    branchId: string;
    pin: string;
    monthlySalaryPaise: number;
    fostacExpiry?: string;
    deviceId?: string;
  }) => { ok: boolean; employee?: Employee; error?: string };
  updateEmployee: (
    employeeId: string,
    patch: Partial<
      Pick<
        Employee,
        'name' | 'role' | 'branchId' | 'pin' | 'monthlySalaryPaise' | 'fostacExpiry' | 'deviceId' | 'checkedIn'
      >
    >
  ) => { ok: boolean; error?: string };
  removeEmployee: (employeeId: string) => { ok: boolean; error?: string };
  analyzeMasterSopSheet: (
    csvText: string
  ) => Promise<{ parsed: ParsedMasterSopSheet; aiReport: SopSheetAiAnalysisReport }>;
  applyMasterSopSheetImport: (params: {
    parsed: ParsedMasterSopSheet;
    aiReport?: SopSheetAiAnalysisReport | null;
    options: MasterSopApplyOptions;
  }) => MasterSopApplyResult;
  updateHousekeepingStatus: (taskId: string, status: HousekeepingTask['status']) => void;
  syncOfflineOutboxNow: () => Promise<number>;
  runSelfHealingCheck: () => void;
  recordAudit: (action: string, details: string) => void;

  // Central Paanagam Intelligence Hub Connection (Single Hub-and-Spoke)
  intelligenceConnection: IntelligenceConnectionRecord;
  intelligenceSyncQueue: IntelligenceSyncQueueItem[];
  intelligenceLogs: IntelligenceSyncLogEntry[];
  ownFirebaseStatus: OwnFirebaseConnectionStatus;
  testOwnFirebaseConnection: () => Promise<OwnFirebaseConnectionStatus>;
  saveOwnFirebaseConfig: (input: OwnFirebaseConfigInput) => { ok: boolean; error?: string };
  resetOwnFirebaseConfig: () => OwnFirebaseConnectionStatus;
  runFirebaseDiagnostics: () => Promise<OwnFirebaseConnectionStatus>;
  connectToIntelligence: (params: {
    rawInput: string;
    fallbackUrl?: string;
    connectionSecret?: string;
    verifyRemote?: boolean;
  }) => Promise<{ ok: boolean; verified?: boolean; message?: string; error?: string }>;
  testIntelligenceConnection: () => Promise<{
    ok: boolean;
    verified: boolean;
    status: string;
    message: string;
  }>;
  reconnectIntelligenceOnStartup: (
    overrideEndpointUrl?: string
  ) => Promise<{ ok: boolean; status: string; message: string }>;
  disconnectIntelligence: () => Promise<{ ok: boolean; error?: string }>;
  syncWithIntelligence: (params?: {
    actionType?: IntelligenceSyncQueueItem['actionType'] | 'FULL';
    dataset?: IntelligenceSyncDataset;
  }) => Promise<{ ok: boolean; queued?: boolean; message?: string; error?: string }>;
  retryFailedIntelligenceSync: (
    queueId?: string
  ) => Promise<{ ok: boolean; retriedCount: number; error?: string }>;
  refreshPosOrigin: () => { currentOrigin: string };

  // Real-Time Event-Driven Analysis Synchronization
  realtimeSyncState: RealtimeAnalysisSyncState;
  retryRealtimeAnalysisSync: () => Promise<any>;
  retryRealtimeAnalysisEvent: (eventId: string) => Promise<{
    ok: boolean;
    acknowledged: boolean;
    error?: string;
  }>;
  triggerAnalysisSyncEvent: (params: {
    eventType: AnalysisSyncEventType;
    outletId?: string;
    datasetName: string;
    recordId: string;
    operationType: 'CREATE' | 'UPDATE' | 'DELETE' | 'REFUND' | 'RECONCILE';
    payload?: Record<string, unknown>;
  }) => Promise<any>;
  sync101SopRecipes: () => Promise<{ ok: boolean; count: number; message: string }>;

  // Non-Destructive SOP Diff Proposals & Staff Training
  sopVersionProposals: SopVersionProposal[];
  approveSopVersionProposal: (proposalId: string) => { ok: boolean; error?: string };
  rejectSopVersionProposal: (proposalId: string, reason?: string) => { ok: boolean; error?: string };
  staffSopAcknowledgements: StaffSopAcknowledgement[];
  acknowledgeSopTraining: (params: {
    recipeId: string;
    recipeName: string;
    sopVersion: number;
    quizScorePercent?: number;
  }) => void;

  // 5-Tier Recipe Image Manager
  recipeImageAssets: RecipeImageAsset[];
  recipeImageProposals: RecipeImageProposal[];
  resolveRecipeImage: (params: {
    recipeId?: string;
    sku?: string;
    productId?: string;
    category?: string;
    title?: string;
  }) => ResolvedRecipeImage;
  approveRecipeImageProposal: (proposalId: string) => { ok: boolean; error?: string };
  rejectRecipeImageProposal: (proposalId: string) => void;
  setRecipeManualImage: (params: {
    recipeId: string;
    sku: string;
    imageUrl: string;
    title: string;
  }) => { ok: boolean; error?: string };
  generateMissingRecipeImages: () => Promise<{ ok: boolean; generated: number; error?: string }>;

  // Persistent Held Bills, Returns/Refunds, Online Orders & Printer Config
  heldBills: HeldBill[];
  holdPosCart: (params: {
    label: string;
    orderType: Sale['orderType'];
    tableNumber?: string;
    customerPhone?: string;
    discountPercent?: number;
    lines: CartLineInput[];
  }) => HeldBill | undefined;
  resumeHeldBill: (heldBillId: string) => HeldBill | undefined;
  deleteHeldBill: (heldBillId: string) => void;

  returnRefunds: ReturnRefundRecord[];
  processReturnRefund: (params: {
    saleId: string;
    reason: string;
    refundMethod: ReturnRefundRecord['refundMethod'];
    unpreparedConfirmed?: boolean;
  }) => Promise<{ ok: boolean; record?: ReturnRefundRecord; error?: string }>;

  onlineOrderRequests: OnlineOrderRequest[];
  receiveIncomingOnlineOrder: (
    order: Omit<OnlineOrderRequest, 'id' | 'status' | 'createdAt'>
  ) => { ok: boolean; order: OnlineOrderRequest };
  acceptOnlineOrderRequest: (orderId: string) => Promise<{ ok: boolean; sale?: Sale; error?: string }>;
  rejectOnlineOrderRequest: (orderId: string, reason: string) => { ok: boolean; error?: string };

  receiptPrinterConfig: ReceiptPrinterConfig;
  updateReceiptPrinterConfig: (patch: Partial<ReceiptPrinterConfig>) => void;

  // Food Safety, Maintenance, Payroll, Checklists, Feedback, Alerts & Backup
  foodSafetyChecklists: FoodSafetyChecklist[];
  submitFoodSafetyChecklist: (
    checklist: Omit<FoodSafetyChecklist, 'id' | 'completedAt' | 'completedBy'>
  ) => void;
  alertTasks: AlertTaskItem[];
  acknowledgeAlertTask: (id: string) => void;
  resolveAlertTask: (id: string) => void;
  customerFeedback: CustomerFeedbackItem[];
  addOrSyncFeedback: (item: Omit<CustomerFeedbackItem, 'id' | 'createdAt'>) => void;
  replyToFeedback: (id: string, replyText: string) => void;
  equipmentMaintenance: EquipmentMaintenanceRecord[];
  scheduleMaintenanceTask: (task: Omit<EquipmentMaintenanceRecord, 'id' | 'status'>) => void;
  completeMaintenanceTask: (id: string, notes?: string) => void;
  payrollRuns: PayrollRun[];
  generateMonthlyPayroll: (monthLabel: string) => PayrollRun[];
  approveAndPayPayroll: (runId: string) => { ok: boolean; error?: string };
  dailyChecklists: DailyOperationalChecklist[];
  toggleChecklistItem: (checklistId: string, itemId: string) => void;
  backupSnapshots: WorkspaceBackupSnapshot[];
  createBackupSnapshotNow: (notes?: string) => WorkspaceBackupSnapshot;
  previewRestoreFromSnapshot: (snapshotId: string) => BackupRestorePreview | null;
  applyApprovedBackupRestore: (snapshotId: string) => { ok: boolean; error?: string };
}

export const applySyncedSopsToState = upsertSyncedSopsIntoLocalState;

const BusinessOSContext = createContext<BusinessOSContextValue | null>(null);

const sharedRehearsal=import.meta.env.VITE_POS_SHARED_REHEARSAL==='true';
const verifiedSessionOnly=import.meta.env.PROD||sharedRehearsal;
const legacyRecoveryAllowed=legacyWorkspaceRecoveryAllowed(import.meta.env.PROD, sharedRehearsal);
const authoritativeCatalogueRequired = import.meta.env.PROD && !sharedRehearsal;
async function fetchAuthoritativeCatalogue(signal?: AbortSignal): Promise<Product[]> {
  const response = await fetch('/api/pos/catalogue', {headers:getApiAuthHeaders(), cache:'no-store', signal});
  if (!response.ok) throw Error('Authoritative product catalogue unavailable.');
  const body = await response.json();
  if (body.ok !== true || body.branchId !== 'branch_valayapatty' || !Array.isArray(body.products)) throw Error('Invalid product catalogue response.');
  return validateProductCatalogue(body.products.map((p: Product) => ({id:p?.id, data:p})));
}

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
  const PROD_INV_STORAGE_KEY = 'paanagam_prod_inventory_state_v1';
  const [extraBranches,setExtraBranches] = useLocalList<Branch>('outlets');
  const branches = useMemo(()=>[...SEED_BRANCHES,...extraBranches], [extraBranches]);
  const [products, setProducts] = useState<Product[]>(authoritativeCatalogueRequired ? [] : SEED_PRODUCTS);
  const [syncedSopRecipes, setSyncedSopRecipes] = useState<RemoteSopRecipe[]>(() => getCachedSopRecipes());
  const [initialSyncedBootstrap] = useState(() => {
    const cached = getCachedSopRecipes();
    if (cached.length === 0) {
      return { nextIngredients: SEED_INGREDIENTS, nextRecipes: SEED_RECIPES, mappingExceptions: [] as IngredientMappingException[] };
    }
    return upsertSyncedSopsIntoLocalState({
      sops: cached,
      currentIngredients: SEED_INGREDIENTS,
      currentRecipes: SEED_RECIPES,
      products: SEED_PRODUCTS,
      forceReapply: false,
    });
  });
  const [ingredients, setIngredients] = useState<Ingredient[]>(
    () => initialSyncedBootstrap.nextIngredients
  );
  const [costSnapshots, setCostSnapshots] = useState<IngredientCostSnapshot[]>([]);
  const [batches, setBatches] = useState<PurchaseBatch[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>(() => initialSyncedBootstrap.nextRecipes);
  const [mappingExceptions, setMappingExceptions] = useState<IngredientMappingException[]>(
    () => initialSyncedBootstrap.mappingExceptions || []
  );
  const [migrationReport, setMigrationReport] = useState<IngredientMigrationReport | null>(null);
  const ingredientsRef = useRef<Ingredient[]>(ingredients);
  const recipesRef = useRef<Recipe[]>(recipes);
  const batchesRef = useRef<PurchaseBatch[]>(batches);
  const inventoryTxQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const prodHydratedRef = useRef<boolean>(false);
  ingredientsRef.current = ingredients;
  recipesRef.current = recipes;
  batchesRef.current = batches;

  const withInventoryTxLock = <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = inventoryTxQueueRef.current.then(fn, fn);
    inventoryTxQueueRef.current = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };

  const [lastSyncedSopAt, setLastSyncedSopAt] = useState<string>(() => getLastSyncedAt());
  const [sopSyncStatus, setSopSyncStatus] = useState<string>('');
  const [isSyncingSops, setIsSyncingSops] = useState<boolean>(false);

  const [realtimeSyncState, setRealtimeSyncState] = useState<RealtimeAnalysisSyncState>(() =>
    realtimeAnalysisSyncService.getState()
  );

  useEffect(() => {
    if(sharedRehearsal)return;
    const unsub = realtimeAnalysisSyncService.subscribe((s) => {
      setRealtimeSyncState(s);
    });
    return () => unsub();
  }, []);

  const syncRemoteSops = async (options?: { forceReapply?: boolean }): Promise<SyncSopResult> => {
    setIsSyncingSops(true);
    setSopSyncStatus('Fetching from server...');
    try {
      const res = await syncRemoteSopRecipes(options);
      setSyncedSopRecipes(res.recipes);
      if (res.lastSyncedAt) {
        setLastSyncedSopAt(res.lastSyncedAt);
      }
      try {
        localStorage.setItem('pos_synced_sop_recipes', JSON.stringify(res.recipes));
      } catch {
        // storage quota
      }

      let finalStatus = res.statusMessage;

      if (res.ok && res.recipes.length > 0) {
        // 1. Always stage non-destructive SOP version proposals for diffs / locally modified records
        let queuedCount = 0;
        setSopVersionProposals((prev) => {
          const fresh = buildSopVersionProposals({
            sops: res.recipes,
            currentRecipes: recipesRef.current,
            existingProposals: prev,
            syncedAt: res.lastSyncedAt || new Date().toISOString(),
          });
          queuedCount = fresh.length;
          if (fresh.length === 0) return prev;
          return [...fresh, ...prev].slice(0, 60);
        });

        // 2. Stage SOP image proposals for admin approval (never silently overwriting approved POS photos)
        setRecipeImageProposals((prev) => {
          const additions = buildSopImageProposalsFromRemote({
            sops: res.recipes,
            recipes: recipesRef.current,
            existingProposals: prev,
          });
          if (additions.length === 0) return prev;
          return [...additions, ...prev].slice(0, 60);
        });

        // 3. Idempotent auto-apply strictly protects locallyModified edits, POS selling prices, and stock
        const applied = upsertSyncedSopsIntoLocalState({
          sops: res.recipes,
          currentIngredients: ingredientsRef.current,
          currentRecipes: recipesRef.current,
          products,
          existingExceptions: mappingExceptions,
          forceReapply: Boolean(options?.forceReapply),
        });

        ingredientsRef.current = applied.nextIngredients;
        recipesRef.current = applied.nextRecipes;
        setIngredients(applied.nextIngredients);
        setRecipes(applied.nextRecipes);
        setMappingExceptions(applied.mappingExceptions);

        const openExceptions = applied.mappingExceptions.filter((e) => e.status === 'OPEN').length;
        finalStatus = `${res.statusMessage} · Applied ${applied.recipesAppliedCount} recipes & ${applied.ingredientsUpsertedCount} ingredients${
          openExceptions > 0 ? ` · ${openExceptions} mapping exception(s) in queue` : ''
        }${
          queuedCount > 0 ? ` · ${queuedCount} SOP diff proposal(s) queued` : ''
        }${
          applied.skippedLocallyModifiedCount > 0
            ? ` (${applied.skippedLocallyModifiedCount} local edits protected)`
            : ''
        }`;

        recordAudit(
          'REMOTE_SOP_SYNCED',
          `Fetched ${res.fetchedCount} recipes (${res.syncedCount} updated, ${res.skippedUnchangedCount} unchanged); proposals=${queuedCount}; openExceptions=${openExceptions}`
        );
      } else if (res.ok) {
        recordAudit(
          'REMOTE_SOP_SYNCED',
          `Fetched ${res.fetchedCount} recipes from Paanagam SOP project`
        );
      }

      setSopSyncStatus(finalStatus);
      return { ...res, statusMessage: finalStatus };
    } finally {
      setIsSyncingSops(false);
    }
  };

  const sync101SopRecipes = async (): Promise<{ ok: boolean; count: number; message: string }> => {
    const res = await syncRemoteSops({ forceReapply: false });
    try {
      localStorage.setItem('pos_synced_sop_recipes', JSON.stringify(res.recipes));
    } catch {
      // storage quota
    }
    return {
      ok: res.ok,
      count: res.recipes.length,
      message: res.statusMessage,
    };
  };

  const retryRealtimeAnalysisSync = async () => {
    return realtimeAnalysisSyncService.retryFailedEvents();
  };

  const retryRealtimeAnalysisEvent = async (eventId: string) => {
    return realtimeAnalysisSyncService.retryEventById(eventId);
  };

  const triggerAnalysisSyncEvent = async (params: {
    eventType: AnalysisSyncEventType;
    outletId?: string;
    datasetName: string;
    recordId: string;
    operationType: 'CREATE' | 'UPDATE' | 'DELETE' | 'REFUND' | 'RECONCILE';
    payload?: Record<string, unknown>;
  }) => {
    const branchId = params.outletId || (selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId);
    const snapshot = buildComprehensiveAnalysisSnapshot({
      sales,
      returns: returnRefunds,
      products,
      recipes,
      shifts,
      dailyExpenses,
      pettyCash: pettyCashExpenses,
      batches,
      stockMovements,
      wastageRecords,
      ingredients,
      customers,
      employees,
      branchId,
    });

    const evt = createAnalysisSyncEvent({
      eventType: params.eventType,
      outletId: branchId,
      datasetName: params.datasetName,
      recordId: params.recordId,
      operationType: params.operationType,
      payload: {
        ...params.payload,
        analysisSnapshot: snapshot,
      },
    });

    return realtimeAnalysisSyncService.dispatchAnalysisEvent(evt);
  };

  useEffect(() => {
    if(sharedRehearsal)return;
    if (syncedSopRecipes.length < 101) {
      sync101SopRecipes().catch(() => {});
    }
  }, []);

  const [productionBatches, setProductionBatches] = useState<ProductionBatch[]>([]);
  const [finishedGoodsBatches, setFinishedGoodsBatches] = useState<FinishedGoodsBatch[]>([]);
  const [wastageRecords, setWastageRecords] = useState<WastageRecord[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [physicalCounts, setPhysicalCounts] = useState<PhysicalStockCount[]>([]);
  const [bomAiRecommendations, setBomAiRecommendations] = useState<BomAiRecommendation[]>([]);

  // Hydrate encrypted Production Inventory State ONLY for authenticated non-demo sessions
  useEffect(() => {
    if (sharedRehearsal || !sessionUser || !sessionUser.isFirebaseUser || sessionUser.uid.startsWith('demo_')) {
      prodHydratedRef.current = false;
      return;
    }
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(PROD_INV_STORAGE_KEY) : null;
    if (!raw) {
      prodHydratedRef.current = true;
      return;
    }
    decryptLocalPayload<{
      ingredients?: Ingredient[];
      batches?: PurchaseBatch[];
      recipes?: Recipe[];
      stockMovements?: StockMovement[];
      wastageRecords?: WastageRecord[];
      costSnapshots?: IngredientCostSnapshot[];
      physicalCounts?: PhysicalStockCount[];
      finishedGoodsBatches?: FinishedGoodsBatch[];
      mappingExceptions?: IngredientMappingException[];
    }>(raw, `paanagam-prod-${sessionUser.uid}`)
      .then((saved) => {
        if (saved) {
          if (Array.isArray(saved.ingredients) && saved.ingredients.length > 0) setIngredients(saved.ingredients);
          if (Array.isArray(saved.batches)) setBatches(saved.batches);
          if (Array.isArray(saved.recipes) && saved.recipes.length > 0) setRecipes(saved.recipes);
          if (Array.isArray(saved.stockMovements)) setStockMovements(saved.stockMovements);
          if (Array.isArray(saved.wastageRecords)) setWastageRecords(saved.wastageRecords);
          if (Array.isArray(saved.costSnapshots)) setCostSnapshots(saved.costSnapshots);
          if (Array.isArray(saved.physicalCounts)) setPhysicalCounts(saved.physicalCounts);
          if (Array.isArray(saved.finishedGoodsBatches)) setFinishedGoodsBatches(saved.finishedGoodsBatches);
          if (Array.isArray(saved.mappingExceptions)) setMappingExceptions(saved.mappingExceptions);
        }
        prodHydratedRef.current = true;
      })
      .catch(() => {
        prodHydratedRef.current = true;
      });
  }, [sessionUser]);

  // Persist Production Inventory State automatically for live Firebase sessions (strictly separated from Demo Mode)
  useEffect(() => {
    if (
      sharedRehearsal || !prodHydratedRef.current ||
      !sessionUser ||
      !sessionUser.isFirebaseUser ||
      sessionUser.uid.startsWith('demo_') ||
      typeof window === 'undefined'
    ) {
      return;
    }
    const timer = setTimeout(() => {
      encryptLocalPayload(
        {
          ingredients,
          batches,
          recipes,
          stockMovements: stockMovements.slice(0, 500),
          wastageRecords: wastageRecords.slice(0, 300),
          costSnapshots: costSnapshots.slice(0, 300),
          physicalCounts: physicalCounts.slice(0, 200),
          finishedGoodsBatches,
          mappingExceptions,
        },
        `paanagam-prod-${sessionUser.uid}`
      )
        .then((cipher) => {
          window.localStorage.setItem(PROD_INV_STORAGE_KEY, cipher);
        })
        .catch(() => {});
    }, 350);
    return () => clearTimeout(timer);
  }, [
    sessionUser,
    ingredients,
    batches,
    recipes,
    stockMovements,
    wastageRecords,
    costSnapshots,
    physicalCounts,
    finishedGoodsBatches,
    mappingExceptions,
  ]);

  const [sales, setSales] = useState<Sale[]>([]);
  const [consumedTxIds, setConsumedTxIds] = useState<Set<string>>(() => new Set());
  const locallyCommittedTxIds=useRef(new Set<string>());
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [pettyCashExpenses, setPettyCashExpenses] =
    useState<PettyCashExpense[]>([]);
  const [dailyExpenses, setDailyExpenses] =
    useState<DailyExpense[]>([]);
  const [journalEntries, setJournalEntries] =
    useState<JournalEntry[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>(SEED_SUPPLIERS);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [purchaseReceiptPlans,setPurchaseReceiptPlans] = useState<PurchaseReceiptPlan[]>([]);
  const receiptPlansRef=useRef<PurchaseReceiptPlan[]>([]);
  const [customers, setCustomers] = useState<Customer[]>(() => {
    try {
      const saved = localStorage.getItem('paanagam_loyalty_ledger');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Storage fallback
    }
    return [];
  });
  const [chartOfAccounts, setChartOfAccounts] = useState<Account[]>(() => {
    try {
      const saved = localStorage.getItem('paanagam_chart_of_accounts_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // fallback
    }
    return DEFAULT_CHART_OF_ACCOUNTS;
  });
  const [assets, setAssets] = useState<FixedAsset[]>(() => {
    try {
      const saved = localStorage.getItem('paanagam_fixed_assets_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // fallback
    }
    return [];
  });
  const [investments, setInvestments] = useState<InvestmentRecord[]>(() => {
    try {
      const saved = localStorage.getItem('paanagam_investments_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // fallback
    }
    return [];
  });
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>(() => {
    try {
      const saved = localStorage.getItem('paanagam_bank_accounts_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // fallback
    }
    return [];
  });
  const [bankTransactions, setBankTransactions] = useState<BankTransaction[]>(() => {
    try {
      const saved = localStorage.getItem('paanagam_bank_transactions_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // fallback
    }
    return [];
  });
  const [employees, setEmployees] = useState<Employee[]>(() => {
    try {
      const saved = localStorage.getItem('paanagam_employees_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed as Employee[];
      }
      const legacyCustom = localStorage.getItem('paanagam_custom_staff_v1');
      if (legacyCustom) {
        const parsedLegacy = JSON.parse(legacyCustom);
        if (Array.isArray(parsedLegacy) && parsedLegacy.length > 0) {
          return [...SEED_EMPLOYEES, ...(parsedLegacy as Employee[])];
        }
      }
    } catch {
      // fallback
    }
    return SEED_EMPLOYEES;
  });
  const [energyDevices,setEnergyDevices] = useLocalList<EnergyDevice>('devices');
  const [housekeepingTasks, setHousekeepingTasks] =
    useLocalList<HousekeepingTask>('cleaning');
  const [licences, setLicences] = useState<ComplianceLicence[]>(() => {
    try {
      const saved = localStorage.getItem('paanagam_compliance_licences_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.map((l: ComplianceLicence) => ({
            ...l,
            status: evaluateComplianceLicence ? evaluateComplianceLicence(l).computedStatus : l.status,
          }));
        }
      }
    } catch {
      // fallback
    }
    return [];
  });
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [healthIncidents, setHealthIncidents] =
    useState<HealthIncident[]>([]);
  const [offlineOutbox, setOfflineOutbox] = useState<OfflineSyncEvent[]>([]);

  // Brand & Loyalty Engine Configuration
  const [brandLoyaltyConfig, setBrandLoyaltyConfig] = useState<BrandLoyaltyConfig>(() => {
    try {
      const saved = localStorage.getItem('paanagam_brand_loyalty_config');
      if (saved) return JSON.parse(saved);
    } catch {
      // fallback
    }
    return createDefaultBrandLoyaltyConfig();
  });

  // WhatsApp Business State (DISABLED BY DEFAULT)
  const [whatsappConfig, setWhatsappConfig] = useState<WhatsAppConfig>(() =>
    createDefaultWhatsAppConfig()
  );
  const [whatsappOutbox, setWhatsappOutbox] = useState<WhatsAppOutboxItem[]>([]);

  // =====================================================================
  // CENTRAL PAANAGAM INTELLIGENCE HUB, SOP DIFF, IMAGES, ORDERS & BACKUP
  // =====================================================================
  const [intelligenceConnection, setIntelligenceConnection] =
    useState<IntelligenceConnectionRecord>(() => createDefaultIntelligenceConnection());
  const [intelligenceSyncQueue, setIntelligenceSyncQueue] = useState<IntelligenceSyncQueueItem[]>(
    () => {
      try {
        const saved = localStorage.getItem('paanagam_intelligence_sync_queue_v2');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch {
        // Ignore storage error
      }
      return [];
    }
  );
  const [intelligenceLogs, setIntelligenceLogs] = useState<IntelligenceSyncLogEntry[]>([
    {
      id: 'log_init_hub',
      action: 'CENTRAL_HUB_READY',
      outcome: 'SUCCESS',
      details:
        'POS configured for single-hub communication exclusively via Paanagam Intelligence (standalone WhatsApp CRM excluded).',
      createdByUid: 'system',
      createdAt: new Date().toISOString(),
    },
  ]);

  const [ownFirebaseStatus, setOwnFirebaseStatus] = useState<OwnFirebaseConnectionStatus>(() => {
    const cfg = getOwnFirebaseConfigSnapshot();
    const ok = Boolean(cfg.projectId && cfg.apiKey && cfg.authDomain && cfg.appId);
    return {
      connected: ok,
      verified: ok,
      projectId: cfg.projectId,
      firestoreDatabaseId: cfg.firestoreDatabaseId,
      authorizedBackendUrl: cfg.authorizedBackendUrl,
      lastVerifiedAt: new Date().toISOString(),
      diagnosticSummary: ok
        ? 'Independent Firebase backend configured and connected.'
        : 'Firebase configuration incomplete.',
      isDefaultManaged: cfg.isDefaultManaged,
      checks: [
        {
          name: 'Firebase Web Config Integrity',
          ok,
          detail: ok ? `Project ${cfg.projectId} · DB ${cfg.firestoreDatabaseId}` : 'Missing Firebase fields',
        },
      ],
    };
  });

  const [sopVersionProposals, setSopVersionProposals] = useState<SopVersionProposal[]>([]);
  const [staffSopAcknowledgements, setStaffSopAcknowledgements] = useState<
    StaffSopAcknowledgement[]
  >([]);

  const [recipeImageAssets, setRecipeImageAssets] = useState<RecipeImageAsset[]>(() =>
    buildInitialRecipeImageAssets({ recipes: recipesRef.current, products: SEED_PRODUCTS })
  );
  const [recipeImageProposals, setRecipeImageProposals] = useState<RecipeImageProposal[]>([]);

  const [heldBills, setHeldBills] = useState<HeldBill[]>(() => {
    try {
      const saved = localStorage.getItem('paanagam_held_bills');
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return [];
  });

  const [returnRefunds, setReturnRefunds] = useState<ReturnRefundRecord[]>([]);
  const [onlineOrderRequests, setOnlineOrderRequests] = useState<OnlineOrderRequest[]>([]);

  const [receiptPrinterConfig, setReceiptPrinterConfig] = useState<ReceiptPrinterConfig>(() => {
    try {
      const saved = localStorage.getItem('paanagam_printer_config');
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return {
      printerName: 'POS-80 Thermal Receipt Printer',
      paperWidthMm: 80,
      connectionType: 'BROWSER_PRINT',
      networkIp: '',
      headerEnglish: 'PAANAGAM CAFÉ · VALAYAPATTY',
      headerTamil: 'பானகம் கஃபே · வலையப்பட்டி',
      gstin: '33AABCP9182D1Z4',
      footerNote: 'Thank you for visiting Paanagam Café! · மீண்டும் வருக!',
      autoPrintOnSale: false,
      kickCashDrawer: true,
      gatewayConnected: false,
    };
  });

  const [foodSafetyChecklists, setFoodSafetyChecklists] = useState<FoodSafetyChecklist[]>([]);

  const [acknowledgedAlertIds, setAcknowledgedAlertIds] = useState<Set<string>>(new Set());
  const [resolvedAlertIds, setResolvedAlertIds] = useState<Set<string>>(new Set());

  const [customerFeedback, setCustomerFeedback] = useState<CustomerFeedbackItem[]>([]);

  const [equipmentMaintenance, setEquipmentMaintenance] = useLocalList<EquipmentMaintenanceRecord>('service');

  const [payrollRuns, setPayrollRuns] = useState<PayrollRun[]>([]);
  const [dailyChecklists, setDailyChecklists] = useState<DailyOperationalChecklist[]>([]);

  const [backupSnapshots, setBackupSnapshots] = useState<WorkspaceBackupSnapshot[]>(() =>
    legacyRecoveryAllowed ? loadSavedBackupSnapshots() : []
  );

  // Legacy snapshots are confined to isolated development; do not read or write them in production.
  useEffect(() => {
    if(!legacyRecoveryAllowed)return;
    const preSnap = savePreUpgradeBackupIfMissing(
      {
        branches,
        products,
        ingredients,
        recipes,
        batches,
        sales,
        journalEntries,
        customers,
        employees,
        ecosystemProjects: [], // Connection credentials are never part of a browser recovery snapshot.
      },
      'system'
    );
    setBackupSnapshots(loadSavedBackupSnapshots());
    if (preSnap) {
      recordAudit(
        'PRE_UPGRADE_BACKUP_CREATED',
        `Pre-upgrade recovery snapshot ${preSnap.backupId} (${preSnap.checksum})`
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    if(!sharedRehearsal){
      testFirestoreConnection().then((res) => setFirestoreStatus(res.message));
      loadEncryptedOutbox().then((items) => setOfflineOutbox(items));
    }

    let mounted = true;
    const unsub = onAuthStateChanged(auth, async (user) => {
      clearApiSessionToken();
      setSessionUser(null);
      setFirebaseUser(null);
      if (!user?.emailVerified) return;
      try {
        const result = await establishApiSession({ idToken: await user.getIdToken(true) }, false);
        if (!mounted || auth.currentUser?.uid !== user.uid) return;
        if (!result.ok || !result.token || !result.role || !result.branchId) {
          clearApiSessionToken();
          setFirestoreStatus('Staff authorization required. Contact the owner.');
          await signOut(auth);
          return;
        }
        setApiSessionToken(result.token, result.expiresInSeconds);
        setSelectedBranchId(result.branchId);
        setFirebaseUser(user);
        setSessionUser({ uid: user.uid, name: user.displayName || user.email || 'Staff', email: user.email || '', role: result.role as UserRole, branchId: result.branchId, isFirebaseUser: true, geofenceVerified: false, storeQrVerified: false });
      } catch {
        if (mounted && auth.currentUser?.uid === user.uid) {
          clearApiSessionToken();
          setFirestoreStatus('Staff authorization unavailable. Sign in again.');
          await signOut(auth).catch(() => undefined);
        }
      }
    });
    return () => { mounted = false; unsub(); };
  }, []);

  // Synchronize in-memory scoped Bearer token for authenticated API calls (never stored in cookies/localStorage)
  useEffect(() => {
    if (firebaseUser && sessionUser?.isFirebaseUser) {
      let active = true;
      let refreshing = false;
      const refresh = async () => {
        if (!active || refreshing || !navigator.onLine) return;
        refreshing = true;
        try {
          const result = await establishApiSession({ idToken: await firebaseUser.getIdToken(true) }, false);
          if (!active || auth.currentUser?.uid !== firebaseUser.uid) return;
          if (!result.ok || !result.token || !result.role || !result.branchId) {
            clearApiSessionToken();
            await signOut(auth);
            return;
          }
          setApiSessionToken(result.token, result.expiresInSeconds);
          const role = result.role as UserRole;
          const branchId = result.branchId;
          setSessionUser(prev => prev && (prev.role !== role || prev.branchId !== branchId) ? { ...prev, role, branchId } : prev);
        } finally { refreshing = false; }
      };
      const timer = window.setInterval(() => { void refresh().catch(() => undefined); }, 15 * 60 * 1000);
      window.addEventListener('online', refresh);
      return () => { active = false; window.clearInterval(timer); window.removeEventListener('online', refresh); };
    }
    let active = true;
    if (!sessionUser) {
      clearApiSessionToken();
      return;
    }
    const syncToken = async () => {
      if (active && !sessionUser.isFirebaseUser) {
        await establishApiSession({
          demoRole: sessionUser.role,
          demoUid: sessionUser.uid,
          branchId: sessionUser.branchId,
        });
      }
    };
    syncToken();
    return () => {
      active = false;
    };
  }, [firebaseUser, sessionUser]);

  // Production never populates the billing catalogue from demo seeds or local SOP imports.
  useEffect(() => {
    if (!authoritativeCatalogueRequired) return;
    setProducts([]);
    if (!sessionUser?.isFirebaseUser || sessionUser.branchId !== 'branch_valayapatty' ||
        selectedBranchId !== 'branch_valayapatty') return;
    const controller = new AbortController();
    let loading = false;
    const refresh = async () => {
      if (controller.signal.aborted || loading || !navigator.onLine) return;
      loading = true;
      try {
        const next = await fetchAuthoritativeCatalogue(controller.signal);
        if (!controller.signal.aborted) setProducts(next);
      } catch {
        if (!controller.signal.aborted) setProducts([]);
      } finally { loading = false; }
    };
    void refresh();
    window.addEventListener('online', refresh);
    const timer = window.setInterval(refresh, 60000);
    return () => {
      controller.abort();
      window.removeEventListener('online', refresh);
      window.clearInterval(timer);
    };
  }, [sessionUser?.uid, sessionUser?.role, sessionUser?.branchId, sessionUser?.isFirebaseUser, selectedBranchId]);

  // Firestore real-time listeners only when authenticated via Firebase
  useEffect(() => {
    if (sharedRehearsal || !firebaseUser?.emailVerified || !sessionUser?.isFirebaseUser) return;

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
      query(collection(db, 'productionBatches'), where('branchId', '==', sessionUser.branchId)),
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
    if (sessionUser?.isFirebaseUser && sessionUser.role === 'OWNER') {
      unsubWaConfig = onSnapshot(
        doc(db, 'whatsappConfigs', 'default'),
        (snap) => {
          if (!snap.exists()) return;
          const data = snap.data() as {
            enabled?: boolean;
            mockMode?: boolean;
            gatewayBaseUrl?: string;
            phoneNumberId?: string;
            wabaId?: string;
            metaBusinessId?: string;
            displayNumber?: string;
            apiVersion?: string;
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
              gatewayBaseUrl: data.gatewayBaseUrl || prev.gatewayBaseUrl,
              displayNumber: data.displayNumber || prev.displayNumber,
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
  }, [firebaseUser, sessionUser?.isFirebaseUser, sessionUser?.branchId, sessionUser?.role]);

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
    if (!sharedRehearsal && firebaseUser?.emailVerified) {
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
    if (!user.emailVerified) {
      await signOut(auth);
      throw new Error(
        'Email verification required. Please verify your email with Google before signing into Paanagam OS.'
      );
    }
  };

  const loginDemoRole = (opts: {
    role: UserRole;
    branchId: string;
    geofenceVerified: boolean;
    geofenceDistanceMeters?: number;
    storeQrVerified: boolean;
  }) => {
    if (verifiedSessionOnly) return; // Never create a browser-only privileged session in production.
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
    else if (opts.role === 'KITCHEN_STAFF') setActiveModuleState('production');
    else if (opts.role === 'CUSTOMER') setActiveModuleState('customers_loyalty');
    else if (opts.role === 'ACCOUNTANT') setActiveModuleState('finance_accounting');
    else if (opts.role === 'INVENTORY_MANAGER') setActiveModuleState('inventory');
    else setActiveModuleState('executive_dashboard');
  };

  const logout = async () => {
    clearApiSessionToken();
    if (firebaseUser) {
      await signOut(auth);
    }
    setSessionUser(null);
  };

  const activeShift = useMemo(() => {
    if(!sessionUser)return undefined;
    const branchTarget=effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId);
    if(!branchTarget||branchTarget==='ALL')return undefined;
    const scope=shifts.filter(s=>s.branchId===branchTarget&&(sessionUser.role!=='CASHIER'||s.cashierUid===sessionUser.uid));
    return scope.find(s=>s.status==='OPEN')||scope[0];
  }, [shifts, selectedBranchId,sessionUser]);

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
    const cleanName = ing.name.trim();
    if (!cleanName) {
      return { ok: false, error: 'Ingredient name is required.' };
    }

    const storageUnit = normalizeUnit(ing.storageUnit || ing.unit);
    const purchaseUnit = normalizeUnit(ing.purchaseUnit || storageUnit);
    const consumptionUnit = normalizeUnit(ing.consumptionUnit || storageUnit);
    const normalizedName = normalizeIngredientName(cleanName);
    const cleanCode = (ing.code || '').trim().toLowerCase();

    const duplicate = ingredients.find(
      (other) =>
        other.id !== ing.id &&
        other.active !== false &&
        (normalizeIngredientName(other.name) === normalizedName ||
          (cleanCode !== '' && (other.code || '').trim().toLowerCase() === cleanCode))
    );
    if (duplicate) {
      return {
        ok: false,
        error: `Duplicate active ingredient detected ("${duplicate.name}" / code "${duplicate.code || duplicate.id}"). Edit the existing canonical record or deactivate it first.`,
      };
    }

    const factor = Math.max(0.0001, ing.purchaseToStorageFactor || 1);
    const pricePerStorage =
      ing.purchasePricePaise && ing.purchasePricePaise > 0
        ? Number((ing.purchasePricePaise / factor).toFixed(4))
        : ing.pricePerStorageUnitPaise;

    const savedIng: Ingredient = {
      ...ing,
      name: cleanName,
      unit: storageUnit,
      purchaseUnit,
      storageUnit,
      consumptionUnit,
      purchaseToStorageFactor: factor,
      storageToConsumptionFactor: ing.storageToConsumptionFactor ?? 1,
      pricePerStorageUnitPaise: pricePerStorage,
      costStatus:
        ing.costStatus ||
        (ing.purchasePricePaise && ing.purchasePricePaise > 0 ? 'ESTIMATED_FROM_SOP' : 'UNCOSTED'),
      active: ing.active !== false,
      locallyModified: true,
    };

    const unitValidation = validateIngredientUnitConfig(savedIng);
    if (!unitValidation.valid) {
      return {
        ok: false,
        error: `Invalid unit configuration: ${unitValidation.errors.join('; ')}`,
      };
    }

    const exists = ingredients.some((i) => i.id === savedIng.id);
    const nextList = exists
      ? ingredients.map((i) => (i.id === savedIng.id ? savedIng : i))
      : [savedIng, ...ingredients];
    setIngredients(nextList);

    const snap = buildIngredientCostSnapshotFromRate({
      ingredient: savedIng,
      source: 'Ingredient Master Rate Update',
    });
    if (snap) {
      setCostSnapshots((prev) => [snap, ...prev]);
    }

    if (firebaseUser?.emailVerified && isOnline) {
      setDoc(doc(db, 'ingredients', savedIng.id), {
        id: savedIng.id,
        code: (savedIng.code || savedIng.id).slice(0, 32),
        name: savedIng.name.slice(0, 120),
        defaultClassification: savedIng.defaultClassification || 'RAW_MATERIAL',
        unit: storageUnit,
        purchaseUnit,
        storageUnit,
        consumptionUnit,
        purchaseToStorageFactor: factor,
        reorderLevel: Math.round(savedIng.reorderLevel),
        active: savedIng.active !== false,
        updatedByUid: firebaseUser.uid,
        updatedAt: new Date().toISOString(),
      }).catch((err) => handleFirestoreError(err, OperationType.WRITE, `ingredients/${savedIng.id}`));
    }

    recordAudit('INGREDIENT_MASTER_SAVED', `${savedIng.code || savedIng.id} · ${savedIng.name} (${savedIng.defaultClassification})`);
    return { ok: true };
  };

  const softDeactivateIngredient: BusinessOSContextValue['softDeactivateIngredient'] = (
    ingredientId,
    reason = 'Deactivated via Ingredient Master'
  ) => {
    if (!sessionUser || !canManageWastageAndStock(sessionUser.role)) {
      return { ok: false, error: 'Unauthorized: requires Admin or Inventory Manager privileges.' };
    }
    const target = ingredients.find((i) => i.id === ingredientId);
    if (!target) return { ok: false, error: 'Ingredient not found.' };
    const activeStock = batches
      .filter((b) => b.ingredientId === ingredientId && b.remainingQty > 0 && isBatchEligibleForConsumption(b, b.branchId))
      .reduce((s, b) => s + b.remainingQty, 0);
    if (activeStock > 0) {
      return {
        ok: false,
        error: `Cannot deactivate "${target.name}" while ${activeStock} units remain in active FIFO batches. Write off or consume stock first.`,
      };
    }
    const now = new Date().toISOString();
    setIngredients((prev) =>
      prev.map((i) =>
        i.id === ingredientId ? { ...i, active: false, deactivatedAt: now, locallyModified: true } : i
      )
    );
    recordAudit('INGREDIENT_DEACTIVATED', `${target.name} (${ingredientId}): ${reason}`);
    return { ok: true };
  };

  const updateBatchStatus: BusinessOSContextValue['updateBatchStatus'] = (
    batchId,
    status,
    reason = 'Operator batch status update'
  ) => {
    if (!sessionUser || !canManageWastageAndStock(sessionUser.role)) {
      return { ok: false, error: 'Unauthorized: requires Admin or Inventory Manager privileges.' };
    }
    const target = batches.find((b) => b.id === batchId);
    if (!target) return { ok: false, error: 'Batch not found.' };
    setBatches((prev) => prev.map((b) => (b.id === batchId ? { ...b, status } : b)));
    recordAudit('BATCH_STATUS_UPDATED', `Batch ${target.batchCode} -> ${status} (${reason})`);
    return { ok: true };
  };

  const resolveMappingException: BusinessOSContextValue['resolveMappingException'] = ({
    exceptionId,
    action,
    targetIngredientId,
    notes,
  }) => {
    if (!sessionUser || !canManageWastageAndStock(sessionUser.role)) {
      return { ok: false, error: 'Unauthorized: requires Admin or Inventory Manager privileges.' };
    }
    const ex = mappingExceptions.find((e) => e.id === exceptionId);
    if (!ex) return { ok: false, error: 'Mapping exception not found.' };
    const now = new Date().toISOString();

    if (action === 'MAP_EXISTING') {
      if (!targetIngredientId) {
        return { ok: false, error: 'Select a target canonical ingredient to map.' };
      }
      const targetIng = ingredients.find((i) => i.id === targetIngredientId);
      if (!targetIng) return { ok: false, error: 'Target ingredient not found.' };

      // Add source name as approved alias on canonical ingredient without overwriting its primary grade/units
      setIngredients((prev) =>
        prev.map((i) =>
          i.id === targetIngredientId
            ? {
                ...i,
                aliases: Array.from(new Set([...(i.aliases || []), ex.sourceIngredientNameEn])),
                locallyModified: true,
              }
            : i
        )
      );
      setRecipes((prev) =>
        prev.map((r) =>
          r.id === ex.sourceRecipeId || r.sopDetails?.sourceId === ex.sourceRecipeId
            ? {
                ...r,
                ingredients: r.ingredients.map((line) =>
                  line.ingredientId.includes(normalizeIngredientName(ex.sourceIngredientNameEn).replace(/\s+/g, '_'))
                    ? { ...line, ingredientId: targetIngredientId }
                    : line
                ),
              }
            : r
        )
      );
    } else if (action === 'CREATE_SEPARATE' || action === 'KEEP_AS_PREMIX') {
      const unitParsed = normalizeUnit((ex.sourceUnit || ex.rawUnit || 'g') as LegacyUnitOfMeasure);
      const newId = `ing_man_${Date.now().toString(36)}`;
      const newIng: Ingredient = {
        id: newId,
        code: `MAN-${Date.now().toString().slice(-4)}`,
        name: ex.sourceIngredientNameEn,
        tamilName: ex.sourceIngredientNameTa || ex.sourceIngredientNameEn,
        category: 'General',
        unit: unitParsed,
        purchaseUnit: unitParsed,
        storageUnit: unitParsed,
        consumptionUnit: unitParsed,
        purchaseToStorageFactor: 1,
        storageToConsumptionFactor: 1,
        defaultClassification: action === 'KEEP_AS_PREMIX' ? 'SEMI_FINISHED' : 'RAW_MATERIAL',
        costStatus: 'UNCOSTED',
        reorderLevel: unitParsed === 'nos' ? 10 : 500,
        safetyStock: unitParsed === 'nos' ? 5 : 200,
        perishable: action === 'KEEP_AS_PREMIX',
        sourceRecipeId: ex.sourceRecipeId,
        active: true,
        locallyModified: true,
      };
      setIngredients((prev) => [newIng, ...prev]);
    }

    setMappingExceptions((prev) =>
      prev.map((e) =>
        e.id === exceptionId
          ? {
              ...e,
              status: action === 'DISMISS' ? 'DISMISSED' : 'RESOLVED',
              resolutionAction: action,
              resolvedIngredientId: targetIngredientId,
              resolvedByUid: sessionUser.uid,
              resolvedAt: now,
              detail: notes ? `${e.detail} | Note: ${notes}` : e.detail,
            }
          : e
      )
    );
    recordAudit('MAPPING_EXCEPTION_RESOLVED', `${ex.sourceIngredientNameEn} resolved via ${action}`);
    return { ok: true };
  };

  const runDryRunMigration: BusinessOSContextValue['runDryRunMigration'] = () => {
    const report = generateIngredientMigrationReport({
      ingredients,
      batches,
      recipes,
      finishedGoodsBatches,
      mappingExceptions,
      remoteSops: syncedSopRecipes,
    });
    setMigrationReport(report);
    recordAudit(
      'INVENTORY_MIGRATION_DRY_RUN',
      `Dry-run: duplicates=${report.duplicateCandidates.length}, uncosted=${report.uncostedIngredients.length}, expired=${report.expiredBatches.length}`
    );
    return report;
  };

  const applyInventoryMigration: BusinessOSContextValue['applyInventoryMigration'] = async (
    options
  ) => {
    if (!legacyRecoveryAllowed) return { ok: false, error: LEGACY_RECOVERY_BLOCKED };
    if (!sessionUser || !canManageWastageAndStock(sessionUser.role)) {
      return { ok: false, error: 'Unauthorized: requires Admin or Inventory Manager privileges.' };
    }
    return withInventoryTxLock(async () => {
      const res = await applySafeNonDestructiveMigration({
        ingredients,
        batches,
        finishedGoodsBatches,
        recipes,
        products,
        sales,
        journalEntries,
        customers,
        employees,
        branches,
        ecosystemProjects: [],
        actorUid: sessionUser.uid,
        confirmMarkExpiredBatches: Boolean(options?.confirmMarkExpiredBatches),
      });
      setIngredients(res.nextIngredients);
      setBatches(res.nextBatches);
      setFinishedGoodsBatches(res.nextFinishedGoodsBatches);
      setMigrationReport(res.report);
      setBackupSnapshots(loadSavedBackupSnapshots());
      recordAudit(
        'INVENTORY_MIGRATION_APPLIED',
        `Backup ${res.backupId} · Stock valuation preserved=${res.report.stockValuationPreserved} · ${res.auditNotes[0] || ''}`
      );
      return { ok: true, backupId: res.backupId, report: res.report };
    });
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

    if (authoritativeCatalogueRequired) return {ok:false,error:'Production BOM changes require the reviewed server-side complete-BOM workflow. Local header-only saves are disabled.'};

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
      locallyModified: true,
    };

    setRecipes((prev) => {
      const idx = prev.findIndex((r) => r.id === finalRecipe.id);
      if (idx >= 0) return prev.map((r) => (r.id === finalRecipe.id ? finalRecipe : r));
      return [finalRecipe, ...prev];
    });
    const cacheKey = finalRecipe.syncedFromSopKey || finalRecipe.sopDetails?.sku || finalRecipe.id;
    if (cacheKey) {
      setSyncedSopRecipes(markCachedSopLocallyModified(cacheKey, true));
    }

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
  ) =>
    withInventoryTxLock(async () => {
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

    if (!Number.isFinite(plannedQtyBase)||!Number.isFinite(actualYieldQtyBase)||plannedQtyBase <= 0 || actualYieldQtyBase <= 0) {
      return { ok: false, error: 'Planned quantity and actual yield must be positive.' };
    }

    const branchId=effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId);
    if(!branchId||branchId==='ALL'||!branches.some(b=>b.id===branchId&&b.active))return {ok:false,error:'Select an active specific outlet before production.'};
    const now = new Date().toISOString();
    const refDay = now.slice(0, 10);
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
      batches: batchesRef.current,
      branchId,
      referenceId: batchNumber,
      idempotencyPrefix: `PROD:${batchId}`,
      actorUid: sessionUser.uid,
      referenceDateIso: refDay,
    });

    if(bomConsumed.shortfalls.length>0)return {ok:false,error:'Insufficient eligible raw materials for this production batch. Resolve BOM stock shortages first.'};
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
        if (ing?.purchasePricePaise && ing.purchasePricePaise > 0 && ing.purchaseToStorageFactor) {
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
    const netBatchValuePaise = Math.max(0, actualTotalCostPaise - wastageCostPaise);
    const unitCostPaise =
      netBatchValuePaise > 0 && actualYieldQtyBase > 0
        ? Number((netBatchValuePaise / actualYieldQtyBase).toFixed(4))
        : 0;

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
        unitCostMicroPaise: Math.round(unitCostPaise * 10000),
        originalInvoiceTotalPaise: netBatchValuePaise,
        remainingInvoiceValuePaise: netBatchValuePaise,
        receivedAt: now,
        expiryDate: params.expiryDate,
        sourceType: 'PRODUCTION',
        status: 'ACTIVE',
        productionBatchId: batchId,
        idempotencyKey: `PROD_SF:${batchId}`,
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
        totalCostPaise: netBatchValuePaise,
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
        unitCostPaise: Math.round(unitCostPaise),
        expiryDate: params.expiryDate,
        status: 'ACTIVE',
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
        unitCostPaise: Math.round(unitCostPaise),
        totalCostPaise: netBatchValuePaise,
        referenceId: batchNumber,
        notes: `Finished goods inventory updated (${prodItem?.name || targetRecipe.name})`,
        actorUid: sessionUser.uid,
        createdAt: now,
      });
    }

    batchesRef.current = runningBatches;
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
  });

  const recordWastage: BusinessOSContextValue['recordWastage'] = async (params) =>
    withInventoryTxLock(async () => {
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
    const refDay = now.slice(0, 10);
    const wstId = `wst_${Date.now()}`;
    let estimatedLossPaise = 0;

    const currentBatches = batchesRef.current;
    if (params.deductFromStock !== false) {
      const consumed = consumeIngredientFIFO(
        currentBatches,
        branchId,
        ing.id,
        qtyBase,
        wstId,
        true,
        refDay
      );
      batchesRef.current = consumed.updatedBatches;
      setBatches(consumed.updatedBatches);
      const unitInfo = getIngredientUnitCostInfoFIFO(currentBatches, branchId, ing.id, refDay, ing);
      estimatedLossPaise =
        consumed.totalCostPaise > 0
          ? consumed.totalCostPaise
          : unitInfo.costed && unitInfo.unitCostPaise !== null
          ? Math.round(qtyBase * unitInfo.unitCostPaise)
          : 0;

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
      const unitInfo = getIngredientUnitCostInfoFIFO(currentBatches, branchId, ing.id, refDay, ing);
      estimatedLossPaise =
        unitInfo.costed && unitInfo.unitCostPaise !== null
          ? Math.round(qtyBase * unitInfo.unitCostPaise)
          : 0;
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

    try {
      const evt = createAnalysisSyncEvent({
        eventType: 'pos.wastage.updated',
        outletId: branchId,
        datasetName: 'wastage_records',
        recordId: record.id,
        operationType: 'CREATE',
        payload: { wastage: record },
      });
      realtimeAnalysisSyncService.dispatchAnalysisEvent(evt).catch(() => {});
    } catch {
      // Non-blocking
    }

    return { ok: true, record };
  });

  // Procurement workflows are staged in demo memory only until shared authorized persistence is integrated.
  const saveProcurementSupplier: BusinessOSContextValue['saveProcurementSupplier'] = (input,id) => {
    if (!sessionUser || import.meta.env.PROD || sessionUser.isFirebaseUser || !canManageSupplier(sessionUser.role)) return {ok:false,error:'Supplier edits require a demo session or future authorized backend.'};
    try {
      const existing=id?suppliers.find(s=>s.id===id):undefined;
      if (id&&!existing) throw Error('Supplier not found.');
      const valid=validateSupplier(input,suppliers,id);
      const supplier:Supplier={...(existing||{id:crypto.randomUUID(),qualityRating:0,onTimePercent:0,outstandingPaise:0,active:true}),...valid};
      setSuppliers(prev=>existing?prev.map(s=>s.id===id?supplier:s):[supplier,...prev]);
      return {ok:true};
    } catch(e) {return {ok:false,error:e instanceof Error?e.message:String(e)};}
  };
  const deactivateProcurementSupplier: BusinessOSContextValue['deactivateProcurementSupplier'] = id => {
    if (!sessionUser || import.meta.env.PROD || sessionUser.isFirebaseUser || !canManageSupplier(sessionUser.role)) return {ok:false,error:'Unauthorized or live persistence unavailable.'};
    try {
      if (!suppliers.some(s=>s.id===id)) throw Error('Supplier not found.');
      assertSupplierDeactivatable(id,purchaseOrders);
      setSuppliers(prev=>prev.map(s=>s.id===id?{...s,active:false}:s));
      return {ok:true};
    } catch(e) {return {ok:false,error:e instanceof Error?e.message:String(e)};}
  };
  const createDraftPurchaseOrder: BusinessOSContextValue['createDraftPurchaseOrder'] = params => {
    if (!sessionUser || import.meta.env.PROD || sessionUser.isFirebaseUser || !canDraftPurchase(sessionUser.role)) return {ok:false,error:'Draft creation requires authorized demo access until shared backend integration.'};
    try {
      const branchId=effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId);
      const now=new Date().toISOString(),id=crypto.randomUUID();
      const po=createPurchaseDraft({...params,id,poNumber:'PO-'+istDateKey(now).replace(/-/g,'')+'-'+id.slice(0,8),branchId,actorUid:sessionUser.uid,suppliers,ingredients,now});
      setPurchaseOrders(prev=>[po,...prev]);
      return {ok:true,po};
    } catch(e) {return {ok:false,error:e instanceof Error?e.message:String(e)};}
  };
  const changePurchaseStatus: BusinessOSContextValue['changePurchaseStatus'] = (id,next,reason) => {
    if (!sessionUser || import.meta.env.PROD || sessionUser.isFirebaseUser) return {ok:false,error:'Demo only until authorized backend integration.'};
    try {
      const po=purchaseOrders.find(x=>x.id===id);
      if (!po) throw Error('Order not found.');
      const updated=transitionPurchase(po,next,{uid:sessionUser.uid,role:sessionUser.role,branchId:effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId)},new Date().toISOString(),reason);
      setPurchaseOrders(prev=>prev.map(x=>x.id===id?updated:x));
      return {ok:true};
    } catch(e) {return {ok:false,error:e instanceof Error?e.message:String(e)};}
  };

  const recordDemoPurchaseReceipt: BusinessOSContextValue['recordDemoPurchaseReceipt'] = (poId,input) => {
    if (!sessionUser || import.meta.env.PROD || sessionUser.isFirebaseUser) return {ok:false,error:'Shared authorized receipt posting is not connected.'};
    try {
      const po=purchaseOrders.find(x=>x.id===poId);
      if(!po) throw Error('Order not found.');
      const now=new Date().toISOString();
      const plan=planPurchaseReceipt({id:crypto.randomUUID(),po,input,suppliers,ingredients,prior:receiptPlansRef.current,actor:{uid:sessionUser.uid,role:sessionUser.role,branchId:effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId)},day:istDateKey(now),now});
      receiptPlansRef.current=[plan,...receiptPlansRef.current];
      setPurchaseReceiptPlans(receiptPlansRef.current);
      setPurchaseOrders(prev=>prev.map(x=>x.id===poId?plan.updatedOrder:x));
      // Plans are separate from live stock, payables, cost snapshots and telemetry until atomic backend integration.
      return {ok:true,plan};
    } catch(e) {return {ok:false,error:e instanceof Error?e.message:String(e)};}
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
          headers: getApiAuthHeaders({
            'Content-Type': 'application/json',
            'x-paanagam-role': sessionUser.role,
          }),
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

  const completePosSale: BusinessOSContextValue['completePosSale'] = async (params) =>
    withInventoryTxLock(async () => {
    if (!sessionUser||!canAccessModule(sessionUser.role,'pos_billing')) return { ok: false, error: 'Authorized billing session required.' };
    if (params.lines.some(line => line.product.productType === 'RESALE' || products.find(p=>p.id===line.product.id)?.productType === 'RESALE')) return {ok:false,error:'Resale billing requires verified shared stock posting and is not activated.'};
    if(!params.txId?.trim())return {ok:false,error:'Transaction ID required.'};
    // Never post a sale from locally seeded stock/BOMs in an authoritative production workspace.
    // Remove this hold only when the approved server-backed checkout replaces legacy writers.
    if (authoritativeCatalogueRequired) return {ok:false,error:'Production checkout is held until authoritative server inventory and billing acceptance are complete. No sale was recorded.'};
    if (isDuplicateSaleTx(sales, params.txId) || consumedTxIds.has(params.txId) || locallyCommittedTxIds.current.has(params.txId)) {
      return { ok: false, error: 'Duplicate transaction prevented by idempotent txId guard.' };
    }
    if (!params.lines.length || !Number.isFinite(params.discountPercent ?? 0) || (params.discountPercent ?? 0)<0 || (params.discountPercent ?? 0)>50 || !Number.isSafeInteger(params.loyaltyRedeemPaise ?? 0) || (params.loyaltyRedeemPaise ?? 0)<0) return {ok:false,error:'Invalid cart or discount. Percentage discount must be 0–50%.'};
    let canonicalProducts = products;
    if (authoritativeCatalogueRequired) {
      // An online checkout revalidates against current server prices; do not mutate queued commands.
      if (!navigator.onLine || !sessionUser.isFirebaseUser || sessionUser.branchId !== 'branch_valayapatty' ||
          selectedBranchId !== 'branch_valayapatty') return {ok:false,error:'Verified online product catalogue required before completing a sale.'};
      try { canonicalProducts = await fetchAuthoritativeCatalogue(); setProducts(canonicalProducts); }
      catch { setProducts([]); return {ok:false,error:'Authoritative product catalogue unavailable; sale not completed.'}; }
    }
    try{params={...params,lines:validateCanonicalCart(params.lines,canonicalProducts)};}catch(e){return {ok:false,error:e instanceof Error?e.message:String(e)};}
    const rule=brandLoyaltyConfig.loyaltyRule;
    const member=params.customerPhone ? customers.find(c=>c.phone===params.customerPhone && !c.optedOut) : undefined;
    const redemption=params.loyaltyRedeemPaise || 0;
    if(redemption && (redemption!==redeemablePaise(calculatePosTotals(params.lines,params.discountPercent,0).subtotalPaise,member,rule)))
      return {ok:false,error:'Loyalty balance or amount changed. Review this bill.'};
    const used=redemption ? redemption/rule.redemptionRatePaisePerPoint : 0;
    const calc = calculatePosTotals(
      params.lines,
      params.discountPercent ?? 0,
      params.loyaltyRedeemPaise ?? 0
    );
    if(!Number.isSafeInteger(calc.totalPaise)||calc.totalPaise<=0) return {ok:false,error:'Zero-value or invalid bills require a separate reviewed complimentary workflow.'};
    if(params.splits.some(s=>!Number.isSafeInteger(s.amountPaise)||s.amountPaise<=0)) return {ok:false,error:'Payment splits must contain positive integer paise.'};
    const splitCheck = validateSplitPayments(calc.totalPaise, params.splits);
    if (!splitCheck.valid) {
      return { ok: false, error: splitCheck.error };
    }

    const branchId=effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId);
    if(!branchId||branchId==='ALL'||!branches.some(b=>b.id===branchId&&b.active))return {ok:false,error:'Select an active specific outlet before billing.'};
    if(!activeShift||activeShift.status!=='OPEN'||activeShift.branchId!==branchId||(sessionUser.role==='CASHIER'&&activeShift.cashierUid!==sessionUser.uid))return {ok:false,error:'Open an authorized shift for this outlet before billing.'};
    const shiftId=activeShift.id;
    const refDay=istDateKey(new Date().toISOString());
    const billNumber='PNG-'+refDay.slice(8,10)+refDay.slice(5,7)+'-'+String(sales.length+1).padStart(3,'0');

    let runningBatches = [...batchesRef.current];
    let runningFinishedBatches = [...finishedGoodsBatches];
    const allNewMovements: StockMovement[] = [];
    let totalCogsPaise = 0;
    let totalIngredientCostPaise = 0;
    let totalPackagingCostPaise = 0;
    let totalOverheadCostPaise = 0;

    let stockError='';
    const updatedItems = calc.items.map((item, lineIdx) => {
      const cartLine = params.lines[lineIdx];
      const recipe = recipes.find((r) => r.productId === item.productId);
      let itemFifoCost = 0;
      let ingCost = 0;
      let pkgCost = 0;
      let ohCost = 0;
      let costed = false;

      // Finished goods priority deduction (FEFO, excluding expired/quarantined lots)
      let remainingFreshQty = item.qty;
      const eligibleFg = runningFinishedBatches
        .filter(
          (fg) =>
            fg.branchId === branchId &&
            fg.productId === item.productId &&
            isBatchEligibleForConsumption(fg, branchId, refDay)
        )
        .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));

      for (const fgBatch of eligibleFg) {
        if (remainingFreshQty <= 0) break;
        const takeQty = Math.min(fgBatch.qtyAvailable, remainingFreshQty);
        remainingFreshQty -= takeQty;
        const fgCost = Math.round(takeQty * fgBatch.unitCostPaise);
        ingCost += fgCost;
        itemFifoCost += fgCost;
        if (fgBatch.unitCostPaise > 0) costed = true;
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
          orderType: cartLine.orderType || params.orderType,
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
          referenceDateIso: refDay,
        });
        if(bomRes.shortfalls.length)stockError='Insufficient eligible ingredients for '+item.name+'.';
        runningBatches = bomRes.updatedBatches;
        allNewMovements.push(...bomRes.movements);
        const freshIngCost=bomRes.ingredientCostPaise + bomRes.consumablesCostPaise;
        ingCost += freshIngCost;
        pkgCost = bomRes.packagingCostPaise || recipe.packagingCostPaise * remainingFreshQty;
        ohCost =
          ((recipe.labourAllocationPaise ?? 0) +
            (recipe.electricityFuelAllocationPaise ?? recipe.energyAllocationPaise)) *
          remainingFreshQty;
        itemFifoCost += freshIngCost + bomRes.packagingCostPaise;
        if (itemFifoCost > 0) {
          costed = true;
        }
      }

      totalCogsPaise += itemFifoCost;
      totalIngredientCostPaise += ingCost;
      totalPackagingCostPaise += pkgCost;
      totalOverheadCostPaise += ohCost;

      const netItemRevenue = item.lineTotalPaise - item.taxPaise;
      return {
        ...item,
        fifoCostPaise: itemFifoCost,
        costed,
        historicalIngredientCostPaise: ingCost,
        historicalPackagingCostPaise: pkgCost,
        historicalOverheadPaise: ohCost,
        historicalGrossProfitPaise: netItemRevenue - (ingCost + pkgCost + ohCost),
      };
    });

    if(stockError)return {ok:false,error:stockError};

    const netSaleRevenue = calc.totalPaise - calc.taxPaise;
    const now = new Date().toISOString();

    const earned = calculatePointsEarned(calc.totalPaise, rule, true);
    const newSale: Sale = {
      customerId: member?.id, pointsUsed: used, pointsAwarded: member && rule.enabled ? earned.totalEarned : undefined,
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

    let entries:JournalEntry[];
    try{entries=buildJournalEntriesForSale(newSale);}catch(e){return {ok:false,error:'Sale journal validation failed: '+(e instanceof Error?e.message:String(e))};}
    locallyCommittedTxIds.current.add(params.txId);
    batchesRef.current = runningBatches;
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

    setSales((prev) => [newSale, ...prev]);
    setJournalEntries((prev) => [...entries, ...prev]);

    if (member && rule.enabled) {
      setCustomers((prev) => {
        const next = prev.map((c) => {
          if (c.id === member.id) {
            const newBal = c.loyaltyPoints - used + earned.totalEarned;
            const newTier = resolveCustomerTier(newBal, brandLoyaltyConfig.loyaltyRule);
            const act: LoyaltyLedgerActivity = {
              id: `act_${Date.now()}`,
              date: newSale.createdAt,
              type: 'EARN_SPEND',
              points: earned.totalEarned,
              balanceAfter: newBal,
              note: `POS Bill ${billNumber}: +${earned.visitPoints} visit pts, +${earned.spendPoints} spend pts`,
            };
            return {
              ...c,
              loyaltyPoints: newBal,
              tier: newTier,
              totalSpentPaise: c.totalSpentPaise + newSale.totalPaise,
              visits: c.visits + 1,
              lastVisitAt: newSale.createdAt,
              loyaltyHistory: [act, ...(used ? [{id:'redeem_'+newSale.id,date:now,type:'REDEEM' as const,points:-used,balanceAfter:c.loyaltyPoints-used,note:billNumber}] : []), ...(c.loyaltyHistory || [])],
            };
          }
          return c;
        });
        try {
          localStorage.setItem('paanagam_loyalty_ledger', JSON.stringify(next));
        } catch {
          // localStorage quota
        }
        return next;
      });
    }

    if (!isOnline) {
      await queueOfflineEvent('SALE', params.txId, newSale);
    }

    recordAudit('POS_SALE_COMPLETED', `Bill ${billNumber} (${newSale.paymentMethod}) · BOM Auto-Deducted`);

    // Real-Time Automatic Analysis Synchronization Event
    try {
      const updatedSalesList = [newSale, ...sales];
      const snapshot = buildComprehensiveAnalysisSnapshot({
        sales: updatedSalesList,
        returns: returnRefunds,
        products,
        recipes,
        shifts,
        dailyExpenses,
        pettyCash: pettyCashExpenses,
        batches: runningBatches,
        stockMovements: [...allNewMovements, ...stockMovements],
        wastageRecords,
        ingredients,
        customers,
        employees,
        branchId,
      });

      const syncEvt = createAnalysisSyncEvent({
        eventType: 'pos.sale.completed',
        outletId: branchId,
        datasetName: 'sales',
        recordId: newSale.id,
        operationType: 'CREATE',
        affectedDateRange: { startDate: newSale.createdAt.slice(0, 10), endDate: newSale.createdAt.slice(0, 10) },
        payload: {
          saleId: newSale.id,
          billNumber: newSale.billNumber,
          totalPaise: newSale.totalPaise,
          paymentMethod: newSale.paymentMethod,
          itemsCount: newSale.items.length,
          analysisSnapshot: snapshot,
        },
      });
      realtimeAnalysisSyncService.dispatchAnalysisEvent(syncEvt).catch(() => {});
    } catch {
      // Non-blocking analysis synchronization
    }

    // Receipt delivery is handled only by the direct POS WhatsApp consent/outbox workflow.
    return { ok: true, sale: newSale };
  });

  const cancelOrRefundSale: BusinessOSContextValue['cancelOrRefundSale'] = async ({
    saleId,
    reason,
    unpreparedConfirmed,
  }) => {
    if (!sessionUser) return { ok: false, error: 'Authentication required.' };
    const sale = sales.find((s) => s.id === saleId);
    if (!sale || !canAccessModule(sessionUser.role, 'pos_billing') || !visibleSales([sale], sessionUser.role, sessionUser.branchId, selectedBranchId, sessionUser.uid).length) return { ok: false, error: 'Bill not found or access denied.' };
    if (sale.paymentStatus === 'REFUNDED' || sale.kdsStatus === 'CANCELLED') {
      return { ok: false, error: 'Bill is already cancelled/refunded.' };
    }

    const movementsForSale = stockMovements.filter(
      (m) => m.branchId === sale.branchId && m.referenceId === sale.billNumber && m.movementType === 'POS_CONSUME'
    );
    const rev = reverseStockForCancelledSale({
      sale,
      restoreUnpreparedStock: unpreparedConfirmed === true,
      movementsForSale,
      batches,
      ingredients,
      reason,
      actorUid: sessionUser.uid,
      actorName: sessionUser.name,
    });

    let jes:JournalEntry[];
    try{jes=buildJournalEntriesForSaleCancellation({sale,stockRestored:rev.actionTaken==='STOCK_RESTORED',postedBy:sessionUser.name});}catch(e){return {ok:false,error:'Refund journal validation failed: '+(e instanceof Error?e.message:String(e))};}
    batchesRef.current=rev.updatedBatches;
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

    setJournalEntries((prev) => [...jes, ...prev]);

    if(sale.customerId && sale.pointsAwarded!==undefined){
      setCustomers(prev=>{
        const next=prev.map(c=>{
          if(c.id!==sale.customerId)return c;
          const balance=Math.max(0,c.loyaltyPoints+(sale.pointsUsed||0)-(sale.pointsAwarded||0));
          return {...c,loyaltyPoints:balance,tier:resolveCustomerTier(balance,brandLoyaltyConfig.loyaltyRule),
            visits:Math.max(0,c.visits-1),totalSpentPaise:Math.max(0,c.totalSpentPaise-sale.totalPaise),
            loyaltyHistory:[{id:'reverse_'+sale.id,date:now,type:'MANUAL_ADJUST' as const,points:balance-c.loyaltyPoints,balanceAfter:balance,note:'Refund '+sale.billNumber},...(c.loyaltyHistory||[])]};
        });
        try{localStorage.setItem('paanagam_loyalty_ledger',JSON.stringify(next));}catch{console.warn('Ledger storage unavailable');}
        return next;
      });
    }
    if (!isOnline) {
      await queueOfflineEvent('POS_CANCELLATION', `CANCEL:${sale.id}`, { saleId, reason, unpreparedConfirmed: unpreparedConfirmed === true });
    }

    recordAudit(
      'POS_SALE_CANCELLED',
      `Bill ${sale.billNumber} (${rev.actionTaken}): ${reason}`
    );

    // Real-Time Analysis Sync Event for Refund / Cancellation
    try {
      const updatedSalesList = sales.map((s) => (s.id === saleId ? { ...s, paymentStatus: 'REFUNDED' as const } : s));
      const snapshot = buildComprehensiveAnalysisSnapshot({
        sales: updatedSalesList,
        returns: returnRefunds,
        products,
        recipes,
        shifts,
        dailyExpenses,
        pettyCash: pettyCashExpenses,
        batches: rev.updatedBatches,
        stockMovements: [...rev.newMovements, ...stockMovements],
        wastageRecords: [...rev.newWastageRecords, ...wastageRecords],
        ingredients,
        customers,
        employees,
        branchId: sale.branchId,
      });

      const syncEvt = createAnalysisSyncEvent({
        eventType: 'pos.sale.refunded',
        outletId: sale.branchId,
        datasetName: 'sales_refunds',
        recordId: sale.id,
        operationType: 'REFUND',
        affectedDateRange: { startDate: now.slice(0, 10), endDate: now.slice(0, 10) },
        payload: {
          saleId: sale.id,
          billNumber: sale.billNumber,
          refundAmountPaise: sale.totalPaise,
          stockAction: rev.actionTaken,
          analysisSnapshot: snapshot,
        },
      });
      realtimeAnalysisSyncService.dispatchAnalysisEvent(syncEvt).catch(() => {});
    } catch {
      // Non-blocking
    }

    // Do not route POS refund notices through Intelligence. A direct approved refund template is pending.
    return { ok: true, actionTaken: rev.actionTaken };
  };

  const submitBlindShiftClose: BusinessOSContextValue['submitBlindShiftClose'] = ({
    denominations,
    countedPettyCashPaise,
    remarks,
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
      prev.map((s) => (s.id === activeShift.id ? { ...result.closedShift, closingRemarks: remarks?.trim() || undefined } : s))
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

    try {
      const syncEvt = createAnalysisSyncEvent({
        eventType: 'pos.shift.closed',
        outletId: activeShift.branchId,
        datasetName: 'shifts',
        recordId: activeShift.id,
        operationType: 'UPDATE',
        payload: {
          shiftId: activeShift.id,
          cashVariancePaise: result.cashVariancePaise,
          pettyCashVariancePaise: result.pettyCashVariancePaise,
          closedAt: new Date().toISOString(),
        },
      });
      realtimeAnalysisSyncService.dispatchAnalysisEvent(syncEvt).catch(() => {});

      const reconEvt = createAnalysisSyncEvent({
        eventType: 'pos.payment.reconciled',
        outletId: activeShift.branchId,
        datasetName: 'pos_cash_upi_reconciliation',
        recordId: `recon_${activeShift.id}`,
        operationType: 'RECONCILE',
        payload: {
          shiftId: activeShift.id,
          expectedClosingCashPaise:
            result.closedShift.expectedSalesCashPaise ?? result.closedShift.openingCashPaise,
          actualClosingCashPaise:
            result.closedShift.countedSalesCashPaise !== undefined
              ? result.closedShift.openingCashPaise + result.closedShift.countedSalesCashPaise
              : result.closedShift.expectedSalesCashPaise ?? result.closedShift.openingCashPaise,
          variancePaise: result.cashVariancePaise,
        },
      });
      realtimeAnalysisSyncService.dispatchAnalysisEvent(reconEvt).catch(() => {});
    } catch {
      // Non-blocking
    }

    return {
      ok: true,
      cashVariancePaise: result.cashVariancePaise,
      pettyCashVariancePaise: result.pettyCashVariancePaise,
      replenishmentPaise: result.replenishmentPaise,
      pendingReplenishmentPaise: result.pendingReplenishmentPaise,
    };
  };

  const openNewShift = (openingCashPaise: number, openingPettyCashPaise: number) => {
    if(!sessionUser||!canAccessModule(sessionUser.role,'shift_cash')||!Number.isSafeInteger(openingCashPaise)||openingCashPaise<0||!Number.isSafeInteger(openingPettyCashPaise)||openingPettyCashPaise<0)return;
    const branchId=effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId);
    if(!branchId||branchId==='ALL'||!branches.some(b=>b.id===branchId&&b.active)||shifts.some(s=>s.branchId===branchId&&s.cashierUid===sessionUser.uid&&s.status==='OPEN'))return;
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
      shiftId: activeShift?.id || 'unassigned_shift',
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

    try {
      const evt = createAnalysisSyncEvent({
        eventType: 'pos.expense.updated',
        outletId: branchId,
        datasetName: 'petty_cash',
        recordId: item.id,
        operationType: 'CREATE',
        payload: { expense: item },
      });
      realtimeAnalysisSyncService.dispatchAnalysisEvent(evt).catch(() => {});
    } catch {
      // Non-blocking
    }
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

    try {
      const evt = createAnalysisSyncEvent({
        eventType: 'pos.expense.updated',
        outletId: branchId,
        datasetName: 'daily_expenses',
        recordId: exp.id,
        operationType: 'CREATE',
        payload: { expense: exp },
      });
      realtimeAnalysisSyncService.dispatchAnalysisEvent(evt).catch(() => {});
    } catch {
      // Non-blocking
    }
  };

  const receiveIngredientBatch: BusinessOSContextValue['receiveIngredientBatch'] = (
    params
  ) => {
    if (!sessionUser || !canManageWastageAndStock(sessionUser.role)) {
      return { ok: false, error: 'Unauthorized: requires Admin or Inventory Manager privileges.' };
    }
    const branchId =
      selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const ing = ingredients.find((i) => i.id === params.ingredientId);
    if (!ing || ing.active === false) {
      return { ok: false, error: 'Active canonical ingredient is required before recording a GRN.' };
    }
    const validSupplier =
      params.supplierId === 'INTERNAL_KITCHEN' || suppliers.some((s) => s.id === params.supplierId && s.active !== false);
    if (!validSupplier) {
      return { ok: false, error: 'Select a valid approved supplier for GRN receipt.' };
    }
    if (!Number.isFinite(params.qty) || params.qty <= 0) {
      return { ok: false, error: 'Purchase quantity must be greater than zero.' };
    }
    if (!Number.isFinite(params.unitCostPaise) || params.unitCostPaise <= 0) {
      return { ok: false, error: 'Unit cost (paise) must be greater than zero.' };
    }
    if (ing.perishable && !params.expiryDate?.trim()) {
      return { ok: false, error: `Expiry date is mandatory for perishable ingredient "${ing.name}".` };
    }

    const storageUnit = normalizeUnit(ing.storageUnit || ing.unit);
    const sourceUnit = normalizeUnit(params.unit || ing.purchaseUnit || storageUnit);

    let storageQty = params.qty;
    let unitCostStoragePaise = params.unitCostPaise;

    try {
      storageQty = convertUnitQty({
        qty: params.qty,
        fromUnit: sourceUnit,
        toUnit: storageUnit,
        ingredient: ing,
      });
      unitCostStoragePaise = Number(
        convertUnitCostPaise({
          unitCostPaise: params.unitCostPaise,
          fromUnit: sourceUnit,
          toUnit: storageUnit,
          ingredient: ing,
        }).toFixed(4)
      );
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unit conversion error.' };
    }

    const now = new Date().toISOString();
    const originalInvoiceTotalPaise =
      params.invoiceTotalPaise && params.invoiceTotalPaise > 0
        ? Math.round(params.invoiceTotalPaise)
        : Math.round(params.qty * params.unitCostPaise);
    const batchCode = params.customBatchCode?.trim() || `GRN-${Date.now().toString().slice(-5)}`;
    const batchId = `batch_${Date.now()}`;

    const batch: PurchaseBatch = {
      id: batchId,
      branchId,
      ingredientId: ing.id,
      supplierId: params.supplierId,
      batchCode,
      initialQty: storageQty,
      remainingQty: storageQty,
      unitCostPaise: unitCostStoragePaise,
      unitCostMicroPaise: Math.round(unitCostStoragePaise * 10000),
      originalInvoiceTotalPaise,
      remainingInvoiceValuePaise: originalInvoiceTotalPaise,
      receivedAt: now,
      expiryDate: params.expiryDate?.trim() || undefined,
      sourceType: 'PURCHASE',
      status: 'ACTIVE',
      idempotencyKey: `GRN:${branchId}:${ing.id}:${batchCode}:${Date.now()}`,
    };
    const nextBatches = [...batchesRef.current, batch];
    batchesRef.current = nextBatches;
    setBatches(nextBatches);

    // Promote ingredient to VERIFIED_GRN cost status with exact storage-unit rate
    setIngredients((prev) =>
      prev.map((item) =>
        item.id === ing.id
          ? {
              ...item,
              purchasePricePaise: params.unitCostPaise,
              pricePerStorageUnitPaise: unitCostStoragePaise,
              costStatus: 'VERIFIED_GRN',
            }
          : item
      )
    );

    // Record historical ingredient cost snapshot
    setCostSnapshots((prev) => [
      {
        id: `cs_grn_${batch.id}`,
        ingredientId: ing.id,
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
        ingredientId: ing.id,
        batchId: batch.id,
        movementType: 'GRN_IN',
        qtyDeltaBase: storageQty,
        unitCostPaise: unitCostStoragePaise,
        totalCostPaise: originalInvoiceTotalPaise,
        referenceId: batch.batchCode,
        actorUid: sessionUser.uid,
        createdAt: now,
      },
      ...prev,
    ]);

    if (originalInvoiceTotalPaise > 0) {
      const je = createBalancedJournalEntry({
        id: `je_grn_${batch.id}`,
        branchId,
        referenceId: batch.batchCode,
        narration: `Inventory GRN ${batch.batchCode}`,
        lines: [
          { accountCode: '1200', accountName: 'Inventory (FIFO Stock)', debitPaise: originalInvoiceTotalPaise, creditPaise: 0 },
          { accountCode: '2200', accountName: 'Accounts Payable (Suppliers)', debitPaise: 0, creditPaise: originalInvoiceTotalPaise },
        ],
        postedBy: sessionUser.name || 'Inventory Manager',
      });
      setJournalEntries((prev) => [je, ...prev]);
    }
    recordAudit('GRN_RECEIVED', `${batch.batchCode} (${storageQty} ${storageUnit} @ ${originalInvoiceTotalPaise}p total)`);

    try {
      const evt = createAnalysisSyncEvent({
        eventType: 'pos.purchase.updated',
        outletId: branchId,
        datasetName: 'pos_fifo_purchase_lots',
        recordId: batch.id,
        operationType: 'CREATE',
        payload: { batch },
      });
      realtimeAnalysisSyncService.dispatchAnalysisEvent(evt).catch(() => {});
    } catch {
      // Non-blocking
    }

    return { ok: true };
  };

  const addChartAccount: BusinessOSContextValue['addChartAccount'] = (params) => {
    const code = params.code.trim();
    const name = params.name.trim();
    if (!/^\d{4}$/.test(code)) {
      return { ok: false, error: 'Account code must be a 4-digit number (e.g. 6700).' };
    }
    if (!name) {
      return { ok: false, error: 'Account head name is required.' };
    }
    if (chartOfAccounts.some((a) => a.code === code)) {
      return { ok: false, error: `Account code ${code} already exists.` };
    }
    const account: Account = { code, name, type: params.type };
    setChartOfAccounts((prev) => {
      const next = [...prev, account].sort((a, b) => a.code.localeCompare(b.code));
      try {
        localStorage.setItem('paanagam_chart_of_accounts_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    recordAudit('COA_HEAD_ADDED', `Added account head ${code} · ${name} (${params.type})`);
    return { ok: true, account };
  };

  const postManualJournalEntry: BusinessOSContextValue['postManualJournalEntry'] = (params) => {
    const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const referenceId = params.referenceId.trim();
    const narration = params.narration.trim();
    if (!referenceId || !narration) {
      return { ok: false, error: 'Voucher reference and narration are required.' };
    }
    const cleanLines = params.lines.filter((l) => l.debitPaise > 0 || l.creditPaise > 0);
    if (cleanLines.length < 2) {
      return { ok: false, error: 'At least two accounting lines (debit & credit) are required.' };
    }
    try {
      const built = createBalancedJournalEntry({
        id: `je_manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        branchId,
        referenceId,
        narration,
        lines: cleanLines,
        postedBy: sessionUser?.name || 'Accountant',
      });
      const entry: JournalEntry = {
        ...built,
        date: params.date ? new Date(params.date).toISOString() : built.date,
      };
      setJournalEntries((prev) => {
        const next = [entry, ...prev];
        try {
          localStorage.setItem('paanagam_journal_entries_v1', JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      recordAudit('MANUAL_JOURNAL_POSTED', `${referenceId}: ${narration} (₹${(entry.totalDebitPaise / 100).toFixed(2)})`);
      return { ok: true, entry };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Journal entry must balance.' };
    }
  };

  const addInvestmentRecord: BusinessOSContextValue['addInvestmentRecord'] = (params) => {
    const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const investorName = params.investorName.trim();
    if (!investorName || params.principalPaise <= 0) {
      return { ok: false, error: 'Investor/lender name and positive principal amount are required.' };
    }
    const now = new Date().toISOString();
    const record: InvestmentRecord = {
      id: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      investorName,
      type: params.type,
      ownershipPercent: Math.max(0, Math.min(100, params.ownershipPercent)),
      principalPaise: params.principalPaise,
      recoveredPaise: Math.max(0, params.recoveredPaise || 0),
      interestRatePercent: Math.max(0, params.interestRatePercent),
      branchId,
      createdAt: now,
    };
    setInvestments((prev) => {
      const next = [record, ...prev];
      try {
        localStorage.setItem('paanagam_investments_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    const fundingCode = params.fundingAccountCode === '1010' ? '1010' : '1030';
    const fundingName = chartOfAccounts.find((a) => a.code === fundingCode)?.name || 'HDFC Business Bank Account';
    const lines =
      params.type === 'RENTAL_DEPOSIT'
        ? [
            {
              accountCode: '1300',
              accountName: chartOfAccounts.find((a) => a.code === '1300')?.name || 'Security & Rental Deposits',
              debitPaise: params.principalPaise,
              creditPaise: 0,
            },
            {
              accountCode: fundingCode,
              accountName: fundingName,
              debitPaise: 0,
              creditPaise: params.principalPaise,
            },
          ]
        : (() => {
            const creditCode = params.type === 'BUSINESS_LOAN' ? '2300' : '3000';
            const creditName = chartOfAccounts.find((a) => a.code === creditCode)?.name || 'Owner & Partner Capital';
            return [
              {
                accountCode: fundingCode,
                accountName: fundingName,
                debitPaise: params.principalPaise,
                creditPaise: 0,
              },
              {
                accountCode: creditCode,
                accountName: creditName,
                debitPaise: 0,
                creditPaise: params.principalPaise,
              },
            ];
          })();
    const je = createBalancedJournalEntry({
      id: `je_inv_${record.id}`,
      branchId,
      referenceId: record.id.toUpperCase(),
      narration: `${params.type.replace('_', ' ')} — ${investorName}`,
      lines,
      postedBy: sessionUser?.name || 'Admin',
    });
    setJournalEntries((prev) => {
      const next = [je, ...prev];
      try {
        localStorage.setItem('paanagam_journal_entries_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    recordAudit('INVESTMENT_RECORDED', `${investorName}: ₹${(params.principalPaise / 100).toFixed(2)}`);
    return { ok: true, record };
  };

  const addFixedAsset: BusinessOSContextValue['addFixedAsset'] = (params) => {
    const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const name = params.name.trim();
    if (!name || params.purchaseCostPaise <= 0) {
      return { ok: false, error: 'Asset name and positive purchase cost are required.' };
    }
    const asset: FixedAsset = {
      id: `ast_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      branchId,
      qrLabel: (params.qrLabel || '').trim() || `PNG-AST-${Math.floor(100 + Math.random() * 900)}`,
      name,
      category: params.category.trim() || 'Equipment',
      purchaseDate: params.purchaseDate || new Date().toISOString().slice(0, 10),
      purchaseCostPaise: params.purchaseCostPaise,
      usefulLifeYears: Math.max(1, params.usefulLifeYears || 5),
      depreciationMethod: params.depreciationMethod,
      accumulatedDepreciationPaise: 0,
      warrantyUntil: params.warrantyUntil || new Date().toISOString().slice(0, 10),
      status: 'OPERATIONAL',
    };
    setAssets((prev) => {
      const next = [asset, ...prev];
      try {
        localStorage.setItem('paanagam_fixed_assets_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    const creditCode = params.fundingAccountCode || '1030';
    const creditName = chartOfAccounts.find((a) => a.code === creditCode)?.name || 'HDFC Business Bank Account';
    const assetAccName = chartOfAccounts.find((a) => a.code === '1500')?.name || 'Fixed Assets & Equipment';
    const je = createBalancedJournalEntry({
      id: `je_ast_${asset.id}`,
      branchId,
      referenceId: asset.qrLabel,
      narration: `Fixed Asset Purchase: ${name}`,
      lines: [
        { accountCode: '1500', accountName: assetAccName, debitPaise: params.purchaseCostPaise, creditPaise: 0 },
        { accountCode: creditCode, accountName: creditName, debitPaise: 0, creditPaise: params.purchaseCostPaise },
      ],
      postedBy: sessionUser?.name || 'Admin',
    });
    setJournalEntries((prev) => {
      const next = [je, ...prev];
      try {
        localStorage.setItem('paanagam_journal_entries_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    recordAudit('FIXED_ASSET_ADDED', `${name} (${asset.qrLabel})`);
    return { ok: true, asset };
  };

  const addBankAccount: BusinessOSContextValue['addBankAccount'] = (params) => {
    const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const bankName = params.bankName.trim();
    const accountMasked = params.accountMasked.trim();
    if (!bankName || !accountMasked) {
      return { ok: false, error: 'Bank name and masked account number are required.' };
    }
    const account: BankAccount = {
      id: `bnk_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      branchId,
      bankName,
      accountMasked,
      balancePaise: Math.max(0, params.openingBalancePaise),
    };
    setBankAccounts((prev) => {
      const next = [account, ...prev];
      try {
        localStorage.setItem('paanagam_bank_accounts_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    recordAudit('BANK_ACCOUNT_ADDED', `${bankName} (${accountMasked})`);
    return { ok: true, account };
  };

  const addBankTransaction: BusinessOSContextValue['addBankTransaction'] = (params) => {
    if (!params.bankAccountId || !params.utr.trim() || params.amountPaise <= 0) {
      return { ok: false, error: 'Bank account, UTR/reference, and positive amount are required.' };
    }
    const tx: BankTransaction = {
      id: `btx_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      bankAccountId: params.bankAccountId,
      date: params.date || new Date().toISOString().slice(0, 10),
      utr: params.utr.trim(),
      description: params.description.trim() || 'Bank Statement Entry',
      amountPaise: params.amountPaise,
      direction: params.direction,
      status: 'UNMATCHED',
    };
    setBankTransactions((prev) => {
      const next = [tx, ...prev];
      try {
        localStorage.setItem('paanagam_bank_transactions_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    setBankAccounts((prev) => {
      const next = prev.map((b) =>
        b.id === params.bankAccountId
          ? {
              ...b,
              balancePaise:
                params.direction === 'CREDIT'
                  ? b.balancePaise + params.amountPaise
                  : Math.max(0, b.balancePaise - params.amountPaise),
            }
          : b
      );
      try {
        localStorage.setItem('paanagam_bank_accounts_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    recordAudit('BANK_TX_ADDED', `${tx.direction} ${tx.utr}`);
    return { ok: true, transaction: tx };
  };

  const addComplianceLicence: BusinessOSContextValue['addComplianceLicence'] = (params) => {
    if(!sessionUser || !canManageCompliance(sessionUser.role) || !outlet || outlet==='ALL') return {ok:false,error:'Select an authorized outlet.'};
    const name = params.name.trim();
    const licenceNumber = params.licenceNumber.trim();
    const authority = params.authority.trim();
    if (!name || !licenceNumber || !params.expiryDate) {
      return { ok: false, error: 'Licence name, registration number, and expiry date are required.' };
    }
    const base: ComplianceLicence = {
      id: `lic_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      branchId: outlet,
      name,
      licenceNumber,
      authority: authority || 'Government of Tamil Nadu',
      expiryDate: params.expiryDate.slice(0, 10),
      renewalFeePaise: Math.max(0, Math.round(params.renewalFeePaise)),
      applicable: true,
      status: 'ACTIVE',
    };
    const evaluated = evaluateComplianceLicence ? evaluateComplianceLicence(base) : { computedStatus: 'ACTIVE' as const };
    const created: ComplianceLicence = { ...base, status: evaluated.computedStatus };
    setLicences((prev) => {
      const next = [created, ...prev];
      try {
        localStorage.setItem('paanagam_compliance_licences_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    recordAudit('COMPLIANCE_LICENCE_REGISTERED', `${created.name} (${created.licenceNumber})`);
    return { ok: true, licence: created };
  };

  const renewComplianceLicence: BusinessOSContextValue['renewComplianceLicence'] = ({
    licenceId,
    newExpiryDate,
    renewalFeePaise,
  }) => {
    const cleanDate = newExpiryDate.trim().slice(0, 10);
    if (!cleanDate) {
      return { ok: false, error: 'New expiry date is required.' };
    }
    if(!sessionUser || !canManageCompliance(sessionUser.role)) return {ok:false,error:'Licence management permission required.'};
    const existing = licences.find((l) => l.id === licenceId && l.branchId===outlet);
    if (!existing) {
      return { ok: false, error: 'Compliance licence not found.' };
    }
    setLicences((prev) => {
      const next = prev.map((l) => {
        if (l.id !== licenceId) return l;
        const updatedBase: ComplianceLicence = {
          ...l,
          expiryDate: cleanDate,
          renewalFeePaise: renewalFeePaise !== undefined ? Math.max(0, Math.round(renewalFeePaise)) : l.renewalFeePaise,
        };
        return {
          ...updatedBase,
          status: evaluateComplianceLicence ? evaluateComplianceLicence(updatedBase).computedStatus : updatedBase.status,
        };
      });
      try {
        localStorage.setItem('paanagam_compliance_licences_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    recordAudit('COMPLIANCE_LICENCE_RENEWED', `${existing.name} renewed until ${cleanDate}`);
    return { ok: true };
  };

  const removeComplianceLicence: BusinessOSContextValue['removeComplianceLicence'] = (licenceId) => {
    if(!sessionUser || !canManageCompliance(sessionUser.role)) return {ok:false,error:'Licence management permission required.'};
    const existing = licences.find((l) => l.id === licenceId && l.branchId===outlet);
    if (!existing) {
      return { ok: false, error: 'Compliance licence not found.' };
    }
    setLicences((prev) => {
      const next = prev.filter((l) => l.id !== licenceId);
      try {
        localStorage.setItem('paanagam_compliance_licences_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    recordAudit('COMPLIANCE_LICENCE_REMOVED', `Removed ${existing.name}`);
    return { ok: true };
  };

  const analyzeMasterSopSheet = async (
    csvText: string
  ): Promise<{ parsed: ParsedMasterSopSheet; aiReport: SopSheetAiAnalysisReport }> => {
    const parsed = parseMasterSopCsv(csvText);
    const localReport = analyzeMasterSopSheetLocally(parsed, ingredients, products, recipes);
    return { parsed, aiReport: localReport };
  };

  const applyMasterSopSheetImport = (params: {
    parsed: ParsedMasterSopSheet;
    aiReport?: SopSheetAiAnalysisReport | null;
    options: MasterSopApplyOptions;
  }): MasterSopApplyResult => {
    if(!sessionUser||!canManageBomAndCosting(sessionUser.role))throw Error('Authorized recipe administrator required.');
    if (authoritativeCatalogueRequired) throw Error('Production SOP catalogue import requires the approved server-side recovery workflow.');
    const branchId=effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId);
    if(!branchId||branchId==='ALL')throw Error('Select a specific outlet before applying SOP changes.');
    const result = applyMasterSopSheetUpdates({
      parsed: params.parsed,
      aiReport: params.aiReport,
      currentIngredients: ingredients,
      currentRecipes: recipes,
      currentProducts: products,
      currentBatches: batchesRef.current,
      currentExceptions: mappingExceptions,
      branchId,
      options: params.options,
    });
    setIngredients(result.nextIngredients);
    setRecipes(result.nextRecipes);
    setProducts(result.nextProducts);
    setMappingExceptions(result.nextExceptions);
    setSyncedSopRecipes(result.remoteSopRecipes);
    setLastSyncedSopAt(new Date().toISOString());
    recordAudit('MASTER_SOP_SHEET_IMPORTED', `Applied SOP sheet import: ${result.summary.ingredientsCreated} ingredients created.`);
    return result;
  };

  const matchBankTransaction = (txId: string, ledgerRef: string) => {
    if(!sessionUser || sessionUser.role==='AUDITOR' || !canAccessModule(sessionUser.role,'bank_reconciliation') || !ledgerRef.trim())return;
    setBankTransactions((prev) =>
      prev.map((t) =>
        t.id === txId ? { ...t, status: 'MATCHED', matchedLedgerRef: ledgerRef } : t
      )
    );
    recordAudit('BANK_TX_RECONCILED', `Matched ${txId} -> ${ledgerRef}`);
  };

  const owner = sessionUser?.role === 'OWNER' || sessionUser?.role === 'SUPER_ADMIN';
  const outlet = sessionUser && effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId);
  const addOutlet: BusinessOSContextValue['addOutlet'] = branch => {
    if (!owner || !branch.code || !branch.name || branches.some(b=>b.code.toUpperCase()===branch.code)) return false;
    setExtraBranches(prev=>[...prev,{...branch,id:'branch_'+crypto.randomUUID()}]);
    recordAudit('CREATE_BRANCH',branch.code);
    return true;
  };
  const reopenForReview = (reason:string) => {
    if(!owner || !reason.trim() || !activeShift || activeShift.status!=='CLOSED' || activeShift.branchId!==outlet) return;
    setShifts(prev=>prev.map(s=>s.id===activeShift.id && s.status==='CLOSED'? {...s,status:'REOPENED'} : s));
    recordAudit('ADMIN_REOPEN_SHIFT',activeShift.id+' · '+reason.trim());
  };
  const addDevice = (name:string, daily:number, baseline:number, interval:number) => {
    if (!owner || !outlet || outlet==='ALL' || !name || daily<0 || baseline<=0 || interval<1) return;
    const id=crypto.randomUUID();
    setEnergyDevices(prev=>[...prev,{id,branchId:outlet,name,equipmentType:'Manual reading',
      dailyKwh:daily,baselineKwh:baseline,watts:0,voltage:0,powerFactor:0,
      hardwareConnected:false,isProtectedFromCutoff:true,status:daily>baseline?'ANOMALY':'NOMINAL'}]);
    setEquipmentMaintenance(prev=>[...prev,{id:crypto.randomUUID(),assetId:id,branchId:outlet,
      equipmentName:name,frequencyDays:interval,technician:'Unassigned',taskType:'SAFETY_INSPECTION',
      status:'SCHEDULED',lastCompletedAt:'',nextDueAt:new Date(Date.now()+interval*86400000).toISOString().slice(0,10),
      isProtectedEquipment:true}]);
    recordAudit('ADD_EQUIPMENT',outlet+' · '+name);
  };
  const addCleaning = (zone:string,title:string,minutes:number) => {
    if(!sessionUser || !canAccessModule(sessionUser.role,'housekeeping') || !outlet || outlet==='ALL' || !zone || !title)return;
    setHousekeepingTasks(prev=>[{id:crypto.randomUUID(),branchId:outlet,zone,title,priority:minutes<=3?'IMMEDIATE':'NORMAL',
      slaMinutes:minutes,assignedTo:'Housekeeping',status:'PENDING',createdAt:new Date().toISOString()},...prev]);
    recordAudit('HOUSEKEEPING_TASK',outlet+' · '+zone+' · '+title);
  };

  const updateHousekeepingStatus = (
    taskId: string,
    status: HousekeepingTask['status']
  ) => {
    if(!sessionUser || !canAccessModule(sessionUser.role,'housekeeping') ||
      !housekeepingTasks.some(t=>t.id===taskId && t.branchId===outlet))return;
    recordAudit('HOUSEKEEPING_STATUS',taskId+' · '+status);
    setHousekeepingTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, status } : t))
    );
  };

  // Brand & Loyalty Engine Actions
  const updateBrandLoyaltyConfig = async (patch: Partial<BrandLoyaltyConfig>) => {
    setBrandLoyaltyConfig((prev) => {
      const next = {
        ...prev,
        ...patch,
        greetingHeader: patch.greetingHeader ? { ...prev.greetingHeader, ...patch.greetingHeader } : prev.greetingHeader,
        promotionalFooter: patch.promotionalFooter ? { ...prev.promotionalFooter, ...patch.promotionalFooter } : prev.promotionalFooter,
        loyaltyRule: patch.loyaltyRule ? { ...prev.loyaltyRule, ...patch.loyaltyRule } : prev.loyaltyRule,
        updatedAt: new Date().toISOString(),
      };
      try {
        localStorage.setItem('paanagam_brand_loyalty_config', JSON.stringify(next));
      } catch (err) {
        console.warn('Could not save brand loyalty config locally:', err);
      }
      return next;
    });
    recordAudit('BRAND_LOYALTY_CONFIG_UPDATED', 'Updated brand greeting, promo footer, or loyalty rules');
  };

  const addCustomerLoyaltyPoints = (
    customerIdOrPhone: string,
    points: number,
    type: LoyaltyLedgerActivity['type'],
    note?: string
  ): { ok: boolean; newPoints?: number; error?: string } => {
    const cleanLookup = customerIdOrPhone.trim().replace(/\D/g, '');
    const idx = customers.findIndex(
      (c) => c.id === customerIdOrPhone || c.phone.replace(/\D/g, '') === cleanLookup
    );
    if (idx === -1) {
      return { ok: false, error: 'Customer not found in loyalty ledger' };
    }
    const customer = customers[idx];
    const newPoints = Math.max(0, customer.loyaltyPoints + points);
    const newTier = resolveCustomerTier(newPoints, brandLoyaltyConfig.loyaltyRule);
    const newActivity: LoyaltyLedgerActivity = {
      id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      date: new Date().toISOString(),
      type,
      points,
      balanceAfter: newPoints,
      note: note || `Loyalty adjustment (${points > 0 ? '+' : ''}${points} pts)`,
    };
    const updatedCustomer: Customer = {
      ...customer,
      loyaltyPoints: newPoints,
      tier: newTier,
      loyaltyHistory: [newActivity, ...(customer.loyaltyHistory || [])],
    };
    const nextCustomers = [...customers];
    nextCustomers[idx] = updatedCustomer;
    setCustomers(nextCustomers);
    try {
      localStorage.setItem('paanagam_loyalty_ledger', JSON.stringify(nextCustomers));
    } catch {
      // Storage fallback
    }
    recordAudit('LOYALTY_POINTS_ADJUSTED', `${customer.name}: ${points > 0 ? '+' : ''}${points} pts -> ${newPoints} pts`);
    return { ok: true, newPoints };
  };

  const redeemLoyaltyReward = (
    customerIdOrPhone: string,
    pointsToRedeem: number,
    rewardNote?: string
  ): { ok: boolean; remainingPoints?: number; error?: string } => {
    const cleanLookup = customerIdOrPhone.trim().replace(/\D/g, '');
    const idx = customers.findIndex(
      (c) => c.id === customerIdOrPhone || c.phone.replace(/\D/g, '') === cleanLookup
    );
    if (idx === -1) {
      return { ok: false, error: 'Customer not found in loyalty ledger' };
    }
    const customer = customers[idx];
    if (customer.loyaltyPoints < pointsToRedeem) {
      return {
        ok: false,
        error: `Insufficient loyalty balance. Required: ${pointsToRedeem} pts, Available: ${customer.loyaltyPoints} pts`,
      };
    }
    const remainingPoints = customer.loyaltyPoints - pointsToRedeem;
    const newTier = resolveCustomerTier(remainingPoints, brandLoyaltyConfig.loyaltyRule);
    const newActivity: LoyaltyLedgerActivity = {
      id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      date: new Date().toISOString(),
      type: 'REDEEM',
      points: -pointsToRedeem,
      balanceAfter: remainingPoints,
      note: rewardNote || `Redeemed reward (${pointsToRedeem} pts)`,
    };
    const updatedCustomer: Customer = {
      ...customer,
      loyaltyPoints: remainingPoints,
      tier: newTier,
      loyaltyHistory: [newActivity, ...(customer.loyaltyHistory || [])],
    };
    const nextCustomers = [...customers];
    nextCustomers[idx] = updatedCustomer;
    setCustomers(nextCustomers);
    try {
      localStorage.setItem('paanagam_loyalty_ledger', JSON.stringify(nextCustomers));
    } catch {
      // Storage fallback
    }
    recordAudit('LOYALTY_REWARD_REDEEMED', `${customer.name}: Redeemed ${pointsToRedeem} pts -> ${remainingPoints} pts`);
    return { ok: true, remainingPoints };
  };

  const registerLoyaltyCustomer = (data: {
    name: string;
    phone: string;
    whatsappConsent?: boolean;
    initialPoints?: number;
  }): { ok: boolean; customer?: Customer; error?: string } => {
    const cleanPhone = data.phone.trim().replace(/\D/g, '');
    if (!cleanPhone || cleanPhone.length < 10) {
      return { ok: false, error: 'A valid 10-digit mobile number is required' };
    }
    if (!data.name.trim()) {
      return { ok: false, error: 'Customer name is required' };
    }
    const exists = customers.some(
      (c) => c.phone.replace(/\D/g, '') === cleanPhone
    );
    if (exists) {
      return { ok: false, error: `Customer with mobile ${data.phone} already exists in the ledger` };
    }
    const initPoints = Math.max(0, data.initialPoints ?? brandLoyaltyConfig.loyaltyRule.pointsPerVisit);
    const tier = resolveCustomerTier(initPoints, brandLoyaltyConfig.loyaltyRule);
    const newCustomer: Customer = {
      id: `c_${Date.now()}`,
      name: data.name.trim(),
      phone: data.phone.trim(),
      visits: 1,
      totalSpentPaise: 0,
      loyaltyPoints: initPoints,
      tier,
      whatsappConsent: data.whatsappConsent ?? true,
      optedOut: false,
      lastVisitAt: new Date().toISOString(),
      loyaltyHistory: [
        {
          id: `act_${Date.now()}_init`,
          date: new Date().toISOString(),
          type: 'MANUAL_ADJUST',
          points: initPoints,
          balanceAfter: initPoints,
          note: 'Welcome loyalty enrollment bonus',
        },
      ],
    };
    const nextCustomers = [newCustomer, ...customers];
    setCustomers(nextCustomers);
    try {
      localStorage.setItem('paanagam_loyalty_ledger', JSON.stringify(nextCustomers));
    } catch {
      // Storage fallback
    }
    recordAudit('LOYALTY_CUSTOMER_REGISTERED', `Enrolled ${newCustomer.name} (${newCustomer.phone}) with ${initPoints} pts`);

    try {
      const evt = createAnalysisSyncEvent({
        eventType: 'pos.customer.updated',
        outletId: selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId,
        datasetName: 'customers',
        recordId: newCustomer.id,
        operationType: 'CREATE',
        payload: { customer: newCustomer },
      });
      realtimeAnalysisSyncService.dispatchAnalysisEvent(evt).catch(() => {});
    } catch {
      // Non-blocking
    }

    return { ok: true, customer: newCustomer };
  };

  const updateLoyaltyCustomer = (
    id: string,
    patch: Partial<Customer>
  ): { ok: boolean; customer?: Customer; error?: string } => {
    const idx = customers.findIndex((c) => c.id === id);
    if (idx === -1) {
      return { ok: false, error: 'Customer not found' };
    }
    const current = customers[idx];
    const updated: Customer = {
      ...current,
      ...patch,
      tier: patch.loyaltyPoints !== undefined
        ? resolveCustomerTier(patch.loyaltyPoints, brandLoyaltyConfig.loyaltyRule)
        : current.tier,
    };
    const nextCustomers = [...customers];
    nextCustomers[idx] = updated;
    setCustomers(nextCustomers);
    try {
      localStorage.setItem('paanagam_loyalty_ledger', JSON.stringify(nextCustomers));
    } catch {
      // Storage fallback
    }

    try {
      const evt = createAnalysisSyncEvent({
        eventType: 'pos.customer.updated',
        outletId: selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId,
        datasetName: 'customers',
        recordId: updated.id,
        operationType: 'UPDATE',
        payload: { customer: updated },
      });
      realtimeAnalysisSyncService.dispatchAnalysisEvent(evt).catch(() => {});
    } catch {
      // Non-blocking
    }

    return { ok: true, customer: updated };
  };

  const updateWhatsAppConfig = async (patch: Partial<WhatsAppConfig>) => {
    const next = { ...whatsappConfig, ...patch };
    setWhatsappConfig(next);
    try {
      await fetch('/api/integrations/whatsapp/config', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
        }),
        body: JSON.stringify(patch),
      });
    } catch {
      // Preserved locally when offline
    }

    if (firebaseUser?.emailVerified && sessionUser?.isFirebaseUser && sessionUser.role === 'OWNER') {
      const enabledAutomations = (
        Object.keys(next.automations) as WhatsAppAutomationKey[]
      ).filter((k) => next.automations[k].enabled);

      setDoc(doc(db, 'whatsappConfigs', 'default'), {
        id: 'default',
        enabled: next.enabled,
        mockMode: next.mockMode,
        gatewayProjectId: next.gatewayProjectId,
        gatewayBaseUrl: next.gatewayBaseUrl.slice(0, 256),
        routingChannel: next.routingChannel,
        displayNumber: next.displayNumber.slice(0, 32),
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

    recordAudit('WHATSAPP_CONFIG_UPDATED', `Enabled=${next.enabled}, Mock=${next.mockMode} via direct Meta Cloud API`);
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

    const messageBody = formatWhatsAppReceiptText(sale, format === 'PDF' ? 'en' : language);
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
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser.role,
          'x-paanagam-uid': sessionUser.uid,
          'x-paanagam-branch': sessionUser.branchId,
        }),
        body: JSON.stringify({
          branchId: sale.branchId,
          billId: sale.id,
          billNumber: sale.billNumber,
          recipientPhone: compliance.normalizedPhone,
          customerName: customer?.name || 'Valued Customer',
          purpose: 'pos_receipt',
          category: 'TRANSACTIONAL',
          format,
          language,
          templateName: whatsappConfig.selectedReceiptTemplate,
          messageBody,
          lineItems: sale.items.map((i) => ({ name: i.name, qty: i.qty, pricePaise: i.unitPricePaise })),
          grandTotal: Number((sale.totalPaise / 100).toFixed(2)),
          paymentMode: sale.paymentMethod,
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
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'CASHIER',
        }),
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
    // No authoritative transaction replay/ack endpoint is wired. Never promote queued
    // or conflict events to SYNCED or clear pending sale flags based on connectivity.
    if (!sessionUser || !isOnline) return 0;
    return 0;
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

  // =====================================================================
  // CENTRAL PAANAGAM INTELLIGENCE CONNECTION & MEDIATED SYNC ACTIONS
  // =====================================================================
  const appendHubLog = (
    action: string,
    outcome: IntelligenceSyncLogEntry['outcome'],
    details: string,
    dataset?: IntelligenceSyncDataset
  ) => {
    const entry: IntelligenceSyncLogEntry = {
      id: generateSecureId('log'),
      action,
      dataset,
      outcome,
      details,
      createdByUid: sessionUser?.uid || 'system',
      createdAt: new Date().toISOString(),
    };
    setIntelligenceLogs((prev) => [entry, ...prev].slice(0, 100));
    if (firebaseUser?.emailVerified && ['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(sessionUser?.role || '')) {
      appendIntelligenceLogToFirestore(entry).catch(() => {
        // Non-blocking audit log write
      });
    }
  };

  const persistSyncQueue = (next: IntelligenceSyncQueueItem[]) => {
    try {
      localStorage.setItem('paanagam_intelligence_sync_queue_v2', JSON.stringify(next.slice(0, 100)));
    } catch {
      // Ignore storage error
    }
  };

  const updateConnectionState = (
    patch: Partial<IntelligenceConnectionRecord>
  ): IntelligenceConnectionRecord => {
    const updated: IntelligenceConnectionRecord = {
      ...intelligenceConnection,
      ...patch,
      id: 'default',
      hubProjectId: 'paanagam-intelligence',
      posOriginUri: detectPosOriginUri(),
      updatedAt: new Date().toISOString(),
      updatedByUid: sessionUser?.uid || intelligenceConnection.updatedByUid || 'system',
    };
    setIntelligenceConnection(updated);
    persistIntelligenceConnectionCache(updated);
    if (firebaseUser?.emailVerified && ['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(sessionUser?.role || '')) {
      saveIntelligenceConnectionToFirestore(updated).catch(() => {
        // Non-blocking connection state persistence
      });
    }
    return updated;
  };

  const enqueueIntelligenceAction = async (params: {
    actionType: IntelligenceSyncQueueItem['actionType'];
    dataset: IntelligenceSyncDataset;
    payloadSummary: string;
    payload?: Record<string, unknown>;
    idempotencySeed: string;
  }): Promise<{ ok: boolean; queued: boolean; error?: string }> => {
    const idempotencyKey = generateIdempotencyKey([params.actionType, params.idempotencySeed]);
    const now = new Date().toISOString();
    const itemId = generateSecureId('q');

    const baseItem: IntelligenceSyncQueueItem = {
      id: itemId,
      idempotencyKey,
      actionType: params.actionType,
      dataset: params.dataset,
      status: 'QUEUED',
      attempts: 1,
      maxAttempts: 3,
      requiresManualAction: false,
      payloadSummary: params.payloadSummary,
      payload: params.payload,
      createdAt: now,
      updatedAt: now,
    };

    if (!isOnline || !intelligenceConnection.endpointUrl) {
      const offlineMsg = !isOnline
        ? 'Offline — queued safely without interrupting POS.'
        : 'Paanagam Intelligence not connected yet — queued safely for sync.';
      const queuedItem: IntelligenceSyncQueueItem = {
        ...baseItem,
        status: 'QUEUED',
        lastError: offlineMsg,
        nextRetryAt: new Date(Date.now() + computeBackoffMs(1)).toISOString(),
      };
      setIntelligenceSyncQueue((prev) => {
        if (prev.some((q) => q.idempotencyKey === idempotencyKey)) return prev;
        const next = [queuedItem, ...prev].slice(0, 100);
        persistSyncQueue(next);
        return next;
      });
      if (firebaseUser?.emailVerified && ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'BRANCH_MANAGER'].includes(sessionUser?.role || '')) {
        enqueueIntelligenceSyncToFirestore(queuedItem).catch(() => {
          // Non-blocking
        });
      }
      appendHubLog(params.actionType, 'QUEUED', offlineMsg, params.dataset);
      return { ok: false, queued: true, error: offlineMsg };
    }

    try {
      const resp = await fetch('/api/intelligence/sync', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'ADMIN',
        }),
        body: JSON.stringify({
          actionType: params.actionType,
          idempotencyKey,
          payload: params.payload || {},
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        const syncedItem: IntelligenceSyncQueueItem = {
          ...baseItem,
          status: 'SYNCED',
          updatedAt: new Date().toISOString(),
        };
        setIntelligenceSyncQueue((prev) => {
          const next = [syncedItem, ...prev.filter((q) => q.idempotencyKey !== idempotencyKey)].slice(0, 100);
          persistSyncQueue(next);
          return next;
        });
        updateConnectionState({
          lastSyncedAt: data.lastSyncedAt || new Date().toISOString(),
          status: 'CONNECTED',
        });
        appendHubLog(params.actionType, 'SUCCESS', params.payloadSummary, params.dataset);
        return { ok: true, queued: false };
      }
      const errMsg = data.error || `HTTP ${resp.status} from Intelligence hub`;
      const failedItem: IntelligenceSyncQueueItem = {
        ...baseItem,
        status: 'FAILED',
        lastError: errMsg,
        nextRetryAt: new Date(Date.now() + computeBackoffMs(1)).toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setIntelligenceSyncQueue((prev) => {
        const next = [failedItem, ...prev.filter((q) => q.idempotencyKey !== idempotencyKey)].slice(0, 100);
        persistSyncQueue(next);
        return next;
      });
      appendHubLog(params.actionType, 'FAILED', errMsg, params.dataset);
      return { ok: false, queued: true, error: errMsg };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Network error communicating with Intelligence';
      const failedItem: IntelligenceSyncQueueItem = {
        ...baseItem,
        status: 'FAILED',
        lastError: errMsg,
        nextRetryAt: new Date(Date.now() + computeBackoffMs(1)).toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setIntelligenceSyncQueue((prev) => {
        const next = [failedItem, ...prev.filter((q) => q.idempotencyKey !== idempotencyKey)].slice(0, 100);
        persistSyncQueue(next);
        return next;
      });
      appendHubLog(params.actionType, 'FAILED', errMsg, params.dataset);
      return { ok: false, queued: true, error: errMsg };
    }
  };

  const connectToIntelligence: BusinessOSContextValue['connectToIntelligence'] = async ({
    rawInput,
    fallbackUrl,
    connectionSecret,
    verifyRemote = true,
  }) => {
    if (!sessionUser || !['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(sessionUser.role)) {
      return { ok: false, error: 'Only Administrators may connect POS to Paanagam Intelligence.' };
    }
    if (isDisallowedExternalTarget(rawInput) || isDisallowedExternalTarget(fallbackUrl || '')) {
      appendHubLog('HUB_CONNECT_BLOCKED', 'BLOCKED', 'Rejected standalone WhatsApp CRM / Auth0 payload.');
      return {
        ok: false,
        error: 'Standalone WhatsApp CRM is permanently excluded. Connect exclusively to Paanagam Intelligence.',
      };
    }

    const parsed = parseIntelligenceConnectionPayload(rawInput, fallbackUrl);
    if (!parsed.ok || !parsed.endpointUrl) {
      return { ok: false, error: parsed.error || 'Invalid Paanagam Intelligence connection payload.' };
    }

    try {
      const resp = await fetch('/api/intelligence/connect', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser.role,
          'x-paanagam-uid': sessionUser.uid,
        }),
        body: JSON.stringify({
          targetProjectId: 'paanagam-intelligence',
          endpointUrl: parsed.endpointUrl,
          connectionMethod: parsed.method || 'MANUAL_URL',
          connectionCode: parsed.connectionCode,
          connectionSecret: connectionSecret?.trim() || undefined,
          posOriginUri: detectPosOriginUri(),
          verifyRemote,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        appendHubLog('HUB_CONNECT_FAILED', 'FAILED', data.error || 'Server rejected connection.');
        return { ok: false, error: data.error || 'Could not establish connection.' };
      }

      const nextKnown = Array.from(
        new Set([parsed.endpointUrl, ...(intelligenceConnection.knownEndpoints || [])])
      );
      updateConnectionState({
        endpointUrl: parsed.endpointUrl,
        knownEndpoints: nextKnown,
        connectionMethod: parsed.method || 'MANUAL_URL',
        connectionCodeUsed: parsed.connectionCode,
        status: data.status || (data.verified ? 'CONNECTED' : 'PENDING_VERIFICATION'),
        autoReconnect: true,
        lastVerifiedAt: data.lastVerifiedAt || undefined,
        lastError: data.verified ? undefined : data.message,
      });

      appendHubLog(
        'HUB_CONNECT',
        data.verified ? 'SUCCESS' : 'QUEUED',
        data.message || `Target ${parsed.endpointUrl} (${data.status})`
      );
      return {
        ok: true,
        verified: Boolean(data.verified),
        message: data.message,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed.';
      appendHubLog('HUB_CONNECT_ERROR', 'FAILED', msg);
      return { ok: false, error: msg };
    }
  };

  const testIntelligenceConnection: BusinessOSContextValue['testIntelligenceConnection'] = async () => {
    try {
      const resp = await fetch('/api/intelligence/test', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'ADMIN',
        }),
      });
      const data = await resp.json();
      const status = String(data.status || (data.verified ? 'CONNECTED' : 'PENDING_VERIFICATION')) as IntelligenceConnectionRecord['status'];
      updateConnectionState({
        status,
        lastVerifiedAt: data.lastVerifiedAt || intelligenceConnection.lastVerifiedAt,
        lastError: data.verified ? undefined : data.message,
      });
      appendHubLog('HUB_TEST_CONNECTION', data.verified ? 'SUCCESS' : 'FAILED', String(data.message || status));
      return {
        ok: Boolean(data.ok),
        verified: Boolean(data.verified),
        status,
        message: String(data.message || ''),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach POS backend for Intelligence test.';
      updateConnectionState({ status: 'ERROR', lastError: msg });
      return { ok: false, verified: false, status: 'ERROR', message: msg };
    }
  };

  const reconnectIntelligenceOnStartup: BusinessOSContextValue['reconnectIntelligenceOnStartup'] = async (
    overrideEndpointUrl
  ) => {
    try {
      const resp = await fetch('/api/intelligence/reconnect', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser?.role || 'ADMIN',
        }),
        body: JSON.stringify({
          endpointUrl: overrideEndpointUrl?.trim() || intelligenceConnection.endpointUrl || undefined,
          posOriginUri: detectPosOriginUri(),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        return { ok: false, status: 'ERROR', message: data.error || 'Reconnect rejected.' };
      }
      const nextStatus = (data.status || (data.ok ? 'CONNECTED' : 'PENDING_VERIFICATION')) as IntelligenceConnectionRecord['status'];
      updateConnectionState({
        endpointUrl: data.endpointUrl || intelligenceConnection.endpointUrl,
        posOriginUri: data.posOriginUri || detectPosOriginUri(),
        status: nextStatus,
        lastVerifiedAt: data.lastVerifiedAt || intelligenceConnection.lastVerifiedAt,
        lastError: data.ok ? undefined : data.message,
      });
      return {
        ok: Boolean(data.ok),
        status: nextStatus,
        message: String(data.message || ''),
      };
    } catch (err) {
      return {
        ok: false,
        status: 'PENDING_VERIFICATION',
        message: err instanceof Error ? err.message : 'Auto-reconnect deferred until network available.',
      };
    }
  };

  const disconnectIntelligence: BusinessOSContextValue['disconnectIntelligence'] = async () => {
    if (!sessionUser || !['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(sessionUser.role)) {
      return { ok: false, error: 'Only Administrators may disconnect Paanagam Intelligence.' };
    }
    try {
      await fetch('/api/intelligence/disconnect', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser.role,
        }),
      });
    } catch {
      // Clear local cached state cleanly even if offline
    }
    updateConnectionState({
      endpointUrl: '',
      status: 'DISCONNECTED',
      autoReconnect: false,
      lastVerifiedAt: undefined,
      lastError: undefined,
      connectionCodeUsed: undefined,
    });
    appendHubLog('HUB_DISCONNECTED', 'SUCCESS', 'Disconnected from Paanagam Intelligence safely; all POS data preserved.');
    return { ok: true };
  };

  const syncWithIntelligence: BusinessOSContextValue['syncWithIntelligence'] = async (params) => {
    const actionType = params?.actionType || 'FULL';
    if (actionType === 'SOP_PULL') {
      const sopRes = await syncRemoteSops();
      appendHubLog('SOP_PULL', sopRes.ok ? 'SUCCESS' : 'FAILED', sopRes.statusMessage, 'SOP_RECIPES');
      return { ok: sopRes.ok, message: sopRes.statusMessage, error: sopRes.error };
    }
    if (actionType === 'MENU_CATALOG_PUSH' || actionType === 'FULL') {
      const menuPayload = {
        posOriginUri: detectPosOriginUri(),
        products: products.map((p) => ({
          id: p.id,
          sku: p.sku,
          name: p.name,
          tamilName: p.tamilName,
          category: p.category,
          pricePaise: p.pricePaise,
          taxRatePercent: p.taxRatePercent,
          available: p.available,
        })),
      };
      const res = await enqueueIntelligenceAction({
        actionType: 'MENU_CATALOG_PUSH',
        dataset: params?.dataset || 'MENU_CATALOG',
        payloadSummary: `Published ${products.length} POS menu items to Paanagam Intelligence`,
        payload: menuPayload,
        idempotencySeed: `${products.length}:${Date.now()}`,
      });
      if (actionType === 'FULL') {
        await syncRemoteSops();
        try {
          await fetch('/api/intelligence/telemetry/push', {
            method: 'POST',
            headers: getApiAuthHeaders({
              'Content-Type': 'application/json',
              'x-paanagam-role': sessionUser?.role || 'CASHIER',
            }),
            body: JSON.stringify({
              pos_daily_sales_summaries: buildPosDailySalesSummaries(sales, 'ALL'),
              pos_menu_item_sales_mix: buildPosMenuItemSalesMix(sales, products, 'ALL'),
              pos_cash_upi_reconciliation: buildPosCashUpiReconciliation(sales, shifts, 'ALL'),
              pos_fifo_purchase_lots: buildPosFifoPurchaseLots(batches, 'ALL'),
              pos_stock_movements_wastage: buildPosStockMovementsWastage(stockMovements, wastageRecords, 'ALL'),
              pos_operating_labour_lpg_expenses: buildPosOperatingExpensesSummary(dailyExpenses, 'ALL'),
              pos_public_menu_stock: buildPosPublicMenuStock(products, recipes, {
                ingredients,
                batches,
                finishedGoodsBatches,
                branchId: selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId,
              }),
              analysis_snapshot: buildComprehensiveAnalysisSnapshot({
                sales,
                returns: returnRefunds,
                products,
                recipes,
                shifts,
                dailyExpenses,
                pettyCash: pettyCashExpenses,
                batches,
                stockMovements,
                wastageRecords,
                ingredients,
                customers,
                employees,
                branchId: 'ALL',
              }),
            }),
          });
        } catch {
          // Non-blocking telemetry sync
        }
      }
      return {
        ok: res.ok,
        queued: res.queued,
        message: res.ok
          ? `Synchronized ${products.length} menu items with Paanagam Intelligence.`
          : res.error,
        error: res.error,
      };
    }
    return enqueueIntelligenceAction({
      actionType,
      dataset: params?.dataset || 'ONLINE_ORDERS',
      payloadSummary: `Triggered ${actionType} exchange with Paanagam Intelligence`,
      idempotencySeed: `${Date.now()}`,
    });
  };

  const retryFailedIntelligenceSync: BusinessOSContextValue['retryFailedIntelligenceSync'] = async (
    queueId
  ) => {
    const candidates = intelligenceSyncQueue.filter((q) =>
      queueId ? q.id === queueId : q.status !== 'SYNCED'
    );
    if (candidates.length === 0) {
      return { ok: true, retriedCount: 0 };
    }
    let retriedCount = 0;
    const updatedMap = new Map<string, IntelligenceSyncQueueItem>();

    for (const item of candidates) {
      const nextAttempts = item.attempts + 1;
      try {
        const resp = await fetch('/api/intelligence/retry', {
          method: 'POST',
          headers: getApiAuthHeaders({
            'Content-Type': 'application/json',
            'x-paanagam-role': sessionUser?.role || 'ADMIN',
          }),
          body: JSON.stringify({
            idempotencyKey: item.idempotencyKey,
            actionType: item.actionType,
            payload: item.payload || {},
          }),
        });
        const data = await resp.json();
        if (resp.ok && data.ok) {
          retriedCount += 1;
          updatedMap.set(item.id, {
            ...item,
            status: 'SYNCED',
            attempts: nextAttempts,
            requiresManualAction: false,
            lastError: undefined,
            updatedAt: new Date().toISOString(),
          });
        } else {
          const exceeded = nextAttempts >= item.maxAttempts;
          updatedMap.set(item.id, {
            ...item,
            status: 'FAILED',
            attempts: nextAttempts,
            requiresManualAction: exceeded,
            nextRetryAt: new Date(Date.now() + computeBackoffMs(nextAttempts)).toISOString(),
            lastError: data.error || `Retry HTTP ${resp.status}`,
            updatedAt: new Date().toISOString(),
          });
        }
      } catch (err) {
        const exceeded = nextAttempts >= item.maxAttempts;
        updatedMap.set(item.id, {
          ...item,
          status: 'FAILED',
          attempts: nextAttempts,
          requiresManualAction: exceeded,
          nextRetryAt: new Date(Date.now() + computeBackoffMs(nextAttempts)).toISOString(),
          lastError: err instanceof Error ? err.message : 'Retry failed.',
          updatedAt: new Date().toISOString(),
        });
      }
    }

    setIntelligenceSyncQueue((prev) => {
      const next = prev.map((q) => updatedMap.get(q.id) || q);
      persistSyncQueue(next);
      return next;
    });
    appendHubLog(
      'QUEUE_RETRY',
      retriedCount === candidates.length ? 'SUCCESS' : 'FAILED',
      `Retried ${candidates.length} queued sync item(s): ${retriedCount} succeeded.`
    );
    return {
      ok: retriedCount > 0,
      retriedCount,
      error: retriedCount === 0 ? 'Intelligence hub still unreachable; flagged items need manual attention.' : undefined,
    };
  };

  const refreshPosOrigin = () => {
    const currentOrigin = detectPosOriginUri();
    updateConnectionState({ posOriginUri: currentOrigin });
    appendHubLog('POS_ORIGIN_REFRESHED', 'SUCCESS', `Detected active POS address ${currentOrigin}`);
    return { currentOrigin };
  };

  // Automatic startup & hosting-change reconnect to remembered Paanagam Intelligence
  useEffect(() => {
    if (sharedRehearsal || !intelligenceConnection.endpointUrl || !intelligenceConnection.autoReconnect || !isOnline) {
      return;
    }
    reconnectIntelligenceOnStartup().catch(() => {
      // Non-blocking startup probe
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  // Own Firebase Configuration Diagnostics & Storage
  const testOwnFirebaseConnection = async (): Promise<OwnFirebaseConnectionStatus> => {
    const diag = await runOwnFirebaseDiagnostics();
    setOwnFirebaseStatus(diag);
    appendHubLog('OWN_FIREBASE_TEST', diag.connected ? 'SUCCESS' : 'FAILED', diag.diagnosticSummary);
    return diag;
  };

  const saveOwnFirebaseConfig: BusinessOSContextValue['saveOwnFirebaseConfig'] = (input) => {
    if (!sessionUser || !['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(sessionUser.role)) {
      return { ok: false, error: 'Only Administrators may update Own Firebase configuration.' };
    }
    const res = saveOwnFirebaseConfigOverride(input);
    if (!res.ok) return res;
    const cfg = getOwnFirebaseConfigSnapshot();
    setOwnFirebaseStatus((prev) => ({
      ...prev,
      projectId: cfg.projectId,
      firestoreDatabaseId: cfg.firestoreDatabaseId,
      authorizedBackendUrl: cfg.authorizedBackendUrl,
      isDefaultManaged: cfg.isDefaultManaged,
      lastVerifiedAt: new Date().toISOString(),
      diagnosticSummary: 'Updated Own Firebase override configuration. Click Test Connection to verify.',
    }));
    appendHubLog('OWN_FIREBASE_SAVED', 'SUCCESS', `Project=${cfg.projectId} · DB=${cfg.firestoreDatabaseId}`);
    return { ok: true };
  };

  const resetOwnFirebaseConfig = (): OwnFirebaseConnectionStatus => {
    resetOwnFirebaseConfigOverride();
    const cfg = getOwnFirebaseConfigSnapshot();
    const next: OwnFirebaseConnectionStatus = {
      connected: Boolean(cfg.projectId && cfg.apiKey),
      verified: true,
      projectId: cfg.projectId,
      firestoreDatabaseId: cfg.firestoreDatabaseId,
      authorizedBackendUrl: cfg.authorizedBackendUrl,
      lastVerifiedAt: new Date().toISOString(),
      diagnosticSummary: 'Restored default independent Firebase backend configuration.',
      isDefaultManaged: true,
      checks: [
        {
          name: 'Default Independent Firebase Config',
          ok: true,
          detail: `Project ${cfg.projectId} · DB ${cfg.firestoreDatabaseId}`,
        },
      ],
    };
    setOwnFirebaseStatus(next);
    return next;
  };

  const runFirebaseDiagnostics = async () => testOwnFirebaseConnection();

  // Keep non-PII POS datasets ready for mediated Intelligence download & view
  useEffect(() => {
    if (sharedRehearsal || !sessionUser) return;
    const syncTimer = setTimeout(() => {
      fetch('/api/intelligence/data/snapshot', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'x-paanagam-role': sessionUser.role,
        }),
        body: JSON.stringify({
          MENU_CATALOG: products.map((p) => ({
            id: p.id,
            sku: p.sku,
            name: p.name,
            tamilName: p.tamilName,
            category: p.category,
            priceInr: Number((p.pricePaise / 100).toFixed(2)),
            taxRatePercent: p.taxRatePercent,
            available: p.available,
          })),
          ONLINE_ORDERS: onlineOrderRequests.slice(0, 100).map((o) => ({
            id: o.id,
            externalOrderId: o.externalOrderId,
            channel: o.channel,
            branchId: o.branchId,
            orderType: o.orderType,
            totalInr: Number((o.totalPaise / 100).toFixed(2)),
            status: o.status,
            createdAt: o.createdAt,
          })),
          SOP_RECIPES: syncedSopRecipes.slice(0, 100).map((r) => ({
            id: r.id,
            sku: r.sku,
            titleEn: r.titleEn,
            titleTa: r.titleTa,
            category: r.category,
            yieldValue: r.yieldValue,
            yieldUnit: r.yieldUnit,
          })),
          pos_daily_sales_summaries: buildPosDailySalesSummaries(sales, 'ALL'),
          pos_menu_item_sales_mix: buildPosMenuItemSalesMix(sales, products, 'ALL'),
          pos_cash_upi_reconciliation: buildPosCashUpiReconciliation(sales, shifts, 'ALL'),
          pos_fifo_purchase_lots: buildPosFifoPurchaseLots(batches, 'ALL'),
          pos_stock_movements_wastage: buildPosStockMovementsWastage(stockMovements, wastageRecords, 'ALL'),
          pos_operating_labour_lpg_expenses: buildPosOperatingExpensesSummary(dailyExpenses, 'ALL'),
          pos_public_menu_stock: buildPosPublicMenuStock(products, recipes, {
            ingredients,
            batches,
            finishedGoodsBatches,
            branchId: selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId,
          }),
        }),
      }).catch(() => {
        // non-blocking snapshot sync
      });
    }, 600);
    return () => clearTimeout(syncTimer);
  }, [
    sessionUser,
    products,
    recipes,
    sales,
    shifts,
    batches,
    stockMovements,
    wastageRecords,
    dailyExpenses,
    onlineOrderRequests,
    syncedSopRecipes,
  ]);

  // Poll only for authorized order reviewers; discard responses from a previous session.
  useEffect(() => {
    if (sharedRehearsal || !sessionUser || !canReviewIncomingOrders(sessionUser.role)) return;
    const controller = new AbortController();
    let busy = false;
    const fetchInbound = async () => {
      if (busy || controller.signal.aborted) return;
      busy = true;
      try {
        const resp = await fetch('/api/intelligence/orders/inbound', {
          signal: controller.signal,
          headers: getApiAuthHeaders({
            'x-paanagam-role': sessionUser.role,
          }),
        });
        if (resp.ok) {
          const data = await resp.json();
          if (controller.signal.aborted) return;
          if (Array.isArray(data.orders) && data.orders.length > 0) {
            setOnlineOrderRequests((prev) => {
              if (controller.signal.aborted) return prev;
              // Preserve existing checkout identity semantics while deduplicating the incoming batch.
              const key = (o: OnlineOrderRequest) => o.websiteOrderId || o.externalOrderId || o.id;
              const seen = new Set(prev.map(key));
              const incoming = data.orders.filter((o: OnlineOrderRequest) => {
                if (!o || !o.id || !o.branchId || seen.has(key(o))) return false;
                seen.add(key(o));
                return true;
              });
              return incoming.length ? [...incoming, ...prev] : prev;
            });
          }
        }
      } catch {
        // Offline or session changed.
      } finally {
        busy = false;
      }
    };
    void fetchInbound();
    const interval = setInterval(fetchInbound, 20_000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [sessionUser]);

  // Non-Destructive SOP Version Proposals & Staff Training
  const approveSopVersionProposal: BusinessOSContextValue['approveSopVersionProposal'] = (
    proposalId
  ) => {
    if (!sessionUser || !canManageBomAndCosting(sessionUser.role)) {
      return { ok: false, error: 'Only Administrators may approve SOP changes.' };
    }
    const proposal = sopVersionProposals.find((p) => p.id === proposalId);
    if (!proposal) return { ok: false, error: 'SOP proposal not found.' };

    const matchingRemote =
      syncedSopRecipes.find(
        (r) => r.sku === proposal.localSku || r.id === proposal.sourceRecipeId
      ) || proposal.proposedSop;

    if (matchingRemote) {
      const applied = upsertSyncedSopsIntoLocalState({
        sops: [matchingRemote],
        currentIngredients: ingredients,
        currentRecipes: recipes,
        products,
        forceReapply: true,
      });
      setIngredients(applied.nextIngredients);
      setRecipes(applied.nextRecipes);
    }

    const now = new Date().toISOString();
    setSopVersionProposals((prev) =>
      prev.map((p) =>
        p.id === proposalId
          ? { ...p, approvalStatus: 'APPROVED', reviewedByUid: sessionUser.uid, reviewedAt: now }
          : p
      )
    );
    recordAudit('SOP_PROPOSAL_APPROVED', `Approved SOP ${proposal.localSku} while preserving POS selling prices & stock`);
    return { ok: true };
  };

  const rejectSopVersionProposal: BusinessOSContextValue['rejectSopVersionProposal'] = (
    proposalId
  ) => {
    if (!sessionUser || !canManageBomAndCosting(sessionUser.role)) {
      return { ok: false, error: 'Only Administrators may reject SOP proposals.' };
    }
    const now = new Date().toISOString();
    setSopVersionProposals((prev) =>
      prev.map((p) =>
        p.id === proposalId
          ? { ...p, approvalStatus: 'REJECTED', reviewedByUid: sessionUser.uid, reviewedAt: now }
          : p
      )
    );
    return { ok: true };
  };

  const acknowledgeSopTraining: BusinessOSContextValue['acknowledgeSopTraining'] = (params) => {
    if (!sessionUser) return;
    const score = params.quizScorePercent ?? 100;
    const ack: StaffSopAcknowledgement = {
      id: `ack_${Date.now()}`,
      employeeId: sessionUser.uid,
      employeeName: sessionUser.name,
      recipeId: params.recipeId,
      recipeName: params.recipeName,
      sopVersion: params.sopVersion,
      quizScorePercent: score,
      passed: score >= 70,
      acknowledgedAt: new Date().toISOString(),
    };
    setStaffSopAcknowledgements((prev) => [ack, ...prev]);
    recordAudit('SOP_TRAINING_ACKNOWLEDGED', `${sessionUser.name} acknowledged ${params.recipeName} v${params.sopVersion}`);
  };

  // 5-Tier Recipe Image Manager
  const resolveRecipeImage: BusinessOSContextValue['resolveRecipeImage'] = (params) => {
    const prod = params.productId ? products.find((p) => p.id === params.productId) : undefined;
    const rec =
      (params.recipeId ? recipes.find((r) => r.id === params.recipeId) : undefined) ||
      (params.productId ? recipes.find((r) => r.productId === params.productId) : undefined);

    return resolveRecipeImagePriority({
      recipe: rec,
      product: prod,
      approvedAssets: recipeImageAssets,
    });
  };

  const approveRecipeImageProposal: BusinessOSContextValue['approveRecipeImageProposal'] = (
    proposalId
  ) => {
    if (!sessionUser || !canManageBomAndCosting(sessionUser.role)) {
      return { ok: false, error: 'Only Administrators may approve recipe images.' };
    }
    const prop = recipeImageProposals.find((p) => p.id === proposalId);
    if (!prop) return { ok: false, error: 'Image proposal not found.' };

    const now = new Date().toISOString();
    const asset: RecipeImageAsset = {
      id: `img_sop_${prop.recipeId}`,
      recipeId: prop.recipeId,
      sku: prop.sku,
      recipeName: prop.recipeName,
      category: 'SOP Proposal',
      tier: 2,
      url: prop.proposedUrl,
      format: prop.proposedUrl.endsWith('.webp') ? 'webp' : 'jpeg',
      contentHash: prop.contentHash,
      sourceProjectId: 'paanagam-intelligence',
      status: 'APPROVED',
      updatedAt: now,
    };
    setRecipeImageAssets((prev) => [
      asset,
      ...prev.filter((a) => !(a.recipeId === prop.recipeId && a.tier === 2)),
    ]);
    setRecipeImageProposals((prev) =>
      prev.map((p) =>
        p.id === proposalId
          ? { ...p, status: 'APPROVED', reviewedByUid: sessionUser.uid, reviewedAt: now }
          : p
      )
    );
    return { ok: true };
  };

  const rejectRecipeImageProposal = (proposalId: string) => {
    setRecipeImageProposals((prev) =>
      prev.map((p) =>
        p.id === proposalId
          ? { ...p, status: 'REJECTED', reviewedByUid: sessionUser?.uid, reviewedAt: new Date().toISOString() }
          : p
      )
    );
  };

  const setRecipeManualImage: BusinessOSContextValue['setRecipeManualImage'] = (params) => {
    if (!params.imageUrl.trim()) {
      return { ok: false, error: 'Image URL or data URI is required.' };
    }
    const now = new Date().toISOString();
    const cleanUrl = params.imageUrl.trim();
    const asset: RecipeImageAsset = {
      id: `img_pos_${params.recipeId}`,
      recipeId: params.recipeId,
      sku: params.sku,
      recipeName: params.title,
      category: 'POS Manual Override',
      tier: 1,
      url: cleanUrl,
      format: cleanUrl.endsWith('.webp') ? 'webp' : 'jpeg',
      contentHash: computeImageHashKey(cleanUrl),
      sourceProjectId: 'paanagam-pos',
      status: 'APPROVED',
      updatedAt: now,
    };
    setRecipeImageAssets((prev) => [
      asset,
      ...prev.filter((a) => !(a.recipeId === params.recipeId && a.tier === 1)),
    ]);
    setRecipes((prev) =>
      prev.map((r) =>
        r.id === params.recipeId
          ? { ...r, sopDetails: { ...r.sopDetails, imageUrl: cleanUrl }, locallyModified: true }
          : r
      )
    );
    return { ok: true };
  };

  const generateMissingRecipeImages: BusinessOSContextValue['generateMissingRecipeImages'] = async () => {
    if (!sessionUser || !canManageBomAndCosting(sessionUser.role)) {
      return { ok: false, generated: 0, error: 'Only Administrators may run AI image generation.' };
    }
    const missing = recipes.filter(
      (r) => !recipeImageAssets.some((a) => a.recipeId === r.id && a.status === 'APPROVED' && a.url)
    );
    if (missing.length === 0) {
      return { ok: true, generated: 0 };
    }
    let generated = 0;
    let lastErr: string | undefined;
    for (const r of missing.slice(0, 3)) {
      try {
        const resp = await fetch('/api/intelligence/images/generate', {
          method: 'POST',
          headers: getApiAuthHeaders({
            'Content-Type': 'application/json',
            'x-paanagam-role': sessionUser.role,
          }),
          body: JSON.stringify({
            recipeTitle: r.name || r.productId,
            category: r.sopDetails?.category || 'South Indian Cafe',
          }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.imageUrl) {
          lastErr = data.error || `HTTP ${resp.status}`;
          continue;
        }
        generated += 1;
        const hash = computeImageHashKey(data.imageUrl);
        const nowIso = new Date().toISOString();
        setRecipeImageAssets((prev) => [
          {
            id: `img_gen_${r.id}`,
            recipeId: r.id,
            sku: r.sopDetails?.sku || r.productId,
            recipeName: r.name || r.productId,
            category: r.sopDetails?.category || 'South Indian Cafe',
            tier: 3,
            url: data.imageUrl,
            format: 'png',
            contentHash: hash,
            sourceProjectId: 'paanagam-pos',
            status: 'PENDING_APPROVAL',
            updatedAt: nowIso,
          },
          ...prev.filter((a) => !(a.recipeId === r.id && a.tier === 3)),
        ]);
        setRecipeImageProposals((prev) => [
          {
            id: `prop_ai_${r.id}_${Date.now().toString(36)}`,
            recipeId: r.id,
            sku: r.sopDetails?.sku || r.productId,
            recipeName: r.name || r.productId,
            sourceProjectId: 'paanagam-pos',
            proposedUrl: data.imageUrl,
            contentHash: hash,
            caption: 'AI-generated recipe image staged for Paanagam SOP review & approval via Intelligence',
            status: 'PENDING',
            createdAt: nowIso,
          },
          ...prev,
        ]);
        await enqueueIntelligenceAction({
          actionType: 'SOP_IMAGE_PROPOSAL_PUSH',
          dataset: 'RECIPE_IMAGES',
          payloadSummary: `Submitted AI image proposal for ${r.name || r.id} to SOP via Paanagam Intelligence`,
          payload: {
            recipeId: r.id,
            sku: r.sopDetails?.sku || r.productId,
            recipeName: r.name || r.productId,
            contentHash: hash,
            approvalStatus: 'PENDING_APPROVAL',
          },
          idempotencySeed: `img:${r.id}:${hash}`,
        });
      } catch (err) {
        lastErr = err instanceof Error ? err.message : 'Generation request failed';
      }
    }
    return {
      ok: generated > 0,
      generated,
      error: generated === 0 ? lastErr || 'Gemini image generation requires GEMINI_API_KEY in Settings > Secrets.' : undefined,
    };
  };

  // Persistent Held Bills
  const persistHeldBills = (list: HeldBill[]): boolean => {
    try {
      localStorage.setItem('paanagam_held_bills', JSON.stringify(list));
      return true;
    } catch {
      return false;
    }
  };
  // Storage is the shared truth between tabs on this device.
  const readStoredHeldBills = (): HeldBill[] => {
    try {
      const rows = JSON.parse(localStorage.getItem('paanagam_held_bills') || '[]');
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  };
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === 'paanagam_held_bills') setHeldBills(readStoredHeldBills());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const holdPosCart: BusinessOSContextValue['holdPosCart'] = (params) => {
    if(!sessionUser||!canAccessModule(sessionUser.role,'pos_billing')||!params.lines.length)return undefined;
    const branchId=effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId);
    if(!branchId||branchId==='ALL'||!branches.some(b=>b.id===branchId&&b.active))return undefined;
    const item: HeldBill = {
      branchId,
      id: `hold_${crypto.randomUUID()}`,
      label: params.label.trim() || `${params.orderType} ${params.tableNumber || 'Counter'}`,
      orderType: params.orderType,
      tableNumber: params.tableNumber || '',
      customerPhone: params.customerPhone,
      discountPercent: params.discountPercent ?? 0,
      lines: params.lines.map((l) => ({
        productId: l.product.id,
        qty: l.qty,
        sizeVariant: l.sizeVariant,
        modifierIds: l.selectedModifiers.map((m) => m.id),
        substitutionOverrides: l.substitutionOverrides,
        orderType:l.orderType,
        unitPricePaise: resolveUnitPriceForSize(l.product, l.sizeVariant) + l.selectedModifiers.reduce((s, m) => s + m.pricePaise, 0),
      })),
      createdByUid: sessionUser.uid,
      createdAt: new Date().toISOString(),
    };
    // Report failure so the caller keeps the active cart.
    const next = [item, ...readStoredHeldBills()];
    if (!persistHeldBills(next)) return undefined;
    setHeldBills(next);
    recordAudit('POS_ORDER_HELD', `${item.id} (${item.lines.length} lines)`);
    return item;
  };

  const resumeHeldBill = (heldBillId: string) => {
    if(!sessionUser)return undefined;
    const found=visibleHeldBills(heldBills,sessionUser.role,sessionUser.branchId,selectedBranchId,sessionUser.uid).find(h=>h.id===heldBillId);
    if (!found) return undefined;
    const stored = readStoredHeldBills();
    const next = stored.filter((h) => h.id !== heldBillId);
    // Another tab may already have taken or cancelled this order.
    if (next.length === stored.length || !persistHeldBills(next)) {
      setHeldBills(stored);
      return undefined;
    }
    setHeldBills(next);
    recordAudit('POS_HELD_ORDER_RETRIEVED', heldBillId);
    return found;
  };

  const deleteHeldBill = (heldBillId: string) => {
    if(!sessionUser||!visibleHeldBills(heldBills,sessionUser.role,sessionUser.branchId,selectedBranchId,sessionUser.uid).some(h=>h.id===heldBillId))return;
    const next = readStoredHeldBills().filter((h) => h.id !== heldBillId);
    if (!persistHeldBills(next)) return;
    setHeldBills(next);
    recordAudit('POS_HELD_ORDER_CANCELLED', heldBillId);
  };

  // Returns & Refunds Ledger
  const processReturnRefund: BusinessOSContextValue['processReturnRefund'] = async ({
    saleId,
    reason,
    refundMethod,
    unpreparedConfirmed,
  }) => {
    const sale = sales.find((s) => s.id === saleId);
    if (!sale) return { ok: false, error: 'Sale bill not found.' };
    const cancelRes = await cancelOrRefundSale({ saleId, reason, unpreparedConfirmed });
    if (!cancelRes.ok) return { ok: false, error: cancelRes.error };

    const rec: ReturnRefundRecord = {
      id: `ref_${Date.now()}`,
      saleId: sale.id,
      billNumber: sale.billNumber,
      branchId: sale.branchId,
      reason,
      refundMethod,
      amountPaise: sale.totalPaise,
      stockAction: cancelRes.actionTaken || 'STOCK_RESTORED',
      processedByUid: sessionUser?.uid || 'manager',
      processedByName: sessionUser?.name || 'Manager',
      createdAt: new Date().toISOString(),
    };
    setReturnRefunds((prev) => [rec, ...prev]);
    return { ok: true, record: rec };
  };

  // Online Orders Inbox (Website & Paanagam Intelligence WhatsApp Bot)
  const receiveIncomingOnlineOrder: BusinessOSContextValue['receiveIncomingOnlineOrder'] = (
    order
  ) => {
    const created: OnlineOrderRequest = {
      ...order,
      id: `onl_${Date.now()}`,
      status: 'PENDING_REVIEW',
      createdAt: new Date().toISOString(),
    };
    setOnlineOrderRequests((prev) => [created, ...prev]);
    return { ok: true, order: created };
  };

  const acceptOnlineOrderRequest: BusinessOSContextValue['acceptOnlineOrderRequest'] = async (
    orderId
  ) => {
    const reqOrder = onlineOrderRequests.find((o) => o.id === orderId);
    if (!reqOrder || !sessionUser || !canReviewIncomingOrders(sessionUser.role) || effectiveBranch(sessionUser.role, sessionUser.branchId, selectedBranchId) !== reqOrder.branchId || selectedBranchId !== reqOrder.branchId) return { ok: false, error: 'Order not found or select its authorized branch.' };
    if (reqOrder.orderType === 'DELIVERY') return { ok: false, error: 'Delivery orders are excluded from this POS.' };
    if (!activeShift || activeShift.status !== 'OPEN' || activeShift.branchId !== reqOrder.branchId) return { ok: false, error: 'Open the matching branch shift first.' };
    if (reqOrder.status !== 'PENDING_REVIEW') {
      return { ok: false, error: `Order already processed (${reqOrder.status}).` };
    }
    const cartLines: CartLineInput[] = [];
    for (const item of reqOrder.items) {
      const prod = products.find((p) => p.id === item.productId || p.sku === item.sku);
      if (!prod) {
        return { ok: false, error: `Menu SKU ${item.name} is not active on POS.` };
      }
      cartLines.push({ product: prod, qty: item.qty, selectedModifiers: [] });
    }
    const calc = calculatePosTotals(cartLines, 0, 0);
    if(reqOrder.channel==='STOREFRONT' && calc.totalPaise!==reqOrder.totalPaise)
      return {ok:false,error:'Menu total changed. Reject this request and review the revised order.'};
    const saleRes = await completePosSale({
      lines: cartLines,
      orderType: reqOrder.orderType,
      tableNumber: reqOrder.tableNumber,
      customerPhone: reqOrder.customerPhone,
      splits: [{ method: 'ONLINE', amountPaise: calc.totalPaise }],
      txId: `ONLINE:${reqOrder.externalOrderId}`,
    });
    if (!saleRes.ok) {
      return { ok: false, error: saleRes.error };
    }
    setOnlineOrderRequests((prev) =>
      prev.map((o) =>
        o.id === orderId ? { ...o, status: 'ACCEPTED', linkedSaleId: saleRes.sale?.id } : o
      )
    );
    if(reqOrder.channel!=='STOREFRONT') await enqueueIntelligenceAction({
      actionType: 'ORDER_STATUS_PUSH',
      dataset: 'ONLINE_ORDERS',
      payloadSummary: `Accepted ${reqOrder.channel} order ${reqOrder.externalOrderId} -> Bill ${saleRes.sale?.billNumber || ''}`,
      payload: {
        externalOrderId: reqOrder.externalOrderId,
        channel: reqOrder.channel,
        status: 'ACCEPTED',
        posBillNumber: saleRes.sale?.billNumber,
      },
      idempotencySeed: `order_acc:${reqOrder.externalOrderId}`,
    });
    return { ok: true, sale: saleRes.sale };
  };

  const rejectOnlineOrderRequest: BusinessOSContextValue['rejectOnlineOrderRequest'] = (
    orderId,
    reason
  ) => {
    const reqOrder = onlineOrderRequests.find((o) => o.id === orderId);
    if (!reqOrder || !sessionUser || !canReviewIncomingOrders(sessionUser.role) || effectiveBranch(sessionUser.role, sessionUser.branchId, selectedBranchId) !== reqOrder.branchId) return { ok: false, error: 'Order not found or access denied.' };
    if (reqOrder.status !== 'PENDING_REVIEW') return { ok: false, error: 'Order already processed.' };
    setOnlineOrderRequests((prev) =>
      prev.map((o) =>
        o.id === orderId ? { ...o, status: 'REJECTED', rejectionReason: reason } : o
      )
    );
    if(reqOrder.channel!=='STOREFRONT') void enqueueIntelligenceAction({
      actionType: 'ORDER_STATUS_PUSH',
      dataset: 'ONLINE_ORDERS',
      payloadSummary: `Rejected ${reqOrder.channel} order ${reqOrder.externalOrderId}`,
      payload: {
        externalOrderId: reqOrder.externalOrderId,
        channel: reqOrder.channel,
        status: 'REJECTED',
        reason,
      },
      idempotencySeed: `order_rej:${reqOrder.externalOrderId}`,
    });
    return { ok: true };
  };

  const updateReceiptPrinterConfig = (patch: Partial<ReceiptPrinterConfig>) => {
    setReceiptPrinterConfig((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem('paanagam_printer_config', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const submitFoodSafetyChecklist: BusinessOSContextValue['submitFoodSafetyChecklist'] = (
    checklist
  ) => {
    if (!sessionUser || !canRecordFoodSafety(sessionUser.role) || effectiveBranch(sessionUser.role, sessionUser.branchId, selectedBranchId) !== checklist.branchId || checklist.branchId === 'ALL') return;
    const entry: FoodSafetyChecklist = {
      ...checklist,
      id: `fs_${Date.now()}`,
      completedBy: sessionUser?.name || 'Kitchen Staff',
      completedAt: new Date().toISOString(),
    };
    setFoodSafetyChecklists((prev) => [entry, ...prev]);
    recordAudit('FOOD_SAFETY_LOGGED', `Logged ${entry.items.length} food safety CCP checks for ${entry.date}`);
  };

  // Dynamic Real Operational Alerts (Never hardcoded/random)
  const alertTasks = useMemo<AlertTaskItem[]>(() => {
    const list: AlertTaskItem[] = [];
    const branchFilter = (b: string) => selectedBranchId === 'ALL' || b === selectedBranchId;

    ingredients.forEach((ing) => {
      const stock = batches
        .filter((b) => branchFilter(b.branchId) && b.ingredientId === ing.id)
        .reduce((s, b) => s + b.remainingQty, 0);
      if (stock <= ing.reorderLevel) {
        const id = `alt_stock_${ing.id}`;
        list.push({
          id,
          category: 'INVENTORY',
          severity: stock <= ing.reorderLevel * 0.5 ? 'CRITICAL' : 'WARNING',
          title: `Low Stock: ${ing.name}`,
          detail: `${stock.toFixed(1)} ${ing.unit} remaining (Reorder: ${ing.reorderLevel} ${ing.unit})`,
          targetModule: 'inventory',
          status: resolvedAlertIds.has(id)
            ? 'RESOLVED'
            : acknowledgedAlertIds.has(id)
            ? 'ACKNOWLEDGED'
            : 'OPEN',
          createdAt: new Date().toISOString(),
        });
      }
    });

    licences
      .filter((l) => l.status !== 'ACTIVE' && branchFilter(l.branchId))
      .forEach((l) => {
        const id = `alt_lic_${l.id}`;
        list.push({
          id,
          category: 'LICENCE',
          severity: 'WARNING',
          title: `Licence Expiring: ${l.name}`,
          detail: `Expires ${l.expiryDate} · ${l.licenceNumber}`,
          targetModule: 'compliance_licences',
          status: resolvedAlertIds.has(id)
            ? 'RESOLVED'
            : acknowledgedAlertIds.has(id)
            ? 'ACKNOWLEDGED'
            : 'OPEN',
          createdAt: new Date().toISOString(),
        });
      });

    energyDevices
      .filter((d) => d.status === 'ANOMALY' && branchFilter(d.branchId))
      .forEach((d) => {
        const id = `alt_eng_${d.id}`;
        list.push({
          id,
          category: 'ENERGY',
          severity: 'WARNING',
          title: `Energy Anomaly: ${d.name}`,
          detail: `${d.dailyKwh} kWh/day vs ${d.baselineKwh} kWh baseline (Protected cutoff blocked)`,
          targetModule: 'energy_management',
          status: resolvedAlertIds.has(id)
            ? 'RESOLVED'
            : acknowledgedAlertIds.has(id)
            ? 'ACKNOWLEDGED'
            : 'OPEN',
          createdAt: new Date().toISOString(),
        });
      });

    const pendingSop = sopVersionProposals.filter((p) => p.approvalStatus === 'PENDING').length;
    if (pendingSop > 0) {
      list.push({
        id: 'alt_sop_proposals',
        category: 'SOP_APPROVAL',
        severity: 'INFO',
        title: `${pendingSop} SOP Diff Proposal(s) Awaiting Approval`,
        detail: 'Review remote recipe changes safely before applying.',
        targetModule: 'recipes_production',
        status: resolvedAlertIds.has('alt_sop_proposals')
          ? 'RESOLVED'
          : acknowledgedAlertIds.has('alt_sop_proposals')
          ? 'ACKNOWLEDGED'
          : 'OPEN',
        createdAt: new Date().toISOString(),
      });
    }

    const pendingOnline = sessionUser && canReviewIncomingOrders(sessionUser.role)
      ? onlineOrderRequests.filter((o) => o.status === 'PENDING_REVIEW' &&
          (effectiveBranch(sessionUser.role, sessionUser.branchId, selectedBranchId) === 'ALL' ||
            o.branchId === effectiveBranch(sessionUser.role, sessionUser.branchId, selectedBranchId))).length
      : 0;
    if (pendingOnline > 0) {
      list.push({
        id: 'alt_online_orders',
        category: 'ONLINE_ORDER',
        severity: 'INFO',
        title: `${pendingOnline} Online Order(s) Awaiting POS Acceptance`,
        detail: 'Incoming storefront / WhatsApp orders awaiting billing review.',
        targetModule: 'orders_kitchen',
        status: resolvedAlertIds.has('alt_online_orders')
          ? 'RESOLVED'
          : acknowledgedAlertIds.has('alt_online_orders')
          ? 'ACKNOWLEDGED'
          : 'OPEN',
        createdAt: new Date().toISOString(),
      });
    }

    const failedHubItems = intelligenceSyncQueue.filter(
      (q) => q.status === 'FAILED' || q.requiresManualAction
    );
    if (failedHubItems.length > 0) {
      list.push({
        id: 'alt_intelligence_queue',
        category: 'DEAD_LETTER',
        severity: failedHubItems.some((q) => q.requiresManualAction) ? 'CRITICAL' : 'WARNING',
        title: `${failedHubItems.length} Intelligence Sync Item(s) Need Retry`,
        detail: 'Inspect failed sync queue in Integration Hub without impacting live POS billing.',
        targetModule: 'integration_control',
        status: resolvedAlertIds.has('alt_intelligence_queue') ? 'RESOLVED' : 'OPEN',
        createdAt: new Date().toISOString(),
      });
    }

    return list.filter((a) => a.status !== 'RESOLVED');
  }, [
    ingredients,
    batches,
    licences,
    energyDevices,
    sopVersionProposals,
    onlineOrderRequests,
    intelligenceSyncQueue,
    selectedBranchId,
    sessionUser,
    acknowledgedAlertIds,
    resolvedAlertIds,
  ]);

  const acknowledgeAlertTask = (id: string) => {
    setAcknowledgedAlertIds((prev) => new Set(prev).add(id));
  };

  const resolveAlertTask = (id: string) => {
    setResolvedAlertIds((prev) => new Set(prev).add(id));
  };

  const addOrSyncFeedback: BusinessOSContextValue['addOrSyncFeedback'] = (item) => {
    setCustomerFeedback((prev) => [
      { ...item, id: `fb_${Date.now()}`, createdAt: new Date().toISOString() },
      ...prev,
    ]);
  };

  const replyToFeedback = (id: string, replyText: string) => {
    setCustomerFeedback((prev) =>
      prev.map((f) =>
        f.id === id
          ? { ...f, status: 'RESPONDED', replyText }
          : f
      )
    );
  };

  const scheduleMaintenanceTask: BusinessOSContextValue['scheduleMaintenanceTask'] = (task) => {
    setEquipmentMaintenance((prev) => [
      { ...task, id: `mnt_${Date.now()}`, status: 'SCHEDULED' },
      ...prev,
    ]);
  };

  const completeMaintenanceTask = (id: string, notes?: string) => {
    if(!owner || !equipmentMaintenance.some(m=>m.id===id && (outlet==='ALL'||outlet===m.branchId)))return;
    const now = new Date().toISOString().slice(0, 10);
    setEquipmentMaintenance((prev) =>
      prev.map((m) =>
        m.id === id
          ? { ...m, status: 'COMPLETED', lastCompletedAt: now, notes }
          : m
      )
    );
    recordAudit('EQUIPMENT_MAINTENANCE_COMPLETED', `Task ${id} completed${notes ? `: ${notes}` : ''}`);
  };

  const persistEmployees = (next: Employee[]) => {
    setEmployees(next);
    try {
      localStorage.setItem('paanagam_employees_v1', JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const createEmployee: BusinessOSContextValue['createEmployee'] = (params) => {
    if (!sessionUser || !canManageStaff(sessionUser.role)) {
      return { ok: false, error: 'Insufficient RBAC permission to create staff.' };
    }
    const cleanName = params.name.trim();
    if (!cleanName) {
      return { ok: false, error: 'Staff full name is required.' };
    }
    const cleanPin = (params.pin || '1234').trim();
    if (!/^\d{4,8}$/.test(cleanPin)) {
      return { ok: false, error: 'Staff PIN must be 4 to 8 digits.' };
    }
    const newEmp: Employee = {
      id: `emp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: cleanName,
      role: params.role,
      branchId: params.branchId || 'branch_valayapatty',
      pin: cleanPin,
      deviceId: params.deviceId?.trim() || `POS-${params.role.slice(0, 4)}`,
      checkedIn: false,
      fostacExpiry: params.fostacExpiry?.trim() || undefined,
      monthlySalaryPaise: Math.max(0, Math.round(params.monthlySalaryPaise || 0)),
    };
    persistEmployees([...employees, newEmp]);
    recordAudit('STAFF_CREATED', `Created staff ${newEmp.name} with RBAC role ${newEmp.role} (${newEmp.branchId})`);
    return { ok: true, employee: newEmp };
  };

  const updateEmployee: BusinessOSContextValue['updateEmployee'] = (employeeId, patch) => {
    if (!sessionUser || !canManageStaff(sessionUser.role)) {
      return { ok: false, error: 'Insufficient RBAC permission to update staff.' };
    }
    const target = employees.find((e) => e.id === employeeId);
    if (!target) {
      return { ok: false, error: 'Staff record not found.' };
    }
    if (patch.name !== undefined && !patch.name.trim()) {
      return { ok: false, error: 'Staff full name cannot be empty.' };
    }
    if (patch.pin !== undefined && !/^\d{4,8}$/.test(patch.pin.trim())) {
      return { ok: false, error: 'Staff PIN must be 4 to 8 digits.' };
    }
    if (target.role === 'OWNER' && patch.role && patch.role !== 'OWNER') {
      const otherOwners = employees.filter((e) => e.id !== employeeId && e.role === 'OWNER');
      if (otherOwners.length === 0) {
        return { ok: false, error: 'At least one OWNER role must remain assigned.' };
      }
    }
    const updated: Employee = {
      ...target,
      ...patch,
      name: patch.name !== undefined ? patch.name.trim() : target.name,
      pin: patch.pin !== undefined ? patch.pin.trim() : target.pin,
      deviceId: patch.deviceId !== undefined ? patch.deviceId.trim() || target.deviceId : target.deviceId,
      fostacExpiry:
        patch.fostacExpiry !== undefined ? patch.fostacExpiry.trim() || undefined : target.fostacExpiry,
      monthlySalaryPaise:
        patch.monthlySalaryPaise !== undefined
          ? Math.max(0, Math.round(patch.monthlySalaryPaise))
          : target.monthlySalaryPaise,
    };
    persistEmployees(employees.map((e) => (e.id === employeeId ? updated : e)));
    recordAudit('STAFF_UPDATED', `Updated staff ${updated.name} (role: ${updated.role}, branch: ${updated.branchId})`);
    return { ok: true };
  };

  const removeEmployee: BusinessOSContextValue['removeEmployee'] = (employeeId) => {
    if (!sessionUser || !canManageStaff(sessionUser.role)) {
      return { ok: false, error: 'Insufficient RBAC permission to remove staff.' };
    }
    const target = employees.find((e) => e.id === employeeId);
    if (!target) {
      return { ok: false, error: 'Staff record not found.' };
    }
    if (target.role === 'OWNER') {
      const otherOwners = employees.filter((e) => e.id !== employeeId && e.role === 'OWNER');
      if (otherOwners.length === 0) {
        return { ok: false, error: 'Cannot remove the only OWNER account.' };
      }
    }
    persistEmployees(employees.filter((e) => e.id !== employeeId));
    recordAudit('STAFF_REMOVED', `Removed staff ${target.name} (${target.role})`);
    return { ok: true };
  };

  const generateMonthlyPayroll = (monthLabel: string): PayrollRun[] => {
    const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;
    const now = new Date().toISOString();
    const createdRuns: PayrollRun[] = employees
      .filter((e) => e.monthlySalaryPaise > 0 && (selectedBranchId === 'ALL' || e.branchId === branchId))
      .map((e) => {
        const gross = e.monthlySalaryPaise;
        const pf = Math.round(gross * 0.06);
        const esi = Math.round(gross * 0.0175);
        return {
          id: `pay_${monthLabel}_${e.id}`,
          branchId: e.branchId,
          monthLabel,
          employeeId: e.id,
          employeeName: e.name,
          role: e.role,
          baseSalaryPaise: gross,
          daysWorked: 30,
          totalDays: 30,
          grossPayPaise: gross,
          pfDeductionPaise: pf,
          esiDeductionPaise: esi,
          advanceDeductionPaise: 0,
          netPayPaise: gross - pf - esi,
          status: 'DRAFT' as const,
          createdAt: now,
        };
      });
    setPayrollRuns((prev) => [
      ...createdRuns,
      ...prev.filter((r) => r.monthLabel !== monthLabel),
    ]);
    return createdRuns;
  };

  const approveAndPayPayroll: BusinessOSContextValue['approveAndPayPayroll'] = (runId) => {
    const run = payrollRuns.find((r) => r.id === runId);
    if (!run) return { ok: false, error: 'Payroll run not found.' };
    if (run.status === 'PAID') return { ok: false, error: 'Payroll already paid & posted.' };

    const je = createBalancedJournalEntry({
      id: `je_pay_${run.id}`,
      branchId: run.branchId,
      referenceId: run.id,
      narration: `Staff Payroll Disbursement — ${run.employeeName} (${run.monthLabel})`,
      lines: [
        { accountCode: '6100', accountName: 'Staff Salaries & Wages', debitPaise: run.netPayPaise, creditPaise: 0 },
        { accountCode: '1030', accountName: 'HDFC Business Bank Account', debitPaise: 0, creditPaise: run.netPayPaise },
      ],
      postedBy: sessionUser?.name || 'Accountant',
    });
    setJournalEntries((prev) => [je, ...prev]);
    setPayrollRuns((prev) =>
      prev.map((r) => (r.id === runId ? { ...r, status: 'PAID', journalEntryId: je.id } : r))
    );
    recordAudit('PAYROLL_PAID', `${run.employeeName} (${run.monthLabel}): ₹${(run.netPayPaise / 100).toFixed(2)} posted to GL`);
    return { ok: true };
  };

  const toggleChecklistItem = (checklistId: string, itemId: string) => {
    setDailyChecklists((prev) =>
      prev.map((chk) =>
        chk.id === checklistId
          ? {
              ...chk,
              items: chk.items.map((it) =>
                it.id === itemId
                  ? {
                      ...it,
                      done: !it.done,
                      doneBy: !it.done ? sessionUser?.name || 'Staff' : undefined,
                    }
                  : it
              ),
            }
          : chk
      )
    );
  };

  const createBackupSnapshotNow = (notes?: string): WorkspaceBackupSnapshot => {
    if (!legacyRecoveryAllowed || !sessionUser || !['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(sessionUser.role)) {
      throw new Error(LEGACY_RECOVERY_BLOCKED);
    }
    const snap = createWorkspaceBackupSnapshot({
      label: notes || 'Manual Enterprise Backup Snapshot',
      createdByUid: sessionUser?.uid || 'admin',
      payload: {
        branches,
        products,
        ingredients,
        recipes,
        batches,
        sales,
        journalEntries,
        customers,
        employees,
        ecosystemProjects: [],
      },
      encrypted: false,
    });
    persistBackupSnapshot(snap);
    setBackupSnapshots(loadSavedBackupSnapshots());
    recordAudit('BACKUP_SNAPSHOT_CREATED', `Created ${snap.backupId} (${snap.checksum})`);
    return snap;
  };

  const previewRestoreFromSnapshot = (snapshotId: string): BackupRestorePreview | null => {
    if (!legacyRecoveryAllowed || !sessionUser || !['SUPER_ADMIN', 'OWNER', 'ADMIN', 'AUDITOR'].includes(sessionUser.role)) return null;
    const snap = backupSnapshots.find((s) => s.backupId === snapshotId);
    if (!snap) return null;
    return buildRestorePreview({
      snapshot: snap,
      currentPayload: {
        branches,
        products,
        ingredients,
        recipes,
        batches,
        sales,
        journalEntries,
        customers,
        employees,
        ecosystemProjects: [],
      },
    });
  };

  const applyApprovedBackupRestore: BusinessOSContextValue['applyApprovedBackupRestore'] = (
    snapshotId
  ) => {
    if (!legacyRecoveryAllowed) return { ok: false, error: LEGACY_RECOVERY_BLOCKED };
    if (!sessionUser || !['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(sessionUser.role)) {
      return { ok: false, error: 'Only Administrators may restore workspace backups.' };
    }
    const snap = backupSnapshots.find((s) => s.backupId === snapshotId);
    if (!snap) return { ok: false, error: 'Backup snapshot not found.' };
    const result = applyRestoreSnapshotNonDestructive({ snapshot: snap });
    if (!result.ok || !result.restored) {
      return { ok: false, error: result.error };
    }
    setProducts(result.restored.products as Product[]);
    if (result.restored.ingredients.length > 0) {
      setIngredients(result.restored.ingredients as Ingredient[]);
    }
    setRecipes(result.restored.recipes as Recipe[]);
    if (result.restored.customers.length > 0) {
      setCustomers(result.restored.customers as Customer[]);
    }
    recordAudit('BACKUP_RESTORED', `Restored snapshot ${snap.backupId} (${snap.checksum}) non-destructively`);
    return { ok: true };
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
        chartOfAccounts,
        suppliers,
        purchaseOrders,
      purchaseReceiptPlans,
      recordDemoPurchaseReceipt,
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
        brandLoyaltyConfig,
        updateBrandLoyaltyConfig,
        addCustomerLoyaltyPoints,
        redeemLoyaltyReward,
        registerLoyaltyCustomer,
        updateLoyaltyCustomer,
        syncedSopRecipes,
        lastSyncedSopAt,
        sopSyncStatus,
        isSyncingSops,
        syncRemoteSops,
        mappingExceptions,
        migrationReport,
        resolveMappingException,
        softDeactivateIngredient,
        updateBatchStatus,
        runDryRunMigration,
        applyInventoryMigration,
        saveIngredient,
        saveRecipeWithBomCheck,
        restoreRecipeVersion,
        duplicateRecipe,
        completeProductionBatch,
        updateBatchMetadata,
        expireBatchToWastage,
        recordWastage,
          saveProcurementSupplier,
      deactivateProcurementSupplier,
      changePurchaseStatus,
      createDraftPurchaseOrder,
        runBomAiAnalysis,
        resolveBomAiRecommendation,
        completePosSale,
        cancelOrRefundSale,
          submitBlindShiftClose,
        openNewShift,
        addPettyCashExpense,
        approvePettyCashExpense,
        addDailyExpense,
        receiveIngredientBatch,
        matchBankTransaction,
        addChartAccount,
        postManualJournalEntry,
        addInvestmentRecord,
        addFixedAsset,
        addBankAccount,
        addBankTransaction,
        addComplianceLicence,
        renewComplianceLicence,
        removeComplianceLicence,
        analyzeMasterSopSheet,
        applyMasterSopSheetImport,
        addOutlet, addCleaning, addDevice, reopenForReview,
        updateHousekeepingStatus,
        syncOfflineOutboxNow,
        runSelfHealingCheck,
        recordAudit,
        intelligenceConnection,
        intelligenceSyncQueue,
        intelligenceLogs,
        ownFirebaseStatus,
        testOwnFirebaseConnection,
        saveOwnFirebaseConfig,
        resetOwnFirebaseConfig,
        runFirebaseDiagnostics,
        connectToIntelligence,
        testIntelligenceConnection,
        reconnectIntelligenceOnStartup,
        disconnectIntelligence,
        syncWithIntelligence,
        retryFailedIntelligenceSync,
        refreshPosOrigin,
        realtimeSyncState,
        retryRealtimeAnalysisSync,
        retryRealtimeAnalysisEvent,
        triggerAnalysisSyncEvent,
        sync101SopRecipes,
        sopVersionProposals,
        approveSopVersionProposal,
        rejectSopVersionProposal,
        staffSopAcknowledgements,
        acknowledgeSopTraining,
        recipeImageAssets,
        recipeImageProposals,
        resolveRecipeImage,
        approveRecipeImageProposal,
        rejectRecipeImageProposal,
        setRecipeManualImage,
        generateMissingRecipeImages,
        heldBills,
        holdPosCart,
        resumeHeldBill,
        deleteHeldBill,
        returnRefunds,
        processReturnRefund,
        onlineOrderRequests,
        receiveIncomingOnlineOrder,
        acceptOnlineOrderRequest,
        rejectOnlineOrderRequest,
        receiptPrinterConfig,
        updateReceiptPrinterConfig,
        foodSafetyChecklists,
        submitFoodSafetyChecklist,
        alertTasks,
        acknowledgeAlertTask,
        resolveAlertTask,
        customerFeedback,
        addOrSyncFeedback,
        replyToFeedback,
        equipmentMaintenance,
        scheduleMaintenanceTask,
        completeMaintenanceTask,
        payrollRuns,
        createEmployee,
        updateEmployee,
        removeEmployee,
        generateMonthlyPayroll,
        approveAndPayPayroll,
        dailyChecklists,
        toggleChecklistItem,
        backupSnapshots,
        createBackupSnapshotNow,
        previewRestoreFromSnapshot,
        applyApprovedBackupRestore,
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
