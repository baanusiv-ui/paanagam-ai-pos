import type { Customer, LoyaltyPointsRuleConfig } from '../types/domain';

export function redeemablePaise(subtotal:number, customer:Customer|undefined, rule:LoyaltyPointsRuleConfig) {
  const rate=rule.redemptionRatePaisePerPoint;
  if(!rule.enabled || !customer || customer.optedOut || !Number.isSafeInteger(rate) || rate<=0 ||
    !Number.isSafeInteger(customer.loyaltyPoints) || customer.loyaltyPoints<=0)return 0;
  return Math.min(customer.loyaltyPoints,Math.floor(subtotal/5/rate))*rate;
}
