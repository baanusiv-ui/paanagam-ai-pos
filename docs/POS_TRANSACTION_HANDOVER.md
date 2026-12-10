# POS transaction handover

Status: PR staging only; no deployment or Firebase configuration change.

| Workflow | Current integration | Required before live certification |
|---|---|---|
| Standard checkout | Client context, local inventory lock, catalog and journal validation | Authoritative server-side prices, actor/outlet/shift validation, unique bill and transaction IDs, atomic stock/sale/journal write and receipt acknowledgement |
| Refund | Client context, journal validation and scope checks | Idempotent server reversal, split refund settlement, finished-stock reversal reconciliation, inventory lock and refund authorization |
| Stock verification | Local review/approval simulation | Immutable count sessions, independent approval, stale lot check and atomic adjustment/journal |
| Suppliers / PO / GRN | Demo state and receipt plans | Tenant and outlet scope, server role policy, persistent lifecycle and invoice dedupe, atomic lot/movement/payable/cost snapshot posting |
| Resale | Unpublished draft and FEFO preview | Activation, server stock deduction, availability and refund path |
| Packing | Local plans | Actual allocation, packing material accounting and immutable lot traceability |
| Fixed / complimentary | Review preview | Approved discount allocation, tax treatment and audited posting |
| Offline | Encrypted local queue, no fake acknowledgements | Authenticated replay, scoped idempotency, durable ACK and conflict review; reconcile prior apparent syncs |
| WhatsApp | Direct consent receipt endpoint | Verify direct live credentials separately; direct approved refund template and reconciliation of queued local messages |
| XLSX | Narrow recipe worksheet | Real browser round-trip and bulk recipe master support |

Do not treat application CI as production certification. Keep Firebase credential security gate fail-closed. No new transactions may be described as server-persisted solely because local state, telemetry or a demo preview succeeded.

## Shared procurement code-side integration
Added authenticated server-only branch procurement repository and client workspace. Explicit `pos:human` scope issued only after Firebase ID-token exchange, with active staff profile/outlet rechecked in each Firestore transaction. Feature flag `POS_PROCUREMENT_ENABLED=true` is required; default disabled. Provision verified staff and active outlet first; legacy bootstrap owner without profile is denied. Canonical ingredient IDs read from existing master; no demo data migration. Branch aggregate is bounded (500 suppliers/orders and 400 KB), with transactionally recorded command idempotency acknowledgements. Initial server GET/POST only for supplier and PO lifecycle, not GRN. Existing local stock master and GRN remain separate; supplier mapping and atomic inventory migration are necessary before receiving activation. No Firebase configuration/rules or live data changed. Verify CI/emulator and browser lifecycle before enabling. Pending browser acknowledgement retry survives only within mounted workspace; do not leave ambiguous commands unreconciled.

## Durable GRN review staging
Fixed live procurement branch request identifier. Receipt review commands use the existing server transaction/idempotency boundary and canonical ingredients. Actual invoice net per line is entered separately from expected PO price; mismatch, expiry, quantity, duplicate active invoice and GST reconciliation are validated by the receipt engine. Submitted receipts can be independently approved or rejected; approval is explicitly APPROVED_PENDING_POSTING, not RECEIVED. The bounded procurement aggregate preserves review plans (including planned FIFO and journal entries), not actual inventory/payable entries. One active unposted review per PO; PO cancellation is blocked while it exists. No second live stock ledger, no automatic posting, no changes to Firebase rules/config. The aggregate size bound may prevent further reviews until archival/migration. Existing ambiguous requests still require same-command retry in the mounted workspace; cross-reload reconciliation remains pending.

## Stock audit baseline and durable reviews
New server-only inventory baseline reader uses `posInventory/{branchId}` manifest and `lots` subcollection. No automatic creation/import endpoint exists. Reconciliation validates canonical ingredient IDs/units, lot quantities, exact invoice values, provenance, expiry and SHA-256 digest plus independent preparer/verifier and declared legacy write freeze. This is a read-only migration contract, not proof legacy writers have been retired. `POS_STOCK_AUDIT_ENABLED` defaults off. Human-scoped staff API rechecks active branch membership, validates baseline and count day, saves server count snapshots and idempotent commands, allows independent review, rejects stale/uncosted/surplus approval, and withholds fingerprint/cost from unauthorized client views. Approval status is APPROVED_PENDING_POSTING only; no lot/movement/journal posting. Actual baseline import, independent reconciliation of legacy stock and write-fence enforcement remain pending. Browser and emulator audit lifecycle tests remain needed; pure baseline tests added. One hundred recent audit records are displayed; archive/history pagination and cross-reload pending command reconciliation remain outstanding. Firebase configuration/rules unchanged.
