# Candidate economics projection (Module 02B)

The optional economics projection and publisher are wired in source. Hosted exchange remains unchanged; `POS_PBOS_ECONOMICS_REHEARSAL=1` is off by default. No operational checkout changes. The proposal SQL is copied from PBOS into disposable PostgreSQL fixtures for tests only.

## Proposed read-only aggregates

- Posted item rows: productId, grossUnitsSold, postedLineTotalPaise (original posted line totals including applicable tax and any allocated discount; before subsequent refunds), costedUnits, recordedFifoCostPaise (null unless every unit has a valid recorded cost and costed=true).
- BOM readiness: productId, approvedRecipeCount, unverifiedIngredientCount (recipe line count, not distinct ingredients), recipeYieldPortions (only when a single approved explicit finished-product recipe has a positive integer yield).
- VERIFIED_GRN is an ingredient-master readiness indicator, not a verified recipe cost or proof of stock availability. No supplier, customer, raw sale, ingredient, staff, lot or bill identifiers exported apart from product identity.

## Required before hosted activation

1. POS publisher runs the projection after ledger reconciliation, in the same scoped consistent transaction as the snapshot when explicitly enabled. Reconcile totals and demand to original daily aggregate. Keep the original gross basis separate from net SKU results; refunds need verified per-line attribution.
2. Promote the coordinated SQL proposal into the canonical migration history using the migration tooling after CI and source/live parity checks; preserve immutable revisions, strict scope, column-limited POS insert and PBOS select, RLS, no anonymous access or raw-table grants. Old snapshots must show unavailable, not zero. Verify migration and rollback compatibility before deployment.
3. PBOS companion PR implements exact field validation, reconciliation, recorded data and coverage separate from scenarios; validate in CI and hosted acceptance. No actual contribution classification before full attributable net sales and costing coverage.
4. Complete real purchase receiving and product-master reconciliation in POS. Actual recipe costing requires verified units, approved BOM, lot availability, loss/yield and FIFO allocation; current master metadata alone is insufficient.
5. Validate both repositories in CI and authenticated owner acceptance before hosted rollout. No POS writes or migration applied by this PR.
