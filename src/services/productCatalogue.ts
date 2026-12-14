import type { Product } from '../types/domain';

// A server-owned catalogue is not a seed catalogue. Reject malformed records,
// duplicate IDs/SKUs, and mismatched document identity before use.
const id = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(x);
const str = (x: unknown): x is string => typeof x === 'string';
const nonempty = (x: unknown): x is string => str(x) && x.trim().length > 0;
const money = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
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
        (p.sizeOptions !== undefined && !Array.isArray(p.sizeOptions))) {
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
