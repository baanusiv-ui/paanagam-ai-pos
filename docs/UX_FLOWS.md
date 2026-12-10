# Paanagam POS — UX FLOWS

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Critical journeys
Authenticated cashier → bill → validate totals and tender → persist sale → receipt outbox → delivery status. Offline interruption → recover queue without double billing. Manager → authorized refund/shift close → auditable result.

## States and acceptance
Every flow must specify loading, empty, success, validation error, forbidden, timeout and retry behavior where relevant. Keep interrupted work recoverable; avoid duplicate side effects. Exact screens and UI actions must be verified against components before edits.

## Counter-only navigation scope (2026-12-10)
Kitchen display, delivery management and service counter are excluded. The legacy `orders_kitchen` module key remains for compatibility but presents sales records, incoming-order review and food safety only. Existing refund and food safety records remain. A refund must explicitly confirm preparation never began and stock is usable before restoring NEW-state ingredient consumption; otherwise log wastage. No schema or deployment changes.

## Navigation wiring follow-up
Active screens grouped into ten current workspaces; recipes and production remain combined until separate production screens exist. Mobile shortcuts are permission-filtered. Home uses a compact branch-scoped IST sales overview; the existing advanced executive dashboard remains offline pending financial validation. Bill search selects the actual bill, and online-order alert opens the appropriate tab. Unsupported module IDs do not fall back to billing.

## Phase 0 workspace and access follow-up
Eleven workspaces: separate Recipes and Production views reuse the existing BOM component and storage. One-item sidebar groups open directly. Sales tabs are role filtered; bill/refund lookups and incoming orders are branch filtered. Production staff retain food safety, not billing data. Delivery acceptance is disabled; historical records remain. Browser-side guards are not a substitute for Firebase/server authorization. Unverified workforce/facilities screens remain outside active navigation.

## Consolidated physical stock review
The prior direct shortage mutation is removed. Count eligible lots from a fixed branch snapshot, require reasons for variance, prepare an in-memory review package, and simulate independent approval without changing live stock. The pure planner rejects self-approval, stale lot fingerprints, surplus without verified source, and unknown cost; it produces lot-specific adjustments and balanced journal plans. Real draft persistence, submission, approval, authorization, idempotency and atomic posting remain gated on shared backend/Firebase integration. Historical counts remain readable. No live stock or configuration modified.

## Procurement staging
Supplier directory supports demo-only create/edit/deactivate, with duplicate and GSTIN syntax checks and open-order protection. Orders reuse existing PO state, use canonical storage units, explicit positive prices, branch scope, independent approval, order/cancel transitions and history preservation. BOM drafts no longer invent a price or arbitrary supplier. Production supplier references remain unverified and read-only; demo edits are memory-only. Partial/full receipt posting and invoice reconciliation are still pending. No vendor messages, live stock or Firebase writes are issued by the new procurement actions.

## PO-linked receiving (demo)
Independently approved ordered POs accept partial/final quantities with explicit lot and expiry, approved price matching, invoice number/date, per-line GST split and exact invoice total. Reject over-receipt, duplicate supplier invoice per financial year, unauthorized branch/role, stale PO history, invalid expiry and price discrepancy. Produce FIFO lot/movement, cost snapshot and balanced inventory/payables journal plans. Demo PO status/history changes are in memory only, not live inventory, accounts or telemetry. Non-recoverable tax is capitalized only when explicitly selected; recoverable GST mapping is unverified and blocked. Existing standalone GRN remains separate. Shared atomic posting and real supplier invoice payment remain pending Firebase/backend integration.

## Ready-to-eat and price history staging
Resale drafts explicitly link canonical purchased-finished ingredient, assigned supplier, storage quantity per sale and selling price/tax. Demo-only unpublished drafts use eligible branch/supplier lot FEFO cost previews and report unknown valuation/shortage. No catalog activation, live billing or public availability. Menu matrix excludes recipe-less items instead of showing assumed margin in the active UI. Procurement includes searchable paginated branch-scoped purchase lot price history; demo receipt plans are separately labeled. Actual activation, sale allocation/reversal, packaging/allergens and shared persistence remain gated.

## Recipe planning and costing
Quantity calculator scales the selected recipe version and channel/size with unit conversion and sequential yield losses, aggregates direct BOM rows, and shows eligible branch stock and shortage. Semi-finished shortage requires separate preparation planning. Cost estimates reuse BOM batch cost, distinguish ingredient cost ratio and total cost ratio, and withhold profit/price when incomplete. Download/import a one-row versioned Excel-compatible CSV planning template and export quantity rows with formula-injection protection. Native XLSX and bulk recipe-master import remain pending. Existing Master SOP CSV defaults no longer enable AI rate/price changes, opening stock initialization, or draft inclusion; stale analysis clears before new analysis. No stock, recipes or selling prices posted by planner.

## Fixed discount and complimentary review staging
Billing cart includes an explicitly separate review preview. Fixed discount is an amount off taxable subtotal, not a final payable-amount discount; allocate exact paise by line, recalculate mixed-rate tax, and require a reason. Complimentary issue leaves tax/payable accounting treatment unresolved; never manufacture a zero-cash payment. Independent matching-branch manager approval validator is staged, not connected to persistent approval. Existing checkout rejects empty/invalid/zero-value totals and invalid payment splits before inventory mutation; percentage remains 0–50%. No new adjustment posting or external messages until authorized shared transaction integration.

## Packing planning
Production > Packing reuses finished-goods and completed production records. Plan whole pack counts and units per pack, additional packaging-only ingredients, branch and expiry checks, source lot traceability, local overplanning checks, and FEFO material cost/shortage previews. Demo plans are in memory, not posted, and disappear when leaving the workspace. Do not deduct packaging twice: existing production/sale BOM may already include these costs. Shared atomic packing reservation, posting, packaging cost attribution and labels remain gated. Delivery, service counter and kitchen display are excluded.

## Native Excel planning workbook
Recipe calculator exports real OOXML .xlsx planning and quantity worksheets using the already locked fflate 0.8.3 ZIP dependency (now direct). Import accepts the single planning header/data row from an unmodified template structure, supports literal inline/shared strings and numbers, rejects formulas, external relationships, macros and oversized archives, then reuses versioned CSV field validation. Browser XML parsing is required; automated tests cover package generation and bounded extraction, while Excel-edited import needs browser round-trip verification. CSV remains available. Bulk master workbook import is still not supported. No live data updates.

## Consolidated wiring audit pass 1
Removed duplicate SOP importer from Inventory; canonical Recipes & SOP importer and apply action require BOM administrator access. Active workspace remounts on operator/role/outlet change to prevent in-memory previews or carts crossing scope (hold a bill before changing outlet). Held carts are branch/operator-scoped; unscoped legacy carts are preserved but quarantined, never implicitly assigned. Checkout requires a concrete active outlet and open authorized shift; dates use IST. Stock movement and production histories filter branch. Production rejects BOM shortages before local mutation. These are client-side controls, not proof of server-side authorization. Legacy modules and production write paths require further backend review; browser Excel round-trip, bulk master import, credential gate and shared atomic posting remain pending.
