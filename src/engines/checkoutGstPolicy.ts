import type { Product } from '../types/domain';

export type DormantGstPolicy = {
  mode: 'DORMANT';
  registration: 'UNREGISTERED';
  reviewReference: string;
  validThrough: string;
  revision: string;
};

export function resolveDormantGstPolicy(stored: unknown, day: string): DormantGstPolicy | undefined {
  if (stored === undefined) return;
  if (!stored || typeof stored !== 'object') throw Error('Outlet GST configuration is invalid.');
  const policy = stored as Partial<DormantGstPolicy> & {mode?: string};
  if ((stored as {mode?: unknown}).mode === 'STANDARD') return;
  if (policy.mode !== 'DORMANT' || policy.registration !== 'UNREGISTERED' ||
      typeof policy.reviewReference !== 'string' || !/^[A-Za-z0-9_.\/-]{1,100}$/.test(policy.reviewReference) ||
      typeof policy.revision !== 'string' || !/^[a-z0-9-]{1,64}$/.test(policy.revision) ||
      typeof policy.validThrough !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(policy.validThrough) ||
      !Number.isFinite(Date.parse(policy.validThrough)) ||
      new Date(policy.validThrough).toISOString().slice(0,10) !== policy.validThrough ||
      policy.validThrough < day) throw Error('Dormant GST requires current eligibility evidence.');
  return policy as DormantGstPolicy;
}

export function checkoutPricingProducts(products: Product[], gstRevision?: string): Product[] {
  return gstRevision ? products.map(product => ({ ...product, taxRatePercent: 0 })) : products;
}
