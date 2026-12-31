# Admin shift close

In Finance choose Daily expense, Cash and Paid from current shift drawer only for money physically removed from your open register. Enter payee, date, category, amount and description. Check History before retrying. Reverse incorrect linked entries before closing. Other payments leave drawer totals unchanged.

Under Billing → Shifts refresh, stop and sync billing, resolve holds and choose Close my shift. Count all denominations and separate petty cash. Verify the physical count before submitting. Check the latest variance after refresh. A changed shift requires a new review.

Deploy the guarded database migration before enabling the updated UI. Keep the updated reconciliation engine in place for any shift with linked expenses.

Owner shift history reads separate shiftReconciliations records keyed by closed shift ID. Only exact closure timestamps, cash and petty variances with a count and recognized reason qualify. Historical cash and petty variances remain visible. Explanations do not amend sales, post journals or settle customer advances.
