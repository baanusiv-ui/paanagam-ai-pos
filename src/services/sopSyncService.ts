import {
  Ingredient,
  Product,
  Recipe,
  RecipeIngredientLine,
  RecipeSopDetails,
  RemoteSopRecipe,
  SopVersionProposal,
  UnitOfMeasure,
} from '../types/domain';
import { getUnitDimension, normalizeUnit } from '../engines/unitConversionEngine';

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
  skippedLocallyModifiedCount: number;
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

export function mapRemoteUnitToOsUnit(rawUnit?: string): UnitOfMeasure {
  const u = (rawUnit || '').trim().toLowerCase();
  if (u === 'kg' || u === 'kgs' || u === 'kilogram' || u === 'kilograms') return 'kg';
  if (u === 'g' || u === 'gm' || u === 'gms' || u === 'gram' || u === 'grams') return 'g';
  if (u === 'l' || u === 'ltr' || u === 'ltrs' || u === 'liter' || u === 'liters' || u === 'litre' || u === 'litres') return 'l';
  if (u === 'ml' || u === 'milliliter' || u === 'milliliters' || u === 'millilitre' || u === 'millilitres') return 'ml';
  if (u === 'pkt' || u === 'pkts' || u === 'packet' || u === 'packets' || u === 'pack') return 'pkt';
  if (u === 'box' || u === 'boxes' || u === 'tin' || u === 'crate') return 'box';
  return 'nos';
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
      if (!isNonEmptyString(ing.unit)) missing.push(`ingredients[${label}].unit`);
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
          nameEn: isNonEmptyString(i?.nameEn) ? String(i.nameEn).trim() : 'Ingredient',
          nameTa: typeof i?.nameTa === 'string' ? i.nameTa.trim() : '',
          qty: Number(i?.qty || 0),
          unit: isNonEmptyString(i?.unit) ? String(i.unit).trim() : 'g',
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
 * schemas, deduplicating by `sku` or `id` and preserving any records marked `locallyModified`
 * unless `forceReapply` is explicitly enabled.
 */
export function upsertSyncedSopsIntoLocalState(params: {
  sops: RemoteSopRecipe[];
  currentIngredients: Ingredient[];
  currentRecipes: Recipe[];
  products: Product[];
  forceReapply?: boolean;
}): UpsertSyncedSopsResult {
  const { currentIngredients, currentRecipes, products, forceReapply = false } = params;
  const sops = deduplicateRemoteSops(params.sops);
  const now = new Date().toISOString();

  // 1. Upsert Ingredient Master records idempotently by normalized name / syncedFromSopKey
  const nextIngredients = [...currentIngredients];
  const ingIndexByKey = new Map<string, number>();

  nextIngredients.forEach((ing, idx) => {
    if (ing.syncedFromSopKey) ingIndexByKey.set(ing.syncedFromSopKey.toLowerCase(), idx);
    if (ing.name?.trim()) ingIndexByKey.set(ing.name.trim().toLowerCase(), idx);
    if (ing.tamilName?.trim()) ingIndexByKey.set(ing.tamilName.trim().toLowerCase(), idx);
  });

  const upsertedIngKeys = new Set<string>();
  const skippedIngKeys = new Set<string>();

  for (const sop of sops) {
    for (const remoteIng of sop.ingredients || []) {
      const nameEn = (remoteIng.nameEn || '').trim();
      const nameTa = (remoteIng.nameTa || '').trim();
      if (!nameEn) continue;

      const ingKey = nameEn.toLowerCase();
      const mappedUnit = mapRemoteUnitToOsUnit(remoteIng.unit);
      const remotePricePaise =
        remoteIng.ratePerUnit > 0 ? Math.round(remoteIng.ratePerUnit * 100) : undefined;

      let existingIdx = ingIndexByKey.get(ingKey);
      if (existingIdx === undefined && nameTa) {
        existingIdx = ingIndexByKey.get(nameTa.toLowerCase());
      }

      if (existingIdx !== undefined) {
        const existing = nextIngredients[existingIdx];
        if (existing.locallyModified && !forceReapply) {
          skippedIngKeys.add(ingKey);
          continue;
        }

        // Preserve existing storage unit / conversion factor for pre-existing local ingredients
        // so live FIFO purchase batches & Unit Audit rules stay consistent.
        const preserveExistingUnits =
          !existing.syncedFromSopKey ||
          getUnitDimension(existing.storageUnit || existing.unit) === getUnitDimension(mappedUnit);

        const resolvedPurchaseUnit = preserveExistingUnits
          ? existing.purchaseUnit || existing.unit
          : mappedUnit;
        const resolvedStorageUnit = preserveExistingUnits
          ? existing.storageUnit || existing.unit
          : mappedUnit;
        const resolvedConsumptionUnit = preserveExistingUnits
          ? existing.consumptionUnit || existing.unit
          : mappedUnit;

        nextIngredients[existingIdx] = {
          ...existing,
          name: nameEn,
          tamilName: nameTa || existing.tamilName || nameEn,
          unit: preserveExistingUnits ? existing.unit : mappedUnit,
          purchaseUnit: resolvedPurchaseUnit as UnitOfMeasure,
          storageUnit: resolvedStorageUnit as UnitOfMeasure,
          consumptionUnit: resolvedConsumptionUnit as UnitOfMeasure,
          purchaseToStorageFactor: preserveExistingUnits
            ? existing.purchaseToStorageFactor ?? 1
            : 1,
          storageToConsumptionFactor: preserveExistingUnits
            ? existing.storageToConsumptionFactor ?? 1
            : 1,
          purchasePricePaise:
            preserveExistingUnits && existing.purchasePricePaise && !existing.syncedFromSopKey
              ? existing.purchasePricePaise
              : remotePricePaise ?? existing.purchasePricePaise,
          category: sop.category || existing.category,
          syncedFromSopKey: ingKey,
          locallyModified: false,
        };
        upsertedIngKeys.add(ingKey);
      } else {
        const slug = ingKey.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'item';
        let candidateId = `ing_sop_${slug}`;
        let suffix = 1;
        while (nextIngredients.some((i) => i.id === candidateId)) {
          candidateId = `ing_sop_${slug}_${suffix++}`;
        }

        const newIng: Ingredient = {
          id: candidateId,
          code: `SOP-${slug.slice(0, 6).toUpperCase()}`,
          name: nameEn,
          tamilName: nameTa || nameEn,
          unit: mappedUnit,
          defaultClassification: 'RAW_MATERIAL',
          category: sop.category || 'General',
          purchasePricePaise: remotePricePaise ?? 0,
          purchaseUnit: mappedUnit,
          storageUnit: mappedUnit,
          consumptionUnit: mappedUnit,
          purchaseToStorageFactor: 1,
          storageToConsumptionFactor: 1,
          reorderLevel: 10,
          safetyStock: 5,
          perishable: false,
          syncedFromSopKey: ingKey,
          locallyModified: false,
        };
        const newIdx = nextIngredients.length;
        nextIngredients.push(newIng);
        ingIndexByKey.set(ingKey, newIdx);
        if (nameTa) ingIndexByKey.set(nameTa.toLowerCase(), newIdx);
        upsertedIngKeys.add(ingKey);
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
      // Check if local recipe exists; if so, skip overwrite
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

    const mappedBomLines: RecipeIngredientLine[] = (sop.ingredients || [])
      .filter((ri) => Boolean(ri.nameEn?.trim()))
      .map((remoteIng) => {
        const ingKey = remoteIng.nameEn.trim().toLowerCase();
        const ingIdx =
          ingIndexByKey.get(ingKey) ??
          (remoteIng.nameTa ? ingIndexByKey.get(remoteIng.nameTa.trim().toLowerCase()) : undefined);
        const resolvedIng = ingIdx !== undefined ? nextIngredients[ingIdx] : undefined;
        let lineUnit = mapRemoteUnitToOsUnit(remoteIng.unit);

        if (resolvedIng) {
          const storageUnit = normalizeUnit(resolvedIng.storageUnit || resolvedIng.unit);
          if (getUnitDimension(lineUnit) !== getUnitDimension(storageUnit)) {
            lineUnit = normalizeUnit(resolvedIng.consumptionUnit || storageUnit);
          }
        }

        return {
          ingredientId: resolvedIng?.id || `ing_sop_${ingKey.replace(/[^a-z0-9]+/g, '_')}`,
          qtyPerBatch: remoteIng.qty,
          unit: lineUnit,
          prepLossPercent: 0,
          cookLossPercent: 0,
          wastagePercent: sop.wastagePercent || 0,
          roleInRecipe: 'PRIMARY',
        };
      });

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

    const yieldUnitMapped = mapRemoteUnitToOsUnit(sop.yieldUnit);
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
    ingredientsUpsertedCount: upsertedIngKeys.size,
    skippedIngredientsCount: skippedIngKeys.size,
    recipesAppliedCount,
    skippedLocallyModifiedCount,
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
 * Always executes a fresh server read via getDocsFromServer(collection(db, 'recipes'))
 * from the read-only ChefCost/SOP Firebase project, updates lastSyncedAt on fetch completion,
 * and upserts pulled records idempotently by normalized sku/id while respecting locallyModified.
 */
export async function syncRemoteSopRecipes(options?: {
  forceReapply?: boolean;
}): Promise<SyncSopResult> {
  const now = new Date().toISOString();
  try {
    const resp = await fetch('/api/intelligence/sop-recipes', {
      method: 'GET',
      headers: {
        'X-Paanagam-Source': 'paanagam-pos',
      },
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
        if (idKey) indexBySkuOrId.set(`id:${idKey}`, nextIdx);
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
      // Brand new SOP not yet in POS — still emit proposal if approval-first audit is desired,
      // or check if a proposal with same contentHash already exists.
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

