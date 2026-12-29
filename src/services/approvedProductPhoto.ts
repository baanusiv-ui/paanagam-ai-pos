import filterCoffeePhoto from '../assets/images/filter_coffee_owner_20261229.jpg';

// Explicit owner-approved photo binding. Do not infer availability or match by name.
export function approvedProductPhoto(productId?: string): string {
  return productId === 'prod_filter_kaapi' ? filterCoffeePhoto : '';
}

// An explicit owner binding wins over stale legacy image URLs. Other
// products preserve their current image and lazy fallback unchanged.
export function resolveProductPhoto(productId: string, existingUrl: string | undefined, fallback: () => string): string {
  return approvedProductPhoto(productId) || existingUrl || fallback();
}
