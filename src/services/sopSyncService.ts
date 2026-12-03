import {
  Ingredient,
  IngredientMappingException,
  Product,
  Recipe,
  RecipeIngredientLine,
  RecipeSopDetails,
  RemoteSopRecipe,
  SopVersionProposal,
  UnitOfMeasure,
} from '../types/domain';
import {
  areUnitsCompatible,
  getUnitDimension,
  normalizeUnit,
  parseUnitOfMeasure,
} from '../engines/unitConversionEngine';
import {
  classifyIngredientFromSource,
  detectCombinedIngredientDescription,
  matchRemoteIngredientCanonically,
  normalizeIngredientName,
} from './ingredientNormalizationService';
import { getApiAuthHeaders } from '../lib/apiClient';

const STORAGE_KEY_RECIPES = 'paanagam_synced_sop_recipes';
const STORAGE_KEY_LAST_SYNC = 'paanagam_sop_last_synced_at';

export interface SyncSopResult {
  ok: boolean;
  recipes: RemoteSopRecipe[];
  fetchedCount: number;
  syncedCount: number;
  skippedUnchangedCount: number;
  lastSyncedAt: string;
  statusMessage: string;
  error?: string;
}

export interface UpsertSyncedSopsResult {
  nextIngredients: Ingredient[];
  nextRecipes: Recipe[];
  ingredientsUpsertedCount: number;
  skippedIngredientsCount: number;
  recipesAppliedCount: number;
  syncedCount: number;
  skippedLocallyModifiedCount: number;
  mappingExceptions: IngredientMappingException[];
}

export function normalizeStepList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
      .filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Strict unit mapper for remote SOP strings.
 * Returns `null` when missing or unrecognized instead of silently guessing `'nos'` or `'g'`.
 */
export function mapRemoteUnitToOsUnitStrict(rawUnit?: string): UnitOfMeasure | null {
  const u = (rawUnit || '').trim().toLowerCase();
  if (!u) return null;
  if (u === 'cup' || u === 'cups' || u === 'glass' || u === 'glasses' || u === 'serving' || u === 'servings') {
    return 'nos';
  }
  return parseUnitOfMeasure(u);
}

export function mapRemoteUnitToOsUnit(rawUnit?: string): UnitOfMeasure {
  const parsed = mapRemoteUnitToOsUnitStrict(rawUnit);
  if (!parsed) {
    throw new Error(`Invalid or unrecognized remote SOP unit: "${rawUnit || '(empty)'}"`);
  }
  return parsed;
}

export function getSopDedupeKey(sop: Pick<RemoteSopRecipe, 'sku' | 'id'>): string {
  return (sop.sku?.trim() || sop.id?.trim() || '').toLowerCase();
}

function normalizeCreatedAt(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as any).toDate === 'function') {
    try {
      return (value as any).toDate().toISOString();
    } catch {
      return '';
    }
  }
  return '';
}

function isNonEmptyString(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidNumber(value: unknown, opts?: { min?: number; positive?: boolean }): boolean {
  if (value === undefined || value === null || value === '') return false;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return false;
  if (opts?.positive) return num > 0;
  if (opts?.min !== undefined) return num >= opts.min;
  return true;
}

export function computeSopContentHash(recipe: Partial<RemoteSopRecipe>): string {
  const payload = {
    id: recipe.id,
    sku: recipe.sku,
    category: recipe.category,
    titleEn: recipe.titleEn,
    titleTa: recipe.titleTa,
    imageUrl: recipe.imageUrl,
    sellingPrice: recipe.sellingPrice,
    yieldValue: recipe.yieldValue,
    yieldUnit: recipe.yieldUnit,
    wastagePercent: recipe.wastagePercent,
    packagingCost: recipe.packagingCost,
    targetFoodCostPercent: recipe.targetFoodCostPercent,
    ingredients: recipe.ingredients,
    prepStepsEn: recipe.prepStepsEn,
    prepStepsTa: recipe.prepStepsTa,
    cookingStepsEn: recipe.cookingStepsEn,
    cookingStepsTa: recipe.cookingStepsTa,
    ccpNotesEn: recipe.ccpNotesEn,
    ccpNotesTa: recipe.ccpNotesTa,
    createdAt: recipe.createdAt,
  };
  return JSON.stringify(payload);
}

/**
 * Audits raw source `/recipes` data (prior to local fallback defaults) against all fields
 * expected by Paanagam Business OS for Recipe & BOM, Ingredient Master, and Bilingual SOPs.
 */
export function validateSopRequiredFields(
  rawData: Record<string, unknown>,
  docId?: string
): string[] {
  const missing: string[] = [];

  if (!isNonEmptyString(rawData.id) && !isNonEmptyString(docId)) missing.push('id');
  if (!isNonEmptyString(rawData.sku)) missing.push('sku');
  if (!isNonEmptyString(rawData.category)) missing.push('category');
  if (!isNonEmptyString(rawData.titleEn)) missing.push('titleEn');
  if (!isNonEmptyString(rawData.titleTa)) missing.push('titleTa');
  if (!isNonEmptyString(rawData.imageUrl)) missing.push('imageUrl');
  if (!normalizeCreatedAt(rawData.createdAt)) missing.push('createdAt');

  if (!isValidNumber(rawData.sellingPrice, { min: 0 })) missing.push('sellingPrice');
  if (!isValidNumber(rawData.yieldValue, { positive: true })) missing.push('yieldValue');
  if (!isNonEmptyString(rawData.yieldUnit)) missing.push('yieldUnit');
  if (!isValidNumber(rawData.wastagePercent, { min: 0 })) missing.push('wastagePercent');
  if (!isValidNumber(rawData.packagingCost, { min: 0 })) missing.push('packagingCost');
  if (!isValidNumber(rawData.targetFoodCostPercent, { positive: true })) {
    missing.push('targetFoodCostPercent');
  }

  if (normalizeStepList(rawData.prepStepsEn).length === 0) missing.push('prepStepsEn');
  if (normalizeStepList(rawData.prepStepsTa).length === 0) missing.push('prepStepsTa');
  if (normalizeStepList(rawData.cookingStepsEn).length === 0) missing.push('cookingStepsEn');
  if (normalizeStepList(rawData.cookingStepsTa).length === 0) missing.push('cookingStepsTa');
  if (normalizeStepList(rawData.ccpNotesEn).length === 0) missing.push('ccpNotesEn');
  if (normalizeStepList(rawData.ccpNotesTa).length === 0) missing.push('ccpNotesTa');

  if (!Array.isArray(rawData.ingredients) || rawData.ingredients.length === 0) {
    missing.push('ingredients[]');
  } else {
    rawData.ingredients.forEach((rawIng: unknown, idx: number) => {
      const ing = (rawIng && typeof rawIng === 'object' ? rawIng : {}) as Record<string, unknown>;
      const label = isNonEmptyString(ing.nameEn)
        ? String(ing.nameEn).trim()
        : `#${idx + 1}`;
      if (!isNonEmptyString(ing.nameEn)) missing.push(`ingredients[${label}].nameEn`);
      if (!isNonEmptyString(ing.nameTa)) missing.push(`ingredients[${label}].nameTa`);
      if (!isValidNumber(ing.qty, { positive: true })) missing.push(`ingredients[${label}].qty`);
      if (!isNonEmptyString(ing.unit)) {
        missing.push(`ingredients[${label}].unit`);
      } else if (!mapRemoteUnitToOsUnitStrict(String(ing.unit))) {
        missing.push(`ingredients[${label}].unit(${String(ing.unit)})`);
      }
      if (!isValidNumber(ing.ratePerUnit, { positive: true })) {
        missing.push(`ingredients[${label}].ratePerUnit`);
      }
    });
  }

  return missing;
}

export function buildRemoteSopFromDoc(
  docId: string,
  data: Record<string, unknown>,
  nowIso: string = new Date().toISOString()
): RemoteSopRecipe {
  const createdAtNormalized = normalizeCreatedAt(data.createdAt);
  const missingRequiredFields = validateSopRequiredFields(data, docId);

  const rec: RemoteSopRecipe = {
    id: isNonEmptyString(data.id) ? String(data.id).trim() : docId,
    sku: isNonEmptyString(data.sku) ? String(data.sku).trim() : docId,
    category: isNonEmptyString(data.category) ? String(data.category).trim() : 'General',
    titleEn: isNonEmptyString(data.titleEn) ? String(data.titleEn).trim() : docId,
    titleTa: typeof data.titleTa === 'string' ? data.titleTa.trim() : '',
    imageUrl: typeof data.imageUrl === 'string' ? data.imageUrl.trim() : '',
    createdAt: createdAtNormalized || nowIso,
    sellingPrice: Number(data.sellingPrice || 0),
    yieldValue: Number(data.yieldValue || 1),
    yieldUnit: isNonEmptyString(data.yieldUnit) ? String(data.yieldUnit).trim() : 'portion',
    wastagePercent: Number(data.wastagePercent || 0),
    packagingCost: Number(data.packagingCost || 0),
    targetFoodCostPercent: Number(data.targetFoodCostPercent || 30),
    ingredients: Array.isArray(data.ingredients)
      ? data.ingredients.map((i: any) => ({
          nameEn: isNonEmptyString(i?.nameEn) ? String(i.nameEn).trim() : '',
          nameTa: typeof i?.nameTa === 'string' ? i.nameTa.trim() : '',
          qty: Number(i?.qty || 0),
          unit: isNonEmptyString(i?.unit) ? String(i.unit).trim() : '',
          ratePerUnit: Number(i?.ratePerUnit || 0),
        }))
      : [],
    prepStepsEn: normalizeStepList(data.prepStepsEn),
    prepStepsTa: normalizeStepList(data.prepStepsTa),
    cookingStepsEn: normalizeStepList(data.cookingStepsEn),
    cookingStepsTa: normalizeStepList(data.cookingStepsTa),
    ccpNotesEn: normalizeStepList(data.ccpNotesEn),
    ccpNotesTa: normalizeStepList(data.ccpNotesTa),
    missingRequiredFields,
  };
  rec.contentHash = computeSopContentHash(rec);
  return rec;
}

/**
 * Deduplicates incoming RemoteSopRecipe batches by normalized `sku` or `id`.
 */
export function deduplicateRemoteSops(sops: RemoteSopRecipe[]): RemoteSopRecipe[] {
  const result: RemoteSopRecipe[] = [];
  const indexByKey = new Map<string, number>();

  for (const sop of sops) {
    const skuKey = sop.sku?.trim().toLowerCase() || '';
    const idKey = sop.id?.trim().toLowerCase() || '';
    const existingIdx =
      (skuKey ? indexByKey.get(`sku:${skuKey}`) : undefined) ??
      (idKey ? indexByKey.get(`id:${idKey}`) : undefined) ??
      (skuKey ? indexByKey.get(`id:${skuKey}`) : undefined) ??
      (idKey ? indexByKey.get(`sku:${idKey}`) : undefined);

    if (existingIdx !== undefined) {
      result[existingIdx] = sop;
      if (skuKey) indexByKey.set(`sku:${skuKey}`, existingIdx);
      if (idKey) indexByKey.set(`id:${idKey}`, existingIdx);
    } else {
      const nextIdx = result.length;
      result.push(sop);
      if (skuKey) indexByKey.set(`sku:${skuKey}`, nextIdx);
      if (idKey) indexByKey.set(`id:${idKey}`, nextIdx);
    }
  }

  return result;
}

/**
 * Upserts pulled SOP records into Paanagam Business OS's Ingredient Master and Recipe & BOM Editor
 * using canonical ingredient matching, proper classification, unit-dimension checks, sub-paisa precision,
 * and an explicit mapping exception queue instead of blind defaults or unit-corrupting coercions.
 */
export function upsertSyncedSopsIntoLocalState(params: {
  sops: RemoteSopRecipe[];
  currentIngredients: Ingredient[];
  currentRecipes: Recipe[];
  products?: Product[];
  currentProducts?: Product[];
  existingExceptions?: IngredientMappingException[];
  forceReapply?: boolean;
}): UpsertSyncedSopsResult {
  const { currentIngredients, currentRecipes, forceReapply = false } = params;
  const products = params.products ?? params.currentProducts ?? [];
  const sops = deduplicateRemoteSops(params.sops);
  const now = new Date().toISOString();

  const nextIngredients = [...currentIngredients];
  const mappingExceptions: IngredientMappingException[] = [...(params.existingExceptions || [])];
  const seenExceptionKeys = new Set(
    mappingExceptions.map((e) => `${e.sourceRecipeId}:${normalizeIngredientName(e.sourceIngredientNameEn)}:${e.reason}`)
  );

  const pushException = (
    ex: Omit<
      IngredientMappingException,
      'id' | 'createdAt' | 'status' | 'candidateIngredientIds'
    > & { candidateIngredientIds?: string[] }
  ) => {
    const dedupeKey = `${ex.sourceRecipeId}:${normalizeIngredientName(ex.sourceIngredientNameEn)}:${ex.reason}`;
    if (seenExceptionKeys.has(dedupeKey)) return;
    seenExceptionKeys.add(dedupeKey);
    mappingExceptions.push({
      ...ex,
      candidateIngredientIds: ex.candidateIngredientIds || [],
      id: `mex_${Date.now().toString(36)}_${mappingExceptions.length + 1}`,
      status: 'OPEN',
      createdAt: now,
    });
  };

  const upsertedIngIds = new Set<string>();
  const skippedIngIds = new Set<string>();
  const resolvedIngredientPerLine = new Map<string, Ingredient>();

  // 1. Canonical Ingredient Master resolution & upsert
  for (const sop of sops) {
    const sourceRecipeId = sop.id || sop.sku || sop.titleEn;
    for (const remoteIng of sop.ingredients || []) {
      const nameEn = (remoteIng.nameEn || '').trim();
      const nameTa = (remoteIng.nameTa || '').trim();
      if (!nameEn) {
        pushException({
          sourceRecipeId,
          sourceRecipeTitle: sop.titleEn,
          sourceIngredientNameEn: '(missing English name)',
          sourceIngredientNameTa: nameTa,
          sourceUnit: remoteIng.unit,
          sourceQty: remoteIng.qty,
          rawUnit: remoteIng.unit,
          rawQty: remoteIng.qty,
          reason: 'MISSING_FIELDS',
          detail: `Ingredient line in "${sop.titleEn}" has empty nameEn.`,
        });
        continue;
      }

      const mappedUnit = mapRemoteUnitToOsUnitStrict(remoteIng.unit);
      if (!mappedUnit) {
        pushException({
          sourceRecipeId,
          sourceRecipeTitle: sop.titleEn,
          sourceIngredientNameEn: nameEn,
          sourceIngredientNameTa: nameTa,
          sourceUnit: remoteIng.unit,
          sourceQty: remoteIng.qty,
          rawUnit: remoteIng.unit,
          rawQty: remoteIng.qty,
          reason: 'INVALID_UNIT',
          detail: `Unrecognized or missing unit "${remoteIng.unit}" for "${nameEn}" in "${sop.titleEn}". Cannot safely map to Ingredient Master.`,
        });
        continue;
      }

      const ingKey = normalizeIngredientName(nameEn);
      const lineCacheKey = `${sourceRecipeId}::${ingKey}::${mappedUnit}`;

      // Sub-paisa precision preserved for SOP rates (ratePerUnit is INR per remoteUnit)
      const hasRemoteRate = Number.isFinite(remoteIng.ratePerUnit) && remoteIng.ratePerUnit > 0;
      const remotePricePaisePerRemoteUnit = hasRemoteRate
        ? Number((remoteIng.ratePerUnit * 100).toFixed(4))
        : undefined;

      // Detect combined description without explicit ratios (log exception only for non-premix SPLIT_CANDIDATE)
      const combinedCheck = detectCombinedIngredientDescription(nameEn);
      if (combinedCheck.isCombined && combinedCheck.classificationSuggestion === 'SPLIT_CANDIDATE') {
        pushException({
          sourceRecipeId,
          sourceRecipeTitle: sop.titleEn,
          sourceIngredientNameEn: nameEn,
          sourceIngredientNameTa: nameTa,
          sourceUnit: mappedUnit,
          sourceQty: remoteIng.qty,
          rawUnit: remoteIng.unit,
          rawQty: remoteIng.qty,
          reason: 'COMBINED_INGREDIENT',
          detail: combinedCheck.reason,
        });
      }

      const matchRes = matchRemoteIngredientCanonically({
        nameEn,
        nameTa,
        remoteUnit: mappedUnit,
        existingIngredients: nextIngredients,
      });

      if (matchRes.matchConfidence === 'AMBIGUOUS' || matchRes.matchConfidence === 'GRADE_CONFLICT') {
        pushException({
          sourceRecipeId,
          sourceRecipeTitle: sop.titleEn,
          sourceIngredientNameEn: nameEn,
          sourceIngredientNameTa: nameTa,
          sourceUnit: mappedUnit,
          sourceQty: remoteIng.qty,
          rawUnit: remoteIng.unit,
          rawQty: remoteIng.qty,
          reason:
            matchRes.matchConfidence === 'GRADE_CONFLICT'
              ? 'GRADE_OR_COMPOSITION_CONFLICT'
              : 'AMBIGUOUS_DUPLICATE',
          detail: matchRes.conflictReason || 'Ambiguous canonical match requires operator review.',
          candidateIngredientIds: matchRes.candidateIds || [],
        });
      }

      if (matchRes.matchConfidence === 'UNIT_CONFLICT' && matchRes.matchedIngredient) {
        pushException({
          sourceRecipeId,
          sourceRecipeTitle: sop.titleEn,
          sourceIngredientNameEn: nameEn,
          sourceIngredientNameTa: nameTa,
          sourceUnit: mappedUnit,
          sourceQty: remoteIng.qty,
          rawUnit: remoteIng.unit,
          rawQty: remoteIng.qty,
          reason: 'INCOMPATIBLE_UNIT_DIMENSION',
          detail: matchRes.conflictReason || 'Incompatible unit dimension between SOP and Ingredient Master.',
          candidateIngredientIds: [matchRes.matchedIngredient.id],
        });
        resolvedIngredientPerLine.set(lineCacheKey, matchRes.matchedIngredient);
        continue;
      }

      if (
        matchRes.matchedIngredient &&
        (matchRes.matchConfidence === 'EXACT_ID' ||
          matchRes.matchConfidence === 'EXACT_NAME' ||
          matchRes.matchConfidence === 'APPROVED_ALIAS')
      ) {
        const existing = matchRes.matchedIngredient;
        const existingIdx = nextIngredients.findIndex((i) => i.id === existing.id);
        resolvedIngredientPerLine.set(lineCacheKey, existing);

        if (existing.locallyModified && !forceReapply) {
          skippedIngIds.add(existing.id);
          continue;
        }

        const storageUnit = normalizeUnit(existing.storageUnit || existing.unit);
        const purchaseUnit = normalizeUnit(existing.purchaseUnit || storageUnit);
        const consumptionUnit = normalizeUnit(existing.consumptionUnit || storageUnit);
        const factor = Math.max(1, existing.purchaseToStorageFactor || 1);

        // Compute purchase-unit price safely when SOP unit matches storage unit
        let estimatedSopPaise = existing.estimatedSopCostPaise;
        if (remotePricePaisePerRemoteUnit !== undefined) {
          const dimMatch = getUnitDimension(mappedUnit) === getUnitDimension(storageUnit);
          if (dimMatch) {
            const perStoragePaise =
              mappedUnit === 'kg' || mappedUnit === 'l'
                ? Number((remotePricePaisePerRemoteUnit / 1000).toFixed(4))
                : remotePricePaisePerRemoteUnit;
            estimatedSopPaise = Number((perStoragePaise * factor).toFixed(4));
          } else {
            estimatedSopPaise = remotePricePaisePerRemoteUnit;
          }
        }

        const shouldUpdatePurchasePrice =
          !existing.purchasePricePaise ||
          existing.purchasePricePaise <= 0 ||
          (Boolean(existing.syncedFromSopKey) && !existing.locallyModified);

        const nextPurchasePricePaise =
          shouldUpdatePurchasePrice && estimatedSopPaise !== undefined
            ? estimatedSopPaise
            : existing.purchasePricePaise;

        const pricePerStorage =
          nextPurchasePricePaise && nextPurchasePricePaise > 0
            ? Number((nextPurchasePricePaise / factor).toFixed(4))
            : existing.pricePerStorageUnitPaise;

        const mergedAliases = Array.from(
          new Set([
            ...(existing.aliases || []),
            ...(nameEn !== existing.name ? [nameEn] : []),
            ...(matchRes.canonicalDef?.aliases || []),
          ])
        );

        const updatedIng: Ingredient = {
          ...existing,
          // Preserve canonical existing name when matched by alias; update Tamil name if missing
          name:
            matchRes.matchConfidence === 'APPROVED_ALIAS'
              ? existing.name
              : nameEn,
          tamilName: existing.tamilName || nameTa || nameEn,
          aliases: mergedAliases.length > 0 ? mergedAliases : existing.aliases,
          compositionOrGrade:
            existing.compositionOrGrade || matchRes.canonicalDef?.compositionOrGrade,
          unit: storageUnit,
          purchaseUnit,
          storageUnit,
          consumptionUnit,
          purchaseToStorageFactor: factor,
          storageToConsumptionFactor: existing.storageToConsumptionFactor ?? 1,
          purchasePricePaise: nextPurchasePricePaise,
          pricePerStorageUnitPaise: pricePerStorage,
          estimatedSopCostPaise: estimatedSopPaise,
          costStatus:
            existing.costStatus === 'VERIFIED_GRN'
              ? 'VERIFIED_GRN'
              : nextPurchasePricePaise && nextPurchasePricePaise > 0
              ? 'ESTIMATED_FROM_SOP'
              : 'UNCOSTED',
          category: existing.category || sop.category || 'General',
          syncedFromSopKey: existing.syncedFromSopKey || ingKey,
          sourceRecipeId: existing.sourceRecipeId || sop.id,
          active: existing.active !== false,
          locallyModified: false,
        };

        if (existingIdx >= 0) {
          nextIngredients[existingIdx] = updatedIng;
          resolvedIngredientPerLine.set(lineCacheKey, updatedIng);
        }
        upsertedIngIds.add(updatedIng.id);
      } else {
        // Create new canonical Ingredient without blind defaults
        const canon = matchRes.canonicalDef;
        const classified = classifyIngredientFromSource({
          nameEn,
          category: sop.category,
          unit: mappedUnit,
        });

        const storageUnit: UnitOfMeasure = canon?.defaultStorageUnit || mappedUnit;
        const purchaseUnit: UnitOfMeasure = canon?.defaultPurchaseUnit || mappedUnit;
        const factor =
          purchaseUnit !== storageUnit && areUnitsCompatible(purchaseUnit, storageUnit)
            ? canon?.defaultPurchaseToStorageFactor ||
              (purchaseUnit === 'kg' && storageUnit === 'g'
                ? 1000
                : purchaseUnit === 'l' && storageUnit === 'ml'
                ? 1000
                : 1)
            : 1;

        const pricePerStoragePaise =
          remotePricePaisePerRemoteUnit !== undefined
            ? mappedUnit === storageUnit
              ? remotePricePaisePerRemoteUnit
              : Number(
                  (
                    remotePricePaisePerRemoteUnit /
                    (mappedUnit === 'kg' || mappedUnit === 'l' ? 1000 : 1)
                  ).toFixed(4)
                )
            : undefined;

        const purchasePricePaise =
          pricePerStoragePaise !== undefined
            ? Number((pricePerStoragePaise * factor).toFixed(4))
            : undefined;

        const slug = ingKey.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'item';
        let candidateId = `ing_sop_${slug}`;
        let suffix = 1;
        while (nextIngredients.some((i) => i.id === candidateId)) {
          candidateId = `ing_sop_${slug}_${suffix++}`;
        }

        const newIng: Ingredient = {
          id: candidateId,
          code: `SOP-${slug.slice(0, 6).toUpperCase()}`,
          name: canon?.canonicalNameEn || nameEn,
          tamilName: nameTa || canon?.canonicalNameTa || nameEn,
          aliases: Array.from(
            new Set([...(canon?.aliases || []), ...(nameEn !== canon?.canonicalNameEn ? [nameEn] : [])])
          ),
          unit: storageUnit,
          defaultClassification: canon?.classification || classified.classification,
          compositionOrGrade: canon?.compositionOrGrade,
          category: sop.category || 'General',
          purchasePricePaise,
          pricePerStorageUnitPaise: pricePerStoragePaise,
          estimatedSopCostPaise: purchasePricePaise,
          costStatus:
            purchasePricePaise && purchasePricePaise > 0
              ? 'ESTIMATED_FROM_SOP'
              : 'UNCOSTED',
          purchaseUnit,
          storageUnit,
          consumptionUnit: storageUnit,
          purchaseToStorageFactor: factor,
          storageToConsumptionFactor: 1,
          reorderLevel: classified.reorderLevel,
          safetyStock: classified.safetyStock,
          minStock: classified.safetyStock,
          perishable: canon ? canon.perishable : classified.perishable,
          shelfLifeDays: canon?.defaultShelfLifeDays ?? classified.shelfLifeDays,
          leadTimeDays: canon?.leadTimeDays ?? classified.leadTimeDays,
          sopSourceIngredientId: `${sourceRecipeId}:${ingKey}`,
          sourceRecipeId: sop.id,
          sourceRecipeVersion: 1,
          syncedFromSopKey: ingKey,
          locallyModified: false,
          active: true,
        };

        nextIngredients.push(newIng);
        resolvedIngredientPerLine.set(lineCacheKey, newIng);
        upsertedIngIds.add(newIng.id);
      }
    }
  }

  // 2. Upsert Recipe & BOM Editor records deduplicating by sku or id
  const nextRecipes = [...currentRecipes];
  let recipesAppliedCount = 0;
  let skippedLocallyModifiedCount = 0;

  for (const sop of sops) {
    const skuNorm = sop.sku?.trim().toLowerCase() || '';
    const idNorm = sop.id?.trim().toLowerCase() || '';
    const sopKey = skuNorm || idNorm;
    if (!sopKey) continue;

    if (sop.locallyModified && !forceReapply) {
      const hasLocal = nextRecipes.some((r) => {
        const rSku = r.sopDetails?.sku?.trim().toLowerCase() || '';
        const rKey = r.syncedFromSopKey?.trim().toLowerCase() || '';
        const rId = r.id.trim().toLowerCase();
        return (
          (skuNorm && (rSku === skuNorm || rKey === skuNorm || rId === `rec_sop_${skuNorm}`)) ||
          (idNorm && (rId === idNorm || rKey === idNorm || rId === `rec_remote_${idNorm}`))
        );
      });
      if (hasLocal) {
        skippedLocallyModifiedCount++;
        continue;
      }
    }

    const mappedBomLines: RecipeIngredientLine[] = [];
    for (const remoteIng of sop.ingredients || []) {
      if (!remoteIng.nameEn?.trim()) continue;
      const mappedUnit = mapRemoteUnitToOsUnitStrict(remoteIng.unit);
      if (!mappedUnit) {
        // Exception already recorded above; skip corrupt unit BOM insertion
        continue;
      }

      const ingKey = normalizeIngredientName(remoteIng.nameEn);
      const lineCacheKey = `${sop.id || sop.sku}::${ingKey}::${mappedUnit}`;
      const resolvedIng =
        resolvedIngredientPerLine.get(lineCacheKey) ||
        nextIngredients.find(
          (i) =>
            normalizeIngredientName(i.name) === ingKey ||
            (i.aliases || []).some((a) => normalizeIngredientName(a) === ingKey)
        );

      const ingredientId =
        resolvedIng?.id || `ing_sop_${ingKey.replace(/[^a-z0-9]+/g, '_')}`;

      // CRITICAL: Never coerce dimensionally incompatible units (e.g. overwriting `g` -> `ml` without converting qty).
      // If compatible (e.g. `kg` <-> `g`, `l` <-> `ml`), preserve exact BOM unit so bomEngine scales properly!
      mappedBomLines.push({
        ingredientId,
        qtyPerBatch: remoteIng.qty,
        unit: mappedUnit,
        prepLossPercent: 0,
        cookLossPercent: 0,
        wastagePercent: sop.wastagePercent || 0,
        roleInRecipe: 'PRIMARY',
      });
    }

    const prepStepsEn = normalizeStepList(sop.prepStepsEn);
    const prepStepsTa = normalizeStepList(sop.prepStepsTa);
    const cookingStepsEn = normalizeStepList(sop.cookingStepsEn);
    const cookingStepsTa = normalizeStepList(sop.cookingStepsTa);
    const ccpNotesEn = normalizeStepList(sop.ccpNotesEn);
    const ccpNotesTa = normalizeStepList(sop.ccpNotesTa);

    const prepText = [
      prepStepsEn.length ? `Prep (En): ${prepStepsEn.join(' | ')}` : '',
      prepStepsTa.length ? `Prep (Ta): ${prepStepsTa.join(' | ')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const cookText = [
      cookingStepsEn.length ? `Cook (En): ${cookingStepsEn.join(' | ')}` : '',
      cookingStepsTa.length ? `Cook (Ta): ${cookingStepsTa.join(' | ')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const ccpText = [
      ccpNotesEn.length ? `CCP (En): ${ccpNotesEn.join(' | ')}` : '',
      ccpNotesTa.length ? `CCP (Ta): ${ccpNotesTa.join(' | ')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const fullInstructions = [prepText, cookText, ccpText].filter(Boolean).join('\n\n');

    const sopDetails: RecipeSopDetails = {
      sourceId: sop.id,
      sku: sop.sku || sop.id,
      titleTa: sop.titleTa,
      category: sop.category,
      imageUrl: sop.imageUrl,
      sellingPrice: sop.sellingPrice,
      wastagePercent: sop.wastagePercent,
      prepStepsEn,
      prepStepsTa,
      cookingStepsEn,
      cookingStepsTa,
      ccpNotesEn,
      ccpNotesTa,
      missingFields: sop.missingRequiredFields || [],
      createdAt: sop.createdAt,
    };

    const matchingProd = products.find((p) => {
      const pSku = p.sku?.trim().toLowerCase() || '';
      const pId = p.id.trim().toLowerCase();
      const pName = p.name.trim().toLowerCase();
      return (
        (skuNorm && (pSku === skuNorm || pId.includes(skuNorm))) ||
        (idNorm && pId.includes(idNorm)) ||
        pName === sop.titleEn.trim().toLowerCase()
      );
    });

    const safeSlug = sopKey.replace(/[^a-z0-9_-]+/g, '_');
    const safeIdSlug = idNorm.replace(/[^a-z0-9_-]+/g, '_');

    const existingIdx = nextRecipes.findIndex((r) => {
      const rId = r.id.trim().toLowerCase();
      const rKey = r.syncedFromSopKey?.trim().toLowerCase() || '';
      const rSopSku = r.sopDetails?.sku?.trim().toLowerCase() || '';
      const rSourceId = r.sopDetails?.sourceId?.trim().toLowerCase() || '';
      const rName = r.name?.trim().toLowerCase() || '';

      return (
        (skuNorm !== '' &&
          (rKey === skuNorm || rSopSku === skuNorm || rId === `rec_sop_${safeSlug}`)) ||
        (idNorm !== '' &&
          (rSourceId === idNorm ||
            rId === idNorm ||
            rKey === idNorm ||
            rId === `rec_sop_${safeIdSlug}` ||
            rId === `rec_remote_${idNorm}`)) ||
        (matchingProd && r.productId === matchingProd.id) ||
        (rName !== '' && rName === sop.titleEn.trim().toLowerCase())
      );
    });

    const yieldUnitMapped = mapRemoteUnitToOsUnitStrict(sop.yieldUnit) || 'portion';
    const yieldVal = sop.yieldValue && sop.yieldValue > 0 ? sop.yieldValue : 1;
    const packagingPaise = Math.round((sop.packagingCost || 0) * 100);
    const targetFc = sop.targetFoodCostPercent || 30;

    if (existingIdx >= 0) {
      const target = nextRecipes[existingIdx];
      if (target.locallyModified && !forceReapply) {
        skippedLocallyModifiedCount++;
        continue;
      }

      const changed =
        target.prepInstructions !== fullInstructions ||
        JSON.stringify(target.ingredients) !== JSON.stringify(mappedBomLines) ||
        target.yieldPortions !== yieldVal ||
        target.packagingCostPaise !== packagingPaise ||
        target.targetFoodCostPercent !== targetFc;

      nextRecipes[existingIdx] = {
        ...target,
        name: sop.titleEn,
        servingSizeLabel: sop.yieldUnit || target.servingSizeLabel || 'portion',
        batchSizeQty: yieldVal,
        batchSizeUnit: yieldUnitMapped,
        expectedYieldQty: yieldVal,
        yieldPortions: yieldVal,
        packagingCostPaise: packagingPaise,
        targetFoodCostPercent: targetFc,
        prepInstructions: fullInstructions,
        ingredients: mappedBomLines,
        version: changed ? target.version + 1 : target.version,
        updatedAt: now,
        locallyModified: false,
        syncedFromSopKey: sopKey,
        sopDetails,
      };
      recipesAppliedCount++;
    } else {
      const newRecipe: Recipe = {
        id: `rec_sop_${safeSlug}`,
        productId: matchingProd ? matchingProd.id : `sop_prod_${safeSlug}`,
        name: sop.titleEn,
        targetType: 'FINISHED_PRODUCT',
        version: 1,
        servingSizeLabel: sop.yieldUnit || 'portion',
        batchSizeQty: yieldVal,
        batchSizeUnit: yieldUnitMapped,
        expectedYieldQty: yieldVal,
        yieldPortions: yieldVal,
        packagingCostPaise: packagingPaise,
        energyAllocationPaise: 150,
        targetFoodCostPercent: targetFc,
        prepInstructions: fullInstructions,
        approved: true,
        ingredients: mappedBomLines,
        updatedAt: now,
        locallyModified: false,
        syncedFromSopKey: sopKey,
        sopDetails,
      };
      nextRecipes.push(newRecipe);
      recipesAppliedCount++;
    }
  }

  return {
    nextIngredients,
    nextRecipes,
    ingredientsUpsertedCount: upsertedIngIds.size,
    skippedIngredientsCount: skippedIngIds.size,
    recipesAppliedCount,
    syncedCount: sops.length,
    skippedLocallyModifiedCount,
    mappingExceptions,
  };
}

/**
 * Marks a cached SOP record's `locallyModified` flag when the user manually edits
 * the corresponding recipe in the Recipe & BOM Editor.
 */
export function markCachedSopLocallyModified(keyOrId: string, modified = true): RemoteSopRecipe[] {
  const norm = keyOrId.trim().toLowerCase();
  if (!norm) return getCachedSopRecipes();

  const cached = getCachedSopRecipes();
  let changed = false;
  const updated = cached.map((sop) => {
    const sku = sop.sku?.trim().toLowerCase() || '';
    const id = sop.id.trim().toLowerCase();
    const safeSlug = (sku || id).replace(/[^a-z0-9_-]+/g, '_');
    if (
      sku === norm ||
      id === norm ||
      `rec_sop_${safeSlug}` === norm ||
      `rec_remote_${id}` === norm
    ) {
      changed = true;
      return { ...sop, locallyModified: modified };
    }
    return sop;
  });

  if (changed) {
    try {
      localStorage.setItem(STORAGE_KEY_RECIPES, JSON.stringify(updated));
    } catch {
      // Ignore storage write errors
    }
  }
  return updated;
}

/**
 * Fetches all recipes from Paanagam Intelligence Hub, updates local cache, and reports status.
 */
export async function syncRemoteSopRecipes(options?: {
  forceReapply?: boolean;
}): Promise<SyncSopResult> {
  const now = new Date().toISOString();
  try {
    const resp = await fetch('/api/intelligence/sop-recipes', {
      method: 'GET',
      headers: getApiAuthHeaders({
        'X-Paanagam-Source': 'paanagam-pos',
      }),
    });
    if (!resp.ok) {
      throw new Error(`Intelligence Hub returned HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { recipes?: Record<string, unknown>[] };
    const rawList = Array.isArray(data.recipes) ? data.recipes : [];

    const rawRemoteRecipes: RemoteSopRecipe[] = rawList.map((item, idx) =>
      buildRemoteSopFromDoc(String(item.id || `sop_${idx}`), item, now)
    );

    const remoteRecipes = deduplicateRemoteSops(rawRemoteRecipes);
    const existingCached = deduplicateRemoteSops(getCachedSopRecipes());
    const mergedList = [...existingCached];
    const indexBySkuOrId = new Map<string, number>();
    mergedList.forEach((r, idx) => {
      const s = r.sku?.trim().toLowerCase();
      const i = r.id?.trim().toLowerCase();
      if (s) indexBySkuOrId.set(`sku:${s}`, idx);
      if (i) indexBySkuOrId.set(`id:${i}`, idx);
    });

    let skippedUnchangedCount = 0;
    remoteRecipes.forEach((r) => {
      const skuKey = r.sku?.trim().toLowerCase() || '';
      const idKey = r.id?.trim().toLowerCase() || '';
      const existingIdx =
        (skuKey ? indexBySkuOrId.get(`sku:${skuKey}`) : undefined) ??
        (idKey ? indexBySkuOrId.get(`id:${idKey}`) : undefined);

      const existing = existingIdx !== undefined ? mergedList[existingIdx] : undefined;

      if (existing && existing.locallyModified && !options?.forceReapply && existingIdx !== undefined) {
        mergedList[existingIdx] = { ...existing, missingRequiredFields: r.missingRequiredFields };
      } else if (
        existing &&
        existing.contentHash === r.contentHash &&
        !existing.locallyModified &&
        !options?.forceReapply &&
        existingIdx !== undefined
      ) {
        skippedUnchangedCount++;
        mergedList[existingIdx] = { ...existing, missingRequiredFields: r.missingRequiredFields };
      } else if (existingIdx !== undefined) {
        mergedList[existingIdx] = { ...r, locallyModified: false };
      } else {
        const nextIdx = mergedList.length;
        mergedList.push({ ...r, locallyModified: false });
        if (skuKey) indexBySkuOrId.set(`sku:${skuKey}`, nextIdx);
        if (idKey) indexByKeySafe(indexBySkuOrId, `id:${idKey}`, nextIdx);
      }
    });

    const merged = deduplicateRemoteSops(mergedList);
    try {
      localStorage.setItem(STORAGE_KEY_RECIPES, JSON.stringify(merged));
      localStorage.setItem(STORAGE_KEY_LAST_SYNC, now);
    } catch {
      // Ignore
    }

    const updatedCount = remoteRecipes.length - skippedUnchangedCount;
    return {
      ok: true,
      recipes: merged,
      fetchedCount: remoteRecipes.length,
      syncedCount: updatedCount,
      skippedUnchangedCount,
      lastSyncedAt: now,
      statusMessage: `Synced ${remoteRecipes.length} SOP recipe(s) via Paanagam Intelligence (${updatedCount} updated, ${skippedUnchangedCount} unchanged)`,
    };
  } catch (err: any) {
    const message = err?.message || 'Failed to sync SOPs via Intelligence Hub';
    console.warn('[SOP Sync] Fallback to local cache:', message);
    const cached = getCachedSopRecipes();
    const lastSync = getLastSyncedAt();
    return {
      ok: cached.length > 0,
      recipes: cached,
      fetchedCount: 0,
      syncedCount: 0,
      skippedUnchangedCount: 0,
      lastSyncedAt: lastSync,
      statusMessage: `Hub sync notice: ${message}. Using ${cached.length} cached SOP recipes.`,
      error: message,
    };
  }
}

function indexByKeySafe(map: Map<string, number>, key: string, idx: number) {
  map.set(key, idx);
}

export function getCachedSopRecipes(): RemoteSopRecipe[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_RECIPES);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Fallback
  }
  return [];
}

export function getLastSyncedAt(): string {
  try {
    return localStorage.getItem(STORAGE_KEY_LAST_SYNC) || '';
  } catch {
    return '';
  }
}

/**
 * Computes non-destructive SOP version & BOM diff proposals whenever incoming remote SOPs
 * differ from existing POS recipes or touch locallyModified edits — guaranteeing live POS prices,
 * inventory stock levels, and local manual edits are never silently overwritten.
 */
export function buildSopVersionProposals(params: {
  sops: RemoteSopRecipe[];
  currentRecipes: Recipe[];
  existingProposals: SopVersionProposal[];
  syncedAt?: string;
}): SopVersionProposal[] {
  const syncedAt = params.syncedAt || new Date().toISOString();
  const sops = deduplicateRemoteSops(params.sops);
  const newProposals: SopVersionProposal[] = [];

  for (const sop of sops) {
    const skuNorm = (sop.sku || sop.id || '').trim().toLowerCase();
    const idNorm = (sop.id || '').trim().toLowerCase();
    if (!skuNorm && !idNorm) continue;

    const existingRec = params.currentRecipes.find((r) => {
      const rKey = r.syncedFromSopKey?.trim().toLowerCase() || '';
      const rSopSku = r.sopDetails?.sku?.trim().toLowerCase() || '';
      const rSourceId = r.sopDetails?.sourceId?.trim().toLowerCase() || '';
      const rName = r.name?.trim().toLowerCase() || '';
      return (
        (skuNorm && (rKey === skuNorm || rSopSku === skuNorm || r.id.toLowerCase() === `rec_sop_${skuNorm}`)) ||
        (idNorm && (rSourceId === idNorm || rKey === idNorm)) ||
        (rName !== '' && rName === sop.titleEn.trim().toLowerCase())
      );
    });

    if (!existingRec) {
      const dup = params.existingProposals.some(
        (p) =>
          p.sourceRecipeId === sop.id &&
          p.contentHash === (sop.contentHash || computeSopContentHash(sop))
      );
      if (dup) continue;
      newProposals.push({
        id: `soprop_${sop.id}_${Date.now().toString(36)}`,
        sourceProjectId: 'paanagam-intelligence',
        sourceRecipeId: sop.id,
        sourceSopId: sop.id,
        sourceVersion: 1,
        localRecipeId: `rec_sop_${(sop.sku || sop.id).replace(/[^a-z0-9_-]+/gi, '_').toLowerCase()}`,
        localSku: sop.sku || sop.id,
        contentHash: sop.contentHash || computeSopContentHash(sop),
        lastSyncedAt: syncedAt,
        approvalStatus: 'PENDING',
        diffSummary: [
          `New remote SOP "${sop.titleEn}" (${sop.ingredients?.length || 0} ingredients)`,
          `Suggested yield: ${sop.yieldValue || 1} ${sop.yieldUnit || 'portion'}`,
        ],
        localEditsDetected: false,
        affectsProductionPrice: false,
        affectsStockLevels: false,
        proposedSop: sop,
      });
      continue;
    }

    const hash = sop.contentHash || computeSopContentHash(sop);
    const alreadyPendingOrReviewed = params.existingProposals.some(
      (p) =>
        p.localRecipeId === existingRec.id &&
        p.contentHash === hash
    );
    if (alreadyPendingOrReviewed) continue;

    const diffs: string[] = [];
    if (existingRec.name && existingRec.name !== sop.titleEn) {
      diffs.push(`Title: "${existingRec.name}" -> "${sop.titleEn}"`);
    }
    if (
      sop.yieldValue &&
      existingRec.yieldPortions !== sop.yieldValue
    ) {
      diffs.push(
        `Yield portions: ${existingRec.yieldPortions} -> ${sop.yieldValue}`
      );
    }
    const existingIngCount = existingRec.ingredients.length;
    const remoteIngCount = sop.ingredients?.length || 0;
    if (existingIngCount !== remoteIngCount) {
      diffs.push(`BOM ingredients count: ${existingIngCount} -> ${remoteIngCount}`);
    }
    const remotePrepCount = normalizeStepList(sop.prepStepsEn).length;
    const localPrepCount = existingRec.sopDetails?.prepStepsEn?.length || 0;
    if (remotePrepCount !== localPrepCount) {
      diffs.push(`Prep steps (En): ${localPrepCount} -> ${remotePrepCount}`);
    }
    if (existingRec.locallyModified) {
      diffs.push('Local POS edits detected — protected until Admin approval');
    }

    if (diffs.length === 0) continue;

    newProposals.push({
      id: `soprop_${existingRec.id}_${Date.now().toString(36)}`,
      sourceProjectId: 'paanagam-intelligence',
      sourceRecipeId: sop.id,
      sourceSopId: sop.id,
      sourceVersion: existingRec.version + 1,
      localRecipeId: existingRec.id,
      localSku: sop.sku || sop.id,
      contentHash: hash,
      lastSyncedAt: syncedAt,
      approvalStatus: 'PENDING',
      diffSummary: diffs,
      localEditsDetected: Boolean(existingRec.locallyModified),
      affectsProductionPrice: false,
      affectsStockLevels: false,
      proposedSop: sop,
    });
  }

  return newProposals;
}
