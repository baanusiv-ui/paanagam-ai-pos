# Paanagam POS — PRD

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Product and users
Operational point of sale: cashier billing, shifts, refunds, inventory/BOM and receipt workflows where already implemented. POS is the operational owner of transactional data; website and Localboostanalysis consume approved projections.

Cashier, branch manager, owner and authorized operations staff.

## User story and acceptance
Authenticated cashier → bill → validate totals and tender → persist sale → receipt outbox → delivery status. Offline interruption → recover queue without double billing. Manager → authorized refund/shift close → auditable result.

Success: critical journeys complete with correct authorization, accurate results, visible failures and no duplicate side effects. Quantitative targets are not yet approved.

## Non-goals
Exactly three product repositories: `baanusiv-ui/paanagam-ai-pos`, `baanusiv-ui/Paanagam-website-v2`, `baanusiv-ui/Localboostanalysis`. No new standalone Intelligence application. Preserve existing data, integrations and behavior outside the approved scope. No new stack, production migration or destructive cleanup without explicit scope. Document unresolved requirements instead of inventing them.

## WhatsApp purchase review
Owner-only drafts for matched ingredients appear in Record purchases. Refresh WhatsApp purchases and review one at a time. The existing purchase save validates quantities and expiry, and drives stock and purchase reporting. The message reference is the invoice reference. Unmatched expenses require a heading and Finance review. Never save both for the same purchase.
