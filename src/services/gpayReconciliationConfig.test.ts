import {expect, test} from 'vitest';
import {configuredGpayMerchant, gpayMerchantMatches, gpayOwnerReadiness} from './gpayReconciliationConfig';

// Synthetic ID only; the real merchant ID is supplied by private deployment config.
const merchant = 'BCR2DN6ABCDEGHJK';
const env = {POS_GPAY_MERCHANT_ID: merchant, POS_GPAY_RECONCILIATION_ENABLED: '0'};
const outlet = {organizationId: 'paanagam', outletId: 'branch_valayapatty'};
test('exact private merchant ID belongs only to the configured outlet', () => {
  expect(configuredGpayMerchant(env)).toBe(merchant);
  expect(gpayMerchantMatches(outlet, merchant, env)).toBe(true);
  expect(gpayMerchantMatches(outlet, 'BCR2DN6ABCDEGHJL', env)).toBe(false);
  expect(gpayMerchantMatches({...outlet, outletId: 'other'}, merchant, env)).toBe(false);
  expect(gpayMerchantMatches({...outlet, organizationId: 'other'}, merchant, env)).toBe(false);
});
test('missing or invalid ID fails closed, unrelated Paytm setting is not a substitute', () => {
  for (const value of [undefined, '', 'invalid', merchant.toLowerCase(), ' '+merchant, merchant+'A']) {
    expect(configuredGpayMerchant({POS_GPAY_MERCHANT_ID: value})).toBeNull();
    expect(gpayMerchantMatches(outlet, value, {POS_GPAY_MERCHANT_ID: value})).toBe(false);
  }
  expect(configuredGpayMerchant({POS_PAYTM_MID: merchant})).toBeNull();
});
test('owner status exposes only final four characters, not merchant ID', () => {
  const result = gpayOwnerReadiness({...outlet,role:'OWNER'}, env);
  expect(result).toEqual({provider:'GOOGLE_PAY_BUSINESS',merchantConfigured:true,merchantSuffix:'GHJK',
    status:'CONFIGURED_HELD',reconciliationEnabled:false,verification:'NOT_VERIFIED'});
  expect(JSON.stringify(result)).not.toContain(merchant);
  expect(gpayOwnerReadiness({...outlet,role:'CASHIER'},env)).toBeUndefined();
  expect(gpayOwnerReadiness({...outlet,role:'BRANCH_MANAGER'},env)).toBeUndefined();
  expect(gpayOwnerReadiness({...outlet,outletId:'other',role:'OWNER'},env)).toBeUndefined();
});
test('an enabled flag or merchant ID alone cannot activate reconciliation', () => {
  expect(gpayOwnerReadiness({...outlet,role:'OWNER'},{...env,POS_GPAY_RECONCILIATION_ENABLED:'1'})?.reconciliationEnabled).toBe(false);
  expect(gpayOwnerReadiness({...outlet,role:'OWNER'},{})).toMatchObject({merchantConfigured:false,status:'NOT_CONFIGURED',reconciliationEnabled:false});
});
