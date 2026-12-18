# Candidate economics projection (Module 02B)

This source-only increment is not a hosted exchange extension. The existing v1 daily snapshot and billing paths are unchanged.

## Proposed read-only aggregates

- Posted item rows: productId, grossUnitsSold, postedLineTotalPaise (original posted line totals including applicable tax and any allocated discount; before subsequent refunds), costedUnits, recordedFifoCostPaise (null unless every unit has a valid recorded cost and costed=true).
- BOM readiness: productId, approvedRecipeCount, unverifiedIngredientCount (recipe line count, not distinct ingredients), recipeYieldPortions (only when a single approved explicit finished-product recipe has a positive integer yield).
- VERIFIED_GRN is an ingredient-master readiness indicator, not a verified recipe cost or proof of stock availability. No supplier, customer, raw sale, ingredient, staff, lot or bill identifiers exported apart from product identity.

## Required before runtime wiring

1. POS publisher must run the projection only after ledger reconciliation, in the same scoped consistent transaction as the snapshot. Reconcile totals and demand to original daily aggregate. Keep the original gross basis separate from net SKU results; refunds need verified per-line attribution.
2. Introduce a coordinated, versioned nullable exchange extension in the canonical POS/PBOS migration source and disposable SQL fixtures; preserve immutable revisions, strict scope, column-limited POS insert and PBOS select, RLS, no anonymous access or raw-table grants. Old snapshots must show unavailable, not zero. Verify migration and rollback compatibility before deployment.
3. PBOS must validate the exact fields and bounds, refuse inconsistent data, show candidate-only recorded values and coverage, and distinguish them from editable costing scenarios. No actual contribution classification before full attributable net sales and costing coverage.
4. Complete real purchase receiving and product-master reconciliation in POS. Actual recipe costing requires verified units, approved BOM, lot availability, loss/yield and FIFO allocation; current master metadata alone is insufficient.
5. Validate both repositories in CI and authenticated owner acceptance before hosted rollout. No POS writes or migration applied by this PR.
