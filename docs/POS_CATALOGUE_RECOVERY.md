# Five-product catalogue recovery

Scope: Valayapatty only. Owner-requested review rows: Filter Coffee 2000 paise, Karupatti Coffee 2500, Black Coffee 1500, Black Tea 1000, Milk Tea 1500. These are review prices, not production seed data. Do not infer tax settings, recipe IDs, opening lots, supplier costs or modifiers. No production document has been created by this change.

Production catalogue reads use the existing named database client and root products collection. The staff endpoint requires the existing revalidated human session, read scope and outlet. No client Firestore rules are relaxed. Empty means empty. Production checkout refreshes the catalogue before completing a sale and rejects an unavailable catalogue rather than accepting local demo prices. Legacy local SOP import cannot replace production products. Shared rehearsal retains its existing synthetic fixture behavior.

## Initial read and preview scope
This is a draft read-path remediation, not an import or release authorization. Nested product validation and a verified owner-only five-product preview are implemented. The preview checks existing product conflicts and approved recipe headers but never writes. Still required: complete durable recipe ingredients and quantities (the existing bomRecipes writer and rules persist headers only), transactional owner-only create-only import, durable verified recipes and stock, explicit tax settings, two-consumer isolated five-product rehearsal and restart proof, online/offline checkout queue reconciliation (offline completion is deliberately held by this change; do not clear pending commands), browser and role tests, backup/restore and WhatsApp acceptance. No authoritative export or real messages. Do not merge or deploy until these are addressed and CI plus independent review pass.

Production revision remains untouched. Preserve all security gates.

The original review path accepts products and checks the associated stored recipe headers. A matching recipe header never implies full BOM or stock readiness.

## Phase 3 — isolated durable BOM rehearsal
Added a local loopback demo-project-only transactional repository. It accepts the exact five inactive products plus five explicitly unapproved version-one complete direct-ingredient recipes, checks active ingredient identity, units and conversion, explicit costs, owner authorization and conflicts, and creates products and BOMs atomically. No inventory lots, activation, production endpoint, or rules change. CI exercises synthetic fixtures only. Actual coffee decoction and karupatti semi-finished dependencies, full recipe approval, GST/cost approval, stock reconciliation, production persistence and offline acceptance are still HOLD gates. No assumption that a direct-ingredient synthetic rehearsal represents a real cafe recipe. Existing shared checkout remains emulator-only.

## Consolidated acceptance scope
Use the Firebase Admin App's public projectId option before obtaining Firestore; retain local demo emulator and non-production guards. Existing, explicitly approved complete semi-finished recipes may be referenced in rehearsal only, with direct raw inputs, validated units and exact ingredient/recipe association. Do not auto-create decoction stock. The Dec 12 SOP source documents BEV-056 (90 ml Filter Coffee: milk 70 ml, coffee decoction 20 ml, sugar 5 g; Karupatti: milk 50 ml, coffee decoction 20 ml, karupatti decoction 20 ml), BEV-057 (coffee powder 150 g, water 1000 ml), BEV-058 (palm jaggery 250 g, water 500 ml, stated 500 ml batch), BEV-072 Black Coffee, BEV-063 Black Tea, BEV-001 Milk Tea. These are source references only, not verified yield, loss, cost, stock or production recipes. Do not choose between conflicting coffee costing/serving specifications automatically. New synthetic tests exercise five products, inactive/approved behavior, FIFO and journal conservation, stale-price offline recovery and pending command preservation. Production write path, stock evidence and release remain held. No cloud change.

## Owner import of an inactive batch

In the production recipe workspace, the Valayapatty owner can select a reviewed JSON file with `products` and `recipes` arrays and validate it. The same payload can be sent to `POST /api/pos/catalogue/recovery-preview` for a read-only check or `POST /api/pos/catalogue/recovery-import` to store the batch. Both require a revalidated human owner session and recheck active owner, admin and outlet records in the transaction. Include the explicit product IDs, unique SKUs, recipe IDs, tax fields and approved source values for the five products. Submit draft version-one recipes with full ingredient quantities and units, plus explicit packaging and energy costs. Optional `orderTypePackaging` accepts `DINE_IN` and `TAKEAWAY` with active packaging materials and measured quantities.

The import creates five inactive products and five unapproved complete BOMs in one transaction in the named database. A repeated request with the exact stored records acknowledges the earlier import. A conflicting product ID, name, SKU, barcode or recipe association rejects the transaction. Product and recipe IDs remain as supplied. Ingredient records, stock, invoice history, tax configuration and product activation are outside this workflow.

The owner workspace reloads stored product IDs, prices, recipe IDs, recipe versions and ingredient line counts from the named database. It reports conflicting or partial stored data instead of substituting a local draft. The stored summary does not establish stock availability or recipe approval.

The runtime import setting is `POS_ENABLE_INACTIVE_CATALOGUE_IMPORT` and defaults to disabled. Before enabling it for an authorized write, coordinate with the Firebase administrator to verify deployed rule parity, including protection against a legacy header-only write replacing a complete BOM. Provide the reviewed workbook-derived payload and verify a ready backup and isolated restore. Activation still requires approved recipes, reconciled stock and release acceptance.

## Selling-price and GST acceptance

The five stated prices are final customer prices. A positive GST rate in a recovery payload must be tax-inclusive. A zero rate must reflect verified tax treatment and must never be inferred from a missing field.

In the authenticated checkout rehearsal, an active Valayapatty owner can record a reference and expiry for evidence of unregistered status, switch GST to dormant, and restore standard GST. Settings changes are versioned. Checkout rechecks the policy in its transaction, and saved quotes made under another treatment or revision require reconciliation. Receipts for new dormant sales omit the GST line. Existing sales retain their stored tax amounts and receipt display. Fixed adjustment approvals require separate review before they can be used in dormant mode.

The GST settings and shared checkout routes are emulator-only. Production activation requires an approved assessment of registration and billing obligations, and acceptance of the server-backed checkout. Do not enable dormant treatment for a registered or composition-taxed outlet based on this rehearsal.

## Runtime target and legacy release boundary

All Admin outbox/catalogue clients reject any live project or database except the approved POS named database, and reject non-loopback or non-demo emulator configuration. The cached Admin app must match the requested project. Staff catalogue, owner preview/import/read-back and public menu use the same explicit production database target. Shared checkout rehearsal also rejects non-loopback emulators.

The production legacy BOM editor is held rather than claiming success for a header-only write. The legacy local checkout is held in authoritative production mode rather than creating a bill using unverified local recipes, stock or GST state. Existing development flows and isolated rehearsal remain available. This is a safety hold, not a production checkout implementation; do not promote this candidate until the durable server path is accepted, legacy writers are retired, the independently reconciled inventory baseline is available, and real approved GST/recipe/stock inputs are recorded. No production data or cloud configuration changed.
