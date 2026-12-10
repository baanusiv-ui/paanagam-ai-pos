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
