# Task 01 — master readiness

The owner catalogue uses the existing AAL2 owner command and scoped document transaction. The server evaluates the approved projection from PR #78 locally. No public payload, grant, migration, exchange write or new route is added.

## Review procedure

1. Select Products and filter by ID, category or name. Check prices and the disable action before confirming. The existing server enforces owner identity, outlet and expected catalogue version.
2. Check Recipes for a unique approved finished product and matching ID, hash and version. Source notes and curated SOPs are reference material. Confirm regular 90 ml independently of any larger size. Pending, conditional, ambiguous and unpriced inputs must not be treated as a free recipe.
3. Review Ingredients for conversion, purchase unit, supplier and duplicate warnings. Resolve candidates manually. Purchase history shows up to five recorded purchases per ingredient. Above 1,000 lots or 500 ingredients the review is unavailable instead of presenting a truncated valuation.
4. Verified master ingredient cost uses the storage quantity divided by retained yield for each loss stage, multiplied by the verified rate, summed and divided by portions. Round once to paise. Ingredient margin excludes overheads. Planning gross profit uses net revenue less scaled production cost. Do not infer labour from energy or equate these views with historical FIFO.
5. The existing planning workbook changes only temporary inputs after validation and preview. No bulk master import. Run npm run lint, npm test, node --test tests/supabase-runtime.check.mjs, node scripts/build-isolated-pos.mjs, candidate Vite and the standard CI build and asset scan.

## Private exchange boundary

The inspected snapshot contract pos-candidate-snapshot-v1 keys organization, outlet, business day and positive revision. Its economics constraint reconciles demand and collections. It has no approved recipe payload slot. Do not insert the projection into this contract. A future exchange version and consumer agreement require separate approval.
