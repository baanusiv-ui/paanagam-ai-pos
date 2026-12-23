# POS master checklist

## Task 11 · Private POS to PBOS exchange

| Item | Status |
| --- | --- |
| Existing sales, inventory, hours and optional economics | Preserved |
| Completed IST day loyalty projection and revision replay | Implemented for isolated rehearsal |
| PBOS compatibility | Pinned to Localboostanalysis f2e502501bf7b26f079b868bb5a739389b231584 |
| Verified production close history and identity linkage | Pending independent POS evidence |
| Shared DDL, live permissions, deployment and acceptance | Pending separate approval, publisher disabled |

### Contract

PBOS reads the latest completed business day, highest revision first. The eight columns in
[pos_pbos_exchange.loyalty_daily](../tests/fixtures/exchange-pg/loyalty-summary.sql) are
organization_id = paanagam, outlet_id = branch_valayapatty, business_day, revision,
members, redemptions, customers and returning_customers. The four counts are nonnegative
integers. Returning customers cannot exceed customers. No sale IDs, account IDs, names,
phones, event IDs, notes, point balances or timestamps enter this table.

The existing exchange tick supplies the current Asia/Kolkata date. Only days strictly before
both that date and the database IST date qualify. Existing trial review, journal, refund,
inventory and FIFO checks run first. A missing close produces no loyalty row. An invalid
close fails reconciliation and rolls back the exchange transaction. PBOS may therefore
show an older day. Check businessDay before interpreting the counts.

### POS evidence required before activation

Current customer points and optional loyaltyHistory cannot reconstruct past membership.
The checkout model also permits sales with no customerId. Do not infer identity from
a phone number, receipt consent or a guest placeholder. Do not backfill from today's roster.

The [private POS proposal](../supabase/operations-proposals/pos-loyalty-close.sql) is empty
by design. It requires a trusted POS close process and independent verification before
any live use. Neither runtime can create or change closes. No production capture,
historical backfill or automatic approval is included. Each verified source revision must
cover one outlet day with different preparer and verifier, verification after close,
and complete POS evidence from the start of commercial history through that day.

| Private evidence field | Required meaning |
| --- | --- |
| memberIds | Unique active member IDs at local day close, including members without sales. Exclude anonymous, unverified and trial enrollments. |
| links | One saleId and matching customerId per reconciled commercial sale through close. Explicit null denotes confirmed anonymous. Missing or conflicting coverage blocks publication. |
| redemptions | Complete verified daily ledger of REDEEM activities with id, customerId, zoned date, points, balanceAfter, status and optional saleId. Include standalone redemptions. Exclude trial activities. |

An empty array is valid only when the independent verification establishes completeness.
A successful redemption is one distinct POSTED debit with negative integer points and
a nonnegative resulting balance. FAILED and REVERSED events do not count. A linked
redemption must match the identified sale. A full refund or cancellation removes that
visit and linked reward from the original day. Partial refunds retain the visit while
positive payment remains. A standalone reversal requires a corrected evidence revision
for the original day. Membership changes require verified close evidence.

Customers are distinct identified buyers with retained paid sales that day. Returning
means at least one retained purchase on an earlier IST day. Multiple same-day purchases
alone do not qualify. All verified closes are revisited to propagate late corrections.
The rehearsal stops above 1,000 close days or the existing source limits. Review capacity
before expansion. Never truncate history to satisfy these limits.

### Rehearsal and rollback

1. Review the pinned PBOS proposal and the private source proposal with both maintainers.
   Use PostgreSQL 17 fixtures only. Verify backup coverage, restricted runtime grants,
   forced RLS, evidence completeness and customer identity controls before any live approval.
2. In an isolated candidate only, require PAANAGAM_SUPABASE_CANDIDATE=1,
   POS_EXPRESS_CANDIDATE=1, POS_PBOS_EXCHANGE_REHEARSAL=1 and
   POS_PBOS_LOYALTY_REHEARSAL=1. The test harness uses NODE_ENV=test.
   The hosted release hold clears both exchange flags. No new timer or endpoint is installed.
3. A serializable transaction locks each outlet day in ascending order. Equal counts reuse
   the latest revision. Changes append the next revision. Serialization conflicts use
   the existing tick retry. A failed commit must be reconciled before retry.
4. To stop loyalty publication set POS_PBOS_LOYALTY_REHEARSAL=0 and restart the
   approved isolated process. Keep the parent exchange off for hosted operation.
   Preserve source evidence and published rows. Correct errors through a higher verified
   source revision. No SQL downgrade, account change or PBOS change is required.
