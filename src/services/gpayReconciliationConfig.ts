// Private POS runtime configuration. This is not a payment credential or a
// provider-confirmed KYC/settlement response. Never use the ID as authorization.
const merchantPattern = /^[A-Z0-9]{16}$/;
const scope = {organizationId: 'paanagam', outletId: 'branch_valayapatty'} as const;
type Scope = {organizationId?: string; outletId?: string};
type Environment = Record<string, string | undefined>;

export function configuredGpayMerchant(env: Environment = process.env): string | null {
  const value = env.POS_GPAY_MERCHANT_ID;
  return typeof value === 'string' && merchantPattern.test(value) ? value : null;
}

function sameOutlet(outlet: Scope): boolean {
  return outlet.organizationId === scope.organizationId && outlet.outletId === scope.outletId;
}

// Only use with merchant metadata obtained from a validated provider response
// or authorized merchant-history review. A phone notification or caller-supplied
// merchant label alone cannot satisfy this precondition.
export function gpayMerchantMatches(outlet: Scope, observedMerchantId: unknown,
    env: Environment = process.env): boolean {
  const configured = configuredGpayMerchant(env);
  return sameOutlet(outlet) && configured !== null && observedMerchantId === configured;
}

// Owner-only readiness, intentionally held even if an env flag is accidentally
// enabled. A separately reviewed reconciliation implementation is required.
export function gpayOwnerReadiness(access: Scope & {role?: string},
    env: Environment = process.env) {
  if (access.role !== 'OWNER' || !sameOutlet(access)) return undefined;
  const merchant = configuredGpayMerchant(env);
  return {
    provider: 'GOOGLE_PAY_BUSINESS' as const,
    merchantConfigured: merchant !== null,
    merchantSuffix: merchant?.slice(-4) ?? null,
    status: merchant ? 'CONFIGURED_HELD' as const : 'NOT_CONFIGURED' as const,
    reconciliationEnabled: false as const,
    verification: 'NOT_VERIFIED' as const,
  };
}
