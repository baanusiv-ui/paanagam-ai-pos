import { FIFOAllocation, PurchaseBatch, Recipe } from '../types/domain';

export function consumeIngredientFIFO(
  batches: PurchaseBatch[],
  branchId: string,
  ingredientId: string,
  qtyNeeded: number,
  referenceId: string,
  useFefo = false
): {
  updatedBatches: PurchaseBatch[];
  allocations: FIFOAllocation[];
  totalCostPaise: number;
  shortfallQty: number;
} {
  const candidates = batches
    .filter((b) => b.branchId === branchId && b.ingredientId === ingredientId && b.remainingQty > 0)
    .sort((a, b) => {
      if (useFefo && a.expiryDate && b.expiryDate) {
        return new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime();
      }
      return new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime();
    });

  let remainingToTake = qtyNeeded;
  const allocations: FIFOAllocation[] = [];
  const consumedMap = new Map<string, number>();
  let totalCostPaise = 0;

  for (const batch of candidates) {
    if (remainingToTake <= 0) break;
    const take = Math.min(batch.remainingQty, remainingToTake);
    const costPaise = Math.round(take * batch.unitCostPaise);
    consumedMap.set(batch.id, take);
    totalCostPaise += costPaise;
    remainingToTake -= take;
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
    const used = consumedMap.get(b.id);
    if (!used) return b;
    return { ...b, remainingQty: Math.max(0, b.remainingQty - used) };
  });

  return {
    updatedBatches,
    allocations,
    totalCostPaise,
    shortfallQty: Math.max(0, remainingToTake),
  };
}

export function getIngredientUnitCostFIFO(
  batches: PurchaseBatch[],
  branchId: string,
  ingredientId: string
): number {
  const active = batches
    .filter((b) => b.branchId === branchId && b.ingredientId === ingredientId && b.remainingQty > 0)
    .sort((a, b) => new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime());

  if (active.length > 0) {
    return active[0].unitCostPaise;
  }
  const historical = batches
    .filter((b) => b.ingredientId === ingredientId)
    .sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
  return historical[0]?.unitCostPaise ?? 0;
}

export function calculateRecipeCostBreakdown(
  recipe: Recipe,
  batches: PurchaseBatch[],
  branchId: string,
  netSellingPricePaise: number
): {
  ingredientCostPerPortionPaise: number;
  packagingCostPaise: number;
  directCostPerPortionPaise: number;
  energyAllocationPaise: number;
  foodCostPercent: number;
  contributionMarginPaise: number;
  breakEvenSellingPricePaise: number;
} {
  let batchIngredientCost = 0;
  for (const line of recipe.ingredients) {
    const yieldFactor =
      (1 - line.prepLossPercent / 100) * (1 - line.cookLossPercent / 100);
    const effectiveQty = yieldFactor > 0 ? line.qtyPerBatch / yieldFactor : line.qtyPerBatch;
    const unitCost = getIngredientUnitCostFIFO(batches, branchId, line.ingredientId);
    batchIngredientCost += Math.round(effectiveQty * unitCost);
  }

  const portions = Math.max(1, recipe.yieldPortions);
  const ingredientCostPerPortionPaise = Math.round(batchIngredientCost / portions);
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
  };
}
