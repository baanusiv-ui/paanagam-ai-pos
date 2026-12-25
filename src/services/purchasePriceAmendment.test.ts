import assert from 'node:assert/strict';
import {test} from 'node:test';
import {planPurchasePriceAmendment} from './purchasePriceAmendment';

const water = {initialQty:20000, remainingQty:19950, originalInvoiceTotalPaise:50000,
  remainingInvoiceValuePaise:49875, correctedTotalPaise:2500};
test('water correction preserves quantity and balances valuation', () => {
  const p = planPurchasePriceAmendment(water);
  assert.equal(p.remainingQty,19950);
  assert.equal(p.unitCostPaise,0.125);
  assert.equal(p.correctedRemainingPaise,2494);
  assert.equal(p.purchaseDeltaPaise,-47500);
  assert.equal(p.inventoryDeltaPaise,-47381);
  assert.equal(p.consumedCostDeltaPaise,-119);
  assert.equal(p.inventoryDeltaPaise+p.consumedCostDeltaPaise,p.purchaseDeltaPaise);
});
test('reject invalid amounts and stock', () => {
  for (const patch of [{correctedTotalPaise:0},{correctedTotalPaise:1.5},{remainingQty:20001},{initialQty:0}])
    assert.throws(()=>planPurchasePriceAmendment({...water,...patch}));
});
test('fully consumed purchase allocates correction to consumed cost', () => {
  const p=planPurchasePriceAmendment({...water,remainingQty:0,remainingInvoiceValuePaise:0});
  assert.equal(p.inventoryDeltaPaise,0);
  assert.equal(p.consumedCostDeltaPaise,-47500);
});
