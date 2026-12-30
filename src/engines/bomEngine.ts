import {
  BomAiRecommendation,
  FIFOAllocation,
  Ingredient,
  IngredientCostSnapshot,
  KdsStatus,
  ModifierBomRule,
  OrderType,
  PhysicalStockCount,
  Product,
  ProductionBatch,
  ProductSizeVariant,
  PurchaseBatch,
  Recipe,
  RecipeIngredientLine,
  Sale,
  StockMovement,
  WastageCategory,
  WastageRecord,
} from '../types/domain';
import {
  consumeIngredientFIFO,
  getIngredientUnitCostFIFO,
  getIngredientUnitCostInfoFIFO,
  isBatchEligibleForConsumption,
} from './fifoEngine';
import { normalizeUnit, toIngredientStorageQty } from './unitConversionEngine';

// =====================================================================
// 1. CIRCULAR BOM DETECTION (N-LEVEL DFS GUARD)
// =====================================================================

export function resolveSemiFinishedRecipe(
  line: RecipeIngredientLine,
  recipes: Recipe[],
  ingredients: Ingredient[]
): Recipe | undefined {
  if (line.semiFinishedRecipeId) {
    return recipes.find((r) => r.id === line.semiFinishedRecipeId);
  }
  const ing = ingredients.find((i) => i.id === line.ingredientId);
  if (ing?.semiFinishedRecipeId) {
    return recipes.find((r) => r.id === ing.semiFinishedRecipeId);
  }
  return recipes.find(
    (r) =>
      r.targetType === 'SEMI_FINISHED' && r.semiFinishedIngredientId === line.ingredientId
  );
}

export function detectCircularBomReference(
  allRecipes: Recipe[],
  candidateRecipe: Recipe,
  ingredients: Ingredient[]
): { hasCycle: boolean; cyclePath: string[] } {
  const merged = [
    ...allRecipes.filter((r) => r.id !== candidateRecipe.id),
    candidateRecipe,
  ];
  const recipeMap = new Map(merged.map((r) => [r.id, r]));

  const visitState = new Map<string, 'VISITING' | 'VISITED'>();
  const stack: string[] = [];

  function dfs(recipeId: string): string[] | null {
    const state = visitState.get(recipeId);
    if (state === 'VISITING') {
      const idx = stack.indexOf(recipeId);
      return [...stack.slice(Math.max(0, idx)), recipeId];
    }
    if (state === 'VISITED') return null;

    visitState.set(recipeId, 'VISITING');
    stack.push(recipeId);

    const rec = recipeMap.get(recipeId);
    if (rec) {
      const allLines = [
        ...rec.ingredients,
        ...(rec.orderTypePackaging ? Object.values(rec.orderTypePackaging).flat() : []),
      ];
      for (const line of allLines) {
        const sub = resolveSemiFinishedRecipe(line, merged, ingredients);
        if (sub) {
          const cycle = dfs(sub.id);
          if (cycle) return cycle;
        }
      }
    }

    stack.pop();
    visitState.set(recipeId, 'VISITED');
    return null;
  }

  const cyclePath = dfs(candidateRecipe.id);
  return {
    hasCycle: Boolean(cyclePath),
    cyclePath: cyclePath ?? [],
  };
}

// =====================================================================
// 2. MULTI-LEVEL RECIPE COSTING & PRICING ENGINE
// =====================================================================

export interface MultiLevelRecipeCostBreakdown {
  recipeId: string;
  recipeName: string;
  targetType: 'FINISHED_PRODUCT' | 'SEMI_FINISHED';
  primaryCostPerServingPaise: number;
  secondaryCostPerServingPaise: number;
  semiFinishedCostPerServingPaise: number;
  optionalCostPerServingPaise: number;
  consumablesCostPerServingPaise: number;
  packagingCostPerServingPaise: number;
  wastageCostPerServingPaise: number;
  labourAllocationPerServingPaise: number;
  electricityFuelAllocationPerServingPaise: number;
  ingredientCostPerServingPaise: number;
  totalProductionCostPerServingPaise: number;
  totalBatchCostPaise: number;
  sellingPricePaise: number;
  grossProfitPerServingPaise: number;
  contributionMarginPaise: number;
  foodCostPercent: number;
  targetFoodCostPercent: number;
  recommendedSellingPricePaise: number;
  /** Owner-approved rule: actual per-serving ingredient cost × 3 (null if costing is incomplete). */
  suggestedSellingPricePaise: number | null;
  suggestedSellingPriceMultiplier: 3;
  suggestedSellingPriceRequiresOwnerApproval: true;
  usedLiveSemiFinishedStock: boolean;
  isFullyCosted: boolean;
  uncostedIngredientIds: string[];
  validationIssues: string[];
}

export function calculateSuggestedSellingPricePaise(ingredientCostPerServingPaise: number): number {
  if (!Number.isFinite(ingredientCostPerServingPaise) || ingredientCostPerServingPaise < 0) {
    throw new Error('Per-serving ingredient cost must be a finite non-negative amount in paise.');
  }
  const suggested = Math.round(ingredientCostPerServingPaise * 3);
  if (!Number.isSafeInteger(suggested)) {
    throw new Error('Suggested selling price exceeds safe integer paise range.');
  }
  return suggested;
}

function effectiveQtyInStorageUnits(
  line: RecipeIngredientLine,
  ingredient: Ingredient | undefined
): { netQtyBase: number; grossQtyBase: number; wastageQtyBase: number } {
  const netQtyBase = ingredient
    ? toIngredientStorageQty({
        qty: line.qtyPerBatch,
        unit: line.unit || ingredient.consumptionUnit || ingredient.unit,
        ingredient,
      })
    : line.qtyPerBatch;

  const prepPct = Math.max(0, Math.min(90, line.prepLossPercent || 0));
  const cookPct = Math.max(0, Math.min(90, line.cookLossPercent || 0));
  const extraWastePct = Math.max(0, Math.min(90, line.wastagePercent || 0));

  const yieldFactor =
    (1 - prepPct / 100) * (1 - cookPct / 100) * (1 - extraWastePct / 100);
  const grossQtyBase = yieldFactor > 0 ? netQtyBase / yieldFactor : netQtyBase;
  return {
    netQtyBase,
    grossQtyBase,
    wastageQtyBase: Math.max(0, grossQtyBase - netQtyBase),
  };
}

export function calculateMultiLevelRecipeCosting(params: {
  recipe: Recipe;
  recipes: Recipe[];
  ingredients: Ingredient[];
  batches: PurchaseBatch[];
  branchId: string;
  netSellingPricePaise: number;
  orderType?: OrderType;
  sizeVariant?: ProductSizeVariant;
  includeOptional?: boolean;
  referenceDateIso?: string;
  visited?: Set<string>;
}): MultiLevelRecipeCostBreakdown {
  const {
    recipe,
    recipes,
    ingredients,
    batches,
    branchId,
    netSellingPricePaise,
    orderType = 'DINE_IN',
    sizeVariant = 'REGULAR',
    includeOptional = false,
    referenceDateIso,
    visited = new Set<string>(),
  } = params;

  if (visited.has(recipe.id)) {
    throw new Error(`Circular BOM reference detected at recipe ${recipe.id}`);
  }
  const nextVisited = new Set(visited);
  nextVisited.add(recipe.id);

  const portions = Math.max(1, recipe.yieldPortions || 1);
  const sizeMult = recipe.sizeVariantMultipliers?.[sizeVariant] ?? 1;

  // Accumulate fractional float paise across all lines, rounding only at final output
  let primaryBatchFloat = 0;
  let secondaryBatchFloat = 0;
  let semiFinishedBatchFloat = 0;
  let optionalBatchFloat = 0;
  let consumablesBatchFloat = 0;
  let packagingBatchFloat = 0;
  let wastageBatchFloat = 0;
  let usedLiveSemiFinishedStock = false;
  const uncostedSet = new Set<string>();
  const validationIssues: string[] = [];

  const pkgLines = recipe.orderTypePackaging?.[orderType] ?? [];
  const applicableLines = [
    ...recipe.ingredients.filter((l) => {
      if (l.isOptional && !includeOptional) return false;
      if (l.sizeVariant && l.sizeVariant !== sizeVariant) return false;
      if (l.orderTypes && !l.orderTypes.includes(orderType)) return false;
      return true;
    }),
    ...pkgLines,
  ];

  if (!recipe.approved) validationIssues.push('Recipe approval pending');
  if (!Number.isSafeInteger(recipe.yieldPortions) || recipe.yieldPortions < 1 ||
      !Number.isFinite(sizeMult) || sizeMult <= 0 || applicableLines.length <= pkgLines.length) {
    validationIssues.push('Invalid yield, size or missing recipe lines');
  }
  for (const line of applicableLines) {
    if (!Number.isFinite(line.qtyPerBatch) || line.qtyPerBatch <= 0 ||
        [line.prepLossPercent, line.cookLossPercent, line.wastagePercent ?? 0]
          .some(v => !Number.isFinite(v) || v < 0 || v > 90)) {
      validationIssues.push('Invalid quantity or loss for ' + line.ingredientId);
      continue;
    }
    const ing = ingredients.find((i) => i.id === line.ingredientId);
    if (!ing || ing.active === false) {
      uncostedSet.add(line.ingredientId);
      validationIssues.push(`Unmapped ingredient ID "${line.ingredientId}" in recipe "${recipe.name || recipe.id}"`);
      continue;
    }

    let netQtyBase = 0;
    let grossQtyBase = 0;
    let wastageQtyBase = 0;
    try {
      const converted = effectiveQtyInStorageUnits(line, ing);
      netQtyBase = converted.netQtyBase;
      grossQtyBase = converted.grossQtyBase;
      wastageQtyBase = converted.wastageQtyBase;
    } catch (err) {
      uncostedSet.add(line.ingredientId);
      validationIssues.push(err instanceof Error ? err.message : `Invalid unit on ${ing.name}`);
      continue;
    }

    const scaledGross = grossQtyBase * (line.lineType === 'PACKAGING' ? 1 : sizeMult);
    const scaledNet = netQtyBase * (line.lineType === 'PACKAGING' ? 1 : sizeMult);
    const scaledWaste = wastageQtyBase * (line.lineType === 'PACKAGING' ? 1 : sizeMult);

    const role = line.roleInRecipe || ing.defaultClassification || 'PRIMARY';
    const subRecipe = resolveSemiFinishedRecipe(line, recipes, ingredients);

    let unitCostBase = 0;
    if (subRecipe) {
      const stockedSemiQty = batches
        .filter(
          (b) =>
            b.ingredientId === line.ingredientId &&
            isBatchEligibleForConsumption(b, branchId, referenceDateIso)
        )
        .reduce((s, b) => s + b.remainingQty, 0);

      if (stockedSemiQty > 0) {
        const info = getIngredientUnitCostInfoFIFO(
          batches,
          branchId,
          line.ingredientId,
          referenceDateIso,
          ing,
          true
        );
        if (info.source === 'ACTIVE_BATCH' && info.unitCostPaise !== null) {
          usedLiveSemiFinishedStock = true;
          unitCostBase = info.unitCostPaise;
        } else {
          uncostedSet.add(line.ingredientId);
          validationIssues.push(`Stocked semi-finished "${ing.name}" has uncosted batch`);
        }
      } else {
        const subCost = calculateMultiLevelRecipeCosting({
          recipe: subRecipe,
          recipes,
          ingredients,
          batches,
          branchId,
          netSellingPricePaise: 0,
          referenceDateIso,
          visited: nextVisited,
        });
        const subBatchQty = Math.max(
          1,
          subRecipe.expectedYieldQty || subRecipe.batchSizeQty || subRecipe.yieldPortions
        );
        unitCostBase = subCost.totalBatchCostPaise / subBatchQty;
        if (!subCost.isFullyCosted) {
          subCost.uncostedIngredientIds.forEach((id) => uncostedSet.add(id));
          validationIssues.push(...subCost.validationIssues);
        }
      }
    } else {
      const info = getIngredientUnitCostInfoFIFO(
        batches,
        branchId,
        line.ingredientId,
        referenceDateIso,
        ing,
        true
      );
      if (info.source === 'ACTIVE_BATCH' && info.unitCostPaise !== null) {
        unitCostBase = info.unitCostPaise;
      } else if (ing.costStatus === 'VERIFIED_GRN' && Number.isFinite(ing.pricePerStorageUnitPaise)
          && ing.pricePerStorageUnitPaise! > 0) {
        // Historical lots and purchase prices are not current master rates.
        unitCostBase = ing.pricePerStorageUnitPaise!;
      } else if (info.source === 'MASTER_COST' && info.costStatus === 'ESTIMATED_FROM_SOP') {
        unitCostBase = info.unitCostPaise ?? 0;
        validationIssues.push('Estimated SOP rate for ' + ing.name);
      } else {
        uncostedSet.add(line.ingredientId);
        validationIssues.push(
          info.hasOnlyExpiredOrBlockedStock
            ? `"${ing.name}" only has expired or quarantined stock and no master cost`
            : `Missing purchase cost for "${ing.name}"`
        );
      }
    }

    const lineNetCostFloat = scaledNet * unitCostBase;
    const lineWasteCostFloat = scaledWaste * unitCostBase;
    const lineTotalFloat = scaledGross * unitCostBase;

    // Packaging and consumables already include their gross loss in lineTotalFloat.
    if (line.lineType !== 'PACKAGING' && role !== 'PACKAGING' &&
        role !== 'CONSUMABLE' && role !== 'CLEANING_HOUSEKEEPING') {
      wastageBatchFloat += lineWasteCostFloat;
    }

    if (line.lineType === 'PACKAGING' || role === 'PACKAGING') {
      packagingBatchFloat += lineTotalFloat;
    } else if (role === 'CONSUMABLE' || role === 'CLEANING_HOUSEKEEPING') {
      consumablesBatchFloat += lineTotalFloat;
    } else if (line.isOptional || role === 'OPTIONAL') {
      optionalBatchFloat += lineNetCostFloat;
    } else if (subRecipe || role === 'SEMI_FINISHED' || line.lineType === 'SEMI_FINISHED') {
      semiFinishedBatchFloat += lineNetCostFloat;
    } else if (role === 'SECONDARY') {
      secondaryBatchFloat += lineNetCostFloat;
    } else {
      primaryBatchFloat += lineNetCostFloat;
    }
  }

  const primaryPer = Math.round(primaryBatchFloat / portions);
  const secondaryPer = Math.round(secondaryBatchFloat / portions);
  const semiPer = Math.round(semiFinishedBatchFloat / portions);
  const optionalPer = Math.round(optionalBatchFloat / portions);
  const consumablesPer = Math.round(consumablesBatchFloat / portions);
  const packagingPer =
    pkgLines.length > 0
      ? Math.round(packagingBatchFloat / portions)
      : recipe.packagingCostPaise;
  const wastagePer = Math.round(wastageBatchFloat / portions);

  // An energy allocation is not evidence of a separate labour charge.
  const labourPer =
    recipe.labourAllocationPaise !== undefined
      ? recipe.labourAllocationPaise
      : 0;
  const elecFuelPer =
    recipe.electricityFuelAllocationPaise !== undefined
      ? recipe.electricityFuelAllocationPaise
      : recipe.energyAllocationPaise;

  // Preserve fractional total ingredient sum before final serving rounding to eliminate cumulative drift
  const totalIngredientBatchFloat =
    primaryBatchFloat +
    secondaryBatchFloat +
    semiFinishedBatchFloat +
    optionalBatchFloat +
    wastageBatchFloat;
  const ingredientPer = Math.round(totalIngredientBatchFloat / portions);
  const totalProductionPer =
    ingredientPer + packagingPer + consumablesPer + labourPer + elecFuelPer;
  const totalBatchCostPaise = Math.round(
    totalIngredientBatchFloat +
      (pkgLines.length > 0 ? packagingBatchFloat : recipe.packagingCostPaise * portions) +
      consumablesBatchFloat +
      (labourPer + elecFuelPer) * portions
  );

  const directCostPer = ingredientPer + packagingPer + consumablesPer;
  const grossProfitPer = netSellingPricePaise - totalProductionPer;
  const contributionMarginPaise = netSellingPricePaise - directCostPer;
  const foodCostPercent =
    netSellingPricePaise > 0
      ? Number(((ingredientPer / netSellingPricePaise) * 100).toFixed(1))
      : 0;

  const targetPct = Math.max(15, Math.min(75, recipe.targetFoodCostPercent ?? 32));
  const recommendedSellingPricePaise = Math.round(
    totalProductionPer / (targetPct / 100)
  );

  const uncostedIngredientIds = Array.from(uncostedSet);
  const isFullyCosted = Number.isSafeInteger(totalBatchCostPaise) && totalBatchCostPaise >= 0 && uncostedIngredientIds.length === 0 && validationIssues.length === 0;
  const suggestedSellingPricePaise = isFullyCosted ? calculateSuggestedSellingPricePaise(ingredientPer) : null;

  return {
    recipeId: recipe.id,
    recipeName: recipe.name || recipe.id,
    targetType: recipe.targetType || 'FINISHED_PRODUCT',
    primaryCostPerServingPaise: primaryPer,
    secondaryCostPerServingPaise: secondaryPer,
    semiFinishedCostPerServingPaise: semiPer,
    optionalCostPerServingPaise: optionalPer,
    consumablesCostPerServingPaise: consumablesPer,
    packagingCostPerServingPaise: packagingPer,
    wastageCostPerServingPaise: wastagePer,
    labourAllocationPerServingPaise: labourPer,
    electricityFuelAllocationPerServingPaise: elecFuelPer,
    ingredientCostPerServingPaise: ingredientPer,
    totalProductionCostPerServingPaise: totalProductionPer,
    totalBatchCostPaise,
    sellingPricePaise: netSellingPricePaise,
    grossProfitPerServingPaise: grossProfitPer,
    contributionMarginPaise,
    foodCostPercent,
    targetFoodCostPercent: targetPct,
    recommendedSellingPricePaise,
    suggestedSellingPricePaise,
    suggestedSellingPriceMultiplier: 3,
    suggestedSellingPriceRequiresOwnerApproval: true,
    usedLiveSemiFinishedStock,
    isFullyCosted,
    uncostedIngredientIds,
    validationIssues,
  };
}

// =====================================================================
// 3. AUTOMATIC POS BOM DEDUCTION & SEMI-FINISHED PRIORITY ENGINE
// =====================================================================

export function explodeAndConsumeBomForOrder(params: {
  recipe: Recipe;
  portionCount: number;
  orderType: OrderType;
  sizeVariant: ProductSizeVariant;
  modifierBomRules?: ModifierBomRule[];
  selectedModifierIds?: string[];
  substitutionOverrides?: Record<string, string>; // originalIngredientId -> substituteIngredientId
  recipes: Recipe[];
  ingredients: Ingredient[];
  batches: PurchaseBatch[];
  branchId: string;
  referenceId: string;
  idempotencyPrefix: string;
  actorUid: string;
  referenceDateIso?: string;
  // Shared checkout only: consume already-stocked intermediate lots, never recursively produce them.
  stockedSemiFinishedOnly?: boolean;
}): {
  updatedBatches: PurchaseBatch[];
  allocations: FIFOAllocation[];
  movements: StockMovement[];
  ingredientCostPaise: number;
  packagingCostPaise: number;
  consumablesCostPaise: number;
  shortfalls: { ingredientId: string; qtyBase: number }[];
} {
  let runningBatches = [...params.batches];
  const allocations: FIFOAllocation[] = [];
  const movements: StockMovement[] = [];
  const shortfalls: { ingredientId: string; qtyBase: number }[] = [];
  let ingredientCostPaise = 0;
  let packagingCostPaise = 0;
  let consumablesCostPaise = 0;
  let seq = 0;

  function consumeLeafOrSemi(
    line: RecipeIngredientLine,
    portionsToConsume: number,
    recipeYieldPortions: number,
    sizeMult: number,
    visitedIds: Set<string>,
    isPackagingOrConsumable: 'PACKAGING' | 'CONSUMABLE' | 'INGREDIENT'
  ) {
    const ing = params.ingredients.find((i) => i.id === line.ingredientId);
    const { grossQtyBase } = effectiveQtyInStorageUnits(line, ing);
    const perPortionQty =
      (grossQtyBase / Math.max(1, recipeYieldPortions)) *
      (isPackagingOrConsumable === 'PACKAGING' ? 1 : sizeMult);
    const requiredBaseQty = perPortionQty * portionsToConsume;
    if(params.stockedSemiFinishedOnly&&(!Number.isFinite(requiredBaseQty)||requiredBaseQty<=0||Number(requiredBaseQty.toFixed(6))<=0))throw Error('Invalid shared BOM storage quantity.');

    if (requiredBaseQty <= 0) return;

    const subRecipe = resolveSemiFinishedRecipe(line, params.recipes, params.ingredients);

    if (subRecipe && !params.stockedSemiFinishedOnly && !visitedIds.has(subRecipe.id)) {
      // SEMI-FINISHED PRIORITY RULE:
      // If non-expired, ACTIVE semi-finished product is already produced & stocked, deduct that stock ONLY!
      const availableSemiStock = runningBatches
        .filter(
          (b) =>
            b.ingredientId === line.ingredientId &&
            isBatchEligibleForConsumption(b, params.branchId, params.referenceDateIso)
        )
        .reduce((s, b) => s + b.remainingQty, 0);

      const consumeFromSemiStock = Math.min(availableSemiStock, requiredBaseQty);
      if (consumeFromSemiStock > 0) {
        const res = consumeIngredientFIFO(
          runningBatches,
          params.branchId,
          line.ingredientId,
          consumeFromSemiStock,
          params.referenceId,
          true,
          params.referenceDateIso
        );
        runningBatches = res.updatedBatches;
        allocations.push(...res.allocations);
        ingredientCostPaise += res.totalCostPaise;

        for (const alloc of res.allocations) {
          seq += 1;
          movements.push({
            id: `sm_${Date.now()}_${seq}_${Math.random().toString(36).slice(2, 5)}`,
            idempotencyKey: `${params.idempotencyPrefix}:${line.ingredientId}:${alloc.batchId}:${seq}`,
            branchId: params.branchId,
            ingredientId: line.ingredientId,
            batchId: alloc.batchId,
            movementType: 'POS_CONSUME',
            qtyDeltaBase: -alloc.qtyUsed,
            unitCostPaise: alloc.unitCostPaise,
            totalCostPaise: alloc.totalCostPaise,
            referenceId: params.referenceId,
            notes: 'Semi-finished stocked batch consumed directly (raw materials not re-deducted)',
            actorUid: params.actorUid,
            createdAt: new Date().toISOString(),
          });
        }
      }

      // Only explode shortfall to raw ingredients if stocked semi-finished is insufficient/empty
      const remainder = requiredBaseQty - consumeFromSemiStock;
      if (remainder > 0.0001) {
        const subBatchQty = Math.max(
          1,
          subRecipe.expectedYieldQty || subRecipe.batchSizeQty || subRecipe.yieldPortions
        );
        const subPortionsNeeded = remainder * (subRecipe.yieldPortions / subBatchQty);
        const nextVisited = new Set(visitedIds);
        nextVisited.add(subRecipe.id);
        for (const subLine of subRecipe.ingredients) {
          consumeLeafOrSemi(
            subLine,
            subPortionsNeeded,
            subRecipe.yieldPortions,
            1,
            nextVisited,
            subLine.lineType === 'PACKAGING' || subLine.roleInRecipe === 'PACKAGING'
              ? 'PACKAGING'
              : subLine.roleInRecipe === 'CONSUMABLE'
              ? 'CONSUMABLE'
              : 'INGREDIENT'
          );
        }
      }
      return;
    }

    // Check explicit substitution or automatic fallback if primary out of stock
    let targetIngredientId =
      params.substitutionOverrides?.[line.ingredientId] || line.ingredientId;
    let qtyForTarget = requiredBaseQty;

    if (targetIngredientId !== line.ingredientId && line.substitutes) {
      const matchedSub = line.substitutes.find((s) => s.ingredientId === targetIngredientId);
      if (matchedSub) qtyForTarget = requiredBaseQty * matchedSub.conversionRatio;
    } else {
      const avail = runningBatches
        .filter(
          (b) =>
            b.ingredientId === targetIngredientId &&
            isBatchEligibleForConsumption(b, params.branchId, params.referenceDateIso)
        )
        .reduce((s, b) => s + b.remainingQty, 0);
      if (avail < requiredBaseQty && line.substitutes && line.substitutes.length > 0) {
        const fallback = line.substitutes[0];
        const fallbackAvail = runningBatches
          .filter(
            (b) =>
              b.ingredientId === fallback.ingredientId &&
              isBatchEligibleForConsumption(b, params.branchId, params.referenceDateIso)
          )
          .reduce((s, b) => s + b.remainingQty, 0);
        if (fallbackAvail > avail) {
          targetIngredientId = fallback.ingredientId;
          qtyForTarget = requiredBaseQty * fallback.conversionRatio;
        }
      }
    }

    const res = consumeIngredientFIFO(
      runningBatches,
      params.branchId,
      targetIngredientId,
      qtyForTarget,
      params.referenceId,
      true,
      params.referenceDateIso
    );
    runningBatches = res.updatedBatches;
    allocations.push(...res.allocations);
    if (res.shortfallQty > 0) {
      shortfalls.push({ ingredientId: targetIngredientId, qtyBase: res.shortfallQty });
    }

    if (isPackagingOrConsumable === 'PACKAGING') {
      packagingCostPaise += res.totalCostPaise;
    } else if (isPackagingOrConsumable === 'CONSUMABLE') {
      consumablesCostPaise += res.totalCostPaise;
    } else {
      ingredientCostPaise += res.totalCostPaise;
    }

    for (const alloc of res.allocations) {
      seq += 1;
      movements.push({
        id: `sm_${Date.now()}_${seq}_${Math.random().toString(36).slice(2, 5)}`,
        idempotencyKey: `${params.idempotencyPrefix}:${targetIngredientId}:${alloc.batchId}:${seq}`,
        branchId: params.branchId,
        ingredientId: targetIngredientId,
        batchId: alloc.batchId,
        movementType: 'POS_CONSUME',
        qtyDeltaBase: -alloc.qtyUsed,
        unitCostPaise: alloc.unitCostPaise,
        totalCostPaise: alloc.totalCostPaise,
        referenceId: params.referenceId,
        actorUid: params.actorUid,
        createdAt: new Date().toISOString(),
      });
    }
  }

  const sizeMult = params.recipe.sizeVariantMultipliers?.[params.sizeVariant] ?? 1;
  const visited = new Set<string>([params.recipe.id]);

  // Core recipe ingredients
  for (const line of params.recipe.ingredients) {
    if (line.isOptional) continue;
    if (line.sizeVariant && line.sizeVariant !== params.sizeVariant) continue;
    if (line.orderTypes && !line.orderTypes.includes(params.orderType)) continue;
    const cat =
      line.lineType === 'PACKAGING' || line.roleInRecipe === 'PACKAGING'
        ? 'PACKAGING'
        : line.roleInRecipe === 'CONSUMABLE'
        ? 'CONSUMABLE'
        : 'INGREDIENT';
    consumeLeafOrSemi(
      line,
      params.portionCount,
      params.recipe.yieldPortions,
      sizeMult,
      visited,
      cat
    );
  }

  // Channel-specific Packaging BOM (DINE_IN vs TAKEAWAY vs DELIVERY vs QR_TABLE)
  const channelPkg = params.recipe.orderTypePackaging?.[params.orderType] ?? [];
  for (const pkgLine of channelPkg) {
    consumeLeafOrSemi(
      pkgLine,
      params.portionCount,
      params.recipe.yieldPortions,
      1,
      visited,
      'PACKAGING'
    );
  }

  // Modifiers / Add-ons BOM Rules
  if (params.modifierBomRules && params.selectedModifierIds) {
    const selectedSet = new Set(params.selectedModifierIds);
    for (const rule of params.modifierBomRules) {
      if (!selectedSet.has(rule.modifierId)) continue;
      consumeLeafOrSemi(
        {
          ingredientId: rule.ingredientId,
          qtyPerBatch: rule.qty,
          unit: rule.unit,
          prepLossPercent: 0,
          cookLossPercent: 0,
          semiFinishedRecipeId: rule.semiFinishedRecipeId,
          roleInRecipe: 'OPTIONAL',
        },
        params.portionCount,
        1,
        1,
        visited,
        'INGREDIENT'
      );
    }
  }

  return {
    updatedBatches: runningBatches,
    allocations,
    movements,
    ingredientCostPaise,
    packagingCostPaise,
    consumablesCostPaise,
    shortfalls,
  };
}

// =====================================================================
// 4. POS SALE CANCELLATION & PREP-STATE STOCK REVERSAL ENGINE
// =====================================================================

export function reverseStockForCancelledSale(params: {
  sale: Sale;
  restoreUnpreparedStock?: boolean;
  movementsForSale: StockMovement[];
  batches: PurchaseBatch[];
  ingredients: Ingredient[];
  reason: string;
  actorUid: string;
  actorName: string;
}): {
  actionTaken: 'STOCK_RESTORED' | 'WASTAGE_LOGGED';
  updatedBatches: PurchaseBatch[];
  newMovements: StockMovement[];
  newWastageRecords: WastageRecord[];
} {
  const prepStatus: KdsStatus = params.sale.kdsStatus;
  const restoredMode = prepStatus === 'NEW' && params.restoreUnpreparedStock !== false; // Caller must confirm unprepared stock when no live preparation tracking exists.
  const now = new Date().toISOString();

  if (restoredMode) {
    const restoreMap = new Map<string, number>();
    const newMovements: StockMovement[] = [];

    params.movementsForSale
      .filter((m) => m.movementType === 'POS_CONSUME' && m.batchId)
      .forEach((m, idx) => {
        const restoreQty = Math.abs(m.qtyDeltaBase);
        restoreMap.set(m.batchId!, (restoreMap.get(m.batchId!) ?? 0) + restoreQty);
        newMovements.push({
          id: `sm_rev_${Date.now()}_${idx}`,
          idempotencyKey: `POS_REVERSAL:${params.sale.txId}:${m.batchId}:${idx}`,
          branchId: params.sale.branchId,
          ingredientId: m.ingredientId,
          batchId: m.batchId,
          movementType: 'POS_REVERSAL',
          qtyDeltaBase: restoreQty,
          unitCostPaise: m.unitCostPaise,
          totalCostPaise: m.totalCostPaise,
          referenceId: params.sale.billNumber,
          notes: `Pre-prep cancellation (${params.reason}): stock restored`,
          actorUid: params.actorUid,
          createdAt: now,
        });
      });

    const updatedBatches = params.batches.map((b) => {
      const addBack = restoreMap.get(b.id);
      if (!addBack) return b;
      const summed = Number((b.remainingQty + addBack).toFixed(4));
      return { ...b, remainingQty: Math.abs(summed - Math.round(summed)) < 1e-4 ? Math.round(summed) : summed };
    });

    return {
      actionTaken: 'STOCK_RESTORED',
      updatedBatches,
      newMovements,
      newWastageRecords: [],
    };
  }

  // After preparation started ('PREPARING' | 'READY' | 'SERVED'):
  // Perishable prepared food CANNOT return to usable stock -> log CUSTOMER_RETURNS wastage
  const newWastageRecords: WastageRecord[] = params.movementsForSale
    .filter((m) => m.movementType === 'POS_CONSUME')
    .map((m, idx) => {
      const ing = params.ingredients.find((i) => i.id === m.ingredientId);
      const qtyBase = Math.abs(m.qtyDeltaBase);
      return {
        id: `wst_ret_${Date.now()}_${idx}`,
        branchId: params.sale.branchId,
        ingredientId: m.ingredientId,
        batchId: m.batchId,
        category: 'CUSTOMER_RETURNS' as WastageCategory,
        qtyBase,
        unit: normalizeUnit(ing?.storageUnit || ing?.unit),
        estimatedLossPaise: m.totalCostPaise,
        reason: `${prepStatus === 'NEW' ? 'Unconfirmed preparation' : `Post-prep (${prepStatus})`} cancellation: ${params.reason}`,
        relatedReferenceId: params.sale.billNumber,
        recordedByUid: params.actorUid,
        recordedByName: params.actorName,
        createdAt: now,
      };
    });

  return {
    actionTaken: 'WASTAGE_LOGGED',
    updatedBatches: params.batches,
    newMovements: [],
    newWastageRecords,
  };
}

// =====================================================================
// 5. INVENTORY PLANNING, SHORTAGES, PRODUCTION & ALERTS
// =====================================================================

export interface IngredientPlanningRow {
  ingredientId: string;
  name: string;
  tamilName: string;
  classification: string;
  unit: string;
  currentStockBase: number;
  dailyRequirementBase: number;
  weeklyRequirementBase: number;
  shortageBase: number;
  recommendedPurchaseBase: number;
  reorderAlert: boolean;
  expiryAlert: boolean;
  excessStockAlert: boolean;
  daysOfStockCover: number;
  nearestExpiryDate?: string;
}

export interface SemiFinishedPlanRow {
  recipeId: string;
  ingredientId: string;
  name: string;
  currentStockBase: number;
  dailyRequirementBase: number;
  weeklyRequirementBase: number;
  requiredBatchesWeekly: number;
  dailyProductionCapacityBatches: number;
  capacityUtilPercent: number;
  shortageBase: number;
  reorderAlert: boolean;
  daysOfStockCover: number;
}

export function computeInventoryPlanningMetrics(params: {
  ingredients: Ingredient[];
  batches: PurchaseBatch[];
  recipes: Recipe[];
  products: Product[];
  sales: Sale[];
  stockMovements?: StockMovement[];
  branchId: string;
  referenceDateIso?: string;
}): {
  ingredientPlans: IngredientPlanningRow[];
  semiFinishedPlans: SemiFinishedPlanRow[];
  summary: {
    reorderAlertsCount: number;
    semiFinishedReorderAlertsCount: number;
    expiryAlertsCount: number;
    excessAlertsCount: number;
    shortagesCount: number;
    uncostedItemsCount: number;
    totalRecommendedPoValuePaise: number;
  };
} {
  const {
    ingredients,
    batches,
    recipes,
    products,
    sales,
    stockMovements = [],
    branchId,
    referenceDateIso = new Date().toISOString().slice(0, 10),
  } = params;
  const scopedBranch = branchId === 'ALL' ? 'branch_valayapatty' : branchId;
  const refDay = referenceDateIso.slice(0, 10);
  const refMs = new Date(`${refDay}T12:00:00Z`).getTime();

  // Compute real daily sales velocity from historical sales (NO fabricated baseline portions)
  const branchSales = sales.filter(
    (s) => s.branchId === scopedBranch && s.paymentStatus !== 'REFUNDED'
  );
  const saleDays = new Set(branchSales.map((s) => s.createdAt.slice(0, 10)));
  const spanDays = Math.max(1, saleDays.size);

  const productDailyQty = new Map<string, number>();
  for (const prod of products) {
    const sold = branchSales
      .flatMap((s) => s.items)
      .filter((i) => i.productId === prod.id)
      .reduce((sum, i) => sum + i.qty, 0);
    productDailyQty.set(prod.id, sold / spanDays);
  }

  const dailyReqMap = new Map<string, number>();
  const semiDailyReqMap = new Map<string, number>();

  function accumulateRecipeDemand(
    recipe: Recipe,
    dailyPortions: number,
    orderType: OrderType,
    visited = new Set<string>()
  ) {
    if (dailyPortions <= 0 || visited.has(recipe.id)) return;
    const nextV = new Set(visited);
    nextV.add(recipe.id);
    const portions = Math.max(1, recipe.yieldPortions);
    const lines = [
      ...recipe.ingredients.filter((l) => !l.isOptional),
      ...(recipe.orderTypePackaging?.[orderType] ?? []),
    ];

    for (const line of lines) {
      const ing = ingredients.find((i) => i.id === line.ingredientId);
      if (!ing) continue;
      let grossQtyBase = 0;
      try {
        grossQtyBase = effectiveQtyInStorageUnits(line, ing).grossQtyBase;
      } catch {
        continue;
      }
      const dailyBase = (grossQtyBase / portions) * dailyPortions;
      dailyReqMap.set(
        line.ingredientId,
        (dailyReqMap.get(line.ingredientId) ?? 0) + dailyBase
      );
      const subRecipe = resolveSemiFinishedRecipe(line, recipes, ingredients);
      if (subRecipe) {
        semiDailyReqMap.set(
          subRecipe.id,
          (semiDailyReqMap.get(subRecipe.id) ?? 0) + dailyBase
        );
        const subBatchYield = Math.max(
          1,
          subRecipe.expectedYieldQty || subRecipe.batchSizeQty || subRecipe.yieldPortions
        );
        const subDailyPortions = dailyBase * (subRecipe.yieldPortions / subBatchYield);
        accumulateRecipeDemand(subRecipe, subDailyPortions, orderType, nextV);
      }
    }
  }

  for (const prod of products) {
    const rec = recipes.find((r) => r.productId === prod.id);
    if (!rec) continue;
    accumulateRecipeDemand(rec, productDailyQty.get(prod.id) ?? 0, 'DINE_IN');
  }

  // Also factor actual historical stock consumption movements if higher/present
  if (stockMovements.length > 0) {
    const moveDays = Math.max(
      1,
      new Set(
        stockMovements
          .filter((m) => m.branchId === scopedBranch)
          .map((m) => m.createdAt.slice(0, 10))
      ).size
    );
    const moveConsumed = new Map<string, number>();
    stockMovements.forEach((m) => {
      if (
        m.branchId === scopedBranch &&
        (m.movementType === 'POS_CONSUME' || m.movementType === 'PRODUCTION_CONSUME')
      ) {
        moveConsumed.set(
          m.ingredientId,
          (moveConsumed.get(m.ingredientId) ?? 0) + Math.abs(m.qtyDeltaBase)
        );
      }
    });
    moveConsumed.forEach((totalQty, ingId) => {
      const movDaily = totalQty / moveDays;
      const prev = dailyReqMap.get(ingId) ?? 0;
      if (movDaily > prev) {
        dailyReqMap.set(ingId, movDaily);
      }
    });
  }

  let totalRecommendedPoValuePaise = 0;
  let uncostedItemsCount = 0;

  const ingredientPlans: IngredientPlanningRow[] = ingredients.map((ing) => {
    const usableBatches = batches.filter(
      (b) =>
        b.ingredientId === ing.id &&
        isBatchEligibleForConsumption(b, scopedBranch, refDay)
    );
    const remainingIncludingExpiring = batches.filter(
      (b) => b.branchId === scopedBranch && b.ingredientId === ing.id && b.remainingQty > 0
    );
    const currentStockBase = Number(
      usableBatches.reduce((s, b) => s + b.remainingQty, 0).toFixed(2)
    );
    const dailyRequirementBase = Number((dailyReqMap.get(ing.id) ?? 0).toFixed(2));
    const weeklyRequirementBase = Number((dailyRequirementBase * 7).toFixed(2));
    const leadTimeDays = Math.max(0, ing.leadTimeDays ?? 2);
    const leadTimeDemand = dailyRequirementBase * leadTimeDays;
    const minLevel = ing.minStock ?? ing.reorderLevel;
    const reorderPoint = Math.max(ing.reorderLevel, minLevel, Math.round(leadTimeDemand + ing.safetyStock));
    const targetNeeded = weeklyRequirementBase + ing.safetyStock;
    const shortageBase = Math.max(0, Number((weeklyRequirementBase - currentStockBase).toFixed(2)));

    const cls = ing.defaultClassification || 'RAW_MATERIAL';
    const isProducedLocally = cls === 'SEMI_FINISHED' || cls === 'PRODUCED_FINISHED';
    const recommendedPurchaseBase = isProducedLocally
      ? 0
      : Math.max(0, Number((Math.max(targetNeeded, reorderPoint) - currentStockBase).toFixed(2)));

    const reorderAlert = currentStockBase <= reorderPoint;

    const sortedExpiry = remainingIncludingExpiring
      .filter((b) => Boolean(b.expiryDate))
      .map((b) => b.expiryDate!)
      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
    const nearestExpiryDate = sortedExpiry[0];
    const shelfAlertDays = ing.shelfLifeDays && ing.shelfLifeDays < 3 ? ing.shelfLifeDays : 3;
    const expiryAlert = nearestExpiryDate
      ? (new Date(`${nearestExpiryDate.slice(0, 10)}T12:00:00Z`).getTime() - refMs) /
          (1000 * 60 * 60 * 24) <=
        shelfAlertDays
      : false;

    const excessStockAlert =
      weeklyRequirementBase > 0
        ? currentStockBase > weeklyRequirementBase * 3 && currentStockBase > ing.reorderLevel * 3
        : ing.reorderLevel > 0 && currentStockBase > ing.reorderLevel * 8;

    const daysOfStockCover =
      dailyRequirementBase > 0
        ? Number((currentStockBase / dailyRequirementBase).toFixed(1))
        : currentStockBase > 0
        ? 99
        : 0;

    const costInfo = getIngredientUnitCostInfoFIFO(batches, scopedBranch, ing.id, refDay, ing, true);
    if (!costInfo.costed) {
      uncostedItemsCount += 1;
    } else if (recommendedPurchaseBase > 0 && costInfo.unitCostPaise !== null) {
      totalRecommendedPoValuePaise += Math.round(recommendedPurchaseBase * costInfo.unitCostPaise);
    }

    return {
      ingredientId: ing.id,
      name: ing.name,
      tamilName: ing.tamilName,
      classification: cls,
      unit: normalizeUnit(ing.storageUnit || ing.unit),
      currentStockBase,
      dailyRequirementBase,
      weeklyRequirementBase,
      shortageBase,
      recommendedPurchaseBase,
      reorderAlert,
      expiryAlert,
      excessStockAlert,
      daysOfStockCover,
      nearestExpiryDate,
    };
  });

  const semiFinishedPlans: SemiFinishedPlanRow[] = recipes
    .filter((r) => r.targetType === 'SEMI_FINISHED' && r.semiFinishedIngredientId)
    .map((r) => {
      const ingId = r.semiFinishedIngredientId!;
      const ing = ingredients.find((i) => i.id === ingId);
      const currentStockBase = batches
        .filter(
          (b) =>
            b.ingredientId === ingId &&
            isBatchEligibleForConsumption(b, scopedBranch, refDay)
        )
        .reduce((s, b) => s + b.remainingQty, 0);
      const dailyReq = Number((semiDailyReqMap.get(r.id) ?? 0).toFixed(2));
      const weeklyReq = Number((dailyReq * 7).toFixed(2));
      const batchYield = Math.max(1, r.expectedYieldQty || r.batchSizeQty || 1000);
      const shortfall = Math.max(0, Number((weeklyReq - currentStockBase).toFixed(2)));
      const requiredBatchesWeekly = shortfall > 0 ? Math.ceil(shortfall / batchYield) : 0;
      const dailyProductionCapacityBatches = 4;
      const weeklyCapacityBatches = dailyProductionCapacityBatches * 7;
      const daysOfStockCover = dailyReq > 0 ? Number((currentStockBase / dailyReq).toFixed(1)) : 99;
      const reorderAlert = currentStockBase <= (ing?.reorderLevel ?? dailyReq * 2);
      return {
        recipeId: r.id,
        ingredientId: ingId,
        name: r.name || ing?.name || ingId,
        currentStockBase,
        dailyRequirementBase: dailyReq,
        weeklyRequirementBase: weeklyReq,
        requiredBatchesWeekly,
        dailyProductionCapacityBatches,
        capacityUtilPercent: Math.min(
          100,
          Math.round((requiredBatchesWeekly / weeklyCapacityBatches) * 100)
        ),
        shortageBase: shortfall,
        reorderAlert,
        daysOfStockCover,
      };
    });

  return {
    ingredientPlans,
    semiFinishedPlans,
    summary: {
      reorderAlertsCount: ingredientPlans.filter((p) => p.reorderAlert).length,
      semiFinishedReorderAlertsCount: semiFinishedPlans.filter((p) => p.reorderAlert).length,
      expiryAlertsCount: ingredientPlans.filter((p) => p.expiryAlert).length,
      excessAlertsCount: ingredientPlans.filter((p) => p.excessStockAlert).length,
      shortagesCount: ingredientPlans.filter((p) => p.shortageBase > 0).length,
      uncostedItemsCount,
      totalRecommendedPoValuePaise,
    },
  };
}

// =====================================================================
// 6. THEORETICAL VS ACTUAL CONSUMPTION & VARIANCE ENGINE
// =====================================================================

export interface IngredientVarianceRow {
  ingredientId: string;
  name: string;
  unit: string;
  theoreticalQtyBase: number;
  actualQtyBase: number;
  wastageQtyBase: number;
  varianceQtyBase: number; // actual - theoretical (+ means excess consumption / loss)
  variancePercent: number;
  varianceCostPaise: number;
}

export function computeTheoreticalVsActualVariance(params: {
  ingredients: Ingredient[];
  recipes: Recipe[];
  sales: Sale[];
  productionBatches: ProductionBatch[];
  stockMovements: StockMovement[];
  wastageRecords: WastageRecord[];
  physicalCounts: PhysicalStockCount[];
  batches: PurchaseBatch[];
  branchId: string;
}): {
  rows: IngredientVarianceRow[];
  wastageByCategory: Record<WastageCategory, { count: number; qtyBase: number; lossPaise: number }>;
  totalVarianceLossPaise: number;
  totalWastageLossPaise: number;
} {
  const {
    ingredients,
    recipes,
    sales,
    stockMovements,
    wastageRecords,
    physicalCounts,
    batches,
    branchId,
  } = params;
  const scopedBranch = branchId === 'ALL' ? 'branch_valayapatty' : branchId;

  const theoMap = new Map<string, number>();
  for (const s of sales) {
    if (s.branchId !== scopedBranch || s.paymentStatus === 'REFUNDED') continue;
    for (const item of s.items) {
      const rec = recipes.find((r) => r.productId === item.productId);
      if (!rec) continue;
      for (const line of rec.ingredients) {
        if (line.isOptional) continue;
        const ing = ingredients.find((i) => i.id === line.ingredientId);
        const { grossQtyBase } = effectiveQtyInStorageUnits(line, ing);
        const used = (grossQtyBase / Math.max(1, rec.yieldPortions)) * item.qty;
        theoMap.set(line.ingredientId, (theoMap.get(line.ingredientId) ?? 0) + used);
      }
    }
  }

  const actualMap = new Map<string, number>();
  for (const m of stockMovements) {
    if (m.branchId !== scopedBranch) continue;
    if (m.movementType === 'POS_CONSUME' || m.movementType === 'PRODUCTION_CONSUME') {
      actualMap.set(
        m.ingredientId,
        (actualMap.get(m.ingredientId) ?? 0) + Math.abs(m.qtyDeltaBase)
      );
    } else if (m.movementType === 'POS_REVERSAL') {
      actualMap.set(
        m.ingredientId,
        Math.max(0, (actualMap.get(m.ingredientId) ?? 0) - Math.abs(m.qtyDeltaBase))
      );
    }
  }

  const wasteQtyMap = new Map<string, number>();
  const wastageByCategory: Record<
    WastageCategory,
    { count: number; qtyBase: number; lossPaise: number }
  > = {
    PREPARATION: { count: 0, qtyBase: 0, lossPaise: 0 },
    PRODUCTION: { count: 0, qtyBase: 0, lossPaise: 0 },
    SPOILAGE: { count: 0, qtyBase: 0, lossPaise: 0 },
    EXPIRED: { count: 0, qtyBase: 0, lossPaise: 0 },
    CUSTOMER_RETURNS: { count: 0, qtyBase: 0, lossPaise: 0 },
    EXCESS_SERVING: { count: 0, qtyBase: 0, lossPaise: 0 },
    SPILLAGE: { count: 0, qtyBase: 0, lossPaise: 0 },
    MISSING_STOCK: { count: 0, qtyBase: 0, lossPaise: 0 },
  };

  let totalWastageLossPaise = 0;
  for (const w of wastageRecords) {
    if (w.branchId !== scopedBranch) continue;
    wasteQtyMap.set(w.ingredientId, (wasteQtyMap.get(w.ingredientId) ?? 0) + w.qtyBase);
    wastageByCategory[w.category].count += 1;
    wastageByCategory[w.category].qtyBase += w.qtyBase;
    wastageByCategory[w.category].lossPaise += w.estimatedLossPaise;
    totalWastageLossPaise += w.estimatedLossPaise;
  }

  // Add physical audit variance into actual delta
  const countDeltaMap = new Map<string, number>();
  for (const pc of physicalCounts) {
    if (pc.branchId !== scopedBranch) continue;
    const shortage = Math.max(0, pc.systemQtyBase - pc.countedQtyBase);
    countDeltaMap.set(pc.ingredientId, (countDeltaMap.get(pc.ingredientId) ?? 0) + shortage);
  }

  let totalVarianceLossPaise = 0;

  const rows: IngredientVarianceRow[] = ingredients.map((ing) => {
    const theoreticalQtyBase = Number((theoMap.get(ing.id) ?? 0).toFixed(2));
    const wasteQty = wasteQtyMap.get(ing.id) ?? 0;
    const physShort = countDeltaMap.get(ing.id) ?? 0;
    const recordedActual = actualMap.get(ing.id) ?? theoreticalQtyBase;
    const actualQtyBase = Number((recordedActual + wasteQty + physShort).toFixed(2));
    const varianceQtyBase = Number((actualQtyBase - theoreticalQtyBase).toFixed(2));
    const variancePercent =
      theoreticalQtyBase > 0
        ? Number(((varianceQtyBase / theoreticalQtyBase) * 100).toFixed(1))
        : 0;
    const unitCost = getIngredientUnitCostFIFO(batches, scopedBranch, ing.id);
    const varianceCostPaise = Math.round(varianceQtyBase * unitCost);
    if (varianceCostPaise > 0) totalVarianceLossPaise += varianceCostPaise;

    return {
      ingredientId: ing.id,
      name: ing.name,
      unit: normalizeUnit(ing.storageUnit || ing.unit),
      theoreticalQtyBase,
      actualQtyBase,
      wastageQtyBase: wasteQty,
      varianceQtyBase,
      variancePercent,
      varianceCostPaise,
    };
  });

  return {
    rows,
    wastageByCategory,
    totalVarianceLossPaise,
    totalWastageLossPaise,
  };
}

// =====================================================================
// 7. LOCAL DETERMINISTIC AI ANALYSIS (ALL 8 CATEGORIES, ADMIN APPROVAL)
// =====================================================================

export function generateLocalBomAiRecommendations(params: {
  ingredients: Ingredient[];
  recipes: Recipe[];
  products: Product[];
  batches: PurchaseBatch[];
  sales: Sale[];
  productionBatches: ProductionBatch[];
  stockMovements: StockMovement[];
  wastageRecords: WastageRecord[];
  physicalCounts: PhysicalStockCount[];
  costSnapshots: IngredientCostSnapshot[];
  branchId: string;
}): BomAiRecommendation[] {
  const {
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
  } = params;
  const scopedBranch = branchId === 'ALL' ? 'branch_valayapatty' : branchId;
  const now = new Date().toISOString();
  const recs: BomAiRecommendation[] = [];

  const variance = computeTheoreticalVsActualVariance({
    ingredients,
    recipes,
    sales,
    productionBatches,
    stockMovements,
    wastageRecords,
    physicalCounts,
    batches,
    branchId: scopedBranch,
  });

  const planning = computeInventoryPlanningMetrics({
    ingredients,
    batches,
    recipes,
    products,
    sales,
    branchId: scopedBranch,
  });

  // 1. Abnormal Ingredient Consumption
  const abnormal = variance.rows.find((r) => r.variancePercent > 10 && r.varianceCostPaise > 500);
  if (abnormal) {
    recs.push({
      id: `ai_bom_abn_${abnormal.ingredientId}`,
      category: 'ABNORMAL_CONSUMPTION',
      severity: 'WARNING',
      title: `Abnormal consumption variance on ${abnormal.name}`,
      summary: `Actual consumption exceeded theoretical BOM by ${abnormal.variancePercent}% (${abnormal.varianceQtyBase} ${abnormal.unit}).`,
      rationale: `Calibrate portion scoops/dispensers and audit unrecorded spillage for ${abnormal.name}.`,
      impactPaise: abnormal.varianceCostPaise,
      targetIngredientId: abnormal.ingredientId,
      proposedActionLabel: 'Approve Scoop Calibration & Variance Audit',
      status: 'PENDING_APPROVAL',
      createdAt: now,
    });
  }

  // 2 & 3. High Food Cost & Low-Margin Products
  for (const prod of products) {
    const rec = recipes.find((r) => r.productId === prod.id);
    if (!rec) continue;
    const netPrice = prod.taxInclusive
      ? Math.round((prod.pricePaise * 100) / (100 + prod.taxRatePercent))
      : prod.pricePaise;
    const cost = calculateMultiLevelRecipeCosting({
      recipe: rec,
      recipes,
      ingredients,
      batches,
      branchId: scopedBranch,
      netSellingPricePaise: netPrice,
    });
    if (!cost.isFullyCosted || !rec.approved) continue;
    if (cost.foodCostPercent >= 35) {
      recs.push({
        id: `ai_bom_hfc_${rec.id}`,
        category: 'HIGH_FOOD_COST',
        severity: 'CRITICAL',
        title: `High Food Cost (${cost.foodCostPercent}%) on ${prod.name}`,
        summary: `Cost per serving is ₹${(cost.totalProductionCostPerServingPaise / 100).toFixed(
          2
        )} against net price ₹${(netPrice / 100).toFixed(2)}.`,
        rationale: `Target food cost is ${cost.targetFoodCostPercent}%. Recommended price ₹${(
          cost.recommendedSellingPricePaise / 100
        ).toFixed(0)} or trim secondary garnish/prep waste.`,
        impactPaise: Math.max(500, cost.recommendedSellingPricePaise - netPrice) * 30,
        targetRecipeId: rec.id,
        proposedActionLabel: `Approve Repricing Suggestion to ₹${Math.ceil(
          cost.recommendedSellingPricePaise / 100
        )}`,
        status: 'PENDING_APPROVAL',
        createdAt: now,
      });
    } else if (cost.contributionMarginPaise < 3000) {
      recs.push({
        id: `ai_bom_lm_${rec.id}`,
        category: 'LOW_MARGIN',
        severity: 'INFO',
        title: `Low Contribution Margin on ${prod.name}`,
        summary: `Net margin is ₹${(cost.contributionMarginPaise / 100).toFixed(2)} per serving.`,
        rationale: 'Consider combo bundling with filter kaapi or optimising takeaway box cost.',
        impactPaise: 12000,
        targetRecipeId: rec.id,
        proposedActionLabel: 'Approve Recipe Target Margin Adjustment (30%)',
        status: 'PENDING_APPROVAL',
        createdAt: now,
      });
    }
  }

  // 4. Excess Wastage
  if (variance.totalWastageLossPaise > 0) {
    recs.push({
      id: `ai_bom_wst_summary`,
      category: 'EXCESS_WASTAGE',
      severity: 'WARNING',
      title: `Recorded Wastage Loss of ₹${(variance.totalWastageLossPaise / 100).toFixed(2)}`,
      summary: 'Spoilage, preparation trim, and production losses reduced gross margin.',
      rationale: 'Tighten cold-chain FEFO checks on dairy & herbs and reduce batch size by 15%.',
      impactPaise: variance.totalWastageLossPaise,
      proposedActionLabel: 'Approve Tighter FEFO Batch Size Alert',
      status: 'PENDING_APPROVAL',
      createdAt: now,
    });
  }

  // 5. Production Quantity Planning
  const topSemi = planning.semiFinishedPlans.find((s) => s.requiredBatchesWeekly > 0);
  if (topSemi) {
    recs.push({
      id: `ai_bom_prod_${topSemi.recipeId}`,
      category: 'PRODUCTION_PLAN',
      severity: 'INFO',
      title: `Schedule ${topSemi.requiredBatchesWeekly} batches of ${topSemi.name}`,
      summary: `Weekly demand ${topSemi.weeklyRequirementBase} vs stock ${topSemi.currentStockBase} (${topSemi.capacityUtilPercent}% capacity).`,
      rationale: 'Pre-producing semi-finished batches speeds up POS service and locks consistency.',
      impactPaise: 18500,
      targetRecipeId: topSemi.recipeId,
      proposedActionLabel: 'Approve Weekly Production Schedule',
      status: 'PENDING_APPROVAL',
      createdAt: now,
    });
  }

  // 6. Purchase Planning
  const urgentBuy = planning.ingredientPlans.find((p) => p.reorderAlert || p.shortageBase > 0);
  if (urgentBuy) {
    recs.push({
      id: `ai_bom_buy_${urgentBuy.ingredientId}`,
      category: 'PURCHASE_PLAN',
      severity: 'WARNING',
      title: `Purchase Replenishment: ${urgentBuy.name}`,
      summary: `Current stock ${urgentBuy.currentStockBase} ${urgentBuy.unit} (< ${urgentBuy.daysOfStockCover}d cover).`,
      rationale: `Recommended order: ${urgentBuy.recommendedPurchaseBase} ${urgentBuy.unit} to cover 7-day BOM + safety stock.`,
      impactPaise: 24000,
      targetIngredientId: urgentBuy.ingredientId,
      proposedActionLabel: 'Approve Draft Purchase Requisition',
      status: 'PENDING_APPROVAL',
      createdAt: now,
    });
  }

  // 7. Ingredient Price Increases
  const ingGrouped = new Map<string, IngredientCostSnapshot[]>();
  costSnapshots.forEach((c) => {
    const arr = ingGrouped.get(c.ingredientId) ?? [];
    arr.push(c);
    ingGrouped.set(c.ingredientId, arr);
  });
  for (const [ingId, list] of ingGrouped.entries()) {
    if (list.length >= 2) {
      const sorted = [...list].sort(
        (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()
      );
      const first = sorted[0];
      const latest = sorted[sorted.length - 1];
      if (latest.pricePerStorageUnitPaise > first.pricePerStorageUnitPaise * 1.08) {
        const ing = ingredients.find((i) => i.id === ingId);
        const hikePct = Math.round(
          ((latest.pricePerStorageUnitPaise - first.pricePerStorageUnitPaise) /
            Math.max(1, first.pricePerStorageUnitPaise)) *
            100
        );
        recs.push({
          id: `ai_bom_price_${ingId}`,
          category: 'PRICE_INCREASE',
          severity: 'WARNING',
          title: `Supplier Price Inflation (+${hikePct}%) on ${ing?.name || ingId}`,
          summary: `Historical cost rose from ${first.pricePerStorageUnitPaise}p to ${latest.pricePerStorageUnitPaise}p per unit.`,
          rationale: 'Renegotiate supplier contract or evaluate approved substitute grade.',
          impactPaise: 32000,
          targetIngredientId: ingId,
          proposedActionLabel: 'Approve Alternate Supplier Rate Comparison',
          status: 'PENDING_APPROVAL',
          createdAt: now,
        });
      }
    }
  }

  // 8. Recipe Optimization
  const highWasteRec = recipes.find((r) =>
    r.ingredients.some((l) => l.prepLossPercent + l.cookLossPercent >= 6)
  );
  if (highWasteRec) {
    recs.push({
      id: `ai_bom_opt_${highWasteRec.id}`,
      category: 'RECIPE_OPTIMIZATION',
      severity: 'INFO',
      title: `Trim Prep & Cook Loss on ${highWasteRec.name || highWasteRec.productId}`,
      summary: 'Standardize prep yield to save up to 2% raw material loss per batch.',
      rationale: 'Lowering prep loss from 5% to 3% boosts contribution margin immediately.',
      impactPaise: 14500,
      targetRecipeId: highWasteRec.id,
      proposedActionLabel: 'Approve -1% Prep Loss Optimization Target',
      status: 'PENDING_APPROVAL',
      createdAt: now,
    });
  }

  return recs.slice(0, 8);
}

// =====================================================================
// 8. ALL 13 ENTERPRISE BOM, COSTING & PRODUCTION REPORTS
// =====================================================================

export type BomReportKey =
  | 'product_bom'
  | 'primary_consumption'
  | 'secondary_consumption'
  | 'semi_finished_stock'
  | 'recipe_costing'
  | 'production_batches'
  | 'batch_profitability'
  | 'theoretical_vs_actual'
  | 'food_cost_pct'
  | 'product_profitability'
  | 'wastage_analysis'
  | 'stock_variance'
  | 'purchase_requirements';

export interface StructuredBomReport {
  key: BomReportKey;
  title: string;
  financialRestricted: boolean;
  headers: string[];
  rows: (string | number)[][];
}

export function buildAll13BomReports(params: {
  products: Product[];
  recipes: Recipe[];
  ingredients: Ingredient[];
  batches: PurchaseBatch[];
  sales: Sale[];
  productionBatches: ProductionBatch[];
  stockMovements: StockMovement[];
  wastageRecords: WastageRecord[];
  physicalCounts: PhysicalStockCount[];
  branchId: string;
  canViewFinancials: boolean;
}): StructuredBomReport[] {
  const {
    products,
    recipes,
    ingredients,
    batches,
    sales,
    productionBatches,
    stockMovements,
    wastageRecords,
    physicalCounts,
    branchId,
    canViewFinancials,
  } = params;
  const scopedBranch = branchId === 'ALL' ? 'branch_valayapatty' : branchId;

  const variance = computeTheoreticalVsActualVariance({
    ingredients,
    recipes,
    sales,
    productionBatches,
    stockMovements,
    wastageRecords,
    physicalCounts,
    batches,
    branchId: scopedBranch,
  });

  const planning = computeInventoryPlanningMetrics({
    ingredients,
    batches,
    recipes,
    products,
    sales,
    branchId: scopedBranch,
  });

  const costings = recipes
    .map((rec) => {
      const prod = products.find((p) => p.id === rec.productId);
      const netPrice = prod
        ? prod.taxInclusive
          ? Math.round((prod.pricePaise * 100) / (100 + prod.taxRatePercent))
          : prod.pricePaise
        : 0;
      const c = calculateMultiLevelRecipeCosting({
        recipe: rec,
        recipes,
        ingredients,
        batches,
        branchId: scopedBranch,
        netSellingPricePaise: netPrice,
      });
      return { rec, prod, netPrice, c };
    });

  const consumptionByRole = (targetRole: 'PRIMARY' | 'SECONDARY') => {
    const map = new Map<string, number>();
    for (const s of sales) {
      if (s.branchId !== scopedBranch || s.paymentStatus === 'REFUNDED') continue;
      for (const item of s.items) {
        const rec = recipes.find((r) => r.productId === item.productId);
        if (!rec) continue;
        for (const line of rec.ingredients) {
          const ing = ingredients.find((i) => i.id === line.ingredientId);
          const role = line.roleInRecipe || ing?.defaultClassification || 'PRIMARY';
          if (role === targetRole) {
            const { grossQtyBase } = effectiveQtyInStorageUnits(line, ing);
            const qty = (grossQtyBase / Math.max(1, rec.yieldPortions)) * item.qty;
            map.set(line.ingredientId, (map.get(line.ingredientId) ?? 0) + qty);
          }
        }
      }
    }
    return ingredients
      .filter((i) => map.has(i.id))
      .map((i) => {
        const qty = Number((map.get(i.id) ?? 0).toFixed(1));
        const unitCost = getIngredientUnitCostFIFO(batches, scopedBranch, i.id);
        return [
          i.code || i.id,
          i.name,
          `${qty} ${normalizeUnit(i.storageUnit || i.unit)}`,
          canViewFinancials ? `₹${((qty * unitCost) / 100).toFixed(2)}` : 'Restricted',
        ];
      });
  };

  return [
    {
      key: 'product_bom',
      title: '1. Product-Wise Multi-Level BOM Report',
      financialRestricted: false,
      headers: ['Product / Semi-Finished', 'Version', 'Ingredients & Sub-BOMs', 'Yield Portions'],
      rows: recipes.map((r) => [
        r.name || products.find((p) => p.id === r.productId)?.name || r.productId,
        `v${r.version}`,
        r.ingredients
          .map((l) => {
            const ing = ingredients.find((i) => i.id === l.ingredientId);
            return `${ing?.name || l.ingredientId} (${l.qtyPerBatch} ${
              l.unit || ing?.unit || ''
            } · ${l.roleInRecipe || ing?.defaultClassification || 'PRIMARY'})`;
          })
          .join('; '),
        r.yieldPortions,
      ]),
    },
    {
      key: 'primary_consumption',
      title: '2. Primary Ingredient Consumption Report',
      financialRestricted: false,
      headers: ['Code', 'Primary Ingredient', 'Consumed Qty', 'Cost Value'],
      rows: consumptionByRole('PRIMARY'),
    },
    {
      key: 'secondary_consumption',
      title: '3. Secondary Ingredient Consumption Report',
      financialRestricted: false,
      headers: ['Code', 'Secondary Ingredient', 'Consumed Qty', 'Cost Value'],
      rows: consumptionByRole('SECONDARY'),
    },
    {
      key: 'semi_finished_stock',
      title: '4. Semi-Finished Stock & Expiry Report',
      financialRestricted: false,
      headers: ['Batch Code', 'Semi-Finished Item', 'Remaining Qty', 'Unit Cost', 'Expiry Date'],
      rows: batches
        .filter((b) => {
          const ing = ingredients.find((i) => i.id === b.ingredientId);
          return (
            b.branchId === scopedBranch &&
            (ing?.defaultClassification === 'SEMI_FINISHED' || b.sourceType === 'PRODUCTION')
          );
        })
        .map((b) => {
          const ing = ingredients.find((i) => i.id === b.ingredientId);
          return [
            b.batchCode,
            ing?.name || b.ingredientId,
            `${b.remainingQty} ${normalizeUnit(ing?.storageUnit || ing?.unit)}`,
            canViewFinancials ? `₹${(b.unitCostPaise / 100).toFixed(2)}` : 'Restricted',
            b.expiryDate || '—',
          ];
        }),
    },
    {
      key: 'recipe_costing',
      title: '5. Multi-Level Recipe Costing Report',
      financialRestricted: true,
      headers: ['Recipe', 'Primary', 'Secondary', 'Semi-Fin', 'Packaging', 'Labour+Utility', 'Total / Serving'],
      rows: costings.map(({ rec, c }) => !c.isFullyCosted
        ? [rec.name || rec.productId, 'Incomplete', '—', '—', '—', '—', '—'] : [
        rec.name || rec.productId,
        `₹${(c.primaryCostPerServingPaise / 100).toFixed(2)}`,
        `₹${(c.secondaryCostPerServingPaise / 100).toFixed(2)}`,
        `₹${(c.semiFinishedCostPerServingPaise / 100).toFixed(2)}`,
        `₹${(c.packagingCostPerServingPaise / 100).toFixed(2)}`,
        `₹${((c.labourAllocationPerServingPaise + c.electricityFuelAllocationPerServingPaise) / 100).toFixed(2)}`,
        `₹${(c.totalProductionCostPerServingPaise / 100).toFixed(2)}`,
      ]),
    },
    {
      key: 'production_batches',
      title: '6. Semi-Finished Production Batches Report',
      financialRestricted: false,
      headers: ['Batch No', 'Semi-Finished Item', 'Planned', 'Actual Yield', 'Wastage', 'Expiry', 'Status'],
      rows: productionBatches
        .filter((p) => p.branchId === scopedBranch)
        .map((p) => [
          p.batchNumber,
          ingredients.find((i) => i.id === p.semiFinishedIngredientId)?.name || p.semiFinishedIngredientId,
          `${p.plannedQtyBase} ${p.unit}`,
          `${p.actualYieldQtyBase} ${p.unit}`,
          `${p.wastageQtyBase} ${p.unit}`,
          p.expiryDate,
          p.status,
        ]),
    },
    {
      key: 'batch_profitability',
      title: '7. Production Batch Cost & Yield Profitability Report',
      financialRestricted: true,
      headers: ['Batch No', 'Raw Cost', 'Overheads', 'Total Batch Cost', 'Wastage Loss', 'Unit Cost / Base'],
      rows: productionBatches
        .filter((p) => p.branchId === scopedBranch)
        .map((p) => [
          p.batchNumber,
          `₹${(p.rawMaterialCostPaise / 100).toFixed(2)}`,
          `₹${(p.overheadCostPaise / 100).toFixed(2)}`,
          `₹${(p.actualTotalCostPaise / 100).toFixed(2)}`,
          `₹${(p.wastageCostPaise / 100).toFixed(2)}`,
          `₹${(p.unitCostPaise / 100).toFixed(3)}`,
        ]),
    },
    {
      key: 'theoretical_vs_actual',
      title: '8. Theoretical vs Actual Consumption Report',
      financialRestricted: false,
      headers: ['Ingredient', 'Theoretical Qty', 'Actual + Waste', 'Variance Qty', 'Variance %'],
      rows: variance.rows.map((r) => [
        r.name,
        `${r.theoreticalQtyBase} ${r.unit}`,
        `${r.actualQtyBase} ${r.unit}`,
        `${r.varianceQtyBase} ${r.unit}`,
        `${r.variancePercent}%`,
      ]),
    },
    {
      key: 'food_cost_pct',
      title: '9. Food Cost Percentage & Target Margin Report',
      financialRestricted: true,
      headers: ['Product', 'Net Selling Price', 'Cost / Serving', 'Food Cost %', 'Target %', 'Recommended Price'],
      rows: costings
        .filter((x) => x.rec.targetType !== 'SEMI_FINISHED' && x.prod)
        .map(({ prod, netPrice, c }) => !c.isFullyCosted
          ? [prod!.name, netPrice / 100, 'Incomplete', '—', '—', '—'] : [
          prod!.name,
          `₹${(netPrice / 100).toFixed(2)}`,
          `₹${(c.totalProductionCostPerServingPaise / 100).toFixed(2)}`,
          `${c.foodCostPercent}%`,
          `${c.targetFoodCostPercent}%`,
          `₹${(c.recommendedSellingPricePaise / 100).toFixed(2)}`,
        ]),
    },
    {
      key: 'product_profitability',
      title: '10. Product Profitability (Historical Snapshot Valuation)',
      financialRestricted: true,
      headers: ['Product', 'Units Sold', 'Revenue (Excl GST)', 'Historical COGS', 'Gross Profit', 'Gross Margin %'],
      rows: products.map((p) => {
        const soldItems = sales
          .filter((s) => s.branchId === scopedBranch && s.paymentStatus !== 'REFUNDED')
          .flatMap((s) => s.items)
          .filter((i) => i.productId === p.id);
        const qty = soldItems.reduce((s, i) => s + i.qty, 0);
        const rev = soldItems.reduce((s, i) => s + (i.lineTotalPaise - i.taxPaise), 0);
        const cogs = soldItems.reduce((s, i) => s + i.fifoCostPaise, 0);
        const gp = rev - cogs;
        const gm = rev > 0 ? ((gp / rev) * 100).toFixed(1) : '0.0';
        return [
          p.name,
          qty,
          `₹${(rev / 100).toFixed(2)}`,
          `₹${(cogs / 100).toFixed(2)}`,
          `₹${(gp / 100).toFixed(2)}`,
          `${gm}%`,
        ];
      }),
    },
    {
      key: 'wastage_analysis',
      title: '11. Wastage Analysis Across 8 Categories',
      financialRestricted: true,
      headers: ['Wastage Category', 'Incidents', 'Qty Lost (Base)', 'Financial Loss'],
      rows: (Object.keys(variance.wastageByCategory) as WastageCategory[]).map((cat) => [
        cat.replace(/_/g, ' '),
        variance.wastageByCategory[cat].count,
        variance.wastageByCategory[cat].qtyBase,
        `₹${(variance.wastageByCategory[cat].lossPaise / 100).toFixed(2)}`,
      ]),
    },
    {
      key: 'stock_variance',
      title: '12. Stock Variance & Financial Loss Report',
      financialRestricted: true,
      headers: ['Ingredient', 'Theoretical', 'Actual + Audit', 'Variance Qty', 'Variance Loss'],
      rows: variance.rows.map((r) => [
        r.name,
        `${r.theoreticalQtyBase} ${r.unit}`,
        `${r.actualQtyBase} ${r.unit}`,
        `${r.varianceQtyBase} ${r.unit}`,
        `₹${(r.varianceCostPaise / 100).toFixed(2)}`,
      ]),
    },
    {
      key: 'purchase_requirements',
      title: '13. BOM Purchase Requirements & Alerts Report',
      financialRestricted: false,
      headers: ['Ingredient', 'Stock', 'Weekly BOM Req', 'Shortage', 'Rec. PO Qty', 'Alerts'],
      rows: planning.ingredientPlans.map((p) => {
        const flags = [
          p.reorderAlert ? 'REORDER' : '',
          p.expiryAlert ? 'EXPIRY' : '',
          p.excessStockAlert ? 'EXCESS' : '',
        ]
          .filter(Boolean)
          .join(' · ');
        return [
          p.name,
          `${p.currentStockBase} ${p.unit}`,
          `${p.weeklyRequirementBase} ${p.unit}`,
          `${p.shortageBase} ${p.unit}`,
          `${p.recommendedPurchaseBase} ${p.unit}`,
          flags || 'OK',
        ];
      }),
    },
  ];
}

// =====================================================================
// 9. NESTED MULTI-LEVEL BOM TREE & PRE-PRODUCTION BATCH DEDUCTION PREVIEW
// =====================================================================

export interface BomTreeNode {
  key: string;
  level: number;
  ingredientId: string;
  ingredientName: string;
  role: string;
  lineUnit: string;
  lineQtyScaled: number;
  storageUnit: string;
  grossStorageQty: number;
  stockedQtyBase: number;
  isSemiFinished: boolean;
  semiFinishedRecipeId?: string;
  semiFinishedRecipeName?: string;
  deductionMode: 'SEMI_STOCK_DIRECT' | 'NESTED_RAW_EXPLOSION' | 'DIRECT_RAW_FIFO';
  children: BomTreeNode[];
}

export function buildBomTreeNodes(params: {
  recipe: Recipe;
  recipes: Recipe[];
  ingredients: Ingredient[];
  batches: PurchaseBatch[];
  branchId: string;
  scaleMultiplier?: number;
  orderType?: OrderType;
  sizeVariant?: ProductSizeVariant;
  includeOptional?: boolean;
}): BomTreeNode[] {
  const {
    recipe,
    recipes,
    ingredients,
    batches,
    branchId,
    scaleMultiplier = 1,
    orderType = 'DINE_IN',
    sizeVariant = 'REGULAR',
    includeOptional = false,
  } = params;

  const sizeMult = recipe.sizeVariantMultipliers?.[sizeVariant] ?? 1;

  function expandRecipe(
    targetRecipe: Recipe,
    mult: number,
    level: number,
    visited: Set<string>
  ): BomTreeNode[] {
    if (visited.has(targetRecipe.id)) return [];
    const nextVisited = new Set(visited);
    nextVisited.add(targetRecipe.id);

    const pkgLines =
      level === 0 ? targetRecipe.orderTypePackaging?.[orderType] ?? [] : [];
    const lines = [
      ...targetRecipe.ingredients.filter((l) => {
        if (l.isOptional && !includeOptional) return false;
        if (l.sizeVariant && l.sizeVariant !== sizeVariant) return false;
        if (l.orderTypes && !l.orderTypes.includes(orderType)) return false;
        return true;
      }),
      ...pkgLines,
    ];

    return lines.map((line, idx) => {
      const ing = ingredients.find((i) => i.id === line.ingredientId);
      const { grossQtyBase } = effectiveQtyInStorageUnits(line, ing);
      const isPkg = line.lineType === 'PACKAGING' || line.roleInRecipe === 'PACKAGING';
      const effectiveMult = mult * (level === 0 && !isPkg ? sizeMult : 1);
      const grossStorageQty = Number((grossQtyBase * effectiveMult).toFixed(2));
      const lineQtyScaled = Number((line.qtyPerBatch * effectiveMult).toFixed(2));
      const storageUnit = normalizeUnit(ing?.storageUnit || ing?.unit);
      const lineUnit = normalizeUnit(line.unit || ing?.consumptionUnit || storageUnit);

      const stockedQtyBase = batches
        .filter(
          (b) =>
            b.branchId === branchId &&
            b.ingredientId === line.ingredientId &&
            b.remainingQty > 0
        )
        .reduce((s, b) => s + b.remainingQty, 0);

      const subRecipe = resolveSemiFinishedRecipe(line, recipes, ingredients);
      let children: BomTreeNode[] = [];
      let deductionMode: BomTreeNode['deductionMode'] = 'DIRECT_RAW_FIFO';

      if (subRecipe) {
        const subBatchYield = Math.max(
          1,
          subRecipe.expectedYieldQty || subRecipe.batchSizeQty || subRecipe.yieldPortions
        );
        const subMult = grossStorageQty / subBatchYield;
        children = expandRecipe(subRecipe, subMult, level + 1, nextVisited);
        deductionMode =
          stockedQtyBase >= grossStorageQty
            ? 'SEMI_STOCK_DIRECT'
            : 'NESTED_RAW_EXPLOSION';
      }

      return {
        key: `${targetRecipe.id}_${level}_${idx}_${line.ingredientId}`,
        level,
        ingredientId: line.ingredientId,
        ingredientName: ing?.name || line.ingredientId,
        role: line.roleInRecipe || ing?.defaultClassification || 'PRIMARY',
        lineUnit,
        lineQtyScaled,
        storageUnit,
        grossStorageQty,
        stockedQtyBase: Number(stockedQtyBase.toFixed(2)),
        isSemiFinished: Boolean(subRecipe),
        semiFinishedRecipeId: subRecipe?.id,
        semiFinishedRecipeName: subRecipe?.name,
        deductionMode,
        children,
      };
    });
  }

  return expandRecipe(recipe, scaleMultiplier, 0, new Set<string>());
}

export interface ProductionDeductionPreviewRow {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  requiredQtyBase: number;
  availableQtyBase: number;
  shortfallQtyBase: number;
  estimatedCostPaise: number;
  batchAllocations: {
    batchId: string;
    batchCode: string;
    expiryDate?: string;
    qtyUsed: number;
  }[];
}

export function previewProductionBatchDeductions(params: {
  recipe: Recipe;
  plannedQtyBase: number;
  recipes: Recipe[];
  ingredients: Ingredient[];
  batches: PurchaseBatch[];
  branchId: string;
}): ProductionDeductionPreviewRow[] {
  const { recipe, plannedQtyBase, recipes, ingredients, batches, branchId } = params;
  if (plannedQtyBase <= 0) return [];

  const isSemi = recipe.targetType === 'SEMI_FINISHED';
  const basePortions = Math.max(1, recipe.yieldPortions || 1);
  const baseExpected = Math.max(
    1,
    recipe.expectedYieldQty || recipe.batchSizeQty || basePortions
  );
  const portionCount = isSemi
    ? plannedQtyBase * (basePortions / baseExpected)
    : plannedQtyBase;

  const sim = explodeAndConsumeBomForOrder({
    recipe,
    portionCount,
    orderType: 'DINE_IN',
    sizeVariant: 'REGULAR',
    recipes,
    ingredients,
    batches,
    branchId,
    referenceId: 'PREVIEW',
    idempotencyPrefix: 'PREVIEW',
    actorUid: 'preview',
  });

  const byIng = new Map<string, ProductionDeductionPreviewRow>();

  for (const alloc of sim.allocations) {
    const ing = ingredients.find((i) => i.id === alloc.ingredientId);
    const batch = batches.find((b) => b.id === alloc.batchId);
    const unit = normalizeUnit(ing?.storageUnit || ing?.unit);
    const existing = byIng.get(alloc.ingredientId) || {
      ingredientId: alloc.ingredientId,
      ingredientName: ing?.name || alloc.ingredientId,
      unit,
      requiredQtyBase: 0,
      availableQtyBase: batches
        .filter(
          (b) =>
            b.branchId === branchId &&
            b.ingredientId === alloc.ingredientId &&
            b.remainingQty > 0
        )
        .reduce((s, b) => s + b.remainingQty, 0),
      shortfallQtyBase: 0,
      estimatedCostPaise: 0,
      batchAllocations: [],
    };
    existing.requiredQtyBase = Number((existing.requiredQtyBase + alloc.qtyUsed).toFixed(2));
    existing.estimatedCostPaise += alloc.totalCostPaise;
    existing.batchAllocations.push({
      batchId: alloc.batchId,
      batchCode: batch?.batchCode || alloc.batchId,
      expiryDate: batch?.expiryDate,
      qtyUsed: Number(alloc.qtyUsed.toFixed(2)),
    });
    byIng.set(alloc.ingredientId, existing);
  }

  for (const sf of sim.shortfalls) {
    const ing = ingredients.find((i) => i.id === sf.ingredientId);
    const unit = normalizeUnit(ing?.storageUnit || ing?.unit);
    const existing = byIng.get(sf.ingredientId) || {
      ingredientId: sf.ingredientId,
      ingredientName: ing?.name || sf.ingredientId,
      unit,
      requiredQtyBase: 0,
      availableQtyBase: 0,
      shortfallQtyBase: 0,
      estimatedCostPaise: 0,
      batchAllocations: [],
    };
    existing.requiredQtyBase = Number((existing.requiredQtyBase + sf.qtyBase).toFixed(2));
    existing.shortfallQtyBase = Number((existing.shortfallQtyBase + sf.qtyBase).toFixed(2));
    byIng.set(sf.ingredientId, existing);
  }

  return Array.from(byIng.values());
}

