# Paanagam POS — API

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Route inventory (not exhaustive)
`server.ts`: GET /api/health; POST /api/auth/session; protected `/api/integrations/whatsapp/receipts`, `/api/integrations/whatsapp/messages` (GET), `/api/integrations/whatsapp/retry` (POST); `/api/intelligence/*` integration routes. Discover the exact public menu route and field allowlist in source before changes.

## Contract rule
For each changed endpoint record method/path, auth and role/ownership, path/query/body types, response and errors, data writes, rate limits, idempotency, retry and tests. Treat handlers and integration tests as existing contract evidence. No undocumented breaking changes, inferred schemas or real external requests during tests.

### Google owner administration review

The hosted cashier POST operation `ownerReview` requires the live Google owner grant and an active, matching outlet. Omit input for eligible FIFO lots and the scoped catalogue review, or supply only `{"section":"staff"}` for outlet register names, roles and active flags. No account identifiers or credentials are returned by staff review. These transactions are read-only. The stock response includes active supplier IDs and names. The signed direct purchase path remains separate. No new master, staff, ledger, register, payment or print writes are authorized.
