import {
  Ingredient,
  IngredientClassification,
  IngredientMappingException,
  Product,
  ProductSizeOption,
  PurchaseBatch,
  Recipe,
  RecipeIngredientLine,
  RecipeSopDetails,
  RemoteSopRecipe,
  UnitOfMeasure,
} from '../types/domain';
import {
  areUnitsCompatible,
  convertUnitQty,
  normalizeUnit,
} from '../engines/unitConversionEngine';
import {
  classifyIngredientFromSource,
  detectCombinedIngredientDescription,
  matchRemoteIngredientCanonically,
  normalizeIngredientName,
} from './ingredientNormalizationService';

export const MASTER_SOP_ASSET_PATH = '/assets/aistudio/Paanagam_Sop_8ab05781';

export type MasterSopRowKind =
  | 'RECIPE_MENU'
  | 'SEMI_FINISHED'
  | 'BULK_GUIDE'
  | 'INGREDIENT_MASTER'
  | 'REFERENCE';

export interface MasterSopCsvRow {
  rowNumber: number;
  sopId: string;
  category: string;
  subCategory: string;
  itemName: string;
  portionSize: string;
  ingredientsRaw: string;
  timeTempTools: string;
  stepsAndNotes: string;
  status: string;
  kind: MasterSopRowKind;
}

export interface ParsedMasterIngredientEntry {
  ingId: string;
  rawName: string;
  canonicalNameEn: string;
  tamilName: string;
  subCategory: string;
  occurrences: number;
  rawRates: number[];
  medianRateInr: number | null;
  hasRateVariance: boolean;
  rateVarianceNote?: string;
  isCombined: boolean;
  segregatedInto: string[];
  classification: IngredientClassification;
  storageUnit: UnitOfMeasure;
  purchaseUnit: UnitOfMeasure;
  purchaseToStorageFactor: number;
  sourceNotes: string;
  needsReview: boolean;
  reviewReason?: string;
}

export interface ParsedBomToken {
  rawToken: string;
  nameEn: string;
  canonicalNameEn: string;
  qty: number;
  unit: UnitOfMeasure;
  sizeVariant?: 'REGULAR' | 'LARGE';
  segregatedFrom?: string;
  unitAssumptionNote?: string;
  isOptional?: boolean;
}

export interface ParsedMasterRecipeEntry {
  sopId: string;
  baseSopId: string;
  category: string;
  subCategory: string;
  titleEn: string;
  titleTa: string;
  explicitPriceInr: number | null;
  portionSizeLabel: string;
  yieldQty: number;
  yieldUnit: UnitOfMeasure;
  targetType: 'FINISHED_PRODUCT' | 'SEMI_FINISHED';
  status: 'Active' | 'Draft / Trial' | 'Needs Review' | 'Reference';
  excludeFromMenu: boolean;
  isCostingSpecVariant: boolean;
  targetFoodCostPercent: number;
  timeTempTools: string;
  prepStepsEn: string[];
  ccpNotesEn: string[];
  regularTokens: ParsedBomToken[];
  largeTokens: ParsedBomToken[];
  hasSizeVariants: boolean;
  notes: string;
}

export interface ParsedMasterSopSheet {
  metadataSummary: Record<string, string>;
  totalRows: number;
  ingredientMasterRows: ParsedMasterIngredientEntry[];
  deduplicatedIngredients: ParsedMasterIngredientEntry[];
  recipeRows: ParsedMasterRecipeEntry[];
  referenceRows: MasterSopCsvRow[];
  combinedIngredientsDetected: ParsedMasterIngredientEntry[];
  rateAnomalyEntries: ParsedMasterIngredientEntry[];
  unitAssumptionCount: number;
}

export interface SopSheetSegregationAction {
  ingCode: string;
  rawName: string;
  action: 'SPLIT' | 'MERGE_ALIAS' | 'KEEP_PREMIX' | 'CLASSIFY_CONSUMABLE';
  suggestedCanonicalNames: string[];
  splitRatioNote: string;
  reason: string;
}

export interface SopSheetRateAnomaly {
  ingCode: string;
  ingredientName: string;
  rawRates: string;
  recommendedRateInr: number;
  recommendedUnit: string;
  reason: string;
}

export interface SopSheetMenuPricingSuggestion {
  sopId: string;
  itemName: string;
  currentPriceInr: number;
  suggestedPriceInr: number;
  estimatedFoodCostPct: number;
  rationale: string;
}

export interface SopSheetDuplicateConflict {
  primarySopId: string;
  duplicateSopIds: string[];
  resolution: 'KEEP_PRIMARY' | 'MERGE_SPECS' | 'ARCHIVE_DRAFT';
  note: string;
}

export interface SopSheetAiAnalysisReport {
  mode: 'GEMINI' | 'LOCAL';
  generatedAt: string;
  executiveSummary: string;
  segregationActions: SopSheetSegregationAction[];
  rateAnomalies: SopSheetRateAnomaly[];
  menuPricingSuggestions: SopSheetMenuPricingSuggestion[];
  duplicateOrConflictRecipes: SopSheetDuplicateConflict[];
  inventoryParRecommendations: { category: string; suggestion: string }[];
  unitNormalizationAudit: string[];
}

export interface MasterSopApplyOptions {
  includeDraftsAndReviewRecipes?: boolean;
  includeDraftsInMenu?: boolean;
  preserveExistingMenuPrices?: boolean;
  initializeOpeningStockForZeroStock?: boolean;
  segregateCombinedIngredients?: boolean;
  applyAiRateFixes?: boolean;
  applyAiMenuPricing?: boolean;
  targetFoodCostPercent?: number;
}

export interface MasterSopApplyResult {
  nextIngredients: Ingredient[];
  nextRecipes: Recipe[];
  nextProducts: Product[];
  nextBatches: PurchaseBatch[];
  nextExceptions: IngredientMappingException[];
  remoteSopRecipes: RemoteSopRecipe[];
  summary: {
    ingredientsCreated: number;
    ingredientsUpdated: number;
    ingredientsSegregated: number;
    recipesCreated: number;
    recipesUpdated: number;
    semiFinishedCreatedOrUpdated: number;
    menuProductsCreated: number;
    menuProductsUpdated: number;
    openingBatchesCreated: number;
    skippedReferenceRows: number;
    exceptionsLogged: number;
  };
}

// Canonical typo, synonym, and spelling correction table specifically aligned with Paanagam Master SOP sheet
const SOP_CANONICAL_SYNONYM_MAP: Record<
  string,
  {
    nameEn: string;
    tamilName: string;
    unit: UnitOfMeasure;
    purchaseUnit: UnitOfMeasure;
    factor: number;
    classification?: IngredientClassification;
  }
> = {
  butterscoth_icecream: {
    nameEn: 'Butterscotch Ice Cream',
    tamilName: 'பட்டர்ஸ்காட்ச் ஐஸ்கிரீம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  butterscotch_icecream: {
    nameEn: 'Butterscotch Ice Cream',
    tamilName: 'பட்டர்ஸ்காட்ச் ஐஸ்கிரீம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  butterscotch_ice_cream: {
    nameEn: 'Butterscotch Ice Cream',
    tamilName: 'பட்டர்ஸ்காட்ச் ஐஸ்கிரீம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  chocolate_icecream: {
    nameEn: 'Chocolate Ice Cream',
    tamilName: 'சாக்லேட் ஐஸ்கிரீம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  chocolate_ice_cream: {
    nameEn: 'Chocolate Ice Cream',
    tamilName: 'சாக்லேட் ஐஸ்கிரீம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  strawberry_icecream: {
    nameEn: 'Strawberry Ice Cream',
    tamilName: 'ஸ்ட்ராபெர்ரி ஐஸ்கிரீம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  strawberry_ice_cream: {
    nameEn: 'Strawberry Ice Cream',
    tamilName: 'ஸ்ட்ராபெர்ரி ஐஸ்கிரீம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  vanilla_icecream: {
    nameEn: 'Vanilla Ice Cream',
    tamilName: 'வெண்ணிலா ஐஸ்கிரீம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  vanilla_ice_cream: {
    nameEn: 'Vanilla Ice Cream',
    tamilName: 'வெண்ணிலா ஐஸ்கிரீம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  ice_cream: {
    nameEn: 'Vanilla Ice Cream',
    tamilName: 'வெண்ணிலா ஐஸ்கிரீம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  any_ice_cream: {
    nameEn: 'Vanilla Ice Cream',
    tamilName: 'வெண்ணிலா ஐஸ்கிரீம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  icecubes: {
    nameEn: 'Ice Cubes',
    tamilName: 'ஐஸ் கட்டிகள்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
    classification: 'CONSUMABLE',
  },
  ice_cubes: {
    nameEn: 'Ice Cubes',
    tamilName: 'ஐஸ் கட்டிகள்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
    classification: 'CONSUMABLE',
  },
  ice: {
    nameEn: 'Ice Cubes',
    tamilName: 'ஐஸ் கட்டிகள்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
    classification: 'CONSUMABLE',
  },
  panneer: {
    nameEn: 'Paneer',
    tamilName: 'பனீர்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  paneer: {
    nameEn: 'Paneer',
    tamilName: 'பனீர்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  paneer_cubes: {
    nameEn: 'Paneer',
    tamilName: 'பனீர்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  corriander: {
    nameEn: 'Coriander Leaves',
    tamilName: 'கொத்தமல்லி',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  coriander: {
    nameEn: 'Coriander Leaves',
    tamilName: 'கொத்தமல்லி',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  boiled_tappicoa: {
    nameEn: 'Boiled Tapioca Pearls',
    tamilName: 'வேகவைத்த ஜவ்வரிசி முத்து',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  boiled_tapioca: {
    nameEn: 'Boiled Tapioca Pearls',
    tamilName: 'வேகவைத்த ஜவ்வரிசி முத்து',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  blue_carrcao_syrup: {
    nameEn: 'Blue Curacao Syrup',
    tamilName: 'ப்ளூ குராசோ சிரப்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
  },
  stawberry_syrup: {
    nameEn: 'Strawberry Syrup',
    tamilName: 'ஸ்ட்ராபெர்ரி சிரப்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
  },
  strawberry_syrup: {
    nameEn: 'Strawberry Syrup',
    tamilName: 'ஸ்ட்ராபெர்ரி சிரப்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
  },
  pine_apple_syrup: {
    nameEn: 'Pineapple Syrup',
    tamilName: 'அன்னாசி சிரப்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
  },
  pineapple_syrup: {
    nameEn: 'Pineapple Syrup',
    tamilName: 'அன்னாசி சிரப்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
  },
  taro_primix: {
    nameEn: 'Taro Premix',
    tamilName: 'டாரோ ப்ரீமிக்ஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  taro_premix: {
    nameEn: 'Taro Premix',
    tamilName: 'டாரோ ப்ரீமிக்ஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  oreo_biscuits: {
    nameEn: 'Oreo Cookies',
    tamilName: 'ஓரியோ பிஸ்கட்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  oreo_cookies: {
    nameEn: 'Oreo Cookies',
    tamilName: 'ஓரியோ பிஸ்கட்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  oreo: {
    nameEn: 'Oreo Cookies',
    tamilName: 'ஓரியோ பிஸ்கட்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  peri_masala: {
    nameEn: 'Peri Peri Seasoning',
    tamilName: 'பெரி பெரி மசாலா',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  peri_peri_masala: {
    nameEn: 'Peri Peri Seasoning',
    tamilName: 'பெரி பெரி மசாலா',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  peri_peri_seasoning: {
    nameEn: 'Peri Peri Seasoning',
    tamilName: 'பெரி பெரி மசாலா',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  tandoori_mayo: {
    nameEn: 'Tandoori Mayonnaise',
    tamilName: 'தந்தூரி மயோனைஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  tandoori_mayonnaise: {
    nameEn: 'Tandoori Mayonnaise',
    tamilName: 'தந்தூரி மயோனைஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  tandoori_sauce: {
    nameEn: 'Tandoori Mayonnaise',
    tamilName: 'தந்தூரி மயோனைஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  tandoori: {
    nameEn: 'Tandoori Mayonnaise',
    tamilName: 'தந்தூரி மயோனைஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  peri_peri_mayo: {
    nameEn: 'Peri Peri Mayonnaise',
    tamilName: 'பெரி பெரி மயோனைஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  peri_peri_mayonnaise: {
    nameEn: 'Peri Peri Mayonnaise',
    tamilName: 'பெரி பெரி மயோனைஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  non_veg_patty: {
    nameEn: 'Non-Veg Burger Patty',
    tamilName: 'சிக்கன் பர்கர் பேட்டி',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  veg_patty: {
    nameEn: 'Veg Burger Patty',
    tamilName: 'வெஜ் பர்கர் பேட்டி',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  veg_patty_2_pcs: {
    nameEn: 'Veg Burger Patty',
    tamilName: 'வெஜ் பர்கர் பேட்டி',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  veg_patty_2pc: {
    nameEn: 'Veg Burger Patty',
    tamilName: 'வெஜ் பர்கர் பேட்டி',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  italian_seasoning: {
    nameEn: 'Italian Seasoning (Oregano)',
    tamilName: 'இத்தாலியன் சீசனிங் (ஆரிகானோ)',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  italian_seasoning_oregano: {
    nameEn: 'Italian Seasoning (Oregano)',
    tamilName: 'இத்தாலியன் சீசனிங் (ஆரிகானோ)',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  oregano: {
    nameEn: 'Italian Seasoning (Oregano)',
    tamilName: 'இத்தாலியன் சீசனிங் (ஆரிகானோ)',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  rosemilk_syrup: {
    nameEn: 'Rose Milk Syrup',
    tamilName: 'ரோஸ் மில்க் சிரப்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
  },
  rose_syrup: {
    nameEn: 'Rose Milk Syrup',
    tamilName: 'ரோஸ் மில்க் சிரப்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
  },
  mtr_badam_powder: {
    nameEn: 'Badam Drink Mix',
    tamilName: 'பாதாம் மிக்ஸ் தூள்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  badam_powder: {
    nameEn: 'Badam Drink Mix',
    tamilName: 'பாதாம் மிக்ஸ் தூள்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  badam_mix: {
    nameEn: 'Badam Drink Mix',
    tamilName: 'பாதாம் மிக்ஸ் தூள்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  ice_berg_lettuce: {
    nameEn: 'Iceberg Lettuce',
    tamilName: 'ஐஸ்பெர்க் லெட்யூஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  iceberg_lettuce: {
    nameEn: 'Iceberg Lettuce',
    tamilName: 'ஐஸ்பெர்க் லெட்யூஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  shredded_lettuce: {
    nameEn: 'Iceberg Lettuce',
    tamilName: 'ஐஸ்பெர்க் லெட்யூஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  dryfruits: {
    nameEn: 'Mixed Dry Fruits',
    tamilName: 'உலர் பழங்கள் கலவை',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  dry_fruits: {
    nameEn: 'Mixed Dry Fruits',
    tamilName: 'உலர் பழங்கள் கலவை',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  chilled_milk: {
    nameEn: 'Fresh Cow Milk',
    tamilName: 'பசும்பால்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
  },
  frozen_milk: {
    nameEn: 'Fresh Cow Milk',
    tamilName: 'பசும்பால்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
  },
  milk: {
    nameEn: 'Fresh Cow Milk',
    tamilName: 'பசும்பால்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
  },
  tea_powder: {
    nameEn: 'Assam & Nilgiri Tea Powder Blend',
    tamilName: 'தேயிலை தூள்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  tea_decoction: {
    nameEn: 'Tea Decoction Base',
    tamilName: 'டீ டிகாஷன்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
    classification: 'SEMI_FINISHED',
  },
  sugar_syrup: {
    nameEn: 'Sugar Syrup Base',
    tamilName: 'சர்க்கரை பாகு',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
    classification: 'SEMI_FINISHED',
  },
  decotion: {
    nameEn: 'Coffee Decoction Base',
    tamilName: 'காபி டிகாஷன்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
    classification: 'SEMI_FINISHED',
  },
  decoction: {
    nameEn: 'Coffee Decoction Base',
    tamilName: 'காபி டிகாஷன்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
    classification: 'SEMI_FINISHED',
  },
  coffee_decoction: {
    nameEn: 'Coffee Decoction Base',
    tamilName: 'காபி டிகாஷன்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
    classification: 'SEMI_FINISHED',
  },
  karuppati_decoction: {
    nameEn: 'Karuppati / Palm Jaggery Decoction',
    tamilName: 'கருப்பட்டி டிகாஷன்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
    classification: 'SEMI_FINISHED',
  },
  green_chutney: {
    nameEn: 'Green Chutney',
    tamilName: 'பச்சை சட்னி',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
    classification: 'SEMI_FINISHED',
  },
  tamarind_chutney: {
    nameEn: 'Tamarind-Date Chutney',
    tamilName: 'புளி பேரீச்சம்பழம் சட்னி',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
    classification: 'SEMI_FINISHED',
  },
  chaat_masala: {
    nameEn: 'Chaat Masala',
    tamilName: 'சாட் மசாலா',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
    classification: 'SEMI_FINISHED',
  },
  pineapple_filling: {
    nameEn: 'Pineapple Filling',
    tamilName: 'அன்னாசி பூரணம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
    classification: 'SEMI_FINISHED',
  },
  mayo: {
    nameEn: 'Mayonnaise',
    tamilName: 'மயோனைஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  mayonnaise: {
    nameEn: 'Mayonnaise',
    tamilName: 'மயோனைஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  south_west_sauce: {
    nameEn: 'South West Sauce',
    tamilName: 'சவுத் வெஸ்ட் சாஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  south_west: {
    nameEn: 'South West Sauce',
    tamilName: 'சவுத் வெஸ்ட் சாஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  water: {
    nameEn: 'Pot Filtered Water',
    tamilName: 'மண்பானை நீர்',
    unit: 'ml',
    purchaseUnit: 'l',
    factor: 1000,
    classification: 'CONSUMABLE',
  },
  gas: {
    nameEn: 'LPG Cooking Gas Allocation',
    tamilName: 'எரிவாயு (சமையல்)',
    unit: 'nos',
    purchaseUnit: 'nos',
    factor: 1,
    classification: 'CONSUMABLE',
  },
  bread_slices_5: {
    nameEn: 'Jumbo Bread',
    tamilName: 'ஜம்போ பிரெட்',
    unit: 'nos',
    purchaseUnit: 'nos',
    factor: 1,
  },
  bread_slices: {
    nameEn: 'Jumbo Bread',
    tamilName: 'ஜம்போ பிரெட்',
    unit: 'nos',
    purchaseUnit: 'nos',
    factor: 1,
  },
  jumbo_bread: {
    nameEn: 'Jumbo Bread',
    tamilName: 'ஜம்போ பிரெட்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  cheese: {
    nameEn: 'Cheese Slice',
    tamilName: 'சீஸ் ஸ்லைஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  cheese_slices_8g: {
    nameEn: 'Cheese Slice',
    tamilName: 'சீஸ் ஸ்லைஸ்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  black_pepper: {
    nameEn: 'Black Pepper Powder',
    tamilName: 'கருமிளகு தூள்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  pepper: {
    nameEn: 'Black Pepper Powder',
    tamilName: 'கருமிளகு தூள்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  red_chilli: {
    nameEn: 'Red Chilli Powder',
    tamilName: 'மிளகாய் தூள்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  chilli_powder: {
    nameEn: 'Red Chilli Powder',
    tamilName: 'மிளகாய் தூள்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  bun: {
    nameEn: 'Sweet Bakery Bun',
    tamilName: 'இனிப்பு பன்',
    unit: 'nos',
    purchaseUnit: 'nos',
    factor: 1,
  },
  milk_bun: {
    nameEn: 'Sweet Bakery Bun',
    tamilName: 'இனிப்பு பன்',
    unit: 'nos',
    purchaseUnit: 'nos',
    factor: 1,
  },
  strawberry_mixed_fruit_jam: {
    nameEn: 'Strawberry / Mixed-Fruit Jam',
    tamilName: 'ஸ்ட்ராபெர்ரி ஜாம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  ready_made_jam: {
    nameEn: 'Strawberry / Mixed-Fruit Jam',
    tamilName: 'ஸ்ட்ராபெர்ரி ஜாம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  jam: {
    nameEn: 'Strawberry / Mixed-Fruit Jam',
    tamilName: 'ஸ்ட்ராபெர்ரி ஜாம்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  salted_butter: {
    nameEn: 'Butter',
    tamilName: 'வெண்ணெய்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  softened_salted_butter: {
    nameEn: 'Butter',
    tamilName: 'வெண்ணெய்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  softened_butter: {
    nameEn: 'Butter',
    tamilName: 'வெண்ணெய்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  butter: {
    nameEn: 'Butter',
    tamilName: 'வெண்ணெய்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  ready_made_chocolate_spread: {
    nameEn: 'Chocolate Spread',
    tamilName: 'சாக்லேட் ஸ்ப்ரெட்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  dark_chocolate_spread: {
    nameEn: 'Dark Chocolate Spread',
    tamilName: 'டார்க் சாக்லேட் ஸ்ப்ரெட்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  ready_made_white_chocolate_spread: {
    nameEn: 'White Chocolate Spread',
    tamilName: 'ஒயிட் சாக்லேட் ஸ்ப்ரெட்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  ready_made_palkova: {
    nameEn: 'Srivilliputhur Palkova',
    tamilName: 'பால்கோவா',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  palkova: {
    nameEn: 'Srivilliputhur Palkova',
    tamilName: 'பால்கோவா',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
  tea_bag: {
    nameEn: 'Herbal Tea Bag',
    tamilName: 'மூலிகை டீ பேக்',
    unit: 'nos',
    purchaseUnit: 'pkt',
    factor: 25,
  },
  kitkat_bar: {
    nameEn: 'KitKat Bar',
    tamilName: 'கிட்கேட் சாக்லேட்',
    unit: 'nos',
    purchaseUnit: 'pkt',
    factor: 1,
  },
  kitkat: {
    nameEn: 'KitKat Bar',
    tamilName: 'கிட்கேட் சாக்லேட்',
    unit: 'g',
    purchaseUnit: 'kg',
    factor: 1000,
  },
};

// Explicit combined ingredient segregation splits
const COMBINED_SEGREGATION_RULES: Record<
  string,
  Array<{ nameEn: string; weightShare: number }>
> = {
  capsicum_cabbage: [
    { nameEn: 'Capsicum', weightShare: 0.5 },
    { nameEn: 'Cabbage', weightShare: 0.5 },
  ],
  capsicum_and_cabbage: [
    { nameEn: 'Capsicum', weightShare: 0.5 },
    { nameEn: 'Cabbage', weightShare: 0.5 },
  ],
  peri_peri_mayo_burger_sauce: [
    { nameEn: 'Peri Peri Mayonnaise', weightShare: 0.5 },
    { nameEn: 'Burger Sauce', weightShare: 0.5 },
  ],
  peri_peri_mayo_sauce: [
    { nameEn: 'Peri Peri Mayonnaise', weightShare: 1.0 },
  ],
};

function slugKey(raw: string): string {
  return normalizeIngredientName(raw)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function titleCaseClean(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (cleaned === cleaned.toUpperCase()) {
    return cleaned
      .toLowerCase()
      .split(' ')
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
      .join(' ');
  }
  return cleaned[0].toUpperCase() + cleaned.slice(1);
}

/**
 * RFC-4180 compliant CSV parser handling quoted commas, newlines, and escaped double quotes.
 */
export function parseCsvMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows;
}

function inferDefaultUnitForIngredientName(name: string): {
  storageUnit: UnitOfMeasure;
  purchaseUnit: UnitOfMeasure;
  factor: number;
} {
  const lower = name.toLowerCase();
  if (
    lower.includes('milk') ||
    lower.includes('water') ||
    lower.includes('oil') ||
    lower.includes('syrup') ||
    lower.includes('crush') ||
    lower.includes('decoction') ||
    lower.includes('decotion') ||
    lower.includes('sprite') ||
    lower.includes('soda') ||
    lower.includes('juice') ||
    lower.includes('curacao') ||
    lower.includes('carrcao')
  ) {
    return { storageUnit: 'ml', purchaseUnit: 'l', factor: 1000 };
  }
  if (
    lower.includes('tea bag') ||
    lower === 'egg' ||
    lower.includes('gas') ||
    lower === 'bun' ||
    lower.includes('milk bun') ||
    lower.includes('puri')
  ) {
    return { storageUnit: 'nos', purchaseUnit: 'nos', factor: 1 };
  }
  return { storageUnit: 'g', purchaseUnit: 'kg', factor: 1000 };
}

function extractCanonicalIngredientIdentity(rawName: string): {
  canonicalNameEn: string;
  tamilName: string;
  storageUnit: UnitOfMeasure;
  purchaseUnit: UnitOfMeasure;
  factor: number;
  classification?: IngredientClassification;
} {
  const cleanRaw = rawName
    .replace(/\([^)]*\)/g, (m) => (m.toLowerCase().includes('oregano') ? ' oregano' : ''))
    .trim();
  const sKey = slugKey(rawName);
  const sKeyClean = slugKey(cleanRaw);

  const mapped =
    SOP_CANONICAL_SYNONYM_MAP[sKey] ||
    SOP_CANONICAL_SYNONYM_MAP[sKeyClean];

  if (mapped) {
    return {
      canonicalNameEn: mapped.nameEn,
      tamilName: mapped.tamilName,
      storageUnit: mapped.unit,
      purchaseUnit: mapped.purchaseUnit,
      factor: mapped.factor,
      classification: mapped.classification,
    };
  }

  const display = titleCaseClean(cleanRaw || rawName);
  const unitInfo = inferDefaultUnitForIngredientName(display);
  return {
    canonicalNameEn: display,
    tamilName: display,
    storageUnit: unitInfo.storageUnit,
    purchaseUnit: unitInfo.purchaseUnit,
    factor: unitInfo.factor,
  };
}

function parseIngRates(rawText: string): number[] {
  const rateMatch = rawText.match(/Rate\(s\):\s*([^\n]+)/i);
  if (!rateMatch) return [];
  const rateSection = rateMatch[1].trim();
  if (/^n\/?a$/i.test(rateSection)) return [];
  return rateSection
    .split('/')
    .map((part) => Number(part.replace(/[^0-9.]/g, '')))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function medianNumber(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2));
}

function convertUnicodeFractions(str: string): string {
  return str
    .replace(/½/g, '0.5')
    .replace(/¼/g, '0.25')
    .replace(/¾/g, '0.75')
    .replace(/⅓/g, '0.33')
    .replace(/⅔/g, '0.67');
}

function parseNumericExpr(rawNum: string): number {
  const norm = convertUnicodeFractions(rawNum.trim())
    .replace(/[–—]/g, '-')
    .replace(/~|upto|up to/gi, '')
    .trim();
  const rangeMatch = norm.match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    return Number(((a + b) / 2).toFixed(2));
  }
  const singleMatch = norm.match(/(\d+(?:\.\d+)?)/);
  return singleMatch ? Number(singleMatch[1]) : 1;
}

function normalizeKitchenMeasureToStandardUnit(params: {
  qty: number;
  rawUnit: string;
  ingredientName: string;
}): { qty: number; unit: UnitOfMeasure; note?: string } {
  const u = params.rawUnit.trim().toLowerCase();
  const lowerIng = params.ingredientName.toLowerCase();
  const isLiquid =
    lowerIng.includes('milk') ||
    lowerIng.includes('water') ||
    lowerIng.includes('oil') ||
    lowerIng.includes('syrup') ||
    lowerIng.includes('lemon') ||
    lowerIng.includes('juice') ||
    lowerIng.includes('crush') ||
    lowerIng.includes('decoction') ||
    lowerIng.includes('vanilla extract');

  if (!u) {
    if (lowerIng.includes('ice cubes') || lowerIng === 'ice') {
      return {
        qty: Math.round(params.qty * 10),
        unit: 'g',
        note: `Converted ${params.qty} ice cubes to ${params.qty * 10}g (10g/cube)`,
      };
    }
    if (lowerIng.includes('onion') || lowerIng.includes('potato') || lowerIng.includes('green chilli')) {
      return { qty: params.qty, unit: 'nos' };
    }
    return { qty: params.qty, unit: 'nos' };
  }

  if (u === 'kg' || u === 'kgs') return { qty: Number((params.qty * 1000).toFixed(2)), unit: 'g' };
  if (u === 'g' || u === 'gm' || u === 'gms' || u === 'grams') return { qty: params.qty, unit: 'g' };
  if (u === 'l' || u === 'lt' || u === 'ltr' || u === 'litre' || u === 'litres' || u === 'liter') {
    return { qty: Number((params.qty * 1000).toFixed(2)), unit: 'ml' };
  }
  if (u === 'ml') return { qty: params.qty, unit: 'ml' };

  if (u === 'tsp' || u === 'teaspoon' || u === 'teaspoons') {
    const unit: UnitOfMeasure = isLiquid ? 'ml' : 'g';
    const perTsp = isLiquid ? 5 : lowerIng.includes('sugar') ? 3 : 4;
    return {
      qty: Number((params.qty * perTsp).toFixed(2)),
      unit,
      note: `Converted ${params.qty} tsp to ${Number((params.qty * perTsp).toFixed(2))}${unit}`,
    };
  }
  if (u === 'tbsp' || u === 'tablespoon' || u === 'tablespoons') {
    const unit: UnitOfMeasure = isLiquid ? 'ml' : 'g';
    const perTbsp = isLiquid ? 15 : 12;
    return {
      qty: Number((params.qty * perTbsp).toFixed(2)),
      unit,
      note: `Converted ${params.qty} tbsp to ${Number((params.qty * perTbsp).toFixed(2))}${unit}`,
    };
  }
  if (u === 'spoon' || u === 'spoons') {
    const unit: UnitOfMeasure = isLiquid ? 'ml' : 'g';
    return {
      qty: Number((params.qty * 5).toFixed(2)),
      unit,
      note: `Converted ${params.qty} spoon(s) to ${Number((params.qty * 5).toFixed(2))}${unit}`,
    };
  }
  if (u === 'pinch' || u === 'pinches') {
    return {
      qty: Number((params.qty * 0.5).toFixed(2)),
      unit: 'g',
      note: `Converted ${params.qty} pinch(es) to ${Number((params.qty * 0.5).toFixed(2))}g`,
    };
  }
  if (u === 'scoop' || u === 'scoops') {
    return {
      qty: Number((params.qty * 60).toFixed(2)),
      unit: 'g',
      note: `Converted ${params.qty} scoop(s) to ${params.qty * 60}g`,
    };
  }
  if (u === 'cup' || u === 'cups') {
    if (isLiquid) {
      return {
        qty: Math.round(params.qty * 200),
        unit: 'ml',
        note: `Converted ${params.qty} cup(s) to ${Math.round(params.qty * 200)}ml`,
      };
    }
    return {
      qty: Math.round(params.qty * 120),
      unit: 'g',
      note: `Converted ${params.qty} cup(s) to ${Math.round(params.qty * 120)}g`,
    };
  }
  if (
    u === 'pc' ||
    u === 'pcs' ||
    u === 'piece' ||
    u === 'pieces' ||
    u === 'slice' ||
    u === 'slices' ||
    u === 'leaf' ||
    u === 'leaves' ||
    u === 'strand' ||
    u === 'strands' ||
    u === 'bag' ||
    u === 'bags' ||
    u === 'bar' ||
    u === 'puri' ||
    u === 'puris' ||
    u === 'bun' ||
    u === 'buns' ||
    u === 'cube' ||
    u === 'cubes' ||
    u === 'pack' ||
    u === 'packet' ||
    u === 'pkt' ||
    u === 'nos'
  ) {
    if (lowerIng.includes('ice') && (u === 'cube' || u === 'cubes')) {
      return {
        qty: Math.round(params.qty * 10),
        unit: 'g',
        note: `Converted ${params.qty} ice cubes to ${params.qty * 10}g`,
      };
    }
    return { qty: params.qty, unit: 'nos' };
  }

  return { qty: params.qty, unit: isLiquid ? 'ml' : 'g' };
}

function splitTokensSafely(section: string): string[] {
  // Replace semicolons cleanly unless trailing text; keep parenthesis groups intact while splitting on commas outside parens
  const cleaned = section.replace(/;/g, ',');
  const tokens: string[] = [];
  let curr = '';
  let depth = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const c = cleaned[i];
    if (c === '(') depth++;
    else if (c === ')' && depth > 0) depth--;

    if (c === ',' && depth === 0) {
      if (curr.trim()) tokens.push(curr.trim());
      curr = '';
    } else {
      curr += c;
    }
  }
  if (curr.trim()) tokens.push(curr.trim());
  return tokens;
}

export function parseIngredientSegmentToTokens(
  rawSegment: string,
  sizeVariant?: 'REGULAR' | 'LARGE',
  segregateCombined = true
): ParsedBomToken[] {
  const results: ParsedBomToken[] = [];
  const rawList = splitTokensSafely(rawSegment);

  // Handle patterns like "Almonds, Cashews, Raisins (2 pcs each)"
  const expandedList: string[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const token = rawList[i];
    const eachMatch = token.match(/^(.+?)\s*\((\d+(?:\.\d+)?)\s*([a-zA-Z]+)\s+each\)$/i);
    if (eachMatch && expandedList.length > 0 && !/\d/.test(expandedList[expandedList.length - 1])) {
      // Backfill earlier bare nouns inside same batch
      const sharedQtyUnit = `${eachMatch[2]}${eachMatch[3]}`;
      const backfilled: string[] = [];
      while (expandedList.length > 0 && !/\d/.test(expandedList[expandedList.length - 1])) {
        backfilled.unshift(expandedList.pop()!);
      }
      backfilled.forEach((n) => expandedList.push(`${n} ${sharedQtyUnit}`));
      expandedList.push(`${eachMatch[1].trim()} ${sharedQtyUnit}`);
    } else {
      expandedList.push(token);
    }
  }

  for (const rawTok of expandedList) {
    let tok = rawTok.trim();
    if (!tok || /^water\s*\(/i.test(tok)) {
      // allow "Water 500ml (steam)"
    }
    if (/^(to taste|as needed|optional)$/i.test(tok)) continue;

    let isOptional = /\(optional\)|^optional\b/i.test(tok);
    let garnishPrefix = false;
    if (/^garnish:\s*/i.test(tok)) {
      garnishPrefix = true;
      tok = tok.replace(/^garnish:\s*/i, '').trim();
    }

    // Check if metric weight is in parentheses e.g. "Sugar 3 tsp (9g)" or "Egg 1 (~50g)"
    const parenMetricMatch = tok.match(/\((?:~)?(\d+(?:\.\d+)?)\s*(g|gm|ml|kg|l)\)/i);

    // Strip descriptive parens like "(plus corn)", "(absorption)", "(steam)", "(up to 40ml)", "(replaces egg)", "(Total 60ml)"
    const cleanTok = tok
      .replace(/\(optional\)/gi, '')
      .replace(/\(absorption\)/gi, '')
      .replace(/\(steam\)/gi, '')
      .replace(/\(to coat\)/gi, '')
      .replace(/\(up to [^)]+\)/gi, '')
      .replace(/\(Total [^)]+\)/gi, '')
      .replace(/\(5"\)/gi, '')
      .replace(/\(8g\)/gi, '')
      .replace(/\s*\+\s*40g extra milk[^)]*\)/gi, '')
      .replace(/\(~?\d+[^)]*\)/g, '')
      .replace(/\boptional\b/gi, '')
      .trim();

    let namePart = cleanTok;
    let rawQty = 1;
    let rawUnit = '';
    let note: string | undefined;

    // Pattern A: trailing qty + unit e.g. "Tea Powder 3g" or "Lemon 1.5 spoon" or "Ice Cubes 12" or "Ginger 5-6g"
    const trailingQtyMatch = convertUnicodeFractions(cleanTok).match(
      /^(.+?)\s+(?:~)?(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(kg|kgs|g|gm|gms|grams|l|lt|ltr|litre|litres|liter|ml|tsp|teaspoons?|tbsp|tablespoons?|spoons?|pinch|pinches|scoops?|cups?|pcs?|pieces?|slices?|leaves|leaf|strands?|bags?|bar|puris?|buns?|cubes?|packets?|pack|pkt|nos)?\+?$/i
    );

    // Pattern B: leading qty + unit e.g. "6 puris" or "1 bag"
    const leadingQtyMatch = convertUnicodeFractions(cleanTok).match(
      /^(\d+(?:\.\d+)?)\s*(kg|g|l|ml|tsp|tbsp|spoons?|cups?|pcs?|puris?|bags?|slices?)\s+(.+)$/i
    );

    if (garnishPrefix && !trailingQtyMatch && !leadingQtyMatch) {
      namePart = cleanTok;
      rawQty = 5;
      rawUnit = cleanTok.toLowerCase().includes('syrup') ? 'ml' : 'g';
      note = 'Defaulted unmeasured garnish to 5ml/5g';
    } else if (parenMetricMatch && trailingQtyMatch) {
      namePart = trailingQtyMatch[1].trim();
      rawQty = Number(parenMetricMatch[1]);
      rawUnit = parenMetricMatch[2];
    } else if (trailingQtyMatch) {
      namePart = trailingQtyMatch[1].trim();
      rawQty = parseNumericExpr(trailingQtyMatch[2]);
      rawUnit = (trailingQtyMatch[3] || '').trim();
    } else if (leadingQtyMatch) {
      rawQty = parseNumericExpr(leadingQtyMatch[1]);
      rawUnit = leadingQtyMatch[2].trim();
      namePart = leadingQtyMatch[3].trim();
    } else if (/to taste|as needed/i.test(cleanTok)) {
      namePart = cleanTok.replace(/to taste|as needed/gi, '').trim();
      rawQty = 1;
      rawUnit = 'g';
      note = 'Defaulted "as needed / to taste" to 1g';
    } else {
      // Bare name e.g. "Peri peri masala", "Oil for frying"
      namePart = cleanTok
        .replace(/\bfor frying\b|\bto fry\b/gi, '')
        .trim();
      if (!namePart) continue;
      rawQty = namePart.toLowerCase().includes('oil') ? 15 : 2;
      rawUnit = namePart.toLowerCase().includes('oil') ? 'ml' : 'g';
      note = `Defaulted unmeasured line to ${rawQty}${rawUnit}`;
    }

    // Handle slash aliases like "Strawberry syrup/crush" or "Peri peri mayo/sauce"
    const preIdentityName = namePart
      .replace(/\bboiled\s+/i, (m) => (namePart.toLowerCase().includes('tapioca') ? m : ''))
      .replace(/^melted\s+/i, '')
      .replace(/^chilled\s+/i, (m) => (namePart.toLowerCase().includes('milk') ? m : ''))
      .replace(/^fresh\s+/i, '')
      .trim();

    const sKey = slugKey(preIdentityName);
    const normUnit = normalizeKitchenMeasureToStandardUnit({
      qty: rawQty,
      rawUnit,
      ingredientName: preIdentityName,
    });

    // Check Combined Segregation rule first (e.g., "Capsicum & cabbage 6g" -> 3g Capsicum + 3g Cabbage)
    const segRule = segregateCombined ? COMBINED_SEGREGATION_RULES[sKey] : undefined;
    if (segRule) {
      for (const part of segRule) {
        const partIdentity = extractCanonicalIngredientIdentity(part.nameEn);
        const splitQty = Number((normUnit.qty * part.weightShare).toFixed(2));
        results.push({
          rawToken: rawTok,
          nameEn: part.nameEn,
          canonicalNameEn: partIdentity.canonicalNameEn,
          qty: splitQty > 0 ? splitQty : 1,
          unit: normUnit.unit,
          sizeVariant,
          segregatedFrom: preIdentityName,
          unitAssumptionNote:
            note ||
            normUnit.note ||
            `Segregated "${preIdentityName}" (${Math.round(part.weightShare * 100)}% share)`,
          isOptional,
        });
      }
      continue;
    }

    const identity = extractCanonicalIngredientIdentity(preIdentityName);
    results.push({
      rawToken: rawTok,
      nameEn: preIdentityName,
      canonicalNameEn: identity.canonicalNameEn,
      qty: normUnit.qty > 0 ? normUnit.qty : 1,
      unit: normUnit.unit,
      sizeVariant,
      unitAssumptionNote: note || normUnit.note,
      isOptional,
    });
  }

  return results;
}

function parsePortionYield(portionRaw: string, isSemiFinished: boolean): { qty: number; unit: UnitOfMeasure } {
  const lower = portionRaw.toLowerCase();
  const lMatch = lower.match(/(\d+(?:\.\d+)?)\s*(litre|liter|l)\b/i);
  if (lMatch && isSemiFinished) {
    return { qty: Math.round(Number(lMatch[1]) * 1000), unit: 'ml' };
  }
  const mlMatch = lower.match(/(\d+(?:\.\d+)?)\s*ml\b/i);
  if (mlMatch && isSemiFinished) {
    return { qty: Math.round(Number(mlMatch[1])), unit: 'ml' };
  }
  const gMatch = lower.match(/(?:~)?(\d+(?:\.\d+)?)\s*g\b/i);
  if (gMatch && isSemiFinished) {
    return { qty: Math.round(Number(gMatch[1])), unit: 'g' };
  }
  const bunMatch = lower.match(/^(\d+)\s*buns\b/i);
  if (bunMatch && isSemiFinished) {
    return { qty: Number(bunMatch[1]), unit: 'nos' };
  }
  const servesMatch = lower.match(/serves\s*(\d+)/i);
  if (servesMatch) {
    return { qty: Number(servesMatch[1]), unit: 'portion' };
  }
  const cupBatchMatch = lower.match(/(\d+)\s*servings/i);
  if (cupBatchMatch) {
    return { qty: Number(cupBatchMatch[1]), unit: 'portion' };
  }
  return { qty: 1, unit: 'portion' };
}

function classifyCsvRow(row: {
  sopId: string;
  category: string;
  subCategory: string;
  itemName: string;
}): MasterSopRowKind {
  const id = row.sopId.toUpperCase();
  const sub = row.subCategory.toUpperCase();
  const name = row.itemName.toUpperCase();

  if (id.startsWith('ING-')) return 'INGREDIENT_MASTER';
  if (
    id.startsWith('OTH-') ||
    id.startsWith('ISL-') ||
    id.startsWith('RM-') ||
    id.startsWith('CST-') ||
    id.startsWith('SRC-') ||
    id.startsWith('FLD-') ||
    id.startsWith('DSI-') ||
    id.startsWith('PDF-') ||
    id.startsWith('DOC-EXT-')
  ) {
    return 'REFERENCE';
  }
  if (id === 'BEV-054') return 'BULK_GUIDE';
  if (
    sub.includes('BASE SYRUPS') ||
    sub.includes('DECOCTION PREP') ||
    sub.includes('CHUTNEYS & MASALAS') ||
    sub.includes('BUN_DOUGH') ||
    sub.includes('BUN_FILLINGS') ||
    name.endsWith(' BASE') ||
    name.endsWith(' FILLING') ||
    name.includes('DECOCTION') && !name.includes('FILTER COFFEE &')
  ) {
    return 'SEMI_FINISHED';
  }
  return 'RECIPE_MENU';
}

function normalizeStatus(raw: string): ParsedMasterRecipeEntry['status'] {
  const s = raw.trim().toLowerCase();
  if (s === 'active') return 'Active';
  if (s.includes('draft') || s.includes('trial')) return 'Draft / Trial';
  if (s.includes('review')) return 'Needs Review';
  return 'Reference';
}

/**
 * Parses the full Integrated Master SOP CSV text into clean structured Ingredient Master,
 * Semi-Finished Sub-BOMs, Sellable Menu/Recipe rows, and Reference audit metadata.
 */
export function parseMasterSopCsv(csvText: string): ParsedMasterSopSheet {
  const matrix = parseCsvMatrix(csvText);
  const metadataSummary: Record<string, string> = {};

  // Locate header row containing "SOP ID"
  let headerIdx = matrix.findIndex(
    (r) =>
      r[0]?.trim().toLowerCase() === 'sop id' &&
      r[1]?.trim().toLowerCase() === 'category'
  );
  if (headerIdx < 0) headerIdx = 0;

  if (headerIdx >= 3) {
    const keys = matrix[2] || [];
    const vals = matrix[3] || [];
    keys.forEach((k, i) => {
      if (k && vals[i]) metadataSummary[k] = vals[i];
    });
  }

  const rawRows: MasterSopCsvRow[] = [];
  for (let i = headerIdx + 1; i < matrix.length; i++) {
    const cols = matrix[i];
    if (!cols || cols.length < 4) continue;
    const sopId = (cols[0] || '').trim();
    const category = (cols[1] || '').trim();
    const subCategory = (cols[2] || '').trim();
    const itemName = (cols[3] || '').trim();
    if (!sopId || !itemName) continue;

    rawRows.push({
      rowNumber: i + 1,
      sopId,
      category,
      subCategory,
      itemName,
      portionSize: (cols[4] || '').trim(),
      ingredientsRaw: (cols[5] || '').trim(),
      timeTempTools: (cols[6] || '').trim(),
      stepsAndNotes: (cols[7] || '').trim(),
      status: (cols[8] || '').trim(),
      kind: classifyCsvRow({ sopId, category, subCategory, itemName }),
    });
  }

  // 1. Parse ING-* master entries & deduplicate typos/synonyms
  const ingredientMasterRows: ParsedMasterIngredientEntry[] = [];
  const dedupMap = new Map<string, ParsedMasterIngredientEntry>();
  const combinedIngredientsDetected: ParsedMasterIngredientEntry[] = [];
  const rateAnomalyEntries: ParsedMasterIngredientEntry[] = [];

  for (const r of rawRows) {
    if (r.kind !== 'INGREDIENT_MASTER') continue;
    const occMatch = r.portionSize.match(/(\d+)/);
    const occurrences = occMatch ? Number(occMatch[1]) : 1;
    const rawRates = parseIngRates(r.ingredientsRaw);
    const medianRate = medianNumber(rawRates);
    const minR = rawRates.length ? Math.min(...rawRates) : 0;
    const maxR = rawRates.length ? Math.max(...rawRates) : 0;
    const hasRateVariance =
      rawRates.length === 0 ||
      (rawRates.length > 1 && minR > 0 && maxR / minR >= 1.8) ||
      (medianRate !== null && medianRate < 5 && !r.itemName.toUpperCase().includes('WATER'));

    let rateVarianceNote: string | undefined;
    if (rawRates.length === 0 && !r.itemName.toUpperCase().includes('WATER')) {
      rateVarianceNote = 'Missing rate (N/A) in ING master';
    } else if (medianRate !== null && medianRate < 5) {
      rateVarianceNote = `Suspicious low rate ₹${medianRate} (likely per-serving or 10ml, not per L/kg)`;
    } else if (rawRates.length > 1 && minR > 0 && maxR / minR >= 1.8) {
      rateVarianceNote = `Wide rate spread across sheets: ₹${rawRates.join(' / ₹')}`;
    }

    const combinedCheck = detectCombinedIngredientDescription(r.itemName);
    const sKey = slugKey(r.itemName);
    const segRule = COMBINED_SEGREGATION_RULES[sKey];
    const isCombined = Boolean(segRule) || (combinedCheck.isCombined && combinedCheck.classificationSuggestion === 'SPLIT_CANDIDATE');
    const segregatedInto = segRule
      ? segRule.map((x) => x.nameEn)
      : isCombined
      ? combinedCheck.componentsHint
      : [];

    const identity = extractCanonicalIngredientIdentity(r.itemName);
    const classified = classifyIngredientFromSource({
      nameEn: identity.canonicalNameEn,
      category: r.subCategory,
      unit: identity.storageUnit,
    });

    const entry: ParsedMasterIngredientEntry = {
      ingId: r.sopId,
      rawName: r.itemName,
      canonicalNameEn: identity.canonicalNameEn,
      tamilName: identity.tamilName,
      subCategory: r.subCategory,
      occurrences,
      rawRates,
      medianRateInr: medianRate,
      hasRateVariance,
      rateVarianceNote,
      isCombined,
      segregatedInto,
      classification: identity.classification || classified.classification,
      storageUnit: identity.storageUnit,
      purchaseUnit: identity.purchaseUnit,
      purchaseToStorageFactor: identity.factor,
      sourceNotes: r.ingredientsRaw,
      needsReview: hasRateVariance || isCombined,
      reviewReason: [rateVarianceNote, isCombined ? `Combined -> ${segregatedInto.join(' + ')}` : undefined]
        .filter(Boolean)
        .join(' · '),
    };

    ingredientMasterRows.push(entry);
    if (isCombined) combinedIngredientsDetected.push(entry);
    if (hasRateVariance) rateAnomalyEntries.push(entry);

    if (!isCombined) {
      const canonKey = normalizeIngredientName(entry.canonicalNameEn);
      const existing = dedupMap.get(canonKey);
      if (!existing) {
        dedupMap.set(canonKey, { ...entry });
      } else {
        const mergedRates = Array.from(new Set([...existing.rawRates, ...entry.rawRates]));
        const nextMedian = medianNumber(mergedRates);
        dedupMap.set(canonKey, {
          ...existing,
          occurrences: existing.occurrences + entry.occurrences,
          rawRates: mergedRates,
          medianRateInr: nextMedian,
          needsReview: existing.needsReview || entry.needsReview,
          reviewReason: [existing.reviewReason, entry.reviewReason].filter(Boolean).join(' | ') || undefined,
        });
      }
    }
  }

  // 2. Parse Recipe / Menu / Semi-Finished rows
  const recipeRows: ParsedMasterRecipeEntry[] = [];
  const referenceRows: MasterSopCsvRow[] = [];
  let unitAssumptionCount = 0;

  for (const r of rawRows) {
    if (r.kind === 'INGREDIENT_MASTER') continue;
    if (r.kind === 'REFERENCE') {
      referenceRows.push(r);
      continue;
    }

    const status = normalizeStatus(r.status);
    const isSemiFinished = r.kind === 'SEMI_FINISHED';
    const isBulkGuide = r.kind === 'BULK_GUIDE';

    // Handle multi-drink packed rows like BEV-055 & BEV-056 where pipes split distinct named drinks
    const pipeParts = r.ingredientsRaw.split('|').map((s) => s.trim()).filter(Boolean);
    const isMultiNamedDrinkRow =
      pipeParts.length > 1 &&
      !pipeParts.some((p) => /^(Reg|Lrg|Flask):/i.test(p)) &&
      pipeParts.every((p) => /^[A-Za-z\s/-]+:\s*/.test(p));

    const pushRecipe = (opts: {
      sopId: string;
      baseSopId: string;
      titleRaw: string;
      regIngStr: string;
      lrgIngStr?: string;
    }) => {
      // Extract Tamil script inside parens if present e.g. "Panakam (பானகம்) – Jaggery Drink" or "Irani Chai (இரானி டீ)"
      const taMatch = opts.titleRaw.match(/\(([^)]*[\u0B80-\u0BFF][^)]*)\)/);
      const titleTa = taMatch ? taMatch[1].trim() : '';

      // Extract explicit price (₹XX) e.g. "Jam Bun (₹25)"
      const priceMatch = opts.titleRaw.match(/\(₹\s*(\d+(?:\.\d+)?)\)/);
      const explicitPriceInr = priceMatch ? Number(priceMatch[1]) : null;

      const isCostingSpecVariant = /\(Costing Spec\)/i.test(opts.titleRaw);
      const cleanTitle = opts.titleRaw
        .replace(/\(₹\s*\d+(?:\.\d+)?\)/g, '')
        .replace(/\([^)]*[\u0B80-\u0BFF][^)]*\)/g, '')
        .replace(/\(\s*Costing Spec\s*\)/gi, '')
        .replace(/\(\s*Bulk SOP\s*\)/gi, '')
        .replace(/\(\s*Cold Bev\s*\)/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

      const regularTokens = parseIngredientSegmentToTokens(
        opts.regIngStr,
        opts.lrgIngStr ? 'REGULAR' : undefined,
        true
      );
      const largeTokens = opts.lrgIngStr
        ? parseIngredientSegmentToTokens(opts.lrgIngStr, 'LARGE', true)
        : [];

      regularTokens.forEach((t) => {
        if (t.unitAssumptionNote) unitAssumptionCount++;
      });

      const yieldParsed = parsePortionYield(r.portionSize, isSemiFinished);
      const fcMatch = r.stepsAndNotes.match(/(\d+)\s*%\s*target food cost/i);
      const targetFoodCostPercent = fcMatch ? Number(fcMatch[1]) : 35;

      recipeRows.push({
        sopId: opts.sopId,
        baseSopId: opts.baseSopId,
        category: r.category,
        subCategory: r.subCategory,
        titleEn: cleanTitle || opts.titleRaw,
        titleTa,
        explicitPriceInr,
        portionSizeLabel: r.portionSize || '1 Serving',
        yieldQty: yieldParsed.qty,
        yieldUnit: yieldParsed.unit,
        targetType: isSemiFinished ? 'SEMI_FINISHED' : 'FINISHED_PRODUCT',
        status,
        excludeFromMenu: isSemiFinished || isBulkGuide,
        isCostingSpecVariant,
        targetFoodCostPercent,
        timeTempTools: r.timeTempTools,
        prepStepsEn: r.stepsAndNotes
          .split(/\.\s+/)
          .map((s) => s.trim())
          .filter(Boolean),
        ccpNotesEn: r.timeTempTools ? [r.timeTempTools] : [],
        regularTokens,
        largeTokens,
        hasSizeVariants: largeTokens.length > 0,
        notes: r.stepsAndNotes,
      });
    };

    if (isMultiNamedDrinkRow) {
      pipeParts.forEach((seg, idx) => {
        const colonIdx = seg.indexOf(':');
        const drinkName = seg.slice(0, colonIdx).trim();
        const ingStr = seg.slice(colonIdx + 1).trim();
        pushRecipe({
          sopId: `${r.sopId}-${String.fromCharCode(65 + idx)}`,
          baseSopId: r.sopId,
          titleRaw: drinkName,
          regIngStr: ingStr,
        });
      });
    } else if (pipeParts.some((p) => /^Reg:/i.test(p))) {
      const regPart = pipeParts.find((p) => /^Reg:/i.test(p))?.replace(/^Reg:\s*/i, '') || r.ingredientsRaw;
      const lrgPart = pipeParts.find((p) => /^Lrg:/i.test(p))?.replace(/^Lrg:\s*/i, '');
      pushRecipe({
        sopId: r.sopId,
        baseSopId: r.sopId,
        titleRaw: r.itemName,
        regIngStr: regPart,
        lrgIngStr: lrgPart,
      });
    } else {
      pushRecipe({
        sopId: r.sopId,
        baseSopId: r.sopId,
        titleRaw: r.itemName,
        regIngStr: r.ingredientsRaw,
      });
    }
  }

  return {
    metadataSummary,
    totalRows: rawRows.length,
    ingredientMasterRows,
    deduplicatedIngredients: Array.from(dedupMap.values()),
    recipeRows,
    referenceRows,
    combinedIngredientsDetected,
    rateAnomalyEntries,
    unitAssumptionCount,
  };
}

function buildCompactAiAuditPayload(parsed: ParsedMasterSopSheet) {
  return {
    totalRows: parsed.totalRows,
    ingredientMasterCount: parsed.ingredientMasterRows.length,
    deduplicatedIngredientCount: parsed.deduplicatedIngredients.length,
    recipeCount: parsed.recipeRows.length,
    activeRecipeCount: parsed.recipeRows.filter((r) => r.status === 'Active').length,
    semiFinishedCount: parsed.recipeRows.filter((r) => r.targetType === 'SEMI_FINISHED').length,
    combinedIngredients: parsed.combinedIngredientsDetected.map((c) => ({
      ingId: c.ingId,
      rawName: c.rawName,
      segregatedInto: c.segregatedInto,
      rates: c.rawRates,
    })),
    rateAnomalies: parsed.rateAnomalyEntries.slice(0, 25).map((a) => ({
      ingId: a.ingId,
      name: a.canonicalNameEn,
      rawRates: a.rawRates,
      medianRateInr: a.medianRateInr,
      note: a.rateVarianceNote,
    })),
    sampleRecipesWithoutExplicitPrice: parsed.recipeRows
      .filter((r) => r.status === 'Active' && !r.excludeFromMenu && r.explicitPriceInr === null)
      .slice(0, 30)
      .map((r) => ({
        sopId: r.sopId,
        name: r.titleEn,
        category: r.category,
        subCategory: r.subCategory,
        ingredients: r.regularTokens.map((t) => `${t.canonicalNameEn} ${t.qty}${t.unit}`).join(', '),
      })),
    duplicateNameClusters: findDuplicateRecipeClusters(parsed.recipeRows).slice(0, 15),
  };
}

function findDuplicateRecipeClusters(recipes: ParsedMasterRecipeEntry[]) {
  const byNormName = new Map<string, ParsedMasterRecipeEntry[]>();
  for (const r of recipes) {
    const key = normalizeIngredientName(r.titleEn).replace(/\s+(pdf|draft|variant)$/i, '').trim();
    if (!key) continue;
    const list = byNormName.get(key) || [];
    list.push(r);
    byNormName.set(key, list);
  }
  return Array.from(byNormName.entries())
    .filter(([, list]) => list.length > 1)
    .map(([name, list]) => ({
      normalizedName: name,
      entries: list.map((x) => `${x.sopId} (${x.status}, ${x.regularTokens.length} ing)`),
    }));
}

export function buildAiPayloadForServer(parsed: ParsedMasterSopSheet) {
  return buildCompactAiAuditPayload(parsed);
}

/**
 * Deterministic local AI-grade analysis fallback when Gemini is unavailable or offline.
 */
export function analyzeMasterSopSheetLocally(
  parsed: ParsedMasterSopSheet,
  existingIngredients: Ingredient[],
  _existingProducts: Product[],
  _existingRecipes: Recipe[]
): SopSheetAiAnalysisReport {
  const segregationActions: SopSheetSegregationAction[] = [
    ...parsed.combinedIngredientsDetected.map((c) => ({
      ingCode: c.ingId,
      rawName: c.rawName,
      action: (c.segregatedInto.length > 1 ? 'SPLIT' : 'MERGE_ALIAS') as 'SPLIT' | 'MERGE_ALIAS',
      suggestedCanonicalNames: c.segregatedInto,
      splitRatioNote: c.segregatedInto.length === 2 ? '50% / 50% by weight in BOM lines' : 'Direct canonical map',
      reason: c.reviewReason || 'Combined ingredient segregated for accurate FIFO inventory deduction.',
    })),
    ...parsed.ingredientMasterRows
      .filter((i) => i.classification === 'CONSUMABLE')
      .map((c) => ({
        ingCode: c.ingId,
        rawName: c.rawName,
        action: 'CLASSIFY_CONSUMABLE' as const,
        suggestedCanonicalNames: [c.canonicalNameEn],
        splitRatioNote: 'Classified as CONSUMABLE (excluded from direct raw food cost)',
        reason: `Item "${c.rawName}" is water, ice, or utility fuel.`,
      })),
  ];

  const rateAnomalies: SopSheetRateAnomaly[] = parsed.rateAnomalyEntries.map((a) => {
    let recRate = a.medianRateInr ?? 0;
    let recUnit = a.purchaseUnit;
    let reason = a.rateVarianceNote || 'Verify supplier invoice rate';

    if (a.rawName.toUpperCase().includes('DECOTION')) {
      recRate = 140;
      recUnit = 'l';
      reason = 'Sheet rate ₹1.4 is per 10ml/portion; normalized estimate ₹140/L for 150g coffee brew.';
    } else if (a.rawName.toUpperCase() === 'EGG') {
      recRate = 7;
      recUnit = 'nos';
      reason = 'Egg rate N/A in sheet; standard market rate ₹7 per piece applied.';
    } else if (a.rawName.toUpperCase().includes('COFFEE POWDER')) {
      recRate = 747;
      recUnit = 'kg';
      reason = 'Rate spread ₹747 vs ₹2400/kg; using cafe wholesale Arabica-Chicory ₹747/kg.';
    } else if (a.rawName.toUpperCase().includes('ITALIAN SEASONING')) {
      recRate = 570;
      recUnit = 'kg';
      reason = 'Rate spread ₹2000 (small jar) vs ₹570 (bulk kg pack); using ₹570/kg.';
    } else if (a.rawName.toUpperCase() === 'LEMON') {
      recRate = 127;
      recUnit = 'kg';
      reason = 'Rate ₹127/kg vs ₹10/piece; using ₹127/kg for weight consistency.';
    }

    return {
      ingCode: a.ingId,
      ingredientName: a.canonicalNameEn,
      rawRates: a.rawRates.length > 0 ? a.rawRates.map((x) => `₹${x}`).join(' / ') : 'N/A',
      recommendedRateInr: recRate,
      recommendedUnit: recUnit,
      reason,
    };
  });

  // Compute menu pricing suggestions using ingredient costs
  const ingCostMap = new Map<string, number>(); // INR per storage unit (g / ml / nos)
  existingIngredients.forEach((ing) => {
    if (ing.pricePerStorageUnitPaise && ing.pricePerStorageUnitPaise > 0) {
      ingCostMap.set(normalizeIngredientName(ing.name), ing.pricePerStorageUnitPaise / 100);
    }
  });
  parsed.deduplicatedIngredients.forEach((ing) => {
    if (ing.medianRateInr && ing.medianRateInr > 0) {
      const perStorageInr = ing.medianRateInr / Math.max(1, ing.purchaseToStorageFactor);
      ingCostMap.set(normalizeIngredientName(ing.canonicalNameEn), perStorageInr);
    }
  });

  const menuPricingSuggestions: SopSheetMenuPricingSuggestion[] = [];
  for (const rec of parsed.recipeRows) {
    if (rec.status !== 'Active' || rec.excludeFromMenu) continue;
    let bomInr = 0;
    for (const tok of rec.regularTokens) {
      const rateInr = ingCostMap.get(normalizeIngredientName(tok.canonicalNameEn)) ?? 0;
      bomInr += tok.qty * rateInr;
    }
    if (bomInr <= 0 && rec.explicitPriceInr === null) continue;
    const pkgInr = rec.category === 'Beverages' ? 3 : rec.category === 'Bakery & Doughs' ? 4 : 6;
    const totalDirectCost = bomInr + pkgInr;
    const targetPct = rec.targetFoodCostPercent || 35;
    const rawWithGst = (totalDirectCost / (targetPct / 100)) * 1.05;
    const suggestedPrice = Math.max(20, Math.round(rawWithGst / 5) * 5);
    const currentPrice = rec.explicitPriceInr ?? suggestedPrice;
    const estFc = currentPrice > 0 ? Number(((bomInr / (currentPrice / 1.05)) * 100).toFixed(1)) : targetPct;

    if (rec.explicitPriceInr !== null || menuPricingSuggestions.length < 25) {
      menuPricingSuggestions.push({
        sopId: rec.sopId,
        itemName: rec.titleEn,
        currentPriceInr: currentPrice,
        suggestedPriceInr: rec.explicitPriceInr ?? suggestedPrice,
        estimatedFoodCostPct: estFc,
        rationale:
          rec.explicitPriceInr !== null
            ? `Locked from sheet (₹${rec.explicitPriceInr}); BOM cost ~₹${bomInr.toFixed(2)} (${estFc}% FC).`
            : `Computed at ${targetPct}% target food cost + ₹${pkgInr} packaging + 5% GST (BOM ~₹${bomInr.toFixed(2)}).`,
      });
    }
  }

  const duplicateOrConflictRecipes: SopSheetDuplicateConflict[] = findDuplicateRecipeClusters(
    parsed.recipeRows
  ).map((c) => {
    const ids = c.entries.map((e) => e.split(' ')[0]);
    const activeCosting = ids.find((id) => id.startsWith('BEV-05') || id.startsWith('BEV-06') || id.startsWith('BEV-07') || id.startsWith('BEV-08'));
    const primary = activeCosting || ids[0];
    const dups = ids.filter((id) => id !== primary);
    return {
      primarySopId: primary,
      duplicateSopIds: dups,
      resolution: dups.some((d) => d.startsWith('CB-PDF') || d.startsWith('FAL-'))
        ? 'ARCHIVE_DRAFT'
        : 'MERGE_SPECS',
      note: `Merged ${c.normalizedName} across ${ids.join(', ')} to prevent duplicate POS menu SKUs.`,
    };
  });

  const mergedCount =
    parsed.ingredientMasterRows.length - parsed.deduplicatedIngredients.length;

  return {
    mode: 'LOCAL',
    generatedAt: new Date().toISOString(),
    executiveSummary: `Audited ${parsed.totalRows} Master SOP rows: consolidated ${parsed.ingredientMasterRows.length} raw ING items into ${parsed.deduplicatedIngredients.length} canonical ingredients (${mergedCount} duplicates/typos merged, ${parsed.combinedIngredientsDetected.length} combined entries segregated), separated ${parsed.recipeRows.filter((r) => r.targetType === 'SEMI_FINISHED').length} semi-finished base BOMs from ${parsed.recipeRows.filter((r) => r.status === 'Active' && !r.excludeFromMenu).length} active sellable menu items, and excluded ${parsed.referenceRows.length} non-recipe reference docs.`,
    segregationActions,
    rateAnomalies,
    menuPricingSuggestions,
    duplicateOrConflictRecipes,
    inventoryParRecommendations: [
      {
        category: 'Dairy & Cold Chilled',
        suggestion: 'Keep 2-day FEFO chilled cover for Milk, Ice Cream tubs, Paneer, and Paneer Momos.',
      },
      {
        category: 'Semi-Finished Prep Bases',
        suggestion: 'Batch Sugar Syrup (BEV-022), Coffee Decoction (BEV-057), and Green/Tamarind Chutneys daily before service.',
      },
      {
        category: 'Dry Syrups & Mixes',
        suggestion: 'Maintain 7-day dry par for Boba pearls, Taro premix, Waffle premix, and Chocolate spreads.',
      },
    ],
    unitNormalizationAudit: [
      `Normalized ${parsed.unitAssumptionCount} informal kitchen units (tsp/tbsp/spoon/pinch/scoop/cup) to standard g/ml.`,
      `Segregated "CAPSICUM & CABBAGE" into separate Capsicum (50%) and Cabbage (50%) stock lines.`,
      `Resolved typos: BUTTERSCOTH -> Butterscotch, TAPPICOA -> Tapioca, CORRIANDER -> Coriander, PANNEER -> Paneer, CARRCAO -> Blue Curacao, STAWBERRY -> Strawberry, PRIMIX -> Premix.`,
    ],
  };
}

function estimateDefaultMenuPriceInr(category: string, subCategory: string, name: string): number {
  const lower = `${category} ${subCategory} ${name}`.toLowerCase();
  if (lower.includes('black chai') || lower.includes('black tea') || lower.includes('green tea') || lower.includes('herbal chai')) return 25;
  if (lower.includes('chai') || lower.includes('filter coffee') || lower.includes('black coffee') || lower.includes('milk')) return 30;
  if (lower.includes('ice chai') || lower.includes('mojito')) return 70;
  if (lower.includes('juice')) return 60;
  if (lower.includes('bubble tea')) return 140;
  if (lower.includes('falooda')) return 130;
  if (lower.includes('milkshake') || lower.includes('shake') || lower.includes('cold coffee')) return 100;
  if (lower.includes('pizza')) return 150;
  if (lower.includes('burger')) return 110;
  if (lower.includes('sandwich')) return 90;
  if (lower.includes('waffle')) return 120;
  if (lower.includes('momo')) return 100;
  if (lower.includes('maggi')) return 70;
  if (lower.includes('fries') || lower.includes('nugget') || lower.includes('smiley')) return 80;
  if (lower.includes('chaat') || lower.includes('pani puri')) return 60;
  if (lower.includes('bun')) return 40;
  return 60;
}

function resolveProductDepartment(category: string): Product['department'] {
  if (category.toLowerCase().includes('bakery')) return 'BAKERY';
  if (category.toLowerCase().includes('beverage')) return 'BEVERAGE';
  return 'KITCHEN';
}

function inferAllergensAndVeg(name: string, tokenNames: string[]): { allergens: string[]; isVeg: boolean } {
  const blob = `${name} ${tokenNames.join(' ')}`.toLowerCase();
  const allergens: string[] = [];
  if (
    blob.includes('milk') ||
    blob.includes('butter') ||
    blob.includes('cheese') ||
    blob.includes('paneer') ||
    blob.includes('ice cream') ||
    blob.includes('cream') ||
    blob.includes('palkova') ||
    blob.includes('mayo') ||
    blob.includes('curd')
  ) {
    allergens.push('Dairy');
  }
  if (
    blob.includes('maida') ||
    blob.includes('bread') ||
    blob.includes('bun') ||
    blob.includes('pizza base') ||
    blob.includes('waffle') ||
    blob.includes('maggi') ||
    blob.includes('oreo') ||
    blob.includes('kitkat') ||
    blob.includes('brownie') ||
    blob.includes('momo')
  ) {
    allergens.push('Gluten');
  }
  if (
    blob.includes('almond') ||
    blob.includes('cashew') ||
    blob.includes('pistachio') ||
    blob.includes('badam') ||
    blob.includes('nutella') ||
    blob.includes('dry fruit')
  ) {
    allergens.push('Tree Nuts');
  }
  if (blob.includes('peanut') || blob.includes('kadlekai')) {
    allergens.push('Peanuts');
  }
  if (/\begg\b/.test(blob) && !blob.includes('eggless')) {
    allergens.push('Egg');
  }
  const isVeg = !blob.includes('chicken') && !blob.includes('non-veg') && !blob.includes('non veg');
  return { allergens, isVeg };
}

/**
 * Applies the parsed & AI-audited Master SOP sheet deterministically into Ingredients,
 * Recipes & BOM (including semi-finished sub-BOMs), POS Menu Products, and FIFO Opening Stock.
 */
export function applyMasterSopSheetUpdates(params: {
  parsed: ParsedMasterSopSheet;
  aiReport?: SopSheetAiAnalysisReport | null;
  currentIngredients: Ingredient[];
  currentRecipes: Recipe[];
  currentProducts: Product[];
  currentBatches: PurchaseBatch[];
  currentExceptions: IngredientMappingException[];
  branchId: string;
  options: MasterSopApplyOptions;
}): MasterSopApplyResult {
  const {
    parsed,
    aiReport,
    currentIngredients,
    currentRecipes,
    currentProducts,
    currentBatches,
    currentExceptions,
    branchId,
    options,
  } = params;

  const now = new Date().toISOString();
  const includeDraftsAndReview = Boolean(options.includeDraftsAndReviewRecipes);
  const includeDraftsInMenu = Boolean(options.includeDraftsInMenu);
  const preserveExistingPrices = options.preserveExistingMenuPrices !== false;
  const applyAiRates = options.applyAiRateFixes !== false;
  const applyAiPricing = options.applyAiMenuPricing !== false;

  const nextIngredients = [...currentIngredients];
  const nextExceptions = [...currentExceptions];
  const seenExKeys = new Set(
    nextExceptions.map((e) => `${e.sourceRecipeId}:${normalizeIngredientName(e.sourceIngredientNameEn)}:${e.reason}`)
  );

  const pushException = (
    ex: Omit<IngredientMappingException, 'id' | 'createdAt' | 'status' | 'candidateIngredientIds'> & {
      candidateIngredientIds?: string[];
    }
  ) => {
    const key = `${ex.sourceRecipeId}:${normalizeIngredientName(ex.sourceIngredientNameEn)}:${ex.reason}`;
    if (seenExKeys.has(key)) return;
    seenExKeys.add(key);
    nextExceptions.push({
      ...ex,
      candidateIngredientIds: ex.candidateIngredientIds || [],
      id: `mex_sheet_${Date.now().toString(36)}_${nextExceptions.length + 1}`,
      status: 'OPEN',
      createdAt: now,
    });
  };

  let ingredientsCreated = 0;
  let ingredientsUpdated = 0;
  let exceptionsLogged = 0;

  const aiRateLookup = new Map<string, number>();
  if (applyAiRates && aiReport?.rateAnomalies) {
    aiReport.rateAnomalies.forEach((a) => {
      if (a.recommendedRateInr > 0) {
        aiRateLookup.set(normalizeIngredientName(a.ingredientName), a.recommendedRateInr);
      }
    });
  }

  const upsertCanonicalIngredient = (opts: {
    nameEn: string;
    tamilName?: string;
    code?: string;
    category: string;
    unit: UnitOfMeasure;
    purchaseUnit?: UnitOfMeasure;
    factor?: number;
    classification?: IngredientClassification;
    ratePerPurchaseUnitInr?: number | null;
    semiFinishedRecipeId?: string;
    aliases?: string[];
  }): Ingredient => {
    const identity = extractCanonicalIngredientIdentity(opts.nameEn);
    const canonicalName = identity.canonicalNameEn || opts.nameEn;
    const ingKey = normalizeIngredientName(canonicalName);

    const match = matchRemoteIngredientCanonically({
      nameEn: canonicalName,
      nameTa: opts.tamilName || identity.tamilName,
      remoteUnit: opts.unit,
      existingIngredients: nextIngredients,
    });

    const resolvedIdx = match.matchedIngredient
      ? nextIngredients.findIndex((i) => i.id === match.matchedIngredient!.id)
      : nextIngredients.findIndex(
          (i) =>
            normalizeIngredientName(i.name) === ingKey ||
            (i.aliases || []).some((a) => normalizeIngredientName(a) === ingKey)
        );

    const storageUnit = normalizeUnit(opts.unit || identity.storageUnit);
    const purchaseUnit = normalizeUnit(opts.purchaseUnit || identity.purchaseUnit || storageUnit);
    const factor = Math.max(1, opts.factor || identity.factor || 1);

    const effectiveRateInr =
      (opts.ratePerPurchaseUnitInr && opts.ratePerPurchaseUnitInr > 0
        ? opts.ratePerPurchaseUnitInr
        : aiRateLookup.get(ingKey)) ?? null;

    const purchasePricePaise =
      effectiveRateInr && effectiveRateInr > 0
        ? Number((effectiveRateInr * 100).toFixed(4))
        : undefined;
    const pricePerStoragePaise =
      purchasePricePaise !== undefined
        ? Number((purchasePricePaise / factor).toFixed(4))
        : undefined;

    if (resolvedIdx >= 0) {
      const existing = nextIngredients[resolvedIdx];
      const existingStorage = normalizeUnit(existing.storageUnit || existing.unit);
      const compatible = areUnitsCompatible(existingStorage, storageUnit);

      if (!compatible && !opts.semiFinishedRecipeId) {
        // Never overwrite unit dimensions on existing stock
        return existing;
      }

      const existingFactor = Math.max(1, existing.purchaseToStorageFactor || factor);
      const nextPurchasePrice =
        purchasePricePaise !== undefined &&
        (!existing.purchasePricePaise || existing.purchasePricePaise <= 0 || !existing.locallyModified)
          ? Number(
              (
                ((pricePerStoragePaise ?? 0) * existingFactor)
              ).toFixed(4)
            )
          : existing.purchasePricePaise;
      const nextPerStorage =
        nextPurchasePrice && nextPurchasePrice > 0
          ? Number((nextPurchasePrice / existingFactor).toFixed(4))
          : existing.pricePerStorageUnitPaise;

      const updated: Ingredient = {
        ...existing,
        aliases: Array.from(
          new Set([...(existing.aliases || []), ...(opts.aliases || []), ...(opts.nameEn !== existing.name ? [opts.nameEn] : [])])
        ),
        tamilName: existing.tamilName === existing.name && opts.tamilName ? opts.tamilName : existing.tamilName,
        defaultClassification: opts.semiFinishedRecipeId
          ? 'SEMI_FINISHED'
          : existing.defaultClassification || opts.classification || identity.classification || 'RAW_MATERIAL',
        semiFinishedRecipeId: opts.semiFinishedRecipeId || existing.semiFinishedRecipeId,
        purchasePricePaise: nextPurchasePrice,
        pricePerStorageUnitPaise: nextPerStorage,
        estimatedSopCostPaise: pricePerStoragePaise !== undefined ? purchasePricePaise : existing.estimatedSopCostPaise,
        costStatus:
          existing.costStatus === 'VERIFIED_GRN'
            ? 'VERIFIED_GRN'
            : nextPurchasePrice && nextPurchasePrice > 0
            ? 'ESTIMATED_FROM_SOP'
            : 'UNCOSTED',
        syncedFromSopKey: existing.syncedFromSopKey || ingKey,
        active: true,
      };
      nextIngredients[resolvedIdx] = updated;
      ingredientsUpdated++;
      return updated;
    }

    const classified = classifyIngredientFromSource({
      nameEn: canonicalName,
      category: opts.category,
      unit: storageUnit,
      isSemiFinishedRecipeOutput: Boolean(opts.semiFinishedRecipeId),
    });

    const slug = slugKey(canonicalName) || 'item';
    let id = opts.semiFinishedRecipeId ? `ing_sf_${slug}` : `ing_sop_${slug}`;
    let c = 1;
    while (nextIngredients.some((x) => x.id === id)) {
      id = `${opts.semiFinishedRecipeId ? 'ing_sf' : 'ing_sop'}_${slug}_${c++}`;
    }

    const created: Ingredient = {
      id,
      code: opts.code || `SOP-${slug.slice(0, 6).toUpperCase()}`,
      name: canonicalName,
      tamilName: opts.tamilName || identity.tamilName || canonicalName,
      aliases: Array.from(new Set([...(opts.aliases || []), ...(opts.nameEn !== canonicalName ? [opts.nameEn] : [])])),
      unit: storageUnit,
      purchaseUnit,
      storageUnit,
      consumptionUnit: storageUnit,
      purchaseToStorageFactor: factor,
      storageToConsumptionFactor: 1,
      defaultClassification: opts.semiFinishedRecipeId
        ? 'SEMI_FINISHED'
        : opts.classification || identity.classification || classified.classification,
      semiFinishedRecipeId: opts.semiFinishedRecipeId,
      category: opts.category || 'General',
      purchasePricePaise,
      pricePerStorageUnitPaise: pricePerStoragePaise,
      estimatedSopCostPaise: purchasePricePaise,
      costStatus: purchasePricePaise && purchasePricePaise > 0 ? 'ESTIMATED_FROM_SOP' : 'UNCOSTED',
      reorderLevel: classified.reorderLevel,
      safetyStock: classified.safetyStock,
      minStock: classified.safetyStock,
      perishable: classified.perishable,
      shelfLifeDays: classified.shelfLifeDays,
      leadTimeDays: classified.leadTimeDays,
      syncedFromSopKey: ingKey,
      active: true,
      locallyModified: false,
    };
    nextIngredients.push(created);
    ingredientsCreated++;
    return created;
  };

  // Step A: Deactivate any existing legacy combined CAPSICUM & CABBAGE row in Master if segregation enabled
  let ingredientsSegregated = 0;
  if (options.segregateCombinedIngredients !== false) {
    nextIngredients.forEach((ing, idx) => {
      const k = slugKey(ing.name);
      if (k === 'capsicum_cabbage' || k === 'capsicum_and_cabbage') {
        if (ing.active !== false) {
          nextIngredients[idx] = { ...ing, active: false, deactivatedAt: now };
          ingredientsSegregated++;
        }
      }
    });
    ingredientsSegregated += parsed.combinedIngredientsDetected.length;
  }

  // Step B: Upsert deduplicated ING-0001..ING-0118 ingredients first (with supplier rates)
  for (const masterIng of parsed.deduplicatedIngredients) {
    upsertCanonicalIngredient({
      nameEn: masterIng.canonicalNameEn,
      tamilName: masterIng.tamilName,
      code: masterIng.ingId,
      category: masterIng.subCategory || 'SOP Master',
      unit: masterIng.storageUnit,
      purchaseUnit: masterIng.purchaseUnit,
      factor: masterIng.purchaseToStorageFactor,
      classification: masterIng.classification,
      ratePerPurchaseUnitInr: masterIng.medianRateInr,
      aliases: [masterIng.rawName],
    });
  }

  // Ensure segregated split parts exist cleanly in Ingredient Master
  for (const c of parsed.combinedIngredientsDetected) {
    c.segregatedInto.forEach((partName) => {
      upsertCanonicalIngredient({
        nameEn: partName,
        category: c.subCategory || 'Segregated SOP',
        unit: c.storageUnit,
        purchaseUnit: c.purchaseUnit,
        factor: c.purchaseToStorageFactor,
        ratePerPurchaseUnitInr: c.medianRateInr,
      });
    });
    if (!options.segregateCombinedIngredients) {
      pushException({
        sourceRecipeId: c.ingId,
        sourceRecipeTitle: 'Master Ingredient Sheet',
        sourceIngredientNameEn: c.rawName,
        sourceIngredientNameTa: c.tamilName,
        sourceUnit: c.storageUnit,
        sourceQty: 1,
        rawUnit: c.storageUnit,
        rawQty: 1,
        reason: 'COMBINED_INGREDIENT',
        detail: `Combined ingredient "${c.rawName}" should be split into ${c.segregatedInto.join(' & ')}.`,
      });
      exceptionsLogged++;
    }
  }

  // Step C: Ensure all ingredients referenced in selected recipes also exist in Master
  const eligibleRecipes = parsed.recipeRows.filter(
    (r) => r.status === 'Active' || includeDraftsAndReview
  );

  for (const recRow of eligibleRecipes) {
    for (const tok of [...recRow.regularTokens, ...recRow.largeTokens]) {
      upsertCanonicalIngredient({
        nameEn: tok.canonicalNameEn,
        category: recRow.category,
        unit: tok.unit,
        aliases: tok.nameEn !== tok.canonicalNameEn ? [tok.nameEn] : [],
      });
    }
  }

  // Step D: Upsert Semi-Finished Recipes FIRST so finished recipes can link them cleanly
  const nextRecipes = [...currentRecipes];
  let recipesCreated = 0;
  let recipesUpdated = 0;
  let semiFinishedCreatedOrUpdated = 0;

  const semiFinishedIdByNormName = new Map<string, { recipeId: string; ingredientId: string; unit: UnitOfMeasure }>();

  // Pre-seed known existing semi-finished links
  nextRecipes.forEach((r) => {
    if (r.targetType === 'SEMI_FINISHED' && r.semiFinishedIngredientId && r.name) {
      semiFinishedIdByNormName.set(normalizeIngredientName(r.name), {
        recipeId: r.id,
        ingredientId: r.semiFinishedIngredientId,
        unit: r.batchSizeUnit || 'ml',
      });
    }
  });

  const buildBomLinesForTokens = (
    tokens: ParsedBomToken[],
    selfRecipeId?: string
  ): RecipeIngredientLine[] => {
    const lines: RecipeIngredientLine[] = [];
    const seenLine = new Map<string, number>();

    for (const tok of tokens) {
      const normCanon = normalizeIngredientName(tok.canonicalNameEn);
      const semiMatch = semiFinishedIdByNormName.get(normCanon);
      const isSemiLink = Boolean(semiMatch && semiMatch.recipeId !== selfRecipeId);

      const resolvedIng = isSemiLink
        ? nextIngredients.find((i) => i.id === semiMatch!.ingredientId)
        : nextIngredients.find(
            (i) =>
              normalizeIngredientName(i.name) === normCanon ||
              (i.aliases || []).some((a) => normalizeIngredientName(a) === normCanon)
          );

      if (!resolvedIng) continue;

      const safeUnit = areUnitsCompatible(
        tok.unit,
        normalizeUnit(resolvedIng.storageUnit || resolvedIng.unit)
      )
        ? tok.unit
        : normalizeUnit(resolvedIng.storageUnit || resolvedIng.unit);

      const lineKey = `${resolvedIng.id}:${tok.sizeVariant || 'ALL'}`;
      const existingIdx = seenLine.get(lineKey);
      if (existingIdx !== undefined) {
        lines[existingIdx] = {
          ...lines[existingIdx],
          qtyPerBatch: Number((lines[existingIdx].qtyPerBatch + tok.qty).toFixed(2)),
        };
      } else {
        seenLine.set(lineKey, lines.length);
        lines.push({
          ingredientId: resolvedIng.id,
          qtyPerBatch: tok.qty,
          unit: safeUnit,
          prepLossPercent: 0,
          cookLossPercent: 0,
          roleInRecipe: resolvedIng.defaultClassification === 'CONSUMABLE' ? 'CONSUMABLE' : 'PRIMARY',
          lineType: isSemiLink ? 'SEMI_FINISHED' : 'INGREDIENT',
          semiFinishedRecipeId: isSemiLink ? semiMatch!.recipeId : undefined,
          sizeVariant: tok.sizeVariant,
          isOptional: tok.isOptional,
        });
      }
    }
    return lines;
  };

  // Upsert semi-finished recipes first
  const semiRows = eligibleRecipes.filter((r) => r.targetType === 'SEMI_FINISHED');
  for (const r of semiRows) {
    const recId = `rec_sop_${r.sopId.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    const sfIng = upsertCanonicalIngredient({
      nameEn: r.titleEn,
      tamilName: r.titleTa || r.titleEn,
      code: r.sopId,
      category: `${r.category} (Semi-Finished)`,
      unit: r.yieldUnit === 'portion' ? 'g' : r.yieldUnit,
      classification: 'SEMI_FINISHED',
      semiFinishedRecipeId: recId,
    });

    semiFinishedIdByNormName.set(normalizeIngredientName(r.titleEn), {
      recipeId: recId,
      ingredientId: sfIng.id,
      unit: normalizeUnit(sfIng.storageUnit || sfIng.unit),
    });

    const bomLines = buildBomLinesForTokens(r.regularTokens, recId);
    const sopDetails: RecipeSopDetails = {
      sourceId: r.sopId,
      sku: r.sopId,
      titleTa: r.titleTa,
      category: r.category,
      prepStepsEn: r.prepStepsEn,
      ccpNotesEn: r.ccpNotesEn,
      createdAt: now,
    };

    const existingIdx = nextRecipes.findIndex(
      (x) => x.id === recId || x.sopDetails?.sourceId === r.sopId
    );
    if (existingIdx >= 0) {
      const target = nextRecipes[existingIdx];
      nextRecipes[existingIdx] = {
        ...target,
        name: r.titleEn,
        targetType: 'SEMI_FINISHED',
        semiFinishedIngredientId: sfIng.id,
        servingSizeLabel: r.portionSizeLabel,
        batchSizeQty: r.yieldQty,
        batchSizeUnit: r.yieldUnit,
        expectedYieldQty: r.yieldQty,
        yieldPortions: Math.max(1, r.yieldQty > 50 ? Math.round(r.yieldQty / 30) : r.yieldQty),
        prepInstructions: [r.notes, r.timeTempTools].filter(Boolean).join(' | '),
        approved: r.status === 'Active',
        ingredients: bomLines.length > 0 ? bomLines : target.ingredients,
        updatedAt: now,
        syncedFromSopKey: r.sopId.toLowerCase(),
        sopDetails,
      };
      recipesUpdated++;
    } else {
      nextRecipes.push({
        id: recId,
        productId: `sf_${r.sopId.toLowerCase()}`,
        name: r.titleEn,
        targetType: 'SEMI_FINISHED',
        semiFinishedIngredientId: sfIng.id,
        version: 1,
        servingSizeLabel: r.portionSizeLabel,
        batchSizeQty: r.yieldQty,
        batchSizeUnit: r.yieldUnit,
        expectedYieldQty: r.yieldQty,
        actualYieldAvgQty: r.yieldQty,
        yieldPortions: Math.max(1, r.yieldQty > 50 ? Math.round(r.yieldQty / 30) : r.yieldQty),
        packagingCostPaise: 0,
        energyAllocationPaise: 50,
        labourAllocationPaise: 75,
        targetFoodCostPercent: 25,
        prepInstructions: [r.notes, r.timeTempTools].filter(Boolean).join(' | '),
        approved: r.status === 'Active',
        ingredients: bomLines,
        updatedAt: now,
        syncedFromSopKey: r.sopId.toLowerCase(),
        sopDetails,
      });
      recipesCreated++;
    }
    semiFinishedCreatedOrUpdated++;
  }

  // Also link known sheet semi-finished aliases e.g. "Sugar Syrup" -> "Sugar Syrup Base"
  const aliasLinks: Array<[string, string]> = [
    ['sugar syrup', 'sugar syrup base'],
    ['coffee decoction', 'coffee decoction base'],
    ['filter coffee decoction', 'filter coffee decoction machine'],
    ['tea decoction', 'tea decoction base'],
    ['karuppati decoction', 'karuppati palm jaggery decoction'],
    ['tamarind chutney', 'tamarind date chutney'],
  ];
  aliasLinks.forEach(([alias, target]) => {
    const found = semiFinishedIdByNormName.get(normalizeIngredientName(target));
    if (found) semiFinishedIdByNormName.set(normalizeIngredientName(alias), found);
  });

  // Step E: Upsert Finished Recipes & Deduplicated Sellable POS Menu Products
  const nextProducts = [...currentProducts];
  let menuProductsCreated = 0;
  let menuProductsUpdated = 0;

  // Map normalized finished item name -> product ID so duplicate/Costing Spec rows link to single POS Menu Product
  const productByNormName = new Map<string, number>();
  nextProducts.forEach((p, idx) => {
    productByNormName.set(normalizeIngredientName(p.name), idx);
  });

  const aiPriceMap = new Map<string, number>();
  if (applyAiPricing && aiReport?.menuPricingSuggestions) {
    aiReport.menuPricingSuggestions.forEach((s) => {
      if (s.suggestedPriceInr > 0) aiPriceMap.set(s.sopId, s.suggestedPriceInr);
    });
  }

  const finishedRows = eligibleRecipes.filter((r) => r.targetType === 'FINISHED_PRODUCT');
  const remoteSopRecipes: RemoteSopRecipe[] = [];

  for (const r of finishedRows) {
    const normTitle = normalizeIngredientName(r.titleEn);
    const recId = `rec_sop_${r.sopId.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    const pkgPaise = r.category === 'Beverages' ? 300 : r.category === 'Bakery & Doughs' ? 400 : 600;

    const regularLines = buildBomLinesForTokens(r.regularTokens, recId);
    const largeLines = buildBomLinesForTokens(r.largeTokens, recId);
    const combinedLines = [...regularLines, ...largeLines];

    // Estimate raw BOM cost in paise from resolved ingredients
    let bomCostPaise = 0;
    for (const l of regularLines) {
      const ing = nextIngredients.find((i) => i.id === l.ingredientId);
      if (ing?.pricePerStorageUnitPaise && ing.pricePerStorageUnitPaise > 0) {
        try {
          const storageQty = convertUnitQty({
            qty: l.qtyPerBatch,
            fromUnit: normalizeUnit(l.unit || ing.unit),
            toUnit: normalizeUnit(ing.storageUnit || ing.unit),
            ingredient: ing,
          });
          bomCostPaise += storageQty * ing.pricePerStorageUnitPaise;
        } catch {
          bomCostPaise += l.qtyPerBatch * ing.pricePerStorageUnitPaise;
        }
      }
    }

    const aiSuggestedInr = aiPriceMap.get(r.sopId);
    const targetFc = options.targetFoodCostPercent || r.targetFoodCostPercent || 35;
    let computedGrossPaise: number;
    if (r.explicitPriceInr !== null) {
      computedGrossPaise = Math.round(r.explicitPriceInr * 100);
    } else if (aiSuggestedInr && aiSuggestedInr > 0) {
      computedGrossPaise = Math.round(aiSuggestedInr * 100);
    } else if (bomCostPaise > 0) {
      const rawGross = ((bomCostPaise + pkgPaise) / (targetFc / 100)) * 1.05;
      computedGrossPaise = Math.max(2000, Math.round(rawGross / 500) * 500);
    } else {
      computedGrossPaise = estimateDefaultMenuPriceInr(r.category, r.subCategory, r.titleEn) * 100;
    }

    // Create / Update Sellable POS Menu Product if applicable
    let linkedProductId = `prod_sop_${r.sopId.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    const canPublishToMenu =
      !r.excludeFromMenu && (r.status === 'Active' || includeDraftsInMenu);

    if (canPublishToMenu) {
      const existingProdIdxBySku = nextProducts.findIndex(
        (p) => p.sku.toLowerCase() === r.sopId.toLowerCase() || p.id === linkedProductId
      );
      const existingProdIdxByName = productByNormName.get(normTitle);
      const existingProdIdx =
        existingProdIdxBySku >= 0
          ? existingProdIdxBySku
          : existingProdIdxByName !== undefined
          ? existingProdIdxByName
          : -1;

      const { allergens, isVeg } = inferAllergensAndVeg(
        r.titleEn,
        r.regularTokens.map((t) => t.canonicalNameEn)
      );

      const sizeOptions: ProductSizeOption[] | undefined = r.hasSizeVariants
        ? [
            { variant: 'REGULAR', label: 'Regular (90ml)', pricePaise: computedGrossPaise },
            {
              variant: 'LARGE',
              label: 'Large (130ml)',
              pricePaise: Math.round((computedGrossPaise * 1.4) / 500) * 500,
            },
          ]
        : undefined;

      if (existingProdIdx >= 0) {
        const curProd = nextProducts[existingProdIdx];
        linkedProductId = curProd.id;
        // If this row is the Costing Spec variant, prefer its precise recipeId when current has fewer BOM lines
        const curRec = nextRecipes.find((rc) => rc.id === curProd.recipeId);
        const preferNewRecipe =
          r.isCostingSpecVariant ||
          !curRec ||
          regularLines.length > (curRec.ingredients.length || 0);

        nextProducts[existingProdIdx] = {
          ...curProd,
          tamilName: curProd.tamilName === curProd.name && r.titleTa ? r.titleTa : curProd.tamilName,
          pricePaise:
            preserveExistingPrices && curProd.pricePaise > 0 && r.explicitPriceInr === null
              ? curProd.pricePaise
              : computedGrossPaise,
          recipeId: preferNewRecipe ? recId : curProd.recipeId,
          packagingCostPaise: curProd.packagingCostPaise || pkgPaise,
          allergens: curProd.allergens.length > 0 ? curProd.allergens : allergens,
          isVeg: curProd.isVeg && isVeg,
          sizeOptions: curProd.sizeOptions || sizeOptions,
        };
        menuProductsUpdated++;
      } else {
        const cleanCategory = r.subCategory.split('/').pop()?.trim() || r.category;
        const newProd: Product = {
          id: linkedProductId,
          sku: r.sopId,
          barcode: `8902${String(nextProducts.length + 101).padStart(8, '0')}`,
          name: r.titleEn,
          tamilName: r.titleTa || r.titleEn,
          category: cleanCategory,
          pricePaise: computedGrossPaise,
          taxRatePercent: 5,
          taxInclusive: true,
          recipeId: recId,
          packagingCostPaise: pkgPaise,
          description: r.notes || `${r.titleEn} (${r.portionSizeLabel})`,
          allergens,
          isVeg,
          available: r.status === 'Active',
          department: resolveProductDepartment(r.category),
          modifiers: [],
          sizeOptions,
        };
        productByNormName.set(normTitle, nextProducts.length);
        nextProducts.push(newProd);
        menuProductsCreated++;
      }
    }

    const sopDetails: RecipeSopDetails = {
      sourceId: r.sopId,
      sku: r.sopId,
      titleTa: r.titleTa,
      category: r.category,
      sellingPrice: Number((computedGrossPaise / 100).toFixed(2)),
      prepStepsEn: r.prepStepsEn,
      ccpNotesEn: r.ccpNotesEn,
      createdAt: now,
    };

    const existingRecIdx = nextRecipes.findIndex(
      (x) => x.id === recId || x.sopDetails?.sourceId === r.sopId
    );
    if (existingRecIdx >= 0) {
      const target = nextRecipes[existingRecIdx];
      nextRecipes[existingRecIdx] = {
        ...target,
        productId: linkedProductId,
        name: r.titleEn,
        servingSizeLabel: r.portionSizeLabel,
        batchSizeQty: r.yieldQty,
        batchSizeUnit: r.yieldUnit,
        expectedYieldQty: r.yieldQty,
        yieldPortions: Math.max(1, r.yieldQty),
        packagingCostPaise: pkgPaise,
        targetFoodCostPercent: targetFc,
        prepInstructions: [r.notes, r.timeTempTools].filter(Boolean).join(' | '),
        approved: r.status === 'Active',
        ingredients: combinedLines.length > 0 ? combinedLines : target.ingredients,
        updatedAt: now,
        syncedFromSopKey: r.sopId.toLowerCase(),
        sopDetails,
      };
      recipesUpdated++;
    } else {
      nextRecipes.push({
        id: recId,
        productId: linkedProductId,
        name: r.titleEn,
        targetType: 'FINISHED_PRODUCT',
        version: 1,
        servingSizeLabel: r.portionSizeLabel,
        batchSizeQty: r.yieldQty,
        batchSizeUnit: r.yieldUnit,
        expectedYieldQty: r.yieldQty,
        actualYieldAvgQty: r.yieldQty,
        yieldPortions: Math.max(1, r.yieldQty),
        packagingCostPaise: pkgPaise,
        energyAllocationPaise: 120,
        labourAllocationPaise: 150,
        targetFoodCostPercent: targetFc,
        prepInstructions: [r.notes, r.timeTempTools].filter(Boolean).join(' | '),
        approved: r.status === 'Active',
        ingredients: combinedLines,
        updatedAt: now,
        syncedFromSopKey: r.sopId.toLowerCase(),
        sopDetails,
      });
      recipesCreated++;
    }

    remoteSopRecipes.push({
      id: r.sopId,
      sku: r.sopId,
      category: r.category,
      titleEn: r.titleEn,
      titleTa: r.titleTa,
      createdAt: now,
      sellingPrice: Number((computedGrossPaise / 100).toFixed(2)),
      yieldValue: r.yieldQty,
      yieldUnit: r.yieldUnit,
      wastagePercent: 0,
      packagingCost: pkgPaise / 100,
      targetFoodCostPercent: targetFc,
      ingredients: r.regularTokens.map((t) => ({
        nameEn: t.canonicalNameEn,
        nameTa: t.canonicalNameEn,
        qty: t.qty,
        unit: t.unit,
        ratePerUnit: 0,
      })),
      prepStepsEn: r.prepStepsEn,
      ccpNotesEn: r.ccpNotesEn,
    });
  }

  // Step F: Optional Opening Stock Initialization in FIFO PurchaseBatches for 0-stock ingredients
  const nextBatches = [...currentBatches];
  let openingBatchesCreated = 0;

  if (options.initializeOpeningStockForZeroStock) {
    const stockedIngIds = new Set(
      nextBatches
        .filter((b) => b.branchId === branchId && b.remainingQty > 0 && b.status !== 'EXPIRED')
        .map((b) => b.ingredientId)
    );

    const futureAmbientExp = new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10);
    const futurePerishExp = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);

    for (const ing of nextIngredients) {
      if (ing.active === false) continue;
      if (stockedIngIds.has(ing.id)) continue;
      if (!ing.syncedFromSopKey && ing.defaultClassification === 'CLEANING_HOUSEKEEPING') continue;

      const unit = normalizeUnit(ing.storageUnit || ing.unit);
      const baseReorder = Math.max(10, ing.reorderLevel || 500);
      const openingQty =
        unit === 'nos'
          ? Math.max(20, baseReorder * 2)
          : ing.perishable
          ? Math.max(1000, baseReorder * 2)
          : Math.max(2000, baseReorder * 3);

      const unitCostPaise = ing.pricePerStorageUnitPaise || 0;
      const totalInvoicePaise = Math.round(openingQty * unitCostPaise);
      const batchId = `batch_sop_${ing.id}_${Date.now().toString(36)}`;

      nextBatches.push({
        id: batchId,
        branchId,
        ingredientId: ing.id,
        supplierId: ing.defaultClassification === 'SEMI_FINISHED' ? 'INTERNAL_KITCHEN' : 'sup_1',
        batchCode: `SOP-OPEN-${(ing.code || ing.id).slice(-6)}`,
        initialQty: openingQty,
        remainingQty: openingQty,
        unitCostPaise,
        unitCostMicroPaise: Math.round(unitCostPaise * 10000),
        originalInvoiceTotalPaise: totalInvoicePaise,
        remainingInvoiceValuePaise: totalInvoicePaise,
        receivedAt: now,
        expiryDate: ing.perishable ? futurePerishExp : futureAmbientExp,
        status: 'ACTIVE',
        sourceType: ing.defaultClassification === 'SEMI_FINISHED' ? 'PRODUCTION' : 'OPENING',
        idempotencyKey: `SOP_OPENING:${branchId}:${ing.id}`,
      });
      openingBatchesCreated++;
    }
  }

  return {
    nextIngredients,
    nextRecipes,
    nextProducts,
    nextBatches,
    nextExceptions,
    remoteSopRecipes,
    summary: {
      ingredientsCreated,
      ingredientsUpdated,
      ingredientsSegregated,
      recipesCreated,
      recipesUpdated,
      semiFinishedCreatedOrUpdated,
      menuProductsCreated,
      menuProductsUpdated,
      openingBatchesCreated,
      skippedReferenceRows: parsed.referenceRows.length,
      exceptionsLogged,
    },
  };
}
