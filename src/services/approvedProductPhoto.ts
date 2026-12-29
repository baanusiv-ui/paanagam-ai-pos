import filterCoffeePhoto from '../assets/images/filter_coffee_owner_20261229.jpg';

// Explicit owner-approved photo binding. Do not infer availability or match by name.
export function approvedProductPhoto(productId?: string): string {
  return productId === 'prod_filter_kaapi' ? filterCoffeePhoto : '';
}
