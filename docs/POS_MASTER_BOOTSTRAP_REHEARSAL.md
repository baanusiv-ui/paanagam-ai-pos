# Initial master recovery rehearsal

Local demo Firestore only. The new repository validates a complete nine-master/two-semi-finished input and checks the existing five-product and complete-BOM validators before creating any documents. It uses one owner-checked create-only transaction, never creates stock or products, and rejects conflicting retries. The existing inactive catalogue transaction is reused separately.

The master input requires six direct raw materials, one packaging master, two explicitly reviewed direct-input semi-finished recipes, precise unit costs and conversion factors, and a review reference. Semi-finished costs must be derived from actual production, not assumed purchase prices. Synthetic tests contain no live cafe opening balances or customer information.

No production route, UI activation, rules change, bypass or production permission is included. The rehearsal is not production clearance. Still required: reviewed supplier and opening-lot evidence, production-safe master approval flow, independently reconciled opening stock and journal, rule parity, backup/restore, server-backed checkout acceptance, tax evidence and owner release approval. Do not activate or create real stock using this rehearsal.
