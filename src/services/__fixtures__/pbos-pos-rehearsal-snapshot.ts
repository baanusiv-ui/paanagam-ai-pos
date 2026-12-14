// Synthetic only; values mirror the POS PR #9 checkout rehearsal.
export const posRehearsalFixture = {
  status:'candidate_snapshot_reconciled',authoritative:false,productionExportAllowed:false,
  outletId:'valayapatty-namakkal',day:'2026-12-10',currency:'INR',monetaryUnit:'integer_paise',timezone:'Asia/Kolkata',
  sales:{totals:{bills:1,refundEvents:0,subtotalPaise:2000,discountPaise:200,grossCollectedPaise:1890,refundPaise:0,netCollectionsPaise:1890,netTaxPaise:90,netRevenuePaise:1800},productDemand:[{productId:'p',grossUnitsSold:2}],productDemandBasis:'gross_posted_units_before_refunds'},
  inventory:{coverage:'raw_ingredient_stock_only',snapshotKind:'current_balances_with_eligibility_day',historicalBalanceVerified:false,rows:[{ingredientId:'i',unit:'ml',eligibleQuantity:80}],dailyMovements:[{kind:'ingredient',itemId:'i',unit:'ml',movementType:'POS_CONSUME',quantityDelta:-20}]},
  blockers:['PRODUCTION_SOURCE_COMPLETENESS_UNVERIFIED','FULL_VALUE_RECONCILIATION_UNVERIFIED','FIFO_FEFO_ORDER_UNVERIFIED','LIVE_EXPORT_ACCEPTANCE_PENDING']
};
