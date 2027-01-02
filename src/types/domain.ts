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
  | 'production'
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
  | 'system_admin';

export type UnitOfMeasure = 'kg' | 'g' | 'l' | 'ml' | 'nos' | 'pkt' | 'box' | 'tray' | 'portion';
export type LegacyUnitOfMeasure = UnitOfMeasure | 'pcs' | 'piece';
export type UnitDimension = 'WEIGHT' | 'VOLUME' | 'COUNT';

export type IngredientClassification =
  | 'PRIMARY'
  | 'SECONDARY'
  | 'RAW_MATERIAL'
  | 'SEMI_FINISHED'
  | 'FINISHED_PRODUCT'
  | 'PURCHASED_FINISHED'
  | 'PRODUCED_FINISHED'
  | 'OPTIONAL'
  | 'CONSUMABLE'
  | 'PACKAGING'
  | 'CLEANING_HOUSEKEEPING';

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
  inventoryTracking?: 'FIFO'|'BILLING_ONLY';
  id: string;
  productType?: 'RECIPE' | 'RESALE';
  resaleIngredientId?: string;
  resaleSupplierId?: string;
  resaleStorageQtyPerSale?: number;
  sharedPackingPolicy?: {recipeVersion:number;materials:{ingredientId:string;qtyPerPack:number}[]};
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

export type IngredientCostStatus =
  | 'VERIFIED_GRN'
  | 'ESTIMATED_FROM_SOP'
  | 'COSTED'
  | 'UNCOSTED'
  | 'ESTIMATED_SOP';

export interface Ingredient {
  id: string;
  code?: string;
  name: string;
  tamilName: string;
  aliases?: string[];
  compositionOrGrade?: string;
  unit: LegacyUnitOfMeasure; // Primary storage base unit ('g', 'ml', 'nos', 'portion', etc.)
  defaultClassification?: IngredientClassification;
  supplierId?: string;
  purchasePricePaise?: number; // Price per purchaseUnit
  pricePerStorageUnitPaise?: number; // High-precision fractional paise per storage unit
  costStatus?: IngredientCostStatus;
  estimatedSopCostPaise?: number;
  purchaseUnit?: UnitOfMeasure;
  storageUnit?: UnitOfMeasure;
  consumptionUnit?: UnitOfMeasure;
  /** How many storageUnits are in 1 purchaseUnit (e.g., 1 kg = 1000 g, 1 pkt = 500 g, 1 box = 100 nos) */
  purchaseToStorageFactor?: number;
  /** How many consumptionUnits are in 1 storageUnit (e.g., 1 when storageUnit === consumptionUnit, or 2 portions per piece) */
  storageToConsumptionFactor?: number;
  /** Explicit ingredient-specific density for Weight <-> Volume conversions ONLY */
  weightToVolumeFactorGramsPerMl?: number;
  storageLocation?: string;
  expiryDate?: string;
  minStock?: number;
  reorderLevel: number;
  safetyStock: number;
  leadTimeDays?: number;
  shelfLifeDays?: number;
  category: string;
  perishable: boolean;
  semiFinishedRecipeId?: string;
  sopSourceIngredientId?: string;
  sourceRecipeId?: string;
  sourceRecipeVersion?: number;
  active?: boolean;
  deactivatedAt?: string;
  locallyModified?: boolean;
  syncedFromSopKey?: string;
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

export type PurchaseBatchStatus = 'ACTIVE' | 'QUARANTINED' | 'REJECTED' | 'EXPIRED';
export type BatchStatus = PurchaseBatchStatus;

export interface PurchaseBatch {
  expiresAt?: string;
  id: string;
  branchId: string;
  ingredientId: string;
  supplierId: string;
  batchCode: string;
  initialQty: number;
  remainingQty: number;
  unitCostPaise: number; // paise per storage base unit (preserves fractional decimals)
  unitCostMicroPaise?: number;
  originalInvoiceTotalPaise?: number;
  remainingInvoiceValuePaise?: number;
  receivedAt: string;
  expiryDate?: string;
  status?: PurchaseBatchStatus;
  sourceType?: 'PURCHASE' | 'PRODUCTION' | 'OPENING';
  productionBatchId?: string;
  idempotencyKey?: string;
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
  | 'PACKING_CONSUME'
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

export interface RemoteSopIngredient {
  nameEn: string;
  nameTa: string;
  qty: number;
  unit: string;
  ratePerUnit: number;
}

export interface RemoteSopRecipe {
  id: string;
  sku?: string;
  category?: string;
  titleEn: string;
  titleTa?: string;
  imageUrl?: string;
  createdAt?: string;
  sellingPrice?: number;
  yieldValue?: number;
  yieldUnit?: string;
  wastagePercent?: number;
  packagingCost?: number;
  targetFoodCostPercent?: number;
  ingredients?: RemoteSopIngredient[];
  prepStepsEn?: string[] | string;
  prepStepsTa?: string[] | string;
  cookingStepsEn?: string[] | string;
  cookingStepsTa?: string[] | string;
  ccpNotesEn?: string[] | string;
  ccpNotesTa?: string[] | string;
  missingRequiredFields?: string[];
  contentHash?: string;
  locallyModified?: boolean;
}

export interface RecipeSopDetails {
  sourceId?: string;
  sku?: string;
  titleTa?: string;
  category?: string;
  imageUrl?: string;
  sellingPrice?: number;
  wastagePercent?: number;
  prepStepsEn?: string[];
  prepStepsTa?: string[];
  cookingStepsEn?: string[];
  cookingStepsTa?: string[];
  ccpNotesEn?: string[];
  ccpNotesTa?: string[];
  missingFields?: string[];
  createdAt?: string;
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
  locallyModified?: boolean;
  syncedFromSopKey?: string;
  sopDetails?: RecipeSopDetails;
}

export interface ProductionBatch {
  expiresAt?: string;
  id: string;
  recipeVersion?: number;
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
  qtyProduced?: number;
  qtyAvailable: number;
  unitCostPaise: number;
  expiryDate: string;
  status?: PurchaseBatchStatus;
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

export type OrderType = 'DINE_IN' | 'TAKEAWAY' | 'DINE_IN_TAKEAWAY' | 'DELIVERY' | 'QR_TABLE' | 'ONLINE';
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
  costed?: boolean;
  historicalIngredientCostPaise?: number;
  historicalPackagingCostPaise?: number;
  historicalOverheadPaise?: number;
  historicalGrossProfitPaise?: number;
  department: 'BEVERAGE' | 'KITCHEN' | 'BAKERY';
  orderType?: 'DINE_IN' | 'TAKEAWAY';
}

export interface PaymentSplit {
  method: 'CASH' | 'UPI' | 'CARD' | 'ONLINE' | 'LOYALTY';
  amountPaise: number;
  reference?: string;
}

export interface Sale {
  pointsUsed?: number;
  pointsAwarded?: number;
  id: string;
  txId: string;
  billNumber: string;
  branchId: string;
  shiftId: string;
  cashierUid: string;
  cashierName: string;
  customerId?: string;
  customerPhone?: string;
  receiptConsent?: { purpose: 'POS_RECEIPT'; capturedAt: string; capturedByUid: string };
  tableNumber?: string;
  orderType: OrderType;
  items: SaleItem[];
  subtotalPaise: number;
  discountPaise: number;
  adjustmentApprovalId?: string;
  adjustmentApprovedByUid?: string;
  adjustmentReason?: string;
  gstTreatment?: { mode: 'DORMANT_UNREGISTERED'; policyRevision: string };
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
  sharedRefundSummary?: {quantities:number[];netPaise:number;taxPaise:number;cogsPaise:number;tenders:Partial<Record<'CASH'|'UPI'|'CARD',number>>;count:number};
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
  /** Signed cash capital explicitly linked to this shift; not sales or original opening drawer. */
  drawerCapitalPaise?: number;
  drawerExpensePaise?: number;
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
  closingRemarks?: string;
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
  active?: boolean;
  category?: string;
  contactPerson?: string;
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
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'ORDERED' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CANCELLED';
  createdByUid?: string;
  approvedByUid?: string;
  cancellationReason?: string;
  updatedAt?: string;
  totalPaise: number;
  items: { ingredientId: string; qty: number; unitCostPaise: number; unit?: UnitOfMeasure; receivedQty?: number }[];
  createdAt: string;
}

export type CustomerTier = 'BRONZE' | 'SILVER' | 'GOLD' | 'VIP';

export interface LoyaltyLedgerActivity {
  id: string;
  date: string;
  type: 'EARN_VISIT' | 'EARN_SPEND' | 'REDEEM' | 'MANUAL_ADJUST';
  points: number;
  balanceAfter: number;
  note: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  tier: CustomerTier;
  loyaltyPoints: number;
  totalSpentPaise: number;
  visits: number;
  lastVisitAt: string;
  whatsappConsent: boolean;
  optedOut: boolean;
  lastInboundAt?: string;
  loyaltyHistory?: LoyaltyLedgerActivity[];
}

export interface GreetingHeaderConfig {
  enabled: boolean;
  language: 'ta' | 'tanglish' | 'en';
  template: string;
}

export interface PromotionalFooterConfig {
  enabled: boolean;
  title: string;
  promoCode: string;
  discountPercent: number;
  expiryDate: string;
  termsAndConditions: string;
}

export interface LoyaltyPointsRuleConfig {
  enabled: boolean;
  pointsPerVisit: number;
  pointsPerRupeeSpent: number;
  rewardThresholdPoints: number;
  rewardDescription: string;
  silverMinPoints: number;
  goldMinPoints: number;
  vipMinPoints: number;
  redemptionRatePaisePerPoint: number;
  injectInWhatsAppReceipt: boolean;
  injectInRecipeMessages: boolean;
}

export interface BrandLoyaltyConfig {
  greetingHeader: GreetingHeaderConfig;
  promotionalFooter: PromotionalFooterConfig;
  loyaltyRule: LoyaltyPointsRuleConfig;
  updatedAt?: string;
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
  sequenceNumber?: number;
  checksum?: string;
  prevChecksum?: string;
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
  recommendedModule?: ModuleId;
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
  gatewayProjectId: 'paanagam-intelligence';
  gatewayBaseUrl: string;
  routingChannel: 'PAANAGAM_INTELLIGENCE_META_CLOUD';
  displayNumber: string;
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

// =====================================================================
// PAANAGAM CENTRAL INTELLIGENCE HUB CONNECTION CONTRACTS
// =====================================================================

export type KnownEcosystemProjectId =
  | 'paanagam-pos'
  | 'paanagam-intelligence';

export type EcosystemProjectId = KnownEcosystemProjectId;

export type IntelligenceHubStatus =
  | 'DISCONNECTED'
  | 'PENDING_VERIFICATION'
  | 'CONNECTED'
  | 'ERROR';

export type IntelligenceSyncDataset =
  | 'MENU_CATALOG'
  | 'ONLINE_ORDERS'
  | 'SOP_RECIPES'
  | 'RECIPE_IMAGES'
  | 'WHATSAPP_RECEIPTS'
  | 'POS_DAILY_SALES_SUMMARIES'
  | 'POS_MENU_ITEM_SALES_MIX'
  | 'POS_CASH_UPI_RECONCILIATION'
  | 'POS_FIFO_PURCHASE_LOTS'
  | 'POS_STOCK_MOVEMENTS_WASTAGE'
  | 'POS_OPERATING_LABOUR_LPG_EXPENSES'
  | 'POS_PUBLIC_MENU_STOCK'
  | 'SOP_APPROVED_RECIPES'
  | 'WEBSITE_ORDERS'
  | 'WHATSAPP_OUTBOX'
  | 'POS_SALES_ANALYSIS'
  | 'POS_PRODUCT_ANALYSIS'
  | 'POS_FINANCIAL_ANALYSIS'
  | 'POS_INVENTORY_ANALYSIS'
  | 'POS_CUSTOMER_ANALYSIS'
  | 'POS_OPERATIONAL_ANALYSIS'
  | 'POS_FULL_ANALYSIS';

export type AnalysisSyncEventType =
  | 'pos.sale.completed'
  | 'pos.sale.updated'
  | 'pos.sale.refunded'
  | 'pos.expense.updated'
  | 'pos.purchase.updated'
  | 'pos.inventory.updated'
  | 'pos.wastage.updated'
  | 'pos.payment.reconciled'
  | 'pos.shift.closed'
  | 'pos.customer.updated'
  | 'pos.analysis.updated';

export interface AnalysisSyncEvent {
  eventId: string;
  eventType: AnalysisSyncEventType;
  sourceApplication: 'paanagam-pos';
  destinationApplication: 'paanagam-intelligence';
  firebaseProjectId: 'cryptic-form-279508';
  firestoreDatabaseId: 'ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3';
  outletId: string;
  datasetName: string;
  recordId: string;
  recordVersion: number;
  changedAt: string;
  operationType: 'CREATE' | 'UPDATE' | 'DELETE' | 'REFUND' | 'RECONCILE';
  affectedDateRange: { startDate: string; endDate: string };
  schemaVersion: '2.0';
  idempotencyKey: string;
  payload: Record<string, unknown>;
  lastError?: string;
  retryAttempts?: number;
  lastAttemptAt?: string;
}

export interface RealtimeAnalysisSyncState {
  status: IntelligenceHubStatus;
  lastBusinessUpdateAt: string | null;
  lastSuccessfulTransferAt: string | null;
  latestAcknowledgedEventId: string | null;
  latestAcknowledgedEventType: AnalysisSyncEventType | null;
  failedEventsCount: number;
  isRetrying: boolean;
  pendingQueueLength: number;
  autoSyncEnabled: boolean;
  lastError?: string;
  pendingEvents?: AnalysisSyncEvent[];
}

export interface IntelligenceConnectionRecord {
  id: 'default';
  hubProjectId: 'paanagam-intelligence';
  hubAiStudioAppId: string;
  hubName: string;
  endpointUrl: string;
  knownEndpoints: string[];
  posOriginUri: string;
  posAppId: string;
  posInstanceId: string;
  firebaseProjectId: string;
  firestoreDatabaseId: string;
  connectionCodeUsed?: string;
  connectionMethod: 'CODE' | 'QR' | 'MANUAL_URL' | 'CONFIG_JSON';
  status: IntelligenceHubStatus;
  autoReconnect: boolean;
  lastVerifiedAt?: string;
  lastSyncedAt?: string;
  lastError?: string;
  tokenTail?: string;
  protocolVersion: '2.0-central';
  updatedAt: string;
  updatedByUid: string;
}

export interface IntelligenceSyncQueueItem {
  id: string;
  idempotencyKey: string;
  actionType:
    | 'MENU_CATALOG_PUSH'
    | 'ORDER_STATUS_PUSH'
    | 'ORDER_PULL'
    | 'SOP_PULL'
    | 'SOP_IMAGE_PROPOSAL_PUSH'
    | 'WHATSAPP_RECEIPT_DISPATCH';
  dataset: IntelligenceSyncDataset;
  status: 'QUEUED' | 'SYNCED' | 'FAILED';
  attempts: number;
  maxAttempts: number;
  nextRetryAt?: string;
  requiresManualAction: boolean;
  lastError?: string;
  payloadSummary: string;
  payload?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface IntelligenceSyncLogEntry {
  id: string;
  action: string;
  dataset?: IntelligenceSyncDataset;
  outcome: 'SUCCESS' | 'FAILED' | 'QUEUED' | 'BLOCKED';
  details: string;
  createdByUid: string;
  createdAt: string;
}

export interface OwnFirebaseConfigRecord {
  projectId: string;
  apiKey: string;
  authDomain: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId?: string;
  firestoreDatabaseId: string;
  authorizedBackendUrl: string;
  isDefaultManaged: boolean;
  updatedAt: string;
  updatedByUid: string;
}

export interface OwnFirebaseConnectionStatus {
  connected: boolean;
  verified: boolean;
  projectId: string;
  firestoreDatabaseId: string;
  authorizedBackendUrl: string;
  lastVerifiedAt?: string;
  diagnosticSummary: string;
  isDefaultManaged: boolean;
  checks: {
    name: string;
    ok: boolean;
    detail: string;
  }[];
}

// =====================================================================
// SOP APPROVAL WORKFLOW, RECIPE IMAGES, ALLERGENS & FOOD SAFETY
// =====================================================================

export interface SopVersionProposal {
  id: string;
  sourceProjectId: 'paanagam-intelligence';
  sourceRecipeId: string;
  sourceSopId: string;
  sourceVersion: number;
  localRecipeId: string;
  localSku: string;
  contentHash: string;
  lastSyncedAt: string;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  diffSummary: string[];
  localEditsDetected: boolean;
  affectsProductionPrice: boolean;
  affectsStockLevels: boolean;
  proposedSop: RemoteSopRecipe;
  reviewedByUid?: string;
  reviewedAt?: string;
}

export interface StaffSopAcknowledgement {
  id: string;
  employeeId: string;
  employeeName: string;
  recipeId: string;
  recipeName: string;
  sopVersion: number;
  quizScorePercent: number;
  passed: boolean;
  acknowledgedAt: string;
}

export type RecipeImageTier = 1 | 2 | 3 | 4 | 5;

export interface RecipeImageAsset {
  id: string;
  recipeId: string;
  productId?: string;
  sku: string;
  recipeName: string;
  category: string;
  tier: RecipeImageTier;
  url: string;
  format: 'webp' | 'jpeg' | 'png' | 'svg';
  contentHash: string;
  promptHash?: string;
  sourceProjectId: EcosystemProjectId;
  status: 'APPROVED' | 'PENDING_APPROVAL' | 'FAILED' | 'MISSING';
  errorMessage?: string;
  updatedAt: string;
}

export interface RecipeImageProposal {
  id: string;
  recipeId: string;
  sku: string;
  recipeName: string;
  sourceProjectId: EcosystemProjectId;
  proposedUrl: string;
  contentHash: string;
  caption: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
  reviewedByUid?: string;
  reviewedAt?: string;
}

export interface FoodSafetyChecklistItem {
  id: string;
  label: string;
  category: 'CCP_TEMP' | 'HYGIENE' | 'ALLERGEN' | 'STORAGE';
  checked: boolean;
  readingValue?: string;
  notes?: string;
}

export interface FoodSafetyChecklist {
  id: string;
  branchId: string;
  date: string;
  shiftId: string;
  items: FoodSafetyChecklistItem[];
  completedBy: string;
  approvedBy?: string;
  completedAt: string;
}

// =====================================================================
// POS EXTENSIONS, ONLINE ORDERS, PRINTER, WORKFORCE, MAINTENANCE, BACKUP
// =====================================================================

export interface HeldBillCartLine {
  productId: string;
  qty: number;
  sizeVariant?: ProductSizeVariant;
  modifierIds: string[];
  substitutionOverrides?: Record<string, string>;
  orderType?: 'DINE_IN' | 'TAKEAWAY';
  unitPricePaise?: number; // Price shown to the guest when the order was held.
}

export interface HeldBill {
  id: string;
  branchId?: string; // Legacy carts without branch provenance remain quarantined.
  label: string;
  orderType: OrderType;
  tableNumber: string;
  customerPhone?: string;
  discountPercent: number;
  lines: HeldBillCartLine[];
  createdByUid: string;
  createdAt: string;
}

export interface ReturnRefundRecord {
  id: string;
  saleId: string;
  billNumber: string;
  branchId: string;
  reason: string;
  refundMethod: 'CASH' | 'UPI' | 'CARD' | 'ONLINE';
  amountPaise: number;
  stockAction: 'STOCK_RESTORED' | 'WASTAGE_LOGGED';
  journalEntryId?: string;
  processedByUid: string;
  processedByName: string;
  createdAt: string;
}

export interface OnlineOrderRequest {
  id: string;
  externalOrderId: string;
  websiteOrderId?: string;
  sourceProjectId: 'paanagam-intelligence' | 'pos-storefront';
  channel: 'WEBSITE' | 'WHATSAPP' | 'STOREFRONT';
  branchId: string;
  customerName: string;
  customerPhone: string;
  orderType: OrderType;
  tableNumber?: string;
  items: {
    productId: string;
    sku: string;
    name: string;
    qty: number;
    pricePaise: number;
  }[];
  totalPaise: number;
  notes?: string;
  status: 'PENDING_REVIEW' | 'ACCEPTED' | 'REJECTED';
  rejectionReason?: string;
  linkedSaleId?: string;
  createdAt: string;
}

export interface ReceiptPrinterConfig {
  printerName: string;
  paperWidthMm: 80 | 58;
  connectionType: 'BROWSER_PRINT' | 'USB_ESC_POS' | 'NETWORK_IP';
  networkIp: string;
  headerEnglish: string;
  headerTamil: string;
  gstin: string;
  footerNote: string;
  autoPrintOnSale: boolean;
  kickCashDrawer: boolean;
  gatewayConnected: boolean;
}

export interface AlertTaskItem {
  id: string;
  category: 'INVENTORY' | 'LICENCE' | 'ENERGY' | 'SOP_APPROVAL' | 'ONLINE_ORDER' | 'DEAD_LETTER' | 'MAINTENANCE';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  detail: string;
  targetModule: ModuleId;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  createdAt: string;
}

export interface CustomerFeedbackItem {
  id: string;
  sourceProjectId: EcosystemProjectId;
  channel: 'WHATSAPP' | 'GOOGLE' | 'WEBSITE' | 'IN_STORE';
  customerName: string;
  customerPhone?: string;
  rating: number;
  sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
  comment: string;
  billNumber?: string;
  status: 'NEW' | 'RESPONDED' | 'ESCALATED';
  replyText?: string;
  createdAt: string;
}

export interface EquipmentMaintenanceRecord {
  id: string;
  branchId: string;
  assetId: string;
  equipmentName: string;
  taskType: 'CALIBRATION' | 'DESCALING' | 'FILTER_CLEAN' | 'COLD_CHAIN_CHECK' | 'SAFETY_INSPECTION';
  frequencyDays: number;
  lastCompletedAt: string;
  nextDueAt: string;
  status: 'SCHEDULED' | 'DUE_SOON' | 'OVERDUE' | 'COMPLETED';
  technician: string;
  notes?: string;
  isProtectedEquipment: boolean;
}

export interface PayrollRun {
  id: string;
  branchId: string;
  monthLabel: string;
  employeeId: string;
  employeeName: string;
  role: UserRole;
  baseSalaryPaise: number;
  daysWorked: number;
  totalDays: number;
  grossPayPaise: number;
  pfDeductionPaise: number;
  esiDeductionPaise: number;
  advanceDeductionPaise: number;
  netPayPaise: number;
  status: 'DRAFT' | 'APPROVED' | 'PAID';
  journalEntryId?: string;
  createdAt: string;
}

export interface DailyOperationalChecklist {
  id: string;
  branchId: string;
  date: string;
  checklistType: 'OPENING' | 'CLOSING' | 'CLEANING';
  items: { id: string; label: string; done: boolean; doneBy?: string }[];
  completedAt?: string;
}

export interface WorkspaceBackupSnapshot {
  backupId: string;
  version: string;
  createdAt: string;
  createdByUid: string;
  label: string;
  encrypted: boolean;
  checksum: string;
  recordCounts: {
    branches: number;
    products: number;
    ingredients: number;
    recipes: number;
    batches: number;
    sales: number;
    journalEntries: number;
    customers: number;
    employees: number;
    ecosystemProjects: number;
  };
  payloadJson: string;
}

// =====================================================================
// CANONICAL INGREDIENT MAPPING EXCEPTIONS & SAFE MIGRATION AUDIT
// =====================================================================

export type IngredientExceptionReason =
  | 'INVALID_UNIT'
  | 'INCOMPATIBLE_UNIT_DIMENSION'
  | 'AMBIGUOUS_DUPLICATE'
  | 'GRADE_OR_COMPOSITION_CONFLICT'
  | 'DIFFERENT_GRADE_MISMATCH'
  | 'COMBINED_INGREDIENT'
  | 'COMBINED_INGREDIENT_DESCRIPTION'
  | 'MISSING_FIELDS'
  | 'MISSING_PURCHASE_COST'
  | 'UNMAPPED_RECIPE_INGREDIENT';

export interface IngredientMappingException {
  id: string;
  sourceRecipeId: string;
  sourceRecipeTitle: string;
  sourceIngredientNameEn: string;
  sourceIngredientNameTa?: string;
  sopSourceIngredientId?: string;
  sourceQty?: number;
  sourceUnit?: string;
  rawQty?: number;
  rawUnit?: string;
  rawRatePerUnit?: number;
  reason: IngredientExceptionReason;
  detail: string;
  candidateIngredientIds: string[];
  suggestedClassification?: IngredientClassification;
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED' | 'IGNORED';
  resolutionAction?: 'MAP_EXISTING' | 'CREATE_SEPARATE' | 'KEEP_AS_PREMIX' | 'DISMISS';
  resolvedIngredientId?: string;
  resolvedByUid?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface IngredientDuplicateCandidate {
  candidateId: string;
  ingredientIds: string[];
  names: string[];
  reason: 'EXACT_DUPLICATE' | 'ALIAS_MATCH' | 'GRADE_CONFLICT' | 'INCOMPATIBLE_UNITS';
  canAutoMerge: boolean;
  recommendation: string;
}

export interface IngredientMigrationReport {
  generatedAt: string;
  dryRun: boolean;
  backupId?: string;
  beforeCounts: {
    ingredients: number;
    activeIngredients: number;
    batches: number;
    expiredBatches: number;
    uncostedIngredients: number;
    recipes: number;
    mappingExceptions: number;
    totalStockValuePaise: number;
  };
  afterCounts: {
    ingredients: number;
    activeIngredients: number;
    batches: number;
    expiredBatches: number;
    uncostedIngredients: number;
    recipes: number;
    mappingExceptions: number;
    totalStockValuePaise: number;
  };
  duplicateCandidates: IngredientDuplicateCandidate[];
  uncostedIngredients: string[];
  estimatedCostIngredients: string[];
  invalidUnitIngredients: { ingredientId: string; name: string; issues: string[] }[];
  expiredBatches: { batchId: string; batchCode: string; ingredientId: string; expiryDate: string; remainingQty: number }[];
  missingOrBrokenBomIngredients: { recipeId: string; recipeName: string; ingredientId: string; issue: string }[];
  combinedDescriptions: { ingredientId: string; name: string; suggestion: 'KEEP_AS_PREMIX' | 'SPLIT_CANDIDATE' }[];
  stockValuationPreserved: boolean;
}



