import {
  Ingredient,
  LegacyUnitOfMeasure,
  UnitDimension,
  UnitOfMeasure,
} from '../types/domain';

export const SUPPORTED_UNITS: { code: UnitOfMeasure; label: string; dimension: UnitDimension }[] = [
  { code: 'kg', label: 'Kilograms (kg)', dimension: 'WEIGHT' },
  { code: 'g', label: 'Grams (g)', dimension: 'WEIGHT' },
  { code: 'l', label: 'Litres (l)', dimension: 'VOLUME' },
  { code: 'ml', label: 'Millilitres (ml)', dimension: 'VOLUME' },
  { code: 'nos', label: 'Numbers (nos)', dimension: 'COUNT' },
  { code: 'pkt', label: 'Packets (pkt)', dimension: 'COUNT' },
  { code: 'box', label: 'Boxes (box)', dimension: 'COUNT' },
];

export function normalizeUnit(unit?: LegacyUnitOfMeasure): UnitOfMeasure {
  if (!unit || unit === 'pcs') return 'nos';
  return unit;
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

  // Weight <-> Volume strictly requires explicit ingredient-specific density
  if (
    (fromDim === 'WEIGHT' && toDim === 'VOLUME') ||
    (fromDim === 'VOLUME' && toDim === 'WEIGHT')
  ) {
    const factor = ing?.weightToVolumeFactorGramsPerMl;
    if (!factor || factor <= 0) {
      throw new Error(
        `Cross-dimension conversion (${from} -> ${to}) rejected for "${
          ing?.name || 'Ingredient'
        }": define ingredient-specific weightToVolumeFactorGramsPerMl first.`
      );
    }
    if (fromDim === 'WEIGHT' && toDim === 'VOLUME') {
      const grams = metricWeightToGrams(params.qty, from as 'kg' | 'g');
      const ml = grams / factor;
      return mlToMetricVolume(ml, to as 'l' | 'ml');
    } else {
      const ml = metricVolumeToMl(params.qty, from as 'l' | 'ml');
      const grams = ml * factor;
      return gramsToMetricWeight(grams, to as 'kg' | 'g');
    }
  }

  // Packaging/Count conversions involving pkt/box -> storageUnit or another count unit
  if (ing) {
    const storageUnit = normalizeUnit(ing.storageUnit || ing.unit);
    const purchaseUnit = normalizeUnit(ing.purchaseUnit || storageUnit);
    const p2s = ing.purchaseToStorageFactor;

    if (from === purchaseUnit && to === storageUnit && p2s && p2s > 0) {
      return params.qty * p2s;
    }
    if (from === storageUnit && to === purchaseUnit && p2s && p2s > 0) {
      return params.qty / p2s;
    }
    if (fromDim === 'COUNT' && toDim === 'COUNT') {
      if (p2s && p2s > 0 && from === purchaseUnit && to === 'nos') {
        return params.qty * p2s;
      }
      if (p2s && p2s > 0 && from === 'nos' && to === purchaseUnit) {
        return params.qty / p2s;
      }
    }
  }

  throw new Error(
    `Incompatible unit conversion (${from} -> ${to}) for "${
      ing?.name || 'Ingredient'
    }". Configure explicit purchaseToStorageFactor or matching unit dimension.`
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
