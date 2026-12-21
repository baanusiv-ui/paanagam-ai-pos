import {it,expect} from 'vitest';
import {applyInventoryReleaseHold,inventoryReleaseStatus} from '../../supabase-runtime/inventory-release.mjs';

it('holds both commercial writers and startup jobs on the inventory release', () => {
  const env = { POS_WEB_COMMERCIAL_APPROVED:'1', POS_DESKTOP_COMMERCIAL_APPROVED:'1',
    POS_DESKTOP_SINGLE_WRITER:'1', POS_PBOS_EXCHANGE_REHEARSAL:'1',
    POS_META_RECEIPTS_ENABLED:'1', POS_EXPRESS_CANDIDATE:'1', unrelated:'private' };
  applyInventoryReleaseHold(env);
  expect(inventoryReleaseStatus(env)).toEqual({
    layout:'inventory-stages-v1', webBilling:false, desktopBilling:false,
    exchangeWorker:false, receiptWorker:false,
  });
  expect(env.POS_EXPRESS_CANDIDATE).toBe('1');
});
