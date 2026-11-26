export type Language = 'en' | 'ta';
export type ReceiptLanguage = 'en' | 'ta' | 'bilingual';

export type UserRole =
  | 'SUPER_ADMIN'
  | 'OWNER'
  | 'ADMIN'
  | 'FRANCHISE_OWNER'
  | 'BRANCH_MANAGER'
  | 'ACCOUNTANT'
  | 'INVENTORY_MANAGER'
  | 'PURCHASE_MANAGER'
  | 'MARKETING_MANAGER'
  | 'CASHIER'
  | 'KITCHEN_STAFF'
  | 'HOUSEKEEPING_STAFF'
  | 'MAINTENANCE_STAFF'
  | 'AUDITOR'
  | 'CUSTOMER';

export type ModuleId =
  | 'executive_dashboard'
  | 'pos_billing'
  | 'orders_kitchen'
  | 'shift_cash'
  | 'petty_cash'
  | 'daily_expenses'
  | 'inventory'
  | 'procurement'
  | 'suppliers'
  | 'recipes_production'
  | 'menu_engineering'
  | 'finance_accounting'
  | 'investment_assets'
  | 'bank_reconciliation'
  | 'customers_loyalty'
  | 'marketing_intelligence'
  | 'google_analytics'
  | 'ai_advisor'
  | 'employees_attendance'
  | 'cctv_vision'
  | 'workforce_intelligence'
  | 'energy_management'
  | 'equipment_maintenance'
  | 'housekeeping'
  | 'compliance_licences'
  | 'branch_management'
  | 'franchise_management'
  | 'reports'
  | 'integration_control'
  | 'backup_recovery'
  | 'self_healing'
  | 'system_admin'
  | 'customer_website';

export type UnitOfMeasure = 'kg' | 'g' | 'l' | 'ml' | 'nos' | 'pkt' | 'box';
export type LegacyUnitOfMeasure = UnitOfMeasure | 'pcs';
export type UnitDimension = 'WEIGHT' | 'VOLUME' | 'COUNT';

export type IngredientClassification =
  | 'PRIMARY'
  | 'SECONDARY'
  | 'RAW_MATERIAL'
  | 'SEMI_FINISHED'
  | 'FINISHED_PRODUCT'
  | 'OPTIONAL'
  | 'CONSUMABLE'
  | 'PACKAGING';

export type ProductSizeVariant = 'SMALL' | 'REGULAR' | 'LARGE';

export interface Branch {
  id: string;
  code: string;
  name: string;
  tamilName: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  geofenceRadiusMeters: number;
  pettyCashFloatPaise: number;
  isFranchise: boolean;
  franchiseOwner?: string;
  royaltyPercent: number;
  active: boolean;
}

export interface ProductModifier {
  id: string;
  name: string;
  tamilName: string;
  pricePaise: number;
}

export interface ProductSizeOption {
  variant: ProductSizeVariant;
  label: string;
  pricePaise: number;
}

export interface ModifierBomRule {
  modifierId: string;
  ingredientId: string;
  qty: number;
  unit: UnitOfMeasure;
  semiFinishedRecipeId?: string;
}

export interface Product {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  tamilName: string;
  category: string;
  pricePaise: number;
  taxRatePercent: number;
  taxInclusive: boolean;
  recipeId?: string;
  packagingCostPaise: number;
  imageUrl?: string;
  description: string;
  allergens: string[];
  isVeg: boolean;
  available: boolean;
  department: 'BEVERAGE' | 'KITCHEN' | 'BAKERY';
  modifiers: ProductModifier[];
  sizeOptions?: ProductSizeOption[];
  modifierBomRules?: ModifierBomRule[];
}

export interface Ingredient {
  id: string;
  code?: string;
  name: string;
  tamilName: string;
  unit: LegacyUnitOfMeasure; // Primary storage base unit ('g', 'ml', 'nos', 'pcs', etc.)
  defaultClassification?: IngredientClassification;
  supplierId?: string;
  purchasePricePaise?: number; // Price per purchaseUnit
  purchaseUnit?: UnitOfMeasure;
  storageUnit?: UnitOfMeasure;
  consumptionUnit?: UnitOfMeasure;
  /** How many storageUnits are in 1 purchaseUnit (e.g., 1 kg = 1000 g, 1 pkt = 500 g, 1 box = 100 nos) */
  purchaseToStorageFactor?: number;
  /** How many consumptionUnits are in 1 storageUnit (e.g., 1 when storageUnit === consumptionUnit) */
  storageToConsumptionFactor?: number;
  /** Explicit ingredient-specific density for Weight <-> Volume conversions ONLY */
  weightToVolumeFactorGramsPerMl?: number;
  storageLocation?: string;
  expiryDate?: string;
  minStock?: number;
  reorderLevel: number;
  safetyStock: number;
  category: string;
  perishable: boolean;
  semiFinishedRecipeId?: string;
}

export interface IngredientCostSnapshot {
  id: string;
  ingredientId: string;
  pricePerStorageUnitPaise: number;
  purchasePricePaise: number;
  purchaseUnit: UnitOfMeasure;
  storageUnit: UnitOfMeasure;
  recordedAt: string;
  source: string;
}

export interface PurchaseBatch {
  id: string;
  branchId: string;
  ingredientId: string;
  supplierId: string;
  batchCode: string;
  initialQty: number;
  remainingQty: number;
  unitCostPaise: number; // paise per storage base unit
  receivedAt: string;
  expiryDate?: string;
  sourceType?: 'PURCHASE' | 'PRODUCTION' | 'OPENING';
  productionBatchId?: string;
}

export interface FIFOAllocation {
  id: string;
  batchId: string;
  ingredientId: string;
  qtyUsed: number;
  unitCostPaise: number;
  totalCostPaise: number;
  referenceId: string;
  createdAt: string;
}

export type StockMovementType =
  | 'GRN_IN'
  | 'PRODUCTION_CONSUME'
  | 'PRODUCTION_OUTPUT'
  | 'POS_CONSUME'
  | 'POS_REVERSAL'
  | 'WASTAGE'
  | 'ADJUSTMENT';

export interface StockMovement {
  id: string;
  idempotencyKey: string;
  branchId: string;
  ingredientId: string;
  batchId?: string;
  movementType: StockMovementType;
  qtyDeltaBase: number; // Positive for in/reversal, negative for consume/wastage
  unitCostPaise: number;
  totalCostPaise: number;
  referenceId: string;
  notes?: string;
  actorUid: string;
  createdAt: string;
}

export interface PhysicalStockCount {
  id: string;
  branchId: string;
  ingredientId: string;
  systemQtyBase: number;
  countedQtyBase: number;
  varianceQtyBase: number;
  varianceCostPaise: number;
  countedByUid: string;
  countedAt: string;
}

export interface BomSubstitution {
  ingredientId: string;
  conversionRatio: number; // e.g., 1.1 means 1.1x substitute qty per 1x primary qty
  notes?: string;
}

export interface RecipeIngredientLine {
  ingredientId: string;
  qtyPerBatch: number;
  unit?: LegacyUnitOfMeasure;
  prepLossPercent: number;
  cookLossPercent: number;
  wastagePercent?: number;
  roleInRecipe?: IngredientClassification; // Context-dependent ingredient classification
  lineType?: 'INGREDIENT' | 'SEMI_FINISHED' | 'PACKAGING';
  semiFinishedRecipeId?: string;
  isOptional?: boolean;
  orderTypes?: OrderType[];
  sizeVariant?: ProductSizeVariant;
  substitutes?: BomSubstitution[];
}

export interface RecipeVersionSnapshot {
  version: number;
  updatedAt: string;
  updatedByUid: string;
  notes: string;
  totalRecipeCostPaise: number;
  costPerServingPaise: number;
  sellingPricePaise: number;
  foodCostPercent: number;
  ingredients: RecipeIngredientLine[];
  orderTypePackaging?: Partial<Record<OrderType, RecipeIngredientLine[]>>;
}

export interface Recipe {
  id: string;
  productId: string; // Product ID or Semi-Finished Reference ID
  name?: string;
  targetType?: 'FINISHED_PRODUCT' | 'SEMI_FINISHED';
  semiFinishedIngredientId?: string;
  version: number;
  servingSizeLabel?: string;
  batchSizeQty?: number;
  batchSizeUnit?: UnitOfMeasure;
  expectedYieldQty?: number;
  actualYieldAvgQty?: number;
  yieldPortions: number;
  packagingCostPaise: number;
  energyAllocationPaise: number;
  labourAllocationPaise?: number;
  electricityFuelAllocationPaise?: number;
  targetFoodCostPercent?: number;
  prepInstructions?: string;
  approved: boolean;
  ingredients: RecipeIngredientLine[];
  orderTypePackaging?: Partial<Record<OrderType, RecipeIngredientLine[]>>;
  sizeVariantMultipliers?: Partial<Record<ProductSizeVariant, number>>;
  versionNotes?: string;
  versionHistory?: RecipeVersionSnapshot[];
  updatedAt?: string;
}

export interface ProductionBatch {
  id: string;
  batchNumber: string;
  branchId: string;
  targetType?: 'SEMI_FINISHED' | 'FINISHED_PRODUCT';
  productId?: string;
  semiFinishedRecipeId: string;
  semiFinishedIngredientId: string;
  plannedQtyBase: number;
  actualYieldQtyBase: number;
  wastageQtyBase: number;
  unit: UnitOfMeasure;
  rawMaterialCostPaise: number;
  overheadCostPaise: number;
  actualTotalCostPaise: number;
  unitCostPaise: number; // paise per base unit produced
  wastageCostPaise: number;
  expiryDate: string;
  status: 'COMPLETED' | 'CANCELLED';
  notes?: string;
  createdByUid: string;
  createdByName: string;
  createdAt: string;
}

export interface FinishedGoodsBatch {
  id: string;
  branchId: string;
  productId: string;
  recipeId: string;
  batchNumber: string;
  initialQty: number;
  qtyAvailable: number;
  unitCostPaise: number;
  expiryDate: string;
  productionBatchId?: string;
  producedAt: string;
}

export type WastageCategory =
  | 'PREPARATION'
  | 'PRODUCTION'
  | 'SPOILAGE'
  | 'EXPIRED'
  | 'CUSTOMER_RETURNS'
  | 'EXCESS_SERVING'
  | 'SPILLAGE'
  | 'MISSING_STOCK';

export interface WastageRecord {
  id: string;
  branchId: string;
  ingredientId: string;
  batchId?: string;
  category: WastageCategory;
  qtyBase: number;
  unit: UnitOfMeasure;
  estimatedLossPaise: number;
  reason: string;
  relatedReferenceId?: string;
  recordedByUid: string;
  recordedByName: string;
  createdAt: string;
}

export type BomAiCategory =
  | 'ABNORMAL_CONSUMPTION'
  | 'HIGH_FOOD_COST'
  | 'LOW_MARGIN'
  | 'EXCESS_WASTAGE'
  | 'PRODUCTION_PLAN'
  | 'PURCHASE_PLAN'
  | 'PRICE_INCREASE'
  | 'RECIPE_OPTIMIZATION';

export interface BomAiRecommendation {
  id: string;
  category: BomAiCategory;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  summary: string;
  rationale: string;
  impactPaise: number;
  targetRecipeId?: string;
  targetIngredientId?: string;
  proposedActionLabel: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  approvedByUid?: string;
  resolvedAt?: string;
  createdAt: string;
}

export type OrderType = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' | 'QR_TABLE' | 'ONLINE';
export type PaymentMethod = 'CASH' | 'UPI' | 'CARD' | 'ONLINE' | 'SPLIT' | 'CREDIT';
export type PaymentStatus = 'PAID' | 'PARTIAL' | 'CREDIT' | 'REFUNDED';
export type KdsStatus = 'NEW' | 'PREPARING' | 'READY' | 'SERVED' | 'CANCELLED';

export interface SaleItem {
  productId: string;
  name: string;
  tamilName: string;
  qty: number;
  sizeVariant?: ProductSizeVariant;
  unitPricePaise: number;
  modifierNames: string[];
  modifierIds?: string[];
  modifierTotalPaise: number;
  taxRatePercent: number;
  taxPaise: number;
  lineTotalPaise: number;
  fifoCostPaise: number;
  historicalIngredientCostPaise?: number;
  historicalPackagingCostPaise?: number;
  historicalOverheadPaise?: number;
  historicalGrossProfitPaise?: number;
  department: 'BEVERAGE' | 'KITCHEN' | 'BAKERY';
}

export interface PaymentSplit {
  method: 'CASH' | 'UPI' | 'CARD' | 'ONLINE' | 'LOYALTY';
  amountPaise: number;
  reference?: string;
}

export interface Sale {
  id: string;
  txId: string;
  billNumber: string;
  branchId: string;
  shiftId: string;
  cashierUid: string;
  cashierName: string;
  customerId?: string;
  customerPhone?: string;
  tableNumber?: string;
  orderType: OrderType;
  items: SaleItem[];
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  cogsPaise: number;
  paymentMethod: PaymentMethod;
  paymentSplits: PaymentSplit[];
  paymentStatus: PaymentStatus;
  kdsStatus: KdsStatus;
  createdAt: string;
  offlinePendingSync?: boolean;
  bomConsumptionTxId?: string;
  refundedAt?: string;
  cancellationReason?: string;
  preparationStateAtCancel?: KdsStatus;
  stockReversalApplied?: 'STOCK_RESTORED' | 'WASTAGE_LOGGED';
  historicalProfitSnapshot?: {
    netSalesPaise: number;
    ingredientAndSemiFinishedCostPaise: number;
    packagingCostPaise: number;
    overheadCostPaise: number;
    grossProfitPaise: number;
    foodCostPercent: number;
    capturedAt: string;
  };
}

export interface DenominationCount {
  500: number;
  200: number;
  100: number;
  50: number;
  20: number;
  10: number;
  coinsPaise: number;
}

export interface Shift {
  id: string;
  branchId: string;
  cashierUid: string;
  cashierName: string;
  deviceId: string;
  status: 'OPEN' | 'CLOSED' | 'REOPENED';
  openingCashPaise: number;
  openingPettyCashPaise: number;
  countedSalesCashPaise?: number;
  countedPettyCashPaise?: number;
  denominations?: DenominationCount;
  // Server/Engine calculated fields — stripped before rendering to Cashier
  expectedSalesCashPaise?: number;
  expectedPettyCashPaise?: number;
  cashVariancePaise?: number;
  pettyCashVariancePaise?: number;
  replenishmentPaise?: number;
  pendingReplenishmentPaise?: number;
  provisionalOffline?: boolean;
  openedAt: string;
  closedAt?: string;
}

export interface PettyCashExpense {
  id: string;
  branchId: string;
  shiftId: string;
  voucherNumber: string;
  category: string;
  payee: string;
  description: string;
  amountPaise: number;
  createdByUid: string;
  createdByName: string;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  postedToDailyExpense: boolean;
  createdAt: string;
}

export interface DailyExpense {
  id: string;
  branchId: string;
  category:
    | 'SALARIES'
    | 'RENT'
    | 'ELECTRICITY'
    | 'WATER'
    | 'GAS'
    | 'MARKETING'
    | 'DELIVERY_COMMISSION'
    | 'GATEWAY_CHARGES'
    | 'REPAIRS'
    | 'HOUSEKEEPING'
    | 'LICENCES'
    | 'ADMIN'
    | 'PETTY_CASH_TRANSFER';
  description: string;
  payee: string;
  amountPaise: number;
  sourceRef?: string;
  approvedBy: string;
  createdAt: string;
}

export interface Account {
  code: string;
  name: string;
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'COGS' | 'EXPENSE';
}

export interface JournalLine {
  accountCode: string;
  accountName: string;
  debitPaise: number;
  creditPaise: number;
}

export interface JournalEntry {
  id: string;
  branchId: string;
  date: string;
  referenceId: string;
  narration: string;
  lines: JournalLine[];
  totalDebitPaise: number;
  totalCreditPaise: number;
  postedBy: string;
  createdAt: string;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  gstin: string;
  creditDays: number;
  qualityRating: number;
  onTimePercent: number;
  outstandingPaise: number;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  branchId: string;
  supplierId: string;
  status: 'DRAFT' | 'APPROVED' | 'RECEIVED' | 'CANCELLED';
  totalPaise: number;
  items: { ingredientId: string; qty: number; unitCostPaise: number }[];
  createdAt: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  tier: 'BRONZE' | 'SILVER' | 'GOLD';
  loyaltyPoints: number;
  totalSpentPaise: number;
  visits: number;
  lastVisitAt: string;
  whatsappConsent: boolean;
  optedOut: boolean;
  lastInboundAt?: string;
}

export interface FixedAsset {
  id: string;
  branchId: string;
  qrLabel: string;
  name: string;
  category: string;
  purchaseDate: string;
  purchaseCostPaise: number;
  usefulLifeYears: number;
  depreciationMethod: 'SLM' | 'WDV';
  accumulatedDepreciationPaise: number;
  warrantyUntil: string;
  status: 'OPERATIONAL' | 'ATTENTION' | 'MAINTENANCE';
}

export interface InvestmentRecord {
  id: string;
  investorName: string;
  type: 'OWNER_CAPITAL' | 'PARTNER_CAPITAL' | 'BUSINESS_LOAN' | 'RENTAL_DEPOSIT';
  ownershipPercent: number;
  principalPaise: number;
  recoveredPaise: number;
  interestRatePercent: number;
  branchId: string;
  createdAt: string;
}

export interface BankAccount {
  id: string;
  branchId: string;
  bankName: string;
  accountMasked: string;
  balancePaise: number;
}

export interface BankTransaction {
  id: string;
  bankAccountId: string;
  date: string;
  utr: string;
  description: string;
  amountPaise: number;
  direction: 'CREDIT' | 'DEBIT';
  matchedLedgerRef?: string;
  status: 'MATCHED' | 'UNMATCHED' | 'DISPUTED';
}

export interface Employee {
  id: string;
  name: string;
  role: UserRole;
  branchId: string;
  pin: string;
  deviceId: string;
  checkedIn: boolean;
  lastCheckInAt?: string;
  gpsVerified?: boolean;
  fostacExpiry?: string;
  monthlySalaryPaise: number;
}

export interface EnergyDevice {
  id: string;
  branchId: string;
  name: string;
  equipmentType: string;
  isProtectedFromCutoff: boolean;
  watts: number;
  dailyKwh: number;
  baselineKwh: number;
  voltage: number;
  powerFactor: number;
  status: 'NOMINAL' | 'ANOMALY' | 'OFFLINE';
  hardwareConnected: boolean;
}

export interface HousekeepingTask {
  id: string;
  branchId: string;
  zone: string;
  title: string;
  priority: 'IMMEDIATE' | 'HIGH' | 'NORMAL';
  slaMinutes: number;
  assignedTo: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE';
  createdAt: string;
}

export interface ComplianceLicence {
  id: string;
  branchId: string;
  name: string;
  licenceNumber: string;
  authority: string;
  expiryDate: string;
  renewalFeePaise: number;
  applicable: boolean;
  status: 'ACTIVE' | 'EXPIRING_SOON' | 'EXPIRED';
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  branchId: string;
  action: string;
  details: string;
  createdAt: string;
}

export interface HealthIncident {
  id: string;
  component: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  autoActionTaken: string;
  requiresAdminApproval: boolean;
  resolved: boolean;
  createdAt: string;
}

// =====================================================================
// WHATSAPP BUSINESS POS INTEGRATION TYPES
// =====================================================================

export type WhatsAppOutboxStatus =
  | 'DISABLED'
  | 'PENDING'
  | 'QUEUED'
  | 'SENDING'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'FAILED'
  | 'UNKNOWN'
  | 'CANCELLED';

export type WhatsAppAutomationKey =
  | 'customerReceiptSending'
  | 'paymentConfirmation'
  | 'refundConfirmation'
  | 'orderReadyNotification'
  | 'pendingOrderNotification'
  | 'loyaltyPointsUpdates'
  | 'birthdayWishes'
  | 'customerFeedbackRequests'
  | 'dailySalesReportAdmin'
  | 'shiftClosingReportAdmin'
  | 'cashVarianceNotification'
  | 'pettyCashExpenseReport'
  | 'lowStockAlerts'
  | 'equipmentFailureAlerts'
  | 'licenceRenewalAlerts'
  | 'bankReconciliationExceptions'
  | 'dailyBusinessSummary';

export interface WhatsAppAutomationPolicy {
  key: WhatsAppAutomationKey;
  label: string;
  tamilLabel: string;
  category: 'TRANSACTIONAL' | 'MARKETING';
  enabled: boolean; // ALL OFF BY DEFAULT
  recipientType: 'CUSTOMER' | 'ADMIN' | 'MANAGER';
  recipients: string[];
  templateName: string;
  schedule: 'EVENT_TRIGGERED' | 'SHIFT_CLOSE' | 'DAILY_22_00' | 'DAILY_09_00';
  language: ReceiptLanguage;
  requiresApproval: boolean;
}

export interface WhatsAppTemplate {
  name: string;
  category: 'UTILITY' | 'MARKETING';
  languages: ('en' | 'ta')[];
  status: 'APPROVED' | 'PENDING_REVIEW';
  sampleBody: string;
}

export interface WhatsAppConfig {
  enabled: boolean; // Disabled by default
  mockMode: boolean;
  backendUrl: string;
  mcpEndpoint: string;
  githubRepo: string;
  backendBranch: string;
  phoneNumberId: string;
  wabaId: string;
  metaBusinessId: string;
  displayNumber: string;
  apiVersion: string;
  auth0Issuer: string;
  oauthResource: string;
  readScope: string;
  sendScope: string;
  selectedReceiptTemplate: string;
  defaultReceiptFormat: 'TEXT' | 'PDF' | 'LINK' | 'TEMPLATE';
  defaultLanguage: ReceiptLanguage;
  estimatedUtilityCostPaise: number;
  estimatedMarketingCostPaise: number;
  automations: Record<WhatsAppAutomationKey, WhatsAppAutomationPolicy>;
}

export interface WhatsAppOutboxItem {
  id: string;
  idempotencyKey: string;
  branchId: string;
  billId?: string;
  billNumber?: string;
  recipientPhone: string;
  purpose: string;
  category: 'TRANSACTIONAL' | 'MARKETING';
  format: 'TEXT' | 'PDF' | 'LINK' | 'TEMPLATE';
  language: ReceiptLanguage;
  templateName?: string;
  messageBody: string;
  status: WhatsAppOutboxStatus;
  consentVerified: boolean;
  within24hWindow: boolean;
  providerMessageId?: string;
  errorMessage?: string;
  retryCount: number;
  createdByUid: string;
  createdByRole: UserRole;
  createdAt: string;
  updatedAt: string;
}

// =====================================================================
// MULTI-TURN GEMINI × WHATSAPP CHATBOT TYPES
// =====================================================================

export type GeminiChatModel = 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';

export type GeminiChatRolePreset =
  | 'WHATSAPP_CONCIERGE'
  | 'WHATSAPP_FAST_ORDERS'
  | 'OPERATIONS_ANALYST'
  | 'CUSTOM';

export interface GeminiChatTurn {
  id: string;
  role: 'user' | 'model';
  text: string;
  model?: GeminiChatModel;
  timestamp: string;
  dispatchedPhone?: string;
  dispatchedStatus?: WhatsAppOutboxStatus;
}

