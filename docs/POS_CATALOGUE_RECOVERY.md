# Five-product catalogue recovery (phase 1, read path only)

Scope: Valayapatty only. Owner-requested review rows: Filter Coffee 2000 paise, Karupatti Coffee 2500, Black Coffee 1500, Black Tea 1000, Milk Tea 1500. These are review prices, not production seed data. Do not infer tax settings, recipe IDs, opening lots, supplier costs or modifiers. No production document has been created by this change.

Production catalogue reads use the existing named database client and root products collection. The staff endpoint requires the existing revalidated human session, read scope and outlet. No client Firestore rules are relaxed. Empty means empty. Production checkout refreshes the catalogue before completing a sale and rejects an unavailable catalogue rather than accepting local demo prices. Legacy local SOP import cannot replace production products. Shared rehearsal retains its existing synthetic fixture behavior.

## HOLD gates
This is a draft read-path remediation, not an import or release authorization. Still required: deep schema validation of variant/modifier/BOM contracts, transactional owner-only create-only import, durable verified recipes and stock, explicit tax settings, two-consumer isolated five-product rehearsal and restart proof, online/offline checkout queue reconciliation (offline completion is deliberately held by this change; do not clear pending commands), browser and role tests, backup/restore and WhatsApp acceptance. No authoritative export or real messages. Do not merge or deploy until these are addressed and CI plus independent review pass.

Production revision remains untouched. Preserve all security gates.
