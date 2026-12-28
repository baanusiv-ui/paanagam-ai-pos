# Paanagam POS — API

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Route inventory (not exhaustive)
`server.ts`: GET /api/health; POST /api/auth/session; protected `/api/integrations/whatsapp/receipts`, `/api/integrations/whatsapp/messages` (GET), `/api/integrations/whatsapp/retry` (POST); `/api/intelligence/*` integration routes. Discover the exact public menu route and field allowlist in source before changes.

## OpenAPI contract & AI Studio compatibility

- Authoritative OpenAPI 3.1 contract: [docs/openapi.pos-backend.yaml](openapi.pos-backend.yaml).
- `GET /api/candidate/config` returns non-secret public settings plus additive `capabilities` flags (`googleOnly`, `cashRelease`, `purchaseAmendmentEnabled`, `websiteMenuSyncEnabled`, `metaReceiptsEnabled`, `pbosExchangeEnabled`).
- `GET /api/candidate/session` includes `previewReadOnly` (and forces `cashRelease: false` for AI Studio preview origins).
- All `/api/*` errors (including malformed JSON `400 INVALID_JSON`, oversized bodies `413 PAYLOAD_TOO_LARGE`, `404 NOT_FOUND`, `403 FORBIDDEN`, and `500 INTERNAL_ERROR`) return structured JSON and never Express HTML error pages.
- Strict exact-origin CORS is enforced by `supabase-runtime/cors.mjs`; AI Studio preview origins are opt-in (`POS_AISTUDIO_PREVIEW_AUTH_ENABLED=1`) and strictly read-only (`403 PREVIEW_READ_ONLY` on any mutation including `purchaseAmendmentPreview`/`purchaseAmendmentSave`).

## Contract rule
For each changed endpoint record method/path, auth and role/ownership, path/query/body types, response and errors, data writes, rate limits, idempotency, retry and tests. Treat handlers and integration tests as existing contract evidence. No undocumented breaking changes, inferred schemas or real external requests during tests.

### Google owner administration review

The hosted cashier POST operation `ownerReview` requires the live Google owner grant and an active, matching outlet. Omit input for eligible FIFO lots and the scoped catalogue review, or supply only `{"section":"staff"}` for outlet register names, roles and active flags. No account identifiers or credentials are returned by staff review. These transactions are read-only. The stock response includes active supplier IDs and names. The signed direct purchase path remains separate. No new master, staff, ledger, register, payment or print writes are authorized.

### Optional Google owner step-up

The hosted Google-only process mounts POST `/api/candidate/owner-admin` only after it detects both POS MFA and the additive Google binding probe at startup. A regular Google session stays read-only except for existing signed purchase confirmation. An already enrolled owner can verify TOTP on the same Google session. Every admin request rechecks the online token, AAL2 owner resolver, live factor, active branch and private Google binding. Never turn an AAL1 claim into AAL2. No factor or identity enrollment is performed.

The separate endpoint permits current catalogue prices and approved BOM links, inventory previews and confirmations, supplier creation, display settings, staff drafts/list/cancel/deactivate/revoke and the signed manual Finance commands. It excludes device controls, activation, invitation issuance, opening imports, payments, refunds, printing and all register commands. No automatic website publication.

Before rollout review POS-only `supabase/operations-proposals/google-admin-aal2.sql`, confirm owner MFA, staff, signed purchasing, inventory and finance procedures and existing verified owner factors on the POS project. Verify an approved, current opening catalogue and baseline. Do not apply to campaign or PBOS. Apply only after hosted change approval, then restart the service with the validated application. Confirm an existing Google login and factor, rejected cashier operations and current catalogue prices. Roll back the application first, then apply `google-admin-aal2-rollback.sql` to remove only the new function. Keep the audit history and reconcile any accepted business changes separately.

### Owner catalogue website refresh

An accepted owner-admin catalogue edit returns its committed version and an
independent websiteSync acknowledgement from the existing authenticated
menu.updated trigger. A failed refresh does not retry or reverse a committed
edit. The public menu retains its explicit, separately approved item policy
and excludes prices; a zero-item feed does not establish successful publishing.

### Explicit owner capital placed in an active drawer (candidate; disabled by default)
The owner finance command `createDrawerCapital` accepts the usual capital entry plus an explicit `drawerShiftId`, CASH method, description and unique invoice/reference. It is separately gated by `POS_DRAWER_CAPITAL_ENABLED=1`; no inference from existing amounts, dates or ordinary capital. Current verified owner workspace exposes `active.drawerCapitalEnabled` and `active.drawerCapitalPaise`. The signed function atomically inserts the ledger/audit entry and updates the exact open express shift's linked cash total, not the opening cash or sales. Repeat idempotency keys and references cannot create duplicates; a same-key changed payload fails closed. Active-shift corrections use signed reversals; closed shifts cannot be rewritten and require a separate audited correction process. Cashier views do not expose the linked expected amount.

Rollout sequence: verify the changed finance SQL on a disposable database and verify migration prerequisites/backup; deploy new compatible server and frontend before enabling the feature; only then apply the validated POS-only migration and enable explicitly. Verify owner authentication, one active shift, actual existing finance records and drawer evidence before recording a real contribution. Never infer a missing amount or automatically post it. No change to commercial billing or payment/printing holds.

### Expired raw-material disposal (candidate, off by default)
Only a normal, privately verified Google owner can list (`expiredWasteLots`), review (`reviewExpiredWaste`) and save (`saveExpiredWaste`) a specific expired purchase/opening lot. The review shows its recorded quantity, expiry and remaining FIFO value; the owner confirms the physical disposal, never supplies a replacement value. A short-lived bound token protects the snapshot. The POS-only signed SQL locks the current inventory manifest and exact lot, validates expiry and remaining valuation, records immutable evidence and one WASTAGE movement, zeroes only that lot, updates the verified FIFO digest and posts a balanced noncash debit 5100 / credit 1200. Duplicate/stale attempts fail with no mutation. Preview cannot save; no cash, purchase amount, recipe price, or receipt changes. Install the exact migration only after disposable PostgreSQL validation, verified backup and coordinated rollout; `POS_EXPIRED_WASTE_ENABLED` remains off until then.
