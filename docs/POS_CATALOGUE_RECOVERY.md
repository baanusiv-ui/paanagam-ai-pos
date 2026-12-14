# Five-product catalogue recovery (phases 1–2, read/preview only)

Scope: Valayapatty only. Owner-requested review rows: Filter Coffee 2000 paise, Karupatti Coffee 2500, Black Coffee 1500, Black Tea 1000, Milk Tea 1500. These are review prices, not production seed data. Do not infer tax settings, recipe IDs, opening lots, supplier costs or modifiers. No production document has been created by this change.

Production catalogue reads use the existing named database client and root products collection. The staff endpoint requires the existing revalidated human session, read scope and outlet. No client Firestore rules are relaxed. Empty means empty. Production checkout refreshes the catalogue before completing a sale and rejects an unavailable catalogue rather than accepting local demo prices. Legacy local SOP import cannot replace production products. Shared rehearsal retains its existing synthetic fixture behavior.

## HOLD gates
This is a draft read-path remediation, not an import or release authorization. Nested product validation and a verified owner-only five-product preview are implemented. The preview checks existing product conflicts and approved recipe headers but never writes. Still required: complete durable recipe ingredients and quantities (the existing bomRecipes writer and rules persist headers only), transactional owner-only create-only import, durable verified recipes and stock, explicit tax settings, two-consumer isolated five-product rehearsal and restart proof, online/offline checkout queue reconciliation (offline completion is deliberately held by this change; do not clear pending commands), browser and role tests, backup/restore and WhatsApp acceptance. No authoritative export or real messages. Do not merge or deploy until these are addressed and CI plus independent review pass.

Production revision remains untouched. Preserve all security gates.

The review endpoint is POST /api/pos/catalogue/recovery-preview. It requires a revalidated human OWNER session for branch_valayapatty, exactly the five names and prices above, explicit complete product fields, inactive records, distinct recipe IDs, and no modifiers or variants for this recovery. It returns only review flags. A matching recipe header never implies full BOM or stock readiness. No activation or write endpoint has been added.
