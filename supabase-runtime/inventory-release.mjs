// Inventory-only release. A later owner-approved release must explicitly lift the hold.
export function applyInventoryReleaseHold(env) {
  env.POS_WEB_COMMERCIAL_APPROVED = '0';
  env.POS_DESKTOP_COMMERCIAL_APPROVED = '0';
  env.POS_PBOS_EXCHANGE_REHEARSAL = '0';
  env.POS_META_RECEIPTS_ENABLED = '0';
}

export function inventoryReleaseStatus(env) {
  return {
    layout: 'inventory-stages-v1',
    webBilling: env.POS_WEB_COMMERCIAL_APPROVED === '1',
    desktopBilling: env.POS_DESKTOP_COMMERCIAL_APPROVED === '1' && env.POS_DESKTOP_SINGLE_WRITER === '1',
    exchangeWorker: env.POS_PBOS_EXCHANGE_REHEARSAL === '1',
    receiptWorker: env.POS_META_RECEIPTS_ENABLED === '1',
  };
}
