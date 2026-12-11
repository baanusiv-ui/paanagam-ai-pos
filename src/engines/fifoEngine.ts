import {
  FIFOAllocation,
  Ingredient,
  IngredientCostStatus,
  PurchaseBatch,
  PurchaseBatchStatus,
  Recipe,
} from '../types/domain';

export function getReferenceDateDay(referenceDateIso?: string): string {
  if (referenceDateIso && referenceDateIso.trim().length >= 10) {
    return referenceDateIso.trim().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

export function isBatchExpired(
  batch: { expiryDate?: string; status?: PurchaseBatchStatus },
  referenceDateIso?: string
): boolean {
  if (batch.status === 'EXPIRED') return true;
  if (!batch.expiryDate || !batch.expiryDate.trim()) return false;
  const expiryDay = batch.expiryDate.trim().slice(0, 10);
  const parsedExpiry = new Date(expiryDay + 'T00:00:00.000Z');
  // A malformed expiry must not make perishable stock eligible.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDay) ||
      !Number.isFinite(parsedExpiry.getTime()) ||
      parsedExpiry.toISOString().slice(0, 10) !== expiryDay) return true;
  const refDay = getReferenceDateDay(referenceDateIso);
  return expiryDay < refDay;
}

export function isBatchEligibleForConsumption(
  batch: {
    branchId: string;
    remainingQty?: number;
    qtyAvailable?: number;
    expiryDate?: string;
    status?: PurchaseBatchStatus;
  },
  branchId: string,
  referenceDateIso?: string
): boolean {
  if (batch.branchId !== branchId) return false;
  const qty = batch.remainingQty ?? batch.qtyAvailable ?? 0;
  if (!Number.isFinite(qty) || qty <= 0) return false;
  const status = batch.status || 'ACTIVE';
  if (status !== 'ACTIVE') return false;
  if (isBatchExpired(batch, referenceDateIso)) return false;
  return true;
}

export function getBatchRemainingValuePaise(batch: PurchaseBatch): number {
  if (batch.remainingQty <= 0) return 0;
  if (
    typeof batch.remainingInvoiceValuePaise === 'number' &&
    batch.remainingInvoiceValuePaise >= 0
  ) {
    return batch.remainingInvoiceValuePaise;
  }
  return batch.remainingQty * batch.unitCostPaise;
}

export function sortBatchesForConsumption(
  batches: PurchaseBatch[],
  useFefo: boolean
): PurchaseBatch[] {
  return [...batches].sort((a, b) => {
    if (useFefo) {
      const aHasExp = Boolean(a.expiryDate && a.expiryDate.trim());
      const bHasExp = Boolean(b.expiryDate && b.expiryDate.trim());
      if (aHasExp && !bHasExp) return -1;
      if (!aHasExp && bHasExp) return 1;
      if (aHasExp && bHasExp) {
        const expDiff =
          new Date(a.expiryDate!).getTime() - new Date(b.expiryDate!).getTime();
        if (expDiff !== 0) return expDiff;
      }
    }
    const recDiff = new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime();
    if (recDiff !== 0) return recDiff;
    return a.id.localeCompare(b.id);
  });
}

export function consumeIngredientFIFO(
  batches: PurchaseBatch[],
  branchId: string,
  ingredientId: string,
  qtyNeeded: number,
  referenceId: string,
  useFefo = false,
  referenceDateIso?: string
): {
  updatedBatches: PurchaseBatch[];
  allocations: FIFOAllocation[];
  totalCostPaise: number;
  shortfallQty: number;
} {
  if (!Number.isFinite(qtyNeeded) || qtyNeeded < 0) throw Error('Invalid FIFO consumption quantity.');
  const eligible = batches.filter(
    (b) => b.ingredientId === ingredientId && isBatchEligibleForConsumption(b, branchId, referenceDateIso)
  );
  const batchIds = new Set<string>();
  const duplicateIds = new Set<string>();
  for (const b of batches) {
    if (batchIds.has(b.id)) duplicateIds.add(b.id);
    batchIds.add(b.id);
  }
  if (eligible.some(b => duplicateIds.has(b.id))) throw Error('Duplicate FIFO batch identity.');
  const candidates = sortBatchesForConsumption(eligible, useFefo);

  let remainingToTake = qtyNeeded;
  const allocations: FIFOAllocation[] = [];
  const consumedMap = new Map<string, { qtyUsed: number; costPaise: number }>();
  let totalCostPaise = 0;

  for (const batch of candidates) {
    if (remainingToTake <= 0) break;
    const take = Number(Math.min(batch.remainingQty, remainingToTake).toFixed(6));
    if (take <= 0) continue;
    const isFullDepletion = Math.abs(batch.remainingQty - take) < 1e-6;

    let costPaise: number;
    if (
      isFullDepletion &&
      typeof batch.remainingInvoiceValuePaise === 'number' &&
      batch.remainingInvoiceValuePaise >= 0
    ) {
      costPaise = batch.remainingInvoiceValuePaise;
    } else {
      costPaise = Math.round(take * batch.unitCostPaise);
    }

    if (!Number.isSafeInteger(costPaise) || costPaise < 0 ||
        !Number.isSafeInteger(totalCostPaise + costPaise) ||
        (batch.remainingInvoiceValuePaise !== undefined &&
          (!Number.isSafeInteger(batch.remainingInvoiceValuePaise) ||
            batch.remainingInvoiceValuePaise < costPaise))) {
      throw Error('Unreconciled FIFO batch cost or remaining invoice value.');
    }
    consumedMap.set(batch.id, { qtyUsed: take, costPaise });
    totalCostPaise += costPaise;
    remainingToTake = Math.max(0, Number((remainingToTake - take).toFixed(6)));
    allocations.push({
      id: `fifo_${batch.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      batchId: batch.id,
      ingredientId,
      qtyUsed: take,
      unitCostPaise: batch.unitCostPaise,
      totalCostPaise: costPaise,
      referenceId,
      createdAt: new Date().toISOString(),
    });
  }

  const updatedBatches = batches.map((b) => {
    const usage = consumedMap.get(b.id);
    if (!usage) return b;
    const nextQty = Math.max(0, Number((b.remainingQty - usage.qtyUsed).toFixed(6)));
    const nextInvoiceValue =
      typeof b.remainingInvoiceValuePaise === 'number'
        ? nextQty <= 0
          ? 0
          : Math.max(0, b.remainingInvoiceValuePaise - usage.costPaise)
        : undefined;
    return {
      ...b,
      remainingQty: nextQty,
      ...(nextInvoiceValue !== undefined ? { remainingInvoiceValuePaise: nextInvoiceValue } : {}),
    };
  });

  return {
    updatedBatches,
    allocations,
    totalCostPaise,
    shortfallQty: Math.max(0, remainingToTake),
  };
}

export interface IngredientCostInfo {
  unitCostPaise: number | null;
  costed: boolean;
  costStatus: IngredientCostStatus;
  source: 'ACTIVE_BATCH' | 'HISTORICAL_BATCH' | 'MASTER_COST' | 'UNCOSTED';
  hasOnlyExpiredOrBlockedStock: boolean;
}

export function getIngredientCostStatus(
  ingredient: Ingredient,
  batches: PurchaseBatch[] = [],
  branchId?: string,
  referenceDateIso?: string
): { costed: boolean; status: IngredientCostStatus } {
  const hasBatch = batches.some(
    (b) =>
      b.ingredientId === ingredient.id &&
      (!branchId || b.branchId === branchId) &&
      b.unitCostPaise > 0 &&
      b.status !== 'REJECTED' &&
      (!referenceDateIso || isBatchEligibleForConsumption(b, b.branchId, referenceDateIso) || b.remainingQty === 0)
  );
  if (hasBatch) return { costed: true, status: 'VERIFIED_GRN' };
  if (ingredient.costStatus === 'ESTIMATED_FROM_SOP' || ingredient.costStatus === 'ESTIMATED_SOP') {
    const hasRate = Boolean(
      (ingredient.pricePerStorageUnitPaise && ingredient.pricePerStorageUnitPaise > 0) ||
        (ingredient.purchasePricePaise && ingredient.purchasePricePaise > 0) ||
        (ingredient.estimatedSopCostPaise && ingredient.estimatedSopCostPaise > 0)
    );
    return hasRate
      ? { costed: true, status: 'ESTIMATED_FROM_SOP' }
      : { costed: false, status: 'UNCOSTED' };
  }
  if (
    (ingredient.pricePerStorageUnitPaise && ingredient.pricePerStorageUnitPaise > 0) ||
    (ingredient.purchasePricePaise && ingredient.purchasePricePaise > 0)
  ) {
    return {
      costed: true,
      status: ingredient.costStatus === 'UNCOSTED' ? 'UNCOSTED' : ingredient.costStatus || 'VERIFIED_GRN',
    };
  }
  return { costed: false, status: 'UNCOSTED' };
}

export function getIngredientUnitCostInfoFIFO(
  batches: PurchaseBatch[],
  branchId: string,
  ingredientId: string,
  referenceDateIso?: string,
  ingredient?: Ingredient,
  useFefo = false
): IngredientCostInfo {
  const active = sortBatchesForConsumption(
    batches.filter(
      (b) => b.ingredientId === ingredientId && isBatchEligibleForConsumption(b, branchId, referenceDateIso)
    ),
    useFefo
  );

  if (active.length > 0 && active[0].unitCostPaise > 0) {
    return {
      unitCostPaise: active[0].unitCostPaise,
      costed: true,
      costStatus: 'VERIFIED_GRN',
      source: 'ACTIVE_BATCH',
      hasOnlyExpiredOrBlockedStock: false,
    };
  }

  const hasBlockedOrExpired = batches.some(
    (b) =>
      b.branchId === branchId &&
      b.ingredientId === ingredientId &&
      b.remainingQty > 0 &&
      !isBatchEligibleForConsumption(b, branchId, referenceDateIso)
  );

  const historical = batches
    .filter((b) => b.ingredientId === ingredientId && b.unitCostPaise > 0 && b.status !== 'REJECTED')
    .sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());

  if (historical.length > 0) {
    return {
      unitCostPaise: historical[0].unitCostPaise,
      costed: true,
      costStatus: 'VERIFIED_GRN',
      source: 'HISTORICAL_BATCH',
      hasOnlyExpiredOrBlockedStock: hasBlockedOrExpired,
    };
  }

  const masterCostStatus: IngredientCostStatus =
    ingredient?.costStatus === 'ESTIMATED_FROM_SOP' || ingredient?.costStatus === 'ESTIMATED_SOP'
      ? 'ESTIMATED_FROM_SOP'
      : 'VERIFIED_GRN';

  if (ingredient?.pricePerStorageUnitPaise && ingredient.pricePerStorageUnitPaise > 0) {
    return {
      unitCostPaise: ingredient.pricePerStorageUnitPaise,
      costed: true,
      costStatus: masterCostStatus,
      source: 'MASTER_COST',
      hasOnlyExpiredOrBlockedStock: hasBlockedOrExpired,
    };
  }

  if (
    ingredient?.purchasePricePaise &&
    ingredient.purchasePricePaise > 0 &&
    ingredient.costStatus !== 'UNCOSTED'
  ) {
    const factor = Math.max(0.0001, ingredient.purchaseToStorageFactor || 1);
    return {
      unitCostPaise: ingredient.purchasePricePaise / factor,
      costed: true,
      costStatus: masterCostStatus,
      source: 'MASTER_COST',
      hasOnlyExpiredOrBlockedStock: hasBlockedOrExpired,
    };
  }

  return {
    unitCostPaise: null,
    costed: false,
    costStatus: 'UNCOSTED',
    source: 'UNCOSTED',
    hasOnlyExpiredOrBlockedStock: hasBlockedOrExpired,
  };
}

export function getIngredientUnitCostFIFO(
  batches: PurchaseBatch[],
  branchId: string,
  ingredientId: string,
  referenceDateIso?: string,
  ingredient?: Ingredient,
  useFefo = false
): number {
  const info = getIngredientUnitCostInfoFIFO(
    batches,
    branchId,
    ingredientId,
    referenceDateIso,
    ingredient,
    useFefo
  );
  return info.unitCostPaise ?? 0;
}

export function calculateRecipeCostBreakdown(
  recipe: Recipe,
  batches: PurchaseBatch[],
  branchId: string,
  netSellingPricePaise: number,
  referenceDateIso?: string
): {
  ingredientCostPerPortionPaise: number;
  packagingCostPaise: number;
  directCostPerPortionPaise: number;
  energyAllocationPaise: number;
  foodCostPercent: number;
  contributionMarginPaise: number;
  breakEvenSellingPricePaise: number;
  isFullyCosted: boolean;
  uncostedIngredientIds: string[];
} {
  let batchIngredientCostFloat = 0;
  const uncostedIngredientIds: string[] = [];

  for (const line of recipe.ingredients) {
    const yieldFactor =
      (1 - line.prepLossPercent / 100) * (1 - line.cookLossPercent / 100);
    const effectiveQty = yieldFactor > 0 ? line.qtyPerBatch / yieldFactor : line.qtyPerBatch;
    const info = getIngredientUnitCostInfoFIFO(batches, branchId, line.ingredientId, referenceDateIso);
    if (!info.costed || info.unitCostPaise === null) {
      uncostedIngredientIds.push(line.ingredientId);
    } else {
      batchIngredientCostFloat += effectiveQty * info.unitCostPaise;
    }
  }

  const portions = Math.max(1, recipe.yieldPortions);
  const ingredientCostPerPortionPaise = Math.round(batchIngredientCostFloat / portions);
  const directCostPerPortionPaise =
    ingredientCostPerPortionPaise + recipe.packagingCostPaise;
  const foodCostPercent =
    netSellingPricePaise > 0
      ? Number(((ingredientCostPerPortionPaise / netSellingPricePaise) * 100).toFixed(1))
      : 0;
  const contributionMarginPaise = netSellingPricePaise - directCostPerPortionPaise;
  const breakEvenSellingPricePaise =
    directCostPerPortionPaise + recipe.energyAllocationPaise;

  return {
    ingredientCostPerPortionPaise,
    packagingCostPaise: recipe.packagingCostPaise,
    directCostPerPortionPaise,
    energyAllocationPaise: recipe.energyAllocationPaise,
    foodCostPercent,
    contributionMarginPaise,
    breakEvenSellingPricePaise,
    isFullyCosted: uncostedIngredientIds.length === 0,
    uncostedIngredientIds,
  };
}
