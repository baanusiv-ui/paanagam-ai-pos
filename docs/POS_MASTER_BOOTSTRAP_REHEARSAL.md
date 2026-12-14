# Initial master recovery rehearsal

Local demo Firestore only. The new repository validates a complete nine-master/two-semi-finished input and checks the existing five-product and complete-BOM validators before creating any documents. It uses one owner-checked create-only transaction, never creates stock or products, and rejects conflicting retries. The existing inactive catalogue transaction is reused separately.

The master input requires six direct raw materials, one packaging master, two explicitly reviewed direct-input semi-finished recipes, precise unit costs and conversion factors, and a review reference. Semi-finished costs must be derived from actual production, not assumed purchase prices. Synthetic tests contain no live cafe opening balances or customer information.

No production route, UI activation, rules change, bypass or production permission is included. The rehearsal is not production clearance. Still required: reviewed supplier and opening-lot evidence, production-safe master approval flow, independently reconciled opening stock and journal, rule parity, backup/restore, server-backed checkout acceptance, tax evidence and owner release approval. Do not activate or create real stock using this rehearsal.

## Opening stock review

The pure opening-stock planner reconciles each of seven direct-material physical counts (explicit zero counts allowed) against uniquely identified supplier lots, base units, received dates, expiry and evidence-backed capitalized values. It requires active supplier records and an explicit total. It rejects semi-finished opening lots; use the existing manufacturing engine after a separately approved baseline. It returns a review-only digest, not an independently verified manifest, journal entry or stock write. Never invent supplier/lot IDs, invoice references, expiry, water stock or an independent reviewer. Opening valuation and accounting offset must be reviewed separately. No production endpoint or flags have been enabled.

## First semi-finished manufacturing review

A pure coordinator connects the reviewed master and counted opening lots to the existing shared production planner, using two explicitly versioned semi-finished commands. It validates FIFO allocation, output provenance, journal balance and total inventory conservation, including overhead and waste. Synthetic tests prove oldest-lot consumption and reject insufficient stock, duplicate recipes, stale versions and unauthorized roles. No journal, production lot, baseline or checkout is persisted by this function. Independent verification and actual production permissions remain required.

## Default-disabled master import

The same tested owner-checked transaction now has server-only endpoints POST /api/pos/catalogue/master-preview and POST /api/pos/catalogue/master-import. Body review is the complete reviewed plan. The latter requires confirmMasterReview:true, the exact operator releaseReference and POS_ENABLE_MASTER_BOOTSTRAP=true plus POS_MASTER_BOOTSTRAP_RELEASE_REFERENCE. Leave both unset/disabled until verified backup and isolated restore, production rule parity and separately documented approval; a reference does not prove those external checks. Exact reviewed batch digest and actor are bound to create-only acknowledgement. Audit records are denied to direct clients. The import creates only the nine masters and two semi-finished recipes, never opening stock, products, sales or activation. The existing separate inactive product and BOM approval routes still apply. No cloud flags or live rules have been changed.

## Consolidated five-product acceptance

Synthetic unit and isolated emulator coverage connects master recovery, inactive catalogue creation, BOM approval, counted opening lots, two manufacturing commands, five-beverage takeaway checkout, cash/UPI tender, dormant GST, per-material deductions, journal conservation, exact replay and conflict rejection. Product activation and the independently verified baseline in the test are fixtures only; neither is an authorization path for real stock. The existing production checkout guard remains intact. Real opening evidence, independent approval, actual durable posting and legacy writer retirement, backup restore, IAM/rules parity, runtime integration and operator acceptance are still required. Never use fixture identities, quantities or tax approval in production.

## Atomic opening posting rehearsal

Replaces the direct test-only opening stock seeding with a real create-only transaction in the local demo project. An authorized preparer submits a current physical count, verified supplier lots and an explicit owner-capital funding reference; a different authorized owner/accountant revalidates the exact digest, master, current count and absence of legacy records before atomically creating lots, stock movements, balanced opening journal and the inventory baseline. Duplicate exact posting is acknowledged; conflicting attempts fail. Only owner-capital funding is supported; no inference of funding or fabricated reviewer is allowed. The full five-product acceptance test now uses this transaction, including concurrent retries. Live posting remains disabled: the baseline freezes legacy shifts as well as stock writers, and the authoritative server shift lifecycle and other release gates must be accepted before production cutover.
