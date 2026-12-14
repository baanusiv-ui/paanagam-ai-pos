# Initial master recovery rehearsal

Local demo Firestore only. The new repository validates a complete nine-master/two-semi-finished input and checks the existing five-product and complete-BOM validators before creating any documents. It uses one owner-checked create-only transaction, never creates stock or products, and rejects conflicting retries. The existing inactive catalogue transaction is reused separately.

The master input requires six direct raw materials, one packaging master, two explicitly reviewed direct-input semi-finished recipes, precise unit costs and conversion factors, and a review reference. Semi-finished costs must be derived from actual production, not assumed purchase prices. Synthetic tests contain no live cafe opening balances or customer information.

No production route, UI activation, rules change, bypass or production permission is included. The rehearsal is not production clearance. Still required: reviewed supplier and opening-lot evidence, production-safe master approval flow, independently reconciled opening stock and journal, rule parity, backup/restore, server-backed checkout acceptance, tax evidence and owner release approval. Do not activate or create real stock using this rehearsal.

## Opening stock review

The pure opening-stock planner reconciles each of seven direct-material physical counts (explicit zero counts allowed) against uniquely identified supplier lots, base units, received dates, expiry and evidence-backed capitalized values. It requires active supplier records and an explicit total. It rejects semi-finished opening lots; use the existing manufacturing engine after a separately approved baseline. It returns a review-only digest, not an independently verified manifest, journal entry or stock write. Never invent supplier/lot IDs, invoice references, expiry, water stock or an independent reviewer. Opening valuation and accounting offset must be reviewed separately. No production endpoint or flags have been enabled.

## First semi-finished manufacturing review

A pure coordinator connects the reviewed master and counted opening lots to the existing shared production planner, using two explicitly versioned semi-finished commands. It validates FIFO allocation, output provenance, journal balance and total inventory conservation, including overhead and waste. Synthetic tests prove oldest-lot consumption and reject insufficient stock, duplicate recipes, stale versions and unauthorized roles. No journal, production lot, baseline or checkout is persisted by this function. Independent verification and actual production permissions remain required.
