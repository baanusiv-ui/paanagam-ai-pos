# Operational integrity acceptance (2027-01-01)

## Candidate changes
- Mobile cash replay must match the stored receipt's transaction, shift, original item quantities and unit prices, total and cash tender. A conflicting retry must never return the old receipt as a success. The read-only check operation remains available to identify an original bill without changing stock, price or settlement.
- Physical stock review recomputes system quantity from the current eligible lots, rejects inconsistent persisted variance/counts, duplicate rows and nonzero loss on a balanced count. This does not authorize posting stock adjustments to production.

## Remaining release gates (isolated fixture or rehearsal only)
Record commit, environment, device version, input/reference IDs, before/after counts, expected result and observed result. Redact customer and staff identifiers. No commercial test sales or inventory adjustments in production.

| Gate | Adversarial cases | Required invariant |
| --- | --- | --- |
| Cash checkout | Duplicate submit, lost HTTP response after commit, concurrent replay, changed cart with same ID | One sale, one receipt, one FIFO deduction, one set of balanced journal entries; conflicting ID rejected |
| UPI | Same amount on two bills, delayed or duplicate notification, reused bank reference, rejected or reversed payment | Unmatched payment stays in review; no notification alone settles a bill; provider/bank evidence and unique reference required |
| Shift finance | Opening capital, expenses, cash/UPI sales, partial/full refunds, unpaid credit, closing count | Expected drawer and physical drawer reconcile; any variance visibly unresolved or documented; revenue distinct from capital |
| Inventory | Milk and coffee powder counts, batch production yield, spillage, complimentary coffee, expiry, partial consumption | Purchases + opening - consumption - waste = closing, with matching valuation and journals; physical count does not silently overwrite ledger |
| WhatsApp | Duplicate webhook, ambiguous unit or amount, unknown ingredient, missing expense head, expired date | Draft/review only until valid and explicitly confirmed; no duplicate purchase/expense |
| Recovery | Router replaced, internet lost before/after commit, app killed/restarted, stale session, revoked phone, backend cold start | No lost/duplicated sale; pending or unavailable status is explicit; only a live approved phone may send new commands |
| Restore | Encrypted backup restored into isolation | Reconciled counts, totals, stock and journal references; no production writes |

## Evidence limitations
Passing CI is necessary, not a production certification. GPay notification integration, seven days of actual physical counts, approved device behavior, owner closing cash counts and full restore must be independently evidenced. Keep current commercial cash release policy, approved prices, existing integrations and single-writer controls unchanged. Do not automatically enable UPI or expand the deployment scope.

## Combined candidate
Integrates PRs #159, #160 and #161 into #162. Use one shared cart/tender recovery comparator and preserve both owner-admin route guards. All GPay, alert and WhatsApp draft/review/confirm release flags stay off until separate verified acceptance. SQL files under docs are not live migrations. Individual CI passed; combined CI and live acceptance are separate gates. No changes to existing prices, cash release or live records.
