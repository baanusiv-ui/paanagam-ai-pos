import {
  Ingredient,
  LegacyUnitOfMeasure,
  UnitDimension,
  UnitOfMeasure,
} from '../types/domain';
export type { UnitDimension };

export const SUPPORTED_UNITS: { code: UnitOfMeasure; label: string; dimension: UnitDimension }[] = [
  { code: 'kg', label: 'Kilograms (kg)', dimension: 'WEIGHT' },
  { code: 'g', label: 'Grams (g)', dimension: 'WEIGHT' },
  { code: 'l', label: 'Litres (l)', dimension: 'VOLUME' },
  { code: 'ml', label: 'Millilitres (ml)', dimension: 'VOLUME' },
  { code: 'nos', label: 'Numbers / Pieces (nos)', dimension: 'COUNT' },
  { code: 'pkt', label: 'Packets (pkt)', dimension: 'COUNT' },
  { code: 'box', label: 'Boxes (box)', dimension: 'COUNT' },
  { code: 'tray', label: 'Trays (tray)', dimension: 'COUNT' },
  { code: 'portion', label: 'Portions (portion)', dimension: 'COUNT' },
];

const STRICT_UNIT_ALIASES: Record<string, UnitOfMeasure> = {
  kg: 'kg',
  kgs: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  g: 'g',
  gm: 'g',
  gms: 'g',
  gram: 'g',
  grams: 'g',
  l: 'l',
  ltr: 'l',
  ltrs: 'l',
  litre: 'l',
  litres: 'l',
  liter: 'l',
  liters: 'l',
  ml: 'ml',
  millilitre: 'ml',
  millilitres: 'ml',
  milliliter: 'ml',
  milliliters: 'ml',
  nos: 'nos',
  no: 'nos',
  pc: 'nos',
  pcs: 'nos',
  piece: 'nos',
  pieces: 'nos',
  unit: 'nos',
  units: 'nos',
  cup: 'nos',
  cups: 'nos',
  glass: 'nos',
  pkt: 'pkt',
  pkts: 'pkt',
  pack: 'pkt',
  packs: 'pkt',
  packet: 'pkt',
  packets: 'pkt',
  pouch: 'pkt',
  pouches: 'pkt',
  sachet: 'pkt',
  sachets: 'pkt',
  box: 'box',
  boxes: 'box',
  tin: 'box',
  carton: 'box',
  case: 'box',
  tray: 'tray',
  trays: 'tray',
  portion: 'portion',
  portions: 'portion',
  serving: 'portion',
  servings: 'portion',
  serve: 'portion',
  plate: 'portion',
};

/**
 * Strictly parses a unit string into a canonical UnitOfMeasure.
 * Returns null if the unit is empty or unrecognized (never coerces invalid units to 'nos').
 */
export function parseUnitOfMeasure(raw?: string | null): UnitOfMeasure | null {
  if (!raw || typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase().replace(/[._]/g, '');
  if (!key) return null;
  return STRICT_UNIT_ALIASES[key] ?? null;
}

export function isSupportedUnit(raw?: string | null): boolean {
  return parseUnitOfMeasure(raw) !== null;
}

export function normalizeUnit(unit?: LegacyUnitOfMeasure): UnitOfMeasure {
  if (!unit) return 'nos';
  if (unit === 'pcs' || unit === 'piece') return 'nos';
  const parsed = parseUnitOfMeasure(unit);
  if (parsed) return parsed;
  throw new Error(`Invalid or unsupported unit of measure: "${String(unit)}".`);
}

export function getUnitDimension(unit?: LegacyUnitOfMeasure): UnitDimension {
  const u = normalizeUnit(unit);
  if (u === 'kg' || u === 'g') return 'WEIGHT';
  if (u === 'l' || u === 'ml') return 'VOLUME';
  return 'COUNT';
}

function metricWeightToGrams(qty: number, unit: 'kg' | 'g'): number {
  return unit === 'kg' ? qty * 1000 : qty;
}

function gramsToMetricWeight(grams: number, unit: 'kg' | 'g'): number {
  return unit === 'kg' ? grams / 1000 : grams;
}

function metricVolumeToMl(qty: number, unit: 'l' | 'ml'): number {
  return unit === 'l' ? qty * 1000 : qty;
}

function mlToMetricVolume(ml: number, unit: 'l' | 'ml'): number {
  return unit === 'l' ? ml / 1000 : ml;
}

/**
 * Converts a quantity strictly between units of measure.
 * Rejects weight <-> volume conversions unless the ingredient defines an explicit
 * `weightToVolumeFactorGramsPerMl` density/conversion factor.
 * Supports configured purchase->storage and storage->consumption factors including
 * pkt->g/nos, box->nos, tray->nos, and pcs/piece/nos->fractional portion.
 */
export function convertUnitQty(params: {
  qty: number;
  fromUnit: LegacyUnitOfMeasure;
  toUnit: LegacyUnitOfMeasure;
  ingredient?: Ingredient;
}): number {
  const from = normalizeUnit(params.fromUnit);
  const to = normalizeUnit(params.toUnit);
  if (from === to) return params.qty;

  const fromDim = getUnitDimension(from);
  const toDim = getUnitDimension(to);
  const ing = params.ingredient;

  // Same metric dimension: Weight <-> Weight
  if (fromDim === 'WEIGHT' && toDim === 'WEIGHT') {
    const grams = metricWeightToGrams(params.qty, from as 'kg' | 'g');
    return gramsToMetricWeight(grams, to as 'kg' | 'g');
  }

  // Same metric dimension: Volume <-> Volume
  if (fromDim === 'VOLUME' && toDim === 'VOLUME') {
    const ml = metricVolumeToMl(params.qty, from as 'l' | 'ml');
    return mlToMetricVolume(ml, to as 'l' | 'ml');
  }

  // Check ingredient-configured pack/storage/consumption conversions BEFORE rejecting cross-dimension
  // (e.g., 1 pkt = 500 g, 1 box = 200 nos, 1 tray = 30 nos, 1 piece/nos = 2 portions or 0.5 portion)
  if (ing) {
    const storageUnit = normalizeUnit(ing.storageUnit || ing.unit);
    const purchaseUnit = normalizeUnit(ing.purchaseUnit || storageUnit);
    const consumptionUnit = normalizeUnit(ing.consumptionUnit || storageUnit);
    const p2s = ing.purchaseToStorageFactor && ing.purchaseToStorageFactor > 0 ? ing.purchaseToStorageFactor : undefined;
    const s2c =
      ing.storageToConsumptionFactor && ing.storageToConsumptionFactor > 0
        ? ing.storageToConsumptionFactor
        : undefined;

    // Step 1: Convert `from` -> `storageUnit`
    const toStorage = (qtyVal: number, unitVal: UnitOfMeasure): number | null => {
      if (unitVal === storageUnit) return qtyVal;
      if (unitVal === purchaseUnit && p2s) return qtyVal * p2s;
      if (unitVal === consumptionUnit && s2c) return qtyVal / s2c;
      const uDim = getUnitDimension(unitVal);
      const sDim = getUnitDimension(storageUnit);
      if (uDim === 'WEIGHT' && sDim === 'WEIGHT') {
        return gramsToMetricWeight(metricWeightToGrams(qtyVal, unitVal as 'kg' | 'g'), storageUnit as 'kg' | 'g');
      }
      if (uDim === 'VOLUME' && sDim === 'VOLUME') {
        return mlToMetricVolume(metricVolumeToMl(qtyVal, unitVal as 'l' | 'ml'), storageUnit as 'l' | 'ml');
      }
      // Pack unit compatible with purchaseUnit -> weight/volume storage via purchaseToStorageFactor
      if (
        p2s &&
        getUnitDimension(purchaseUnit) === 'COUNT' &&
        (sDim === 'WEIGHT' || sDim === 'VOLUME') &&
        uDim === sDim
      ) {
        return convertUnitQty({ qty: qtyVal, fromUnit: unitVal, toUnit: storageUnit });
      }
      return null;
    };

    // Step 2: Convert `storageUnit` -> `to`
    const fromStorage = (storageQtyVal: number, targetUnit: UnitOfMeasure): number | null => {
      if (targetUnit === storageUnit) return storageQtyVal;
      if (targetUnit === purchaseUnit && p2s) return storageQtyVal / p2s;
      if (targetUnit === consumptionUnit && s2c) return storageQtyVal * s2c;
      const tDim = getUnitDimension(targetUnit);
      const sDim = getUnitDimension(storageUnit);
      if (tDim === 'WEIGHT' && sDim === 'WEIGHT') {
        return gramsToMetricWeight(metricWeightToGrams(storageQtyVal, storageUnit as 'kg' | 'g'), targetUnit as 'kg' | 'g');
      }
      if (tDim === 'VOLUME' && sDim === 'VOLUME') {
        return mlToMetricVolume(metricVolumeToMl(storageQtyVal, storageUnit as 'l' | 'ml'), targetUnit as 'l' | 'ml');
      }
      return null;
    };

    const inStorage = toStorage(params.qty, from);
    if (inStorage !== null) {
      const outTarget = fromStorage(inStorage, to);
      if (outTarget !== null) {
        return outTarget;
      }
    }

    // Direct Weight <-> Volume conversion using storage/density if ingredient defines weightToVolumeFactorGramsPerMl
    if (
      ((fromDim === 'WEIGHT' && toDim === 'VOLUME') ||
        (fromDim === 'VOLUME' && toDim === 'WEIGHT')) &&
      ing.weightToVolumeFactorGramsPerMl &&
      ing.weightToVolumeFactorGramsPerMl > 0
    ) {
      const factor = ing.weightToVolumeFactorGramsPerMl;
      if (fromDim === 'WEIGHT' && toDim === 'VOLUME') {
        const grams = metricWeightToGrams(params.qty, from as 'kg' | 'g');
        return mlToMetricVolume(grams / factor, to as 'l' | 'ml');
      } else {
        const ml = metricVolumeToMl(params.qty, from as 'l' | 'ml');
        return gramsToMetricWeight(ml * factor, to as 'kg' | 'g');
      }
    }

    // Legacy pack count <-> nos fallback
    if (fromDim === 'COUNT' && toDim === 'COUNT') {
      if (p2s && from === purchaseUnit && to === 'nos') {
        return params.qty * p2s;
      }
      if (p2s && from === 'nos' && to === purchaseUnit) {
        return params.qty / p2s;
      }
      if (s2c && from === 'nos' && to === 'portion') {
        return params.qty * s2c;
      }
      if (s2c && from === 'portion' && to === 'nos') {
        return params.qty / s2c;
      }
    }
  } else if (
    (fromDim === 'WEIGHT' && toDim === 'VOLUME') ||
    (fromDim === 'VOLUME' && toDim === 'WEIGHT')
  ) {
    throw new Error(
      `Cross-dimension conversion (${from} -> ${to}) rejected for "Ingredient": define ingredient-specific weightToVolumeFactorGramsPerMl first.`
    );
  }

  if (
    (fromDim === 'WEIGHT' && toDim === 'VOLUME') ||
    (fromDim === 'VOLUME' && toDim === 'WEIGHT')
  ) {
    throw new Error(
      `Cross-dimension conversion (${from} -> ${to}) rejected for "${
        ing?.name || 'Ingredient'
      }": define ingredient-specific weightToVolumeFactorGramsPerMl first.`
    );
  }

  throw new Error(
    `Incompatible unit conversion (${from} -> ${to}) for "${
      ing?.name || 'Ingredient'
    }". Configure explicit purchaseToStorageFactor, storageToConsumptionFactor, or matching unit dimension.`
  );
}

export function toIngredientStorageQty(params: {
  qty: number;
  unit?: LegacyUnitOfMeasure;
  ingredient: Ingredient;
}): number {
  const storageUnit = normalizeUnit(params.ingredient.storageUnit || params.ingredient.unit);
  const sourceUnit = normalizeUnit(params.unit || params.ingredient.consumptionUnit || storageUnit);
  return convertUnitQty({
    qty: params.qty,
    fromUnit: sourceUnit,
    toUnit: storageUnit,
    ingredient: params.ingredient,
  });
}

export function convertUnitCostPaise(params: {
  unitCostPaise: number;
  fromUnit: LegacyUnitOfMeasure;
  toUnit: LegacyUnitOfMeasure;
  ingredient?: Ingredient;
}): number {
  const qtyOfToInOneFrom = convertUnitQty({
    qty: 1,
    fromUnit: params.fromUnit,
    toUnit: params.toUnit,
    ingredient: params.ingredient,
  });
  if (qtyOfToInOneFrom <= 0) return params.unitCostPaise;
  return params.unitCostPaise / qtyOfToInOneFrom;
}

export function validateIngredientUnitConfig(ing: Partial<Ingredient>): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  const pUnitRaw = ing.purchaseUnit || ing.storageUnit || ing.unit;
  const sUnitRaw = ing.storageUnit || ing.unit;
  const cUnitRaw = ing.consumptionUnit || sUnitRaw;

  const pUnit = parseUnitOfMeasure(pUnitRaw);
  const sUnit = parseUnitOfMeasure(sUnitRaw);
  const cUnit = parseUnitOfMeasure(cUnitRaw);

  if (!pUnit) errors.push(`Unsupported purchaseUnit "${String(pUnitRaw)}"`);
  if (!sUnit) errors.push(`Unsupported storageUnit "${String(sUnitRaw)}"`);
  if (!cUnit) errors.push(`Unsupported consumptionUnit "${String(cUnitRaw)}"`);

  if (ing.purchaseToStorageFactor !== undefined && (!Number.isFinite(ing.purchaseToStorageFactor) || ing.purchaseToStorageFactor <= 0)) {
    errors.push('purchaseToStorageFactor must be greater than 0');
  }
  if (ing.storageToConsumptionFactor !== undefined && (!Number.isFinite(ing.storageToConsumptionFactor) || ing.storageToConsumptionFactor <= 0)) {
    errors.push('storageToConsumptionFactor must be greater than 0');
  }

  for (const [from, to, factor] of [
    [pUnit, sUnit, ing.purchaseToStorageFactor],
    [sUnit, cUnit, ing.storageToConsumptionFactor],
  ] as const) {
    if (!from || !to || factor === undefined) continue;
    if (from === to || (getUnitDimension(from) === getUnitDimension(to) && getUnitDimension(from) !== 'COUNT')) {
      const expected = convertUnitQty({qty: 1, fromUnit: from, toUnit: to});
      if (factor !== expected) errors.push(`Expected 1 ${from} = ${expected} ${to}`);
    }
  }

  if (pUnit && sUnit && pUnit !== sUnit) {
    try {
      convertUnitQty({
        qty: 1,
        fromUnit: pUnit,
        toUnit: sUnit,
        ingredient: ing as Ingredient,
      });
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Incompatible purchaseUnit -> storageUnit');
    }
  }

  if (sUnit && cUnit && sUnit !== cUnit) {
    try {
      convertUnitQty({
        qty: 1,
        fromUnit: sUnit,
        toUnit: cUnit,
        ingredient: ing as Ingredient,
      });
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Incompatible storageUnit -> consumptionUnit');
    }
  }

  return { valid: errors.length === 0, errors };
}

export function areUnitsCompatible(
  fromUnit: LegacyUnitOfMeasure,
  toUnit: LegacyUnitOfMeasure,
  ingredient?: Ingredient
): boolean {
  try {
    convertUnitQty({
      qty: 1,
      fromUnit,
      toUnit,
      ingredient,
    });
    return true;
  } catch {
    return false;
  }
}
