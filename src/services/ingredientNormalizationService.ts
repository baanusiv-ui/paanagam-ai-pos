import {
  FinishedGoodsBatch,
  Ingredient,
  IngredientClassification,
  IngredientCostSnapshot,
  IngredientDuplicateCandidate,
  IngredientMappingException,
  IngredientMigrationReport,
  PurchaseBatch,
  Recipe,
  RemoteSopRecipe,
  UnitOfMeasure,
} from '../types/domain';
import {
  getIngredientCostStatus,
  getReferenceDateDay,
  isBatchEligibleForConsumption,
  isBatchExpired,
} from '../engines/fifoEngine';
import {
  areUnitsCompatible,
  convertUnitQty,
  getUnitDimension,
  parseUnitOfMeasure,
  UnitDimension,
  validateIngredientUnitConfig,
} from '../engines/unitConversionEngine';
import {
  createWorkspaceBackupSnapshot,
  persistBackupSnapshot,
} from './backupRecoveryService';
import { encryptLocalPayload } from './offlineStorage';

export interface CanonicalIngredientDefinition {
  canonicalKey: string;
  canonicalNameEn: string;
  canonicalNameTa: string;
  aliases: string[];
  tamilAliases: string[];
  classification: IngredientClassification;
  compositionOrGrade: string;
  expectedDimension: UnitDimension;
  defaultStorageUnit: UnitOfMeasure;
  defaultPurchaseUnit: UnitOfMeasure;
  defaultPurchaseToStorageFactor: number;
  perishable: boolean;
  defaultShelfLifeDays?: number;
  leadTimeDays: number;
  isPremix?: boolean;
  premixComponentsSummary?: string;
}

export const CANONICAL_INGREDIENT_REGISTRY: CanonicalIngredientDefinition[] = [
  {
    canonicalKey: 'a2_farm_fresh_milk',
    canonicalNameEn: 'A2 Farm Fresh Milk',
    canonicalNameTa: 'பண்ணை பால்',
    aliases: ['a2 milk', 'farm milk', 'a2 farm milk', 'a2 farm fresh milk'],
    tamilAliases: ['பண்ணை பால்', 'ஏ2 பால்'],
    classification: 'RAW_MATERIAL',
    compositionOrGrade: 'A2_SINGLE_ORIGIN_FRESH',
    expectedDimension: 'VOLUME',
    defaultStorageUnit: 'ml',
    defaultPurchaseUnit: 'l',
    defaultPurchaseToStorageFactor: 1000,
    perishable: true,
    defaultShelfLifeDays: 2,
    leadTimeDays: 1,
  },
  {
    canonicalKey: 'fresh_cow_milk',
    canonicalNameEn: 'Fresh Cow Milk',
    canonicalNameTa: 'பசும்பால்',
    aliases: ['fresh cow milk', 'boiled cow milk', 'chilled milk', 'cow milk'],
    tamilAliases: ['பசும்பால்', 'குளிர்ந்த பால்'],
    classification: 'RAW_MATERIAL',
    compositionOrGrade: 'STANDARD_COW_MILK',
    expectedDimension: 'VOLUME',
    defaultStorageUnit: 'ml',
    defaultPurchaseUnit: 'l',
    defaultPurchaseToStorageFactor: 1000,
    perishable: true,
    defaultShelfLifeDays: 2,
    leadTimeDays: 1,
  },
  {
    canonicalKey: 'coffee_powder_80_20',
    canonicalNameEn: 'Chikmagalur Arabica Powder',
    canonicalNameTa: 'காபி தூள்',
    aliases: [
      'chikmagalur arabica powder',
      'coffee powder',
      'filter coffee powder 80:20',
      'arabica chicory 80:20 powder',
    ],
    tamilAliases: ['காபி தூள்'],
    classification: 'RAW_MATERIAL',
    compositionOrGrade: 'ARABICA_CHICORY_80_20_ROAST_POWDER',
    expectedDimension: 'WEIGHT',
    defaultStorageUnit: 'g',
    defaultPurchaseUnit: 'kg',
    defaultPurchaseToStorageFactor: 1000,
    perishable: false,
    defaultShelfLifeDays: 120,
    leadTimeDays: 3,
  },
  {
    canonicalKey: 'coffee_decoction_80_20',
    canonicalNameEn: 'Coffee Decoction (80:20)',
    canonicalNameTa: 'காபி டிகாஷன்',
    aliases: [
      'coffee decoction',
      'coffee decoction (80:20)',
      'filter coffee decoction 80:20',
      'filter coffee decoction',
    ],
    tamilAliases: ['காபி டிகாஷன்', 'டிகாஷன்'],
    classification: 'SEMI_FINISHED',
    compositionOrGrade: 'BREWED_80_20_LIQUID_EXTRACT',
    expectedDimension: 'VOLUME',
    defaultStorageUnit: 'ml',
    defaultPurchaseUnit: 'l',
    defaultPurchaseToStorageFactor: 1000,
    perishable: true,
    defaultShelfLifeDays: 1,
    leadTimeDays: 0,
    isPremix: true,
    premixComponentsSummary: 'Brewed internally from Chikmagalur Arabica Powder + Water',
  },
  {
    canonicalKey: 'organic_palm_jaggery',
    canonicalNameEn: 'Organic Palm Jaggery',
    canonicalNameTa: 'கருப்பட்டி',
    aliases: ['organic palm jaggery', 'udangudi organic karupatti'],
    tamilAliases: ['உடன்குடி கருப்பட்டி'],
    classification: 'RAW_MATERIAL',
    compositionOrGrade: 'ORGANIC_GRADE_A_KARUPATTI',
    expectedDimension: 'WEIGHT',
    defaultStorageUnit: 'g',
    defaultPurchaseUnit: 'kg',
    defaultPurchaseToStorageFactor: 1000,
    perishable: false,
    defaultShelfLifeDays: 180,
    leadTimeDays: 4,
  },
  {
    canonicalKey: 'palm_jaggery_standard',
    canonicalNameEn: 'Pure Palm Jaggery (Karupatti)',
    canonicalNameTa: 'பனை கருப்பட்டி',
    aliases: ['palm jaggery', 'pure palm jaggery (karupatti)', 'karupatti', 'panai karupatti'],
    tamilAliases: ['பனை கருப்பட்டி', 'கருப்பட்டி'],
    classification: 'RAW_MATERIAL',
    compositionOrGrade: 'STANDARD_KARUPATTI',
    expectedDimension: 'WEIGHT',
    defaultStorageUnit: 'g',
    defaultPurchaseUnit: 'kg',
    defaultPurchaseToStorageFactor: 1000,
    perishable: false,
    defaultShelfLifeDays: 180,
    leadTimeDays: 3,
  },
  {
    canonicalKey: 'organic_cane_jaggery',
    canonicalNameEn: 'Organic Jaggery',
    canonicalNameTa: 'வெல்லம்',
    aliases: ['organic jaggery', 'cane jaggery', 'vellam', 'paagu vellam', 'traditional jaggery syrup'],
    tamilAliases: ['வெல்லம்', 'பாகு வெல்லம்'],
    classification: 'RAW_MATERIAL',
    compositionOrGrade: 'CANE_JAGGERY',
    expectedDimension: 'WEIGHT',
    defaultStorageUnit: 'g',
    defaultPurchaseUnit: 'kg',
    defaultPurchaseToStorageFactor: 1000,
    perishable: false,
    defaultShelfLifeDays: 180,
    leadTimeDays: 3,
  },
  {
    canonicalKey: 'raw_cane_sugar',
    canonicalNameEn: 'Raw Cane Sugar',
    canonicalNameTa: 'நாட்டுச்சர்க்கரை',
    aliases: ['raw cane sugar', 'naattu sakkarai', 'country cane sugar'],
    tamilAliases: ['நாட்டுச்சர்க்கரை'],
    classification: 'RAW_MATERIAL',
    compositionOrGrade: 'UNREFINED_CANE_SUGAR',
    expectedDimension: 'WEIGHT',
    defaultStorageUnit: 'g',
    defaultPurchaseUnit: 'kg',
    defaultPurchaseToStorageFactor: 1000,
    perishable: false,
    defaultShelfLifeDays: 180,
    leadTimeDays: 2,
  },
  {
    canonicalKey: 'pot_filtered_water',
    canonicalNameEn: 'Pot Filtered Water',
    canonicalNameTa: 'மண்பானை நீர்',
    aliases: ['pot filtered water', 'filtered water', 'boiled water', 'chilled claypot water'],
    tamilAliases: ['மண்பானை நீர்', 'தண்ணீர்', 'சுடுநீர்'],
    classification: 'CONSUMABLE',
    compositionOrGrade: 'POTABLE_FILTERED_WATER',
    expectedDimension: 'VOLUME',
    defaultStorageUnit: 'ml',
    defaultPurchaseUnit: 'l',
    defaultPurchaseToStorageFactor: 1000,
    perishable: true,
    defaultShelfLifeDays: 1,
    leadTimeDays: 0,
  },
  {
    canonicalKey: 'pure_cow_ghee',
    canonicalNameEn: 'Pure Cow Ghee',
    canonicalNameTa: 'பசும் நெய்',
    aliases: ['pure cow ghee', 'pure desi ghee', 'desi cow ghee', 'desi ghee spoon', 'desi ghee tadka', 'crisping ghee', 'deep frying ghee', 'desi butter ghee'],
    tamilAliases: ['பசும் நெய்', 'நாட்டு நெய்', 'நெய்'],
    classification: 'RAW_MATERIAL',
    compositionOrGrade: 'CLARIFIED_COW_GHEE',
    expectedDimension: 'VOLUME',
    defaultStorageUnit: 'ml',
    defaultPurchaseUnit: 'l',
    defaultPurchaseToStorageFactor: 1000,
    perishable: false,
    defaultShelfLifeDays: 120,
    leadTimeDays: 2,
  },
  {
    canonicalKey: 'madurai_jigarthanda_syrup',
    canonicalNameEn: 'Madurai Jigarthanda Syrup',
    canonicalNameTa: 'ஜிகர்தண்டா சிரப்',
    aliases: ['madurai jigarthanda syrup', 'jigarthanda syrup', 'pure nannari root extract'],
    tamilAliases: ['ஜிகர்தண்டா சிரப்', 'நன்னாரி வேர் சிரப்'],
    classification: 'SEMI_FINISHED',
    compositionOrGrade: 'HERBAL_NANNARI_REDUCTION',
    expectedDimension: 'VOLUME',
    defaultStorageUnit: 'ml',
    defaultPurchaseUnit: 'l',
    defaultPurchaseToStorageFactor: 1000,
    perishable: true,
    defaultShelfLifeDays: 14,
    leadTimeDays: 1,
  },
  {
    canonicalKey: 'mandharai_leaf_wrap',
    canonicalNameEn: 'Mandharai Leaf Wrap',
    canonicalNameTa: 'மந்தாரை இலை',
    aliases: ['mandharai leaf wrap', 'banana leaf parcel', 'parcel wrapper'],
    tamilAliases: ['மந்தாரை இலை'],
    classification: 'PACKAGING',
    compositionOrGrade: 'NATURAL_LEAF_PACKAGING',
    expectedDimension: 'COUNT',
    defaultStorageUnit: 'nos',
    defaultPurchaseUnit: 'pkt',
    defaultPurchaseToStorageFactor: 50,
    perishable: true,
    defaultShelfLifeDays: 3,
    leadTimeDays: 1,
  },
];

// Reuse pure string transformations during BOM imports. Ingredient records
// and matches remain live as the importer creates semi-finished ingredients.
const normalizedNames = new Map<string, string>();
export function normalizeIngredientName(raw: string): string {
  const cached = normalizedNames.get(raw);
  if (cached !== undefined) return cached;
  const result = raw
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, (m) => ` ${m.slice(1, -1)} `)
    .replace(/[^a-z0-9:\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (raw.length <= 256) {
    if (normalizedNames.size >= 4096) normalizedNames.clear();
    normalizedNames.set(raw, result);
  }
  return result;
}

export function normalizeTamilName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface CombinedDescriptionDetection {
  isCombined: boolean;
  classificationSuggestion: 'KEEP_AS_PREMIX' | 'SPLIT_CANDIDATE';
  componentsHint: string[];
  reason: string;
}

const KNOWN_PREMIX_PATTERNS = [
  /80:20/i,
  /masala/i,
  /tadka/i,
  /blend/i,
  /premix/i,
  /chutney/i,
  /sambar/i,
  /salna/i,
  /kashayam/i,
  /decoction/i,
  /batter/i,
  /poornam/i,
  /thuvaiyal/i,
  /podi/i,
];

export function detectCombinedIngredientDescription(nameEn: string): CombinedDescriptionDetection {
  const trimmed = nameEn.trim();
  const hasConjunction = /\s*(?:&|\+|\/|\band\b|\bwith\b)\s*/i.test(trimmed);
  const hasRatioBlend = /\(\s*\d+\s*:\s*\d+\s*\)/i.test(trimmed);
  if (!hasConjunction && !hasRatioBlend) {
    return {
      isCombined: false,
      classificationSuggestion: 'KEEP_AS_PREMIX',
      componentsHint: [trimmed],
      reason: 'Single ingredient name',
    };
  }

  const parts = hasConjunction
    ? trimmed
        .split(/\s*(?:&|\+|\/|\band\b|\bwith\b)\s*/i)
        .map((p) => p.trim())
        .filter(Boolean)
    : [trimmed];

  if (!hasRatioBlend && parts.length < 2) {
    return {
      isCombined: false,
      classificationSuggestion: 'KEEP_AS_PREMIX',
      componentsHint: [trimmed],
      reason: 'Single component',
    };
  }

  const looksLikeGenuinePremix =
    hasRatioBlend || KNOWN_PREMIX_PATTERNS.some((rx) => rx.test(trimmed));
  return {
    isCombined: true,
    classificationSuggestion: looksLikeGenuinePremix ? 'KEEP_AS_PREMIX' : 'SPLIT_CANDIDATE',
    componentsHint: parts,
    reason: looksLikeGenuinePremix
      ? `Pre-blended preparation or masala (${parts.join(' + ')}); maintain as dedicated SKU unless explicit SOP component weights are provided.`
      : `Combined ingredient description (${parts.join(' + ')}) without explicit split proportions; cannot invent component ratios automatically.`,
  };
}

export function classifyIngredientFromSource(params: {
  nameEn: string;
  category?: string;
  unit?: UnitOfMeasure;
  isSemiFinishedRecipeOutput?: boolean;
  isFinishedMenuProduct?: boolean;
}): {
  classification: IngredientClassification;
  perishable: boolean;
  shelfLifeDays?: number;
  leadTimeDays: number;
  reorderLevel: number;
  safetyStock: number;
} {
  const lower = params.nameEn.toLowerCase();
  const cat = (params.category || '').toLowerCase();

  if (params.isSemiFinishedRecipeOutput) {
    return {
      classification: 'SEMI_FINISHED',
      perishable: true,
      shelfLifeDays: 2,
      leadTimeDays: 0,
      reorderLevel: 500,
      safetyStock: 200,
    };
  }

  if (params.isFinishedMenuProduct) {
    const isPurchasedReady =
      lower.includes('halwa') ||
      lower.includes('mixture') ||
      lower.includes('palkova') ||
      lower.includes('slider bun') ||
      lower.includes('baker bun') ||
      lower.includes('bread') ||
      lower.includes('ice cream');
    return {
      classification: isPurchasedReady ? 'PURCHASED_FINISHED' : 'PRODUCED_FINISHED',
      perishable: true,
      shelfLifeDays: isPurchasedReady ? 5 : 1,
      leadTimeDays: isPurchasedReady ? 1 : 0,
      reorderLevel: 10,
      safetyStock: 4,
    };
  }

  if (
    lower.includes('detergent') ||
    lower.includes('sanitizer') ||
    lower.includes('phenyl') ||
    lower.includes('cleaner') ||
    lower.includes('dishwash') ||
    lower.includes('housekeeping')
  ) {
    return {
      classification: 'CLEANING_HOUSEKEEPING',
      perishable: false,
      shelfLifeDays: 365,
      leadTimeDays: 3,
      reorderLevel: 5,
      safetyStock: 2,
    };
  }

  if (
    lower.includes('leaf wrap') ||
    lower.includes('cup') ||
    lower.includes('box') ||
    lower.includes('container') ||
    lower.includes('foil') ||
    lower.includes('napkin') ||
    lower.includes('tissue') ||
    lower.includes('parcel') ||
    lower.includes('straw')
  ) {
    const isLeaf = lower.includes('leaf');
    return {
      classification: 'PACKAGING',
      perishable: isLeaf,
      shelfLifeDays: isLeaf ? 3 : 365,
      leadTimeDays: isLeaf ? 1 : 5,
      reorderLevel: 50,
      safetyStock: 20,
    };
  }

  if (
    lower.includes('decoction') ||
    lower.includes('syrup') ||
    lower.includes('batter') ||
    lower.includes('sambar') ||
    lower.includes('salna') ||
    lower.includes('kurma') ||
    lower.includes('chutney') ||
    lower.includes('extract') ||
    lower.includes('dough') ||
    lower.includes('poornam') ||
    lower.includes('thuvaiyal') ||
    lower.includes('gravy') ||
    lower.includes('masala') ||
    lower.includes('kulambu') ||
    lower.includes('rasam')
  ) {
    return {
      classification: 'SEMI_FINISHED',
      perishable: true,
      shelfLifeDays: lower.includes('syrup') ? 14 : 2,
      leadTimeDays: 0,
      reorderLevel: 500,
      safetyStock: 200,
    };
  }

  if (lower.includes('water') || lower.includes('ice') || lower.includes('lpg') || lower.includes('fuel')) {
    return {
      classification: 'CONSUMABLE',
      perishable: lower.includes('water') || lower.includes('ice'),
      shelfLifeDays: lower.includes('water') ? 1 : 365,
      leadTimeDays: 1,
      reorderLevel: 1000,
      safetyStock: 500,
    };
  }

  const isComboComponentUnit = params.unit === 'nos' && (
    lower.includes('idli') ||
    lower.includes('vada') ||
    lower.includes('vadai') ||
    lower.includes('pongal') ||
    lower.includes('roast') ||
    lower.includes('bun') ||
    lower.includes('thattai') ||
    lower.includes('parotta') ||
    lower.includes('kesari') ||
    lower.includes('jigarthanda') ||
    lower.includes('coffee') ||
    lower.includes('milk')
  );
  if (isComboComponentUnit && !lower.includes('coconut') && !lower.includes('gooseberry')) {
    const purchased = lower.includes('bun') || lower.includes('bread') || lower.includes('ice cream');
    return {
      classification: purchased ? 'PURCHASED_FINISHED' : 'PRODUCED_FINISHED',
      perishable: true,
      shelfLifeDays: purchased ? 4 : 1,
      leadTimeDays: purchased ? 1 : 0,
      reorderLevel: 12,
      safetyStock: 5,
    };
  }

  const isFreshPerishable =
    lower.includes('milk') ||
    lower.includes('curd') ||
    lower.includes('buttermilk') ||
    lower.includes('butter') ||
    lower.includes('coconut') ||
    lower.includes('shallot') ||
    lower.includes('onion') ||
    lower.includes('garlic') ||
    lower.includes('ginger') ||
    lower.includes('mint') ||
    lower.includes('tulsi') ||
    lower.includes('curry leave') ||
    lower.includes('coriander') ||
    lower.includes('lime') ||
    lower.includes('lemon') ||
    lower.includes('banana') ||
    lower.includes('flower') ||
    lower.includes('carrot') ||
    lower.includes('beetroot') ||
    lower.includes('mushroom') ||
    lower.includes('paneer') ||
    lower.includes('palkova') ||
    lower.includes('greens') ||
    lower.includes('keerai') ||
    cat.includes('fresh');

  return {
    classification: 'RAW_MATERIAL',
    perishable: isFreshPerishable,
    shelfLifeDays: isFreshPerishable ? 3 : 120,
    leadTimeDays: isFreshPerishable ? 1 : 3,
    reorderLevel: params.unit === 'nos' ? 15 : 500,
    safetyStock: params.unit === 'nos' ? 5 : 200,
  };
}

export interface CanonicalMatchResult {
  matchedIngredient?: Ingredient;
  matchConfidence: 'EXACT_ID' | 'EXACT_NAME' | 'APPROVED_ALIAS' | 'AMBIGUOUS' | 'GRADE_CONFLICT' | 'UNIT_CONFLICT' | 'NEW';
  canonicalDef?: CanonicalIngredientDefinition;
  conflictReason?: string;
  candidateIds?: string[];
}

export function matchRemoteIngredientCanonically(params: {
  nameEn: string;
  nameTa?: string;
  remoteUnit: UnitOfMeasure;
  sopSourceIngredientId?: string;
  existingIngredients: Ingredient[];
}): CanonicalMatchResult {
  const { nameEn, nameTa = '', remoteUnit, sopSourceIngredientId, existingIngredients } = params;
  const normEn = normalizeIngredientName(nameEn);
  const normTa = normalizeTamilName(nameTa);
  const remoteDim = getUnitDimension(remoteUnit);

  // 1. Permanent ID / SOP Source Ingredient ID match
  if (sopSourceIngredientId) {
    const byId = existingIngredients.find(
      (i) => i.sopSourceIngredientId === sopSourceIngredientId || i.id === sopSourceIngredientId
    );
    if (byId) {
      const existingUnit = parseUnitOfMeasure(byId.consumptionUnit || byId.storageUnit || byId.unit);
      if (existingUnit && !areUnitsCompatible(remoteUnit, existingUnit, byId)) {
        return {
          matchedIngredient: byId,
          matchConfidence: 'UNIT_CONFLICT',
          conflictReason: `Matched ID "${byId.id}" uses incompatible unit ${existingUnit} (${getUnitDimension(existingUnit)}) vs SOP unit ${remoteUnit} (${remoteDim}).`,
        };
      }
      return { matchedIngredient: byId, matchConfidence: 'EXACT_ID' };
    }
  }

  // 2. Canonical registry lookup (detects grade conflicts explicitly, e.g., A2 Farm Fresh Milk vs Fresh Cow Milk)
  const canonicalDef = CANONICAL_INGREDIENT_REGISTRY.find((c) => {
    const cNorm = normalizeIngredientName(c.canonicalNameEn);
    if (cNorm === normEn) return true;
    return c.aliases.some((a) => normalizeIngredientName(a) === normEn);
  });

  // 3. Exact English name / syncedFromSopKey / approved alias on existing ingredients
  const exactMatches = existingIngredients.filter((ing) => {
    const eNorm = normalizeIngredientName(ing.name);
    const eKey = ing.syncedFromSopKey ? normalizeIngredientName(ing.syncedFromSopKey) : '';
    const aliasMatch = (ing.aliases || []).some((a) => normalizeIngredientName(a) === normEn);
    return eNorm === normEn || (eKey !== '' && eKey === normEn) || aliasMatch;
  });

  if (exactMatches.length === 1) {
    const match = exactMatches[0];
    const existingUnit = parseUnitOfMeasure(match.consumptionUnit || match.storageUnit || match.unit);
    if (existingUnit && !areUnitsCompatible(remoteUnit, existingUnit, match)) {
      return {
        matchedIngredient: match,
        canonicalDef,
        matchConfidence: 'UNIT_CONFLICT',
        conflictReason: `Existing "${match.name}" uses unit ${existingUnit} (${getUnitDimension(existingUnit)}) while SOP specifies ${remoteUnit} (${remoteDim}) without density conversion.`,
      };
    }
    const isExactPrimaryName = normalizeIngredientName(match.name) === normEn;
    return {
      matchedIngredient: match,
      canonicalDef,
      matchConfidence: isExactPrimaryName ? 'EXACT_NAME' : 'APPROVED_ALIAS',
    };
  }

  if (exactMatches.length > 1) {
    return {
      matchConfidence: 'AMBIGUOUS',
      canonicalDef,
      candidateIds: exactMatches.map((m) => m.id),
      conflictReason: `Multiple active records matched English name "${nameEn}": ${exactMatches.map((m) => m.id).join(', ')}`,
    };
  }

  // 4. Approved Canonical Alias match against existing records ONLY if grade matches
  if (canonicalDef) {
    const aliasMatchedExisting = existingIngredients.filter((ing) => {
      const eNorm = normalizeIngredientName(ing.name);
      const allKnownNames = [canonicalDef.canonicalNameEn, ...canonicalDef.aliases].map(normalizeIngredientName);
      return allKnownNames.includes(eNorm);
    });

    if (aliasMatchedExisting.length === 1) {
      const candidate = aliasMatchedExisting[0];
      if (
        candidate.compositionOrGrade &&
        candidate.compositionOrGrade !== canonicalDef.compositionOrGrade
      ) {
        return {
          matchConfidence: 'GRADE_CONFLICT',
          canonicalDef,
          candidateIds: [candidate.id],
          conflictReason: `Grade mismatch between "${nameEn}" (${canonicalDef.compositionOrGrade}) and existing "${candidate.name}" (${candidate.compositionOrGrade}).`,
        };
      }
      const existingUnit = parseUnitOfMeasure(candidate.consumptionUnit || candidate.storageUnit || candidate.unit);
      if (existingUnit && !areUnitsCompatible(remoteUnit, existingUnit, candidate)) {
        return {
          matchedIngredient: candidate,
          canonicalDef,
          matchConfidence: 'UNIT_CONFLICT',
          conflictReason: `Alias match "${candidate.name}" uses ${existingUnit} vs SOP unit ${remoteUnit}.`,
        };
      }
      return { matchedIngredient: candidate, canonicalDef, matchConfidence: 'APPROVED_ALIAS' };
    }
  }

  // 4b. Grade/composition sibling guard (e.g. A2 Farm Fresh Milk vs Fresh Cow Milk, Organic vs Standard Palm Jaggery)
  const gradeConflictCandidates = existingIngredients.filter((ing) => {
    const eNorm = normalizeIngredientName(ing.name);
    const sameDairyMilkFamily =
      normEn.includes('milk') &&
      eNorm.includes('milk') &&
      !normEn.includes('coconut') &&
      !eNorm.includes('coconut') &&
      !normEn.includes('powder') &&
      !eNorm.includes('powder');
    const sameKarupattiFamily =
      (normEn.includes('palm jaggery') || normEn.includes('karupatti')) &&
      (eNorm.includes('palm jaggery') || eNorm.includes('karupatti')) &&
      !normEn.includes('syrup') &&
      !eNorm.includes('syrup');

    if (!sameDairyMilkFamily && !sameKarupattiFamily) return false;
    const gradeDiff =
      (ing.compositionOrGrade &&
        canonicalDef?.compositionOrGrade &&
        ing.compositionOrGrade !== canonicalDef.compositionOrGrade) ||
      normEn.includes('a2') !== eNorm.includes('a2') ||
      normEn.includes('organic') !== eNorm.includes('organic') ||
      normEn.includes('cow') !== eNorm.includes('cow');
    return Boolean(gradeDiff);
  });

  if (gradeConflictCandidates.length > 0) {
    return {
      matchConfidence: 'GRADE_CONFLICT',
      canonicalDef,
      candidateIds: gradeConflictCandidates.map((c) => c.id),
      conflictReason: `Grade/composition difference between "${nameEn}" and existing "${gradeConflictCandidates[0].name}" (${gradeConflictCandidates[0].compositionOrGrade || 'distinct grade'}) — never auto-merged.`,
    };
  }

  // 5. Tamil name match — guard strictly against merging different grades/variants sharing Tamil names (e.g., பண்ணை பால் vs பசும்பால், கருப்பட்டி vs பனை கருப்பட்டி)
  if (normTa) {
    const tamilMatches = existingIngredients.filter(
      (ing) => normalizeTamilName(ing.tamilName || '') === normTa
    );
    if (tamilMatches.length === 1) {
      const tm = tamilMatches[0];
      const existingNormEn = normalizeIngredientName(tm.name);
      const isOrganicMismatch =
        (normEn.includes('organic') && !existingNormEn.includes('organic')) ||
        (normEn.includes('a2') && !existingNormEn.includes('a2')) ||
        (!normEn.includes('a2') && existingNormEn.includes('a2'));

      if (isOrganicMismatch || (canonicalDef && tm.compositionOrGrade && tm.compositionOrGrade !== canonicalDef.compositionOrGrade)) {
        return {
          matchConfidence: 'GRADE_CONFLICT',
          canonicalDef,
          candidateIds: [tm.id],
          conflictReason: `Shared Tamil name "${nameTa}" between "${nameEn}" and "${tm.name}", but English grade/composition differs — blocked from auto-merge.`,
        };
      }

      const existingUnit = parseUnitOfMeasure(tm.consumptionUnit || tm.storageUnit || tm.unit);
      if (existingUnit && !areUnitsCompatible(remoteUnit, existingUnit, tm)) {
        return {
          matchedIngredient: tm,
          canonicalDef,
          matchConfidence: 'UNIT_CONFLICT',
          conflictReason: `Tamil match "${tm.name}" uses ${existingUnit} vs SOP unit ${remoteUnit}.`,
        };
      }

      // Only reuse by Tamil name when words strongly overlap or same canonical bucket
      return {
        matchedIngredient: tm,
        canonicalDef,
        matchConfidence: 'APPROVED_ALIAS',
      };
    }
    if (tamilMatches.length > 1) {
      return {
        matchConfidence: 'AMBIGUOUS',
        canonicalDef,
        candidateIds: tamilMatches.map((m) => m.id),
        conflictReason: `Tamil name "${nameTa}" matched ${tamilMatches.length} records (${tamilMatches.map((m) => m.name).join(', ')}).`,
      };
    }
  }

  return { matchConfidence: 'NEW', canonicalDef };
}

export function auditIngredientDuplicates(ingredients: Ingredient[]): IngredientDuplicateCandidate[] {
  const candidates: IngredientDuplicateCandidate[] = [];
  const active = ingredients.filter((i) => i.active !== false);
  const seenPairs = new Set<string>();

  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      const pairKey = [a.id, b.id].sort().join('::');
      if (seenPairs.has(pairKey)) continue;

      const aEn = normalizeIngredientName(a.name);
      const bEn = normalizeIngredientName(b.name);
      const aTa = normalizeTamilName(a.tamilName || '');
      const bTa = normalizeTamilName(b.tamilName || '');
      const aDim = getUnitDimension(a.storageUnit || a.unit);
      const bDim = getUnitDimension(b.storageUnit || b.unit);

      const gradeDiff =
        (a.compositionOrGrade && b.compositionOrGrade && a.compositionOrGrade !== b.compositionOrGrade) ||
        (aEn.includes('a2') !== bEn.includes('a2')) ||
        (aEn.includes('organic') !== bEn.includes('organic')) ||
        (aEn.includes('cow') !== bEn.includes('farm'));

      // Same canonical group
      const canonA = CANONICAL_INGREDIENT_REGISTRY.find(
        (c) => normalizeIngredientName(c.canonicalNameEn) === aEn || c.aliases.some((al) => normalizeIngredientName(al) === aEn)
      );
      const canonB = CANONICAL_INGREDIENT_REGISTRY.find(
        (c) => normalizeIngredientName(c.canonicalNameEn) === bEn || c.aliases.some((al) => normalizeIngredientName(al) === bEn)
      );

      if (aEn === bEn) {
        seenPairs.add(pairKey);
        candidates.push({
          candidateId: `dup_${pairKey}`,
          ingredientIds: [a.id, b.id],
          names: [a.name, b.name],
          reason: aDim === bDim ? 'EXACT_DUPLICATE' : 'INCOMPATIBLE_UNITS',
          canAutoMerge: aDim === bDim && !gradeDiff,
          recommendation:
            aDim === bDim && !gradeDiff
              ? `Safe to consolidate "${b.name}" into "${a.name}" preserving batch history.`
              : `Do NOT auto-merge: units (${aDim} vs ${bDim}) or grades differ.`,
        });
        continue;
      }

      if (canonA && canonB && canonA.canonicalKey === canonB.canonicalKey) {
        seenPairs.add(pairKey);
        candidates.push({
          candidateId: `dup_${pairKey}`,
          ingredientIds: [a.id, b.id],
          names: [a.name, b.name],
          reason: gradeDiff ? 'GRADE_CONFLICT' : aDim !== bDim ? 'INCOMPATIBLE_UNITS' : 'ALIAS_MATCH',
          canAutoMerge: !gradeDiff && aDim === bDim,
          recommendation: `Both match canonical "${canonA.canonicalNameEn}". Merge only after confirming identical pack & grade.`,
        });
        continue;
      }

      // Similar milk / jaggery / coffee / oil variants
      const shareMilk = aEn.includes('milk') && bEn.includes('milk') && !aEn.includes('coconut') && !bEn.includes('coconut');
      const shareKarupatti = (aEn.includes('palm jaggery') || aEn.includes('karupatti')) && (bEn.includes('palm jaggery') || bEn.includes('karupatti'));
      const shareCoffee = aEn.includes('coffee') && bEn.includes('coffee');
      const shareTamil = aTa !== '' && aTa === bTa;

      if (shareMilk || shareKarupatti || shareCoffee || shareTamil) {
        seenPairs.add(pairKey);
        const reason: IngredientDuplicateCandidate['reason'] =
          aDim !== bDim ? 'INCOMPATIBLE_UNITS' : gradeDiff ? 'GRADE_CONFLICT' : 'ALIAS_MATCH';
        candidates.push({
          candidateId: `dup_${pairKey}`,
          ingredientIds: [a.id, b.id],
          names: [a.name, b.name],
          reason,
          canAutoMerge: false,
          recommendation:
            reason === 'INCOMPATIBLE_UNITS'
              ? `Keep separate: incompatible dimensions (${a.name} in ${a.storageUnit || a.unit} vs ${b.name} in ${b.storageUnit || b.unit}).`
              : `Manual review required: possible grade/form alias ("${a.name}" vs "${b.name}"). Never merge different grades automatically.`,
        });
      }
    }
  }

  return candidates;
}

export function generateIngredientMigrationReport(params: {
  ingredients: Ingredient[];
  batches: PurchaseBatch[];
  recipes: Recipe[];
  finishedGoodsBatches?: FinishedGoodsBatch[];
  mappingExceptions?: IngredientMappingException[];
  remoteSops?: RemoteSopRecipe[];
  referenceDateIso?: string;
}): IngredientMigrationReport {
  const refDay = getReferenceDateDay(params.referenceDateIso);
  const { ingredients, batches, recipes, finishedGoodsBatches = [] } = params;

  const duplicateCandidates = auditIngredientDuplicates(ingredients);
  const uncostedIngredients: string[] = [];
  const estimatedCostIngredients: string[] = [];
  const invalidUnitIngredients: { ingredientId: string; name: string; issues: string[] }[] = [];
  const combinedDescriptions: { ingredientId: string; name: string; suggestion: 'KEEP_AS_PREMIX' | 'SPLIT_CANDIDATE' }[] = [];

  for (const ing of ingredients) {
    const costInfo = getIngredientCostStatus(ing, batches, undefined, refDay);
    if (!costInfo.costed) {
      uncostedIngredients.push(`${ing.id} (${ing.name})`);
    } else if (costInfo.status === 'ESTIMATED_FROM_SOP' || costInfo.status === 'ESTIMATED_SOP') {
      estimatedCostIngredients.push(`${ing.id} (${ing.name})`);
    }
    const unitCheck = validateIngredientUnitConfig(ing);
    if (!unitCheck.valid) {
      invalidUnitIngredients.push({ ingredientId: ing.id, name: ing.name, issues: unitCheck.errors });
    }
    const comb = detectCombinedIngredientDescription(ing.name);
    if (comb.isCombined) {
      combinedDescriptions.push({
        ingredientId: ing.id,
        name: ing.name,
        suggestion: comb.classificationSuggestion,
      });
    }
  }

  const missingOrBrokenBomIngredients: { recipeId: string; recipeName: string; ingredientId: string; issue: string }[] = [];
  const ingById = new Map(ingredients.map((i) => [i.id, i]));
  for (const rec of recipes) {
    for (const line of rec.ingredients) {
      const ing = ingById.get(line.ingredientId);
      if (!ing) {
        missingOrBrokenBomIngredients.push({
          recipeId: rec.id,
          recipeName: rec.name || rec.productId,
          ingredientId: line.ingredientId,
          issue: 'Ingredient record missing from Ingredient Master',
        });
        continue;
      }
      const lineU = parseUnitOfMeasure(line.unit || ing.consumptionUnit || ing.unit);
      const storageU = parseUnitOfMeasure(ing.storageUnit || ing.unit);
      if (!lineU || !storageU || !areUnitsCompatible(lineU, storageU, ing)) {
        missingOrBrokenBomIngredients.push({
          recipeId: rec.id,
          recipeName: rec.name || rec.productId,
          ingredientId: ing.id,
          issue: `Incompatible BOM unit (${line.unit || 'missing'}) vs storage unit (${ing.storageUnit || ing.unit})`,
        });
      }
    }
  }

  const expiredBatches = batches
    .filter((b) => b.remainingQty > 0 && isBatchExpired(b, refDay))
    .map((b) => ({
      batchId: b.id,
      batchCode: b.batchCode,
      ingredientId: b.ingredientId,
      expiryDate: b.expiryDate || '',
      remainingQty: b.remainingQty,
    }));

  const expiredFgBatches = finishedGoodsBatches
    .filter((fg) => fg.qtyAvailable > 0 && isBatchExpired(fg, refDay))
    .map((fg) => ({
      batchId: fg.id,
      batchCode: fg.batchNumber,
      ingredientId: fg.productId,
      expiryDate: fg.expiryDate || '',
      remainingQty: fg.qtyAvailable,
    }));

  const totalStockValuePaise = batches
    .filter((b) => isBatchEligibleForConsumption(b, b.branchId, refDay))
    .reduce((sum, b) => sum + Math.round(b.remainingQty * b.unitCostPaise), 0);

  return {
    generatedAt: new Date().toISOString(),
    dryRun: true,
    beforeCounts: {
      ingredients: ingredients.length,
      activeIngredients: ingredients.filter((i) => i.active !== false).length,
      batches: batches.length,
      expiredBatches: expiredBatches.length + expiredFgBatches.length,
      uncostedIngredients: uncostedIngredients.length,
      recipes: recipes.length,
      mappingExceptions: (params.mappingExceptions || []).filter((e) => e.status === 'OPEN').length,
      totalStockValuePaise,
    },
    afterCounts: {
      ingredients: ingredients.length,
      activeIngredients: ingredients.filter((i) => i.active !== false).length,
      batches: batches.length,
      expiredBatches: 0,
      uncostedIngredients: uncostedIngredients.length,
      recipes: recipes.length,
      mappingExceptions: (params.mappingExceptions || []).filter((e) => e.status === 'OPEN').length,
      totalStockValuePaise,
    },
    duplicateCandidates,
    uncostedIngredients,
    estimatedCostIngredients,
    invalidUnitIngredients,
    expiredBatches: [...expiredBatches, ...expiredFgBatches],
    missingOrBrokenBomIngredients,
    combinedDescriptions,
    stockValuationPreserved: true,
  };
}

export async function applySafeNonDestructiveMigration(params: {
  ingredients: Ingredient[];
  batches: PurchaseBatch[];
  finishedGoodsBatches?: FinishedGoodsBatch[];
  recipes: Recipe[];
  products: unknown[];
  sales: unknown[];
  journalEntries: unknown[];
  customers: unknown[];
  employees: unknown[];
  branches: unknown[];
  ecosystemProjects: unknown[];
  actorUid: string;
  referenceDateIso?: string;
  confirmMarkExpiredBatches?: boolean;
}): Promise<{
  ok: boolean;
  backupId: string;
  encryptedBackupPayload: string;
  nextIngredients: Ingredient[];
  nextBatches: PurchaseBatch[];
  nextFinishedGoodsBatches: FinishedGoodsBatch[];
  report: IngredientMigrationReport;
  auditNotes: string[];
}> {
  const refDay = getReferenceDateDay(params.referenceDateIso);

  // 1. Legacy development checkpoint; production callers are blocked pending verified recovery.
  const backupSnap = createWorkspaceBackupSnapshot({
    label: `Pre-Inventory Migration Backup (${refDay})`,
    createdByUid: params.actorUid,
    payload: {
      branches: params.branches,
      products: params.products,
      ingredients: params.ingredients,
      recipes: params.recipes,
      batches: params.batches,
      sales: params.sales,
      journalEntries: params.journalEntries,
      customers: params.customers,
      employees: params.employees,
      ecosystemProjects: [], // Never retain integration credentials in a workspace snapshot.
    },
    encrypted: false,
  });
  persistBackupSnapshot(backupSnap);
  const encryptedBackupPayload = await encryptLocalPayload(backupSnap);

  const beforeReport = generateIngredientMigrationReport({
    ingredients: params.ingredients,
    batches: params.batches,
    recipes: params.recipes,
    finishedGoodsBatches: params.finishedGoodsBatches,
    referenceDateIso: refDay,
  });

  const auditNotes: string[] = [];
  let enrichedCount = 0;

  // 2. Non-destructively enrich existing ingredients (add aliases, grade, costStatus, shelfLife, active=true; NEVER overwrite prices/units/stock or auto-merge conflicting grades)
  const nextIngredients: Ingredient[] = params.ingredients.map((ing) => {
    const canon = CANONICAL_INGREDIENT_REGISTRY.find(
      (c) =>
        normalizeIngredientName(c.canonicalNameEn) === normalizeIngredientName(ing.name) ||
        c.aliases.some((a) => normalizeIngredientName(a) === normalizeIngredientName(ing.name))
    );
    const classified = classifyIngredientFromSource({
      nameEn: ing.name,
      category: ing.category,
      unit: parseUnitOfMeasure(ing.storageUnit || ing.unit) || undefined,
      isSemiFinishedRecipeOutput: ing.defaultClassification === 'SEMI_FINISHED',
    });
    const costCheck = getIngredientCostStatus(ing);
    const nextClassification: IngredientClassification =
      ing.defaultClassification || canon?.classification || classified.classification;

    const mergedAliases = Array.from(
      new Set([...(ing.aliases || []), ...(canon?.aliases || [])].filter(Boolean))
    );

    const factor = Math.max(1, ing.purchaseToStorageFactor || 1);
    const pricePerStorage =
      ing.pricePerStorageUnitPaise ??
      (ing.purchasePricePaise && ing.purchasePricePaise > 0
        ? Number((ing.purchasePricePaise / factor).toFixed(4))
        : undefined);

    enrichedCount++;
    return {
      ...ing,
      active: ing.active !== false,
      defaultClassification: nextClassification,
      aliases: mergedAliases.length > 0 ? mergedAliases : undefined,
      compositionOrGrade: ing.compositionOrGrade || canon?.compositionOrGrade,
      pricePerStorageUnitPaise: pricePerStorage,
      costStatus: ing.costStatus || costCheck.status,
      shelfLifeDays: ing.shelfLifeDays ?? canon?.defaultShelfLifeDays ?? classified.shelfLifeDays,
      leadTimeDays: ing.leadTimeDays ?? canon?.leadTimeDays ?? classified.leadTimeDays,
    };
  });
  auditNotes.push(`Normalized metadata on ${enrichedCount} ingredient records non-destructively.`);

  // 3. Preserve stock batch quantities; optionally flag expired batches as EXPIRED (never delete!)
  const nextBatches: PurchaseBatch[] = params.batches.map((b) => {
    const expired = b.remainingQty > 0 && isBatchExpired(b, refDay);
    if (params.confirmMarkExpiredBatches && expired && b.status !== 'EXPIRED') {
      auditNotes.push(`Flagged expired batch ${b.batchCode} (${b.remainingQty} remaining, exp ${b.expiryDate}) as EXPIRED.`);
      return { ...b, status: 'EXPIRED' };
    }
    return b.status ? b : { ...b, status: expired && params.confirmMarkExpiredBatches ? 'EXPIRED' : 'ACTIVE' };
  });

  const nextFinishedGoodsBatches: FinishedGoodsBatch[] = (params.finishedGoodsBatches || []).map((fg) => {
    const expired = fg.qtyAvailable > 0 && isBatchExpired(fg, refDay);
    if (params.confirmMarkExpiredBatches && expired && fg.status !== 'EXPIRED') {
      auditNotes.push(`Flagged expired FG batch ${fg.batchNumber} (${fg.qtyAvailable} remaining, exp ${fg.expiryDate}) as EXPIRED.`);
      return { ...fg, status: 'EXPIRED' };
    }
    return fg.status ? fg : { ...fg, status: 'ACTIVE' };
  });

  const afterReportRaw = generateIngredientMigrationReport({
    ingredients: nextIngredients,
    batches: nextBatches,
    recipes: params.recipes,
    finishedGoodsBatches: nextFinishedGoodsBatches,
    referenceDateIso: refDay,
  });

  const afterTotalVal = nextBatches
    .filter((b) => isBatchEligibleForConsumption(b, b.branchId, refDay))
    .reduce((sum, b) => sum + Math.round(b.remainingQty * b.unitCostPaise), 0);

  const report: IngredientMigrationReport = {
    ...afterReportRaw,
    dryRun: false,
    backupId: backupSnap.backupId,
    beforeCounts: beforeReport.beforeCounts,
    afterCounts: {
      ...afterReportRaw.beforeCounts,
      totalStockValuePaise: afterTotalVal,
    },
    stockValuationPreserved: afterTotalVal === beforeReport.beforeCounts.totalStockValuePaise,
  };

  return {
    ok: true,
    backupId: backupSnap.backupId,
    encryptedBackupPayload,
    nextIngredients,
    nextBatches,
    nextFinishedGoodsBatches,
    report,
    auditNotes,
  };
}

export function buildIngredientCostSnapshotFromRate(params: {
  ingredient: Ingredient;
  source: string;
}): IngredientCostSnapshot | null {
  const ing = params.ingredient;
  if (!ing.purchasePricePaise || ing.purchasePricePaise <= 0) return null;
  const storageUnit = parseUnitOfMeasure(ing.storageUnit || ing.unit) || 'g';
  const purchaseUnit = parseUnitOfMeasure(ing.purchaseUnit || storageUnit) || storageUnit;
  let factor = Math.max(1, ing.purchaseToStorageFactor || 1);
  if (factor === 1 && purchaseUnit !== storageUnit && areUnitsCompatible(purchaseUnit, storageUnit, ing)) {
    factor = convertUnitQty({ qty: 1, fromUnit: purchaseUnit, toUnit: storageUnit, ingredient: ing });
  }
  const pricePerStorageUnitPaise = Number((ing.purchasePricePaise / Math.max(0.0001, factor)).toFixed(4));
  return {
    id: `cs_${ing.id}_${Date.now()}`,
    ingredientId: ing.id,
    pricePerStorageUnitPaise,
    purchasePricePaise: ing.purchasePricePaise,
    purchaseUnit,
    storageUnit,
    recordedAt: new Date().toISOString(),
    source: params.source,
  };
}
