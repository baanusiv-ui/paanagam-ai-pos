import type { Product } from '../types/domain';

// A server-owned catalogue is not a seed catalogue. Reject malformed records,
// duplicate IDs/SKUs, and mismatched document identity before use.
const id = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(x);
const str = (x: unknown): x is string => typeof x === 'string';
const nonempty = (x: unknown): x is string => str(x) && x.trim().length > 0;
const money = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
const positive = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const units = new Set(['kg','g','l','ml','nos','pkt','box','tray','portion']);
function only(x: Record<string,unknown>, keys: string[]) { return Object.keys(x).every(k => keys.includes(k)); }
function unique(items: string[]) { return new Set(items).size === items.length; }
function validNestedProduct(p: Record<string,unknown>): boolean {
  const modifiers = p.modifiers;
  if (!Array.isArray(modifiers) || !modifiers.every(m => object(m) && only(m,['id','name','tamilName','pricePaise']) &&
    id(m.id) && nonempty(m.name) && str(m.tamilName) && money(m.pricePaise))) return false;
  const modifierIds = modifiers.map(m => m.id as string);
  if (!unique(modifierIds)) return false;
  const sizes = p.sizeOptions;
  if (sizes !== undefined && (!Array.isArray(sizes) || !sizes.every(s => object(s) && only(s,['variant','label','pricePaise']) &&
    ['SMALL','REGULAR','LARGE'].includes(String(s.variant)) && nonempty(s.label) && money(s.pricePaise)) ||
    !unique(sizes.map(s => String(s.variant))))) return false;
  const rules = p.modifierBomRules;
  if (rules !== undefined && (!Array.isArray(rules) || !rules.every(r => object(r) &&
    only(r,['modifierId','ingredientId','qty','unit','semiFinishedRecipeId']) &&
    id(r.modifierId) && modifierIds.includes(r.modifierId) && id(r.ingredientId) && positive(r.qty) &&
    units.has(String(r.unit)) && (r.semiFinishedRecipeId === undefined || id(r.semiFinishedRecipeId))) ||
    !unique(rules.map(r => String(r.modifierId)+':'+String(r.ingredientId))))) return false;
  const packing = p.sharedPackingPolicy;
  if (packing !== undefined && (!object(packing) || !only(packing,['recipeVersion','materials']) ||
    typeof packing.recipeVersion !== 'number' || !Number.isSafeInteger(packing.recipeVersion) || packing.recipeVersion < 1 ||
    !Array.isArray(packing.materials) || !packing.materials.every(m => object(m) && only(m,['ingredientId','qtyPerPack']) &&
      id(m.ingredientId) && positive(m.qtyPerPack)) ||
    !unique(packing.materials.map(m => String(m.ingredientId))))) return false;
  if ((p.resaleIngredientId !== undefined && !id(p.resaleIngredientId)) ||
      (p.resaleSupplierId !== undefined && !id(p.resaleSupplierId)) ||
      (p.resaleStorageQtyPerSale !== undefined && !positive(p.resaleStorageQtyPerSale))) return false;
  if (p.productType === 'RESALE') {
    if (!id(p.resaleIngredientId) || !positive(p.resaleStorageQtyPerSale) || p.recipeId !== undefined) return false;
  } else if (p.resaleIngredientId !== undefined || p.resaleSupplierId !== undefined || p.resaleStorageQtyPerSale !== undefined) return false;
  return true;
}
export function validateProductCatalogue(records: readonly { id: string; data: unknown }[]): Product[] {
  const ids = new Set<string>(), skus = new Set<string>();
  return records.map(record => {
    if (!record.data || typeof record.data !== 'object' || Array.isArray(record.data)) throw Error('Invalid product document.');
    const p = record.data as Record<string, unknown>;
    if (!id(record.id) || p.id !== record.id || ids.has(record.id) ||
        !nonempty(p.sku) || skus.has(p.sku.trim().toLowerCase()) ||
        !nonempty(p.name) || !str(p.tamilName) || !nonempty(p.category) ||
        !str(p.barcode) || !str(p.description) || !money(p.pricePaise) ||
        !money(p.packagingCostPaise) || typeof p.taxRatePercent !== 'number' ||
        !Number.isFinite(p.taxRatePercent) || p.taxRatePercent < 0 || p.taxRatePercent > 100 ||
        typeof p.taxInclusive !== 'boolean' || typeof p.available !== 'boolean' || typeof p.isVeg !== 'boolean' ||
        !['BEVERAGE','KITCHEN','BAKERY'].includes(String(p.department)) ||
        !Array.isArray(p.allergens) || !p.allergens.every(str) || !Array.isArray(p.modifiers) ||
        (p.recipeId !== undefined && !id(p.recipeId)) ||
        (p.productType !== undefined && !['RECIPE','RESALE'].includes(String(p.productType))) ||
        (p.imageUrl !== undefined && !str(p.imageUrl)) ||
        !validNestedProduct(p)) {
      throw Error('Invalid or duplicate product catalogue record.');
    }
    ids.add(record.id); skus.add(p.sku.trim().toLowerCase());
    // Only known Product fields leave the server; arbitrary Firestore metadata does not.
    const result = Object.fromEntries([
      'id','sku','barcode','name','tamilName','category','pricePaise','taxRatePercent',
      'taxInclusive','recipeId','packagingCostPaise','imageUrl','description','allergens',
      'isVeg','available','department','modifiers','sizeOptions','modifierBomRules',
      'productType','resaleIngredientId','resaleSupplierId','resaleStorageQtyPerSale',
      'sharedPackingPolicy'
    ].filter(k => p[k] !== undefined).map(k => [k,p[k]]));
    return result as unknown as Product;
  });
}

/** Exact owner-selected review batch. This is NOT a source of production seed records. */
export const fiveRecoveryPrices: Readonly<Record<string,number>> = Object.freeze({
  'Filter Coffee':2000, 'Karupatti Coffee':2500, 'Black Coffee':1500, 'Black Tea':1000, 'Milk Tea':1500,
});
export function validateFiveProductRecoveryPreview(input: unknown, existing: readonly Product[]): Product[] {
  if (!Array.isArray(input) || input.length !== 5) throw Error('Exactly five recovery products required.');
  const products = validateProductCatalogue(input.map(p => ({id:object(p) && id(p.id) ? p.id : '',data:p})));
  const names = products.map(p => p.name);
  if (!unique(names) || !products.every(p => Object.prototype.hasOwnProperty.call(fiveRecoveryPrices,p.name) &&
      fiveRecoveryPrices[p.name] === p.pricePaise && p.available === false && p.productType === 'RECIPE' &&
      (p.taxInclusive || p.taxRatePercent === 0) &&
      p.department === 'BEVERAGE' && p.isVeg && id(p.recipeId) && p.modifiers.length === 0 &&
      !p.sizeOptions?.length && !p.modifierBomRules?.length && p.sharedPackingPolicy === undefined)) {
    throw Error('Recovery requires five inactive recipe products at the approved final selling prices, including any applicable GST.');
  }
  if (!unique(products.map(p => p.recipeId!))) throw Error('Distinct recipe IDs required.');
  const norm = (v: string) => v.trim().toLowerCase();
  if (existing.some(e => products.some(p => p.id === e.id || norm(p.sku) === norm(e.sku) ||
      norm(p.name) === norm(e.name) || (p.barcode && p.barcode === e.barcode)))) {
    throw Error('Existing product conflict; no overwrite permitted.');
  }
  const barcodes = products.map(p => p.barcode).filter(Boolean);
  if (!unique(barcodes)) throw Error('Duplicate recovery barcode.');
  return products;
}
