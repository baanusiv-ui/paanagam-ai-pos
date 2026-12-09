# Paanagam POS — BUSINESS RULES

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Domain invariants
GST/tender arithmetic, receipt idempotency, immutable journals, inventory conservation and branch isolation. Validate each against current code, not assumptions.

Operational point of sale: cashier billing, shifts, refunds, inventory/BOM and receipt workflows where already implemented. POS is the operational owner of transactional data; website and Localboostanalysis consume approved projections.

Keep currency, timestamps, source provenance and permissions explicit. Do not invent missing amounts, stock, operational status or performance metrics. Document owner-approved changes and acceptance tests.
