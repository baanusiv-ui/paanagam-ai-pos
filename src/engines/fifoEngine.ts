import {
  FIFOAllocation,
  Ingredient,
  IngredientCostStatus,
  PurchaseBatch,
  PurchaseBatchStatus,
  Recipe,
} from '../types/domain';

// Date-only input is an IST business day; zoned timestamps are converted to IST.
function validDay(day:string):boolean {
  const d=new Date(day+'T00:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===day;
}
export function getReferenceDateDay(referenceDateIso?: string): string {
  const value=referenceDateIso===undefined?new Date().toISOString():referenceDateIso;
  if(typeof value!=='string')throw Error('Invalid FIFO reference date.');
  if(validDay(value))return value;
  if(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!validDay(value.slice(0,10))||!Number.isFinite(Date.parse(value)))throw Error('Invalid FIFO reference date.');
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value));
  return ['year','month','day'].map(type=>parts.find(p=>p.type===type)?.value??'').join('-');
}
function safeMicros(n:number):number {
  const micros=Math.round(n*1e6);
  if(!Number.isFinite(n)||n<0||!Number.isSafeInteger(micros))throw Error('Unsafe FIFO quantity.');
  return micros;
}

export const isCoffeeDecoction=(name:string)=>name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()==='coffee decoction';
export function decoctionExpiry(producedAt:string){
 if(!producedAt.includes('T'))throw Error('Production time required');
 getReferenceDateDay(producedAt);
 return new Date(Date.parse(producedAt)+48*3600000).toISOString();
}

export function isBatchExpired(
  batch: { expiresAt?: string; expiryDate?: string; status?: PurchaseBatchStatus },
  referenceDateIso?: string
): boolean {
  if (batch.status === 'EXPIRED') return true;
  if(batch.expiresAt!==undefined){
    try{
      const ref=referenceDateIso??new Date().toISOString();
      const expiryDay=getReferenceDateDay(batch.expiresAt);
      if(!batch.expiresAt.includes('T')||!batch.expiryDate)return true;
      // Date-only callers cannot establish eligibility on the cutoff day.
      if(ref.includes('T')?Date.parse(ref)>=Date.parse(batch.expiresAt):getReferenceDateDay(ref)>=expiryDay)return true;
    }catch{return true}
  }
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
    receivedAt?: string;
    producedAt?: string;
    expiresAt?: string;
  },
  branchId: string,
  referenceDateIso?: string
): boolean {
  if (batch.branchId !== branchId) return false;
  const qty = batch.remainingQty ?? batch.qtyAvailable ?? 0;
  if (!Number.isFinite(qty) || qty <= 0) return false;
  const status = batch.status || 'ACTIVE';
  if (status !== 'ACTIVE') return false;
  const origin=batch.receivedAt??batch.producedAt;
  if(origin!==undefined){
    try { if(getReferenceDateDay(origin)>getReferenceDateDay(referenceDateIso))return false; } catch { return false; }
    if(referenceDateIso && referenceDateIso.includes('T') && Date.parse(origin)>Date.parse(referenceDateIso))return false;
  }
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
  const requestedMicros=safeMicros(qtyNeeded);
  if(qtyNeeded>0&&requestedMicros===0)throw Error('FIFO demand below supported quantity precision.');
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

  let remainingMicros = requestedMicros;
  const allocations: FIFOAllocation[] = [];
  const consumedMap = new Map<string, { qtyUsed: number; costPaise: number }>();
  let totalCostPaise = 0;

  for (const batch of candidates) {
    if (remainingMicros <= 0) break;
    const batchMicros=safeMicros(batch.remainingQty);
    if(Number(batch.remainingQty.toFixed(6))!==batch.remainingQty||!batchMicros||!Number.isFinite(batch.unitCostPaise)||batch.unitCostPaise<=0)throw Error('Invalid FIFO lot quantity or unit cost.');
    const takeMicros=Math.min(batchMicros,remainingMicros);
    const take=takeMicros/1e6;
    const isFullDepletion=takeMicros===batchMicros;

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
    remainingMicros -= takeMicros;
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
    const nextQty = (safeMicros(b.remainingQty)-safeMicros(usage.qtyUsed))/1e6;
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
    shortfallQty: remainingMicros/1e6,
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
    .filter((b) => b.branchId === branchId && b.ingredientId === ingredientId && b.unitCostPaise > 0 && b.status !== 'REJECTED')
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
