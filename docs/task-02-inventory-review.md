# Task 02 inventory review

Review after #79. No hosted migration or cutover is authorized.

* Register masters separately. Preview real invoices in the outlet, checking supplier, reference, quantity, unit rate, storage quantity, extended value, payment and expiry. Use either an approved order receipt or direct purchase once. Confirm only after checking the preview.
* Count eligible stock separately from expired and quarantined lots. A manager with MFA can submit a partial count. Blank rows are excluded. An independent owner with MFA reviews each variance and reason. Reject surplus or unvalued differences for investigation. Recount after changes or a new IST day. Approval records a shortage movement and balanced loss at allocated lot value. The register stops accepting submissions at 500 count sessions pending archival review.
* The stock review SQL policy is a proposal for disposable PostgreSQL testing only. The web writer must remain disabled where a desktop writer is authoritative. No desktop approval route is added.
* POS uses receipt-linked storage rates for current costs. PBOS v1 in private rehearsal receives readiness and recorded sale FIFO only. Do not enable publishing, change prices, seed opening quantities or infer actual usage from billing-only sales.

Run npm test and npm run lint. The isolated exchange CI fixture exercises a receipt, concurrent checkout, approved BOM consumption, stock review and rejection paths. Before operational acceptance reconcile real supplier invoices, counted lots, expiry, waste and sales against the outlet ledger.

## Owner ingredient list

Inventory → Ingredient master → Owner ingredient list shows 99 nonblank names. The list is a source of draft rows, not an inventory seed. Existing active IDs take priority. The list never removes registered ingredients. Spelling aliases share one key for purchase lookup, duplicate checks and ingredient search. Ambiguous or inactive records require review.

Use Add purchase line for an existing item. Enter the actual invoice quantity, purchase unit, rate, supplier, payment and any expiry. For a new item, confirm that it is distinct, edit the storage unit and review the signed master preview before registration. Use the separate purchase workflow after registration. Keep gas in overhead review. Prepared ingredients require production and yield decisions unless purchased ready-made.

Catalogue → Ingredients shows approved BOM links and receipt history for each ID. Only existing, version-linked recipes supply those links. A roster change never edits a signed recipe, alters a historical lot or authorizes a supplier price.
