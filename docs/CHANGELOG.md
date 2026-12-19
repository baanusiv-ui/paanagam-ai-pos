# Paanagam POS — CHANGELOG

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## 2026-12-18 — Outlet dashboard and manager review
Owners and branch managers enter an AAL2 outlet workspace separate from the register. A foreign cashier shift remains assigned and cannot be used by the reviewer. Resume on the assigned cashier device first. Before an exceptional manager close, stop billing, sync all devices, resolve held bills, verify physical counts and enter a reason. The server checks the reviewed snapshot in a serializable transaction and records the reviewer separately on the shift and blind count. Conflicts require a fresh read. No account changes or migrations.

Inventory count comparison is a preview only. Reports use recorded sales less refunds and cost of goods. Owner funds are separate from drawer cash. Checkout errors use safe categories. The owner-approved early operational window is unchanged.

## 2026-12-17 — Register recovery
Cashiers can recheck the server opening schedule on resume or by tapping Check again. Failed reads block starting until a fresh state succeeds. Opening requests time out and reconcile against the active shift before retry. The form explains offline, schedule and amount restrictions, including ₹0. No change to launch time, permissions or database schema.

## 2026-12-17 — Shift opening
The register shows the server opening schedule in IST and keeps Start Shift disabled until the commercial gate clears. The first approved zero opening requires zero in both fields. A request UUID identifies one shift across retries. The existing serializable transaction and unique outlet index protect concurrent starts. Closing a shift does not make its request reusable.

## 2026-12-17 — Express register access
The scoped SQL store accepts verified cashier and inventory sessions at AAL1 or AAL2. Owner and branch manager still require AAL2. Inventory staff can submit purchase drafts at AAL1. Approval remains restricted. Register state failures now return safe diagnostic codes. Only verified AAL2 owners can request opening checks.

## 2026-12-17 — Role-based staff MFA (owner/manager only)
Owner and BRANCH_MANAGER keep mandatory TOTP (aal2). CASHIER and INVENTORY_MANAGER no longer require MFA. Root cause found in the shared ledger (`Localboostanalysis` `20261215005151_private_auth_session_and_mfa_guard.sql`): `pos.resolve_active_membership` listed INVENTORY_MANAGER as requiring aal2 plus a verified TOTP, so inventory staff were denied at aal1 even though the broker and Node guard allowed them. `supabase-runtime/staff_role_mfa_upgrade.sql` is now an idempotent migration that (1) refuses to run if the resolver differs from the reviewed ledger definition, (2) redefines the resolver without INVENTORY_MANAGER, and (3) re-creates `pos.staff_broker_v1` (identical to `staff.sql`, enforced by test). Node guard and UI copy aligned. PostgreSQL tests reproduce the defect, prove idempotence, MFA for owner/manager, rejection of revoked/expired/forged sessions and the drift guard. Not applied to any hosted database; the same change must also be recorded in the shared ledger.

## 2026-12-09 — Blueprint baseline
Documentation-only addition based on inspected main and the supplied Vibe Coding Blueprint. Existing docs, application source, workflows, database rules, migrations and secrets preserved. No tests or live deployment verified by this documentation entry. Record future change summaries with commit, validation, and migration/rollback notes.

## 2026-12-10 — Navigation residual cleanup
Remove live kitchen display, KDS actions and receipt copy; keep sales records, incoming order review and food safety under the existing compatibility key. Correct production staff demo landing and mobile shortcuts. Refund stock reversal requires positive confirmation of unused ingredients at the POS; otherwise no stock is restored. Regression added; CI required before merge.

Navigation follow-up: compact dashboard, exact bill lookup, permission-filtered mobile shortcuts, grouped active workspaces and IST date regression tests. Existing advanced dashboard retained but not activated. No DB changes.

Phase 0 follow-up: eleven workspaces, direct navigation, production-specific landing, scoped refund/order review and food safety actions, excluded delivery acceptance, navigation tests. No Firebase, secrets, deployment, or business feature migrations.

Inventory audit: remove immediate physical-count stock mutation; add consolidated local review workspace and pure FEFO approval planner with regression tests. Live posting intentionally unavailable pending authenticated transactional persistence.

Procurement: validated supplier management, multi-line PO draft and status controls in demo memory, scoped actions and regression tests; remove fixed BOM purchase rate. Production writes remain gated until shared authorized persistence and PO-linked GRN integration.

PO-linked GRN: demo partial/final receipt and invoice reconciliation, duplicate/overreceipt/expiry/price/scope safeguards, FIFO and payable plans, tax treatment gate and regression tests. No live stock or accounts posted.

Resale and pricing: demo product drafts, canonical supplier/ingredient validation, FEFO cost/availability preview, billing/public availability gate, branch-scoped purchase price history and regression tests. No live catalog or inventory mutation.

Recipe planning: quantity scaling, branch stock shortfalls, guarded BOM costing and one-row versioned CSV worksheet import/export, regression tests and safer Master SOP import defaults. Native XLSX pending; no dependency or Firebase changes.

Billing: fixed taxable discount and complimentary review planner, exact line allocation, independent approval validator, zero/invalid bill and split safeguards before stock mutation, regression tests. New modes are preview-only; persistent approval, tax treatment and posting pending.

Packing: Production workspace tab, traceable finished-lot planning, additional packaging quantity/cost preview, role/branch/expiry checks and regression tests. No live stock or accounting posting.

Native Excel planning: XLSX template/export and bounded single-row import, literal cell handling and regression tests; reused pinned fflate dependency. Browser round-trip and bulk master XLSX remain pending.

Consolidated wiring audit: branch/operator isolation for held carts, active workspace reset, checkout shift/outlet gates, branch history filters, one SOP importer and authorization, production shortage guard and held-cart regression tests. No Firebase changes.

Transaction audit: canonical cart validation, local duplicate transaction guard, BOM shortfall and pre-mutation journal validation, mixed finished/fresh FIFO cost correction, false offline sync removal, direct POS WhatsApp receipt path preserved and mediated duplicate dispatch removed. Shared backend atomic commit/replay and direct refund templates remain pending.

Shared procurement: feature-gated server-backed supplier/PO lifecycle, explicit human scope, revalidated staff/outlet membership, canonical ingredient references, atomic command acknowledgement and idempotency, browser live workspace and emulator tests. Disabled by default; no stock or invoice posting.

Correct procurement TypeScript branch identifier; persist validated receipt review and independent manager decision through server command transaction, capture actual invoice net, prevent premature PO received/cancellation. No stock or accounting posting; activation disabled.

Inventory baseline: strict reconciliation digest and read-only cutover contract, feature-gated persistent stock count snapshots and independent review with server acknowledgement, role-scoped values and baseline tests. No inventory posting or migration activation.

Shared checkout rehearsal: direct approved BOM checkout planner with exact line tax/tender/FIFO conservation, prepared split-refund reversal, server-only emulator-gated atomic repository and planning regression tests. Not activated or routed in production.

Shared checkout rehearsal adds supplier-scoped resale depletion and traceable valued finished goods consumption with separate production inventory credit. No live posting or packing activation.

Shared packing rehearsal: whole untouched lot, one pack per sale unit, approved versioned packing policy, FEFO material deduction, exact capitalization and subsequent COGS, finished-stock digest and idempotent emulator-only transaction. No production activation.

Shared checkout rehearsal: provenance-verified semi-finished lots, stocked-only BOM mode, fail-closed shortage and separate production inventory COGS credit. Legacy BOM fallback unchanged; no live activation.

Emulator-only fixed adjustment request/review and single-use checkout posting with canonical cart and price binding, independent manager approval and expiry; complimentary review remains tax-gated.

Partial refund rehearsal: original line and cumulative tender caps, exact integer GST/COGS allocation, discard-only disposition, persistent refund ledger record and atomic acknowledgement. No payment execution or production enablement.

Atomic emulator-only GRN and physical count posting with independent approval, baseline and valuation conservation, invoice and command idempotency, and integrated emulator rehearsal test. No live route or deployment.

Emulator-only direct BOM production posting, exact checkout acknowledgement recovery and expanded stock-to-sale-to-refund concurrent integration test. Live replay and cutover not enabled.

Separate encrypted immutable offline checkout intent storage and scoped recovery/replay contract, explicit unacknowledged retry, price snapshot validation, emulator concurrency test and legacy-outbox warning. No live queue activation.

Explicit emulator-only checkout HTTP transport and isolated development workspace using canonical server shift/catalog, persisted command before submit, manual recovery and fail-closed no legacy fallback. Gate tests; live activation prohibited.

Reuse shared purchase and stock review interfaces in development-only emulator rehearsal. Add guarded receipt and audit posting routes and original-reviewer posting controls with stable server command IDs. Preserve production review-only endpoints.

Connect shared production and packing rehearsal through existing authenticated transport and one tabbed workspace, server context and history, recipe version validation and same-tab retry persistence. No live activation.

Wire cashier adjustment requests and approved-cart checkout, manager sales review and partial refund UI through isolated emulator transport. Add scoped summaries, cumulative refund preview tests and same-tab retry. Complimentary posting remains tax-gated.

Shared daily refund-date financial report and scoped blind-count shift review with journal reconciliation, role guards, original tender summaries and final settlement gate. No live closure or statutory reporting.

Rehearsal navigation and legacy background isolation, verified-session-only mode, encrypted storage integrity checks and real Chromium IndexedDB recovery CI gate. No live changes.

Pin browser CI runner to Ubuntu 24.04; harden concurrent device key recovery. Add independent emulator cash-refund drawer attribution and scoped settlement review, with closure and external settlement still gated.

Add scoped read-only petty cash and electronic payment evidence reconciliation to shared shift review; exact journal matching, unmatched items, and no assumed opening or bank settlement. No live writes or closure.

## 2026-12-16 — Owner Investments & Expenses
New owner-only finance ledger (capital, equipment, pre-opening, daily and petty cash expenses; cash/UPI/bank; supplier, invoice and bill attachments; filters, CSV, print) with append-only Supabase storage, RLS, audit trail, duplicate prevention and audited reversals. Independent of billing and cashier launch. Requires applying `supabase-runtime/finance.sql` (new tables and one function only; no existing table changed). See `docs/OWNER_FINANCE.md`.

## 2026-12-17 — Expenses PWA completion (PR #44)
Candidate build now emits an explicit allow-list of PWA files (`scripts/pwa-assets.mjs`: icons, manifest, no-cache pass-through service worker) because `publicDir:false` previously published none, so the manifest's `/assets/paanagam-icon-*.png` icons 404'd. Manifest icons now point at real 192/512 `any` and separate `maskable` PNGs, gains `id`; `/expenses` and `/expenses/` are served directly from the runtime inside the manifest scope (no redirect). Service worker never caches, so finance/auth responses stay network-only. Hosted Android/iOS install and owner AAL2 round-trip remain operational acceptance checks.

## 2026-12-17 — Cashier PWA Android installation
`supabase-candidate.html` previously had no manifest, icons or service worker, so Android Chrome offered no install. Added `cashier-manifest.webmanifest` (id/start/scope `/supabase-candidate.html`, orientation `landscape`, 192/512/maskable icons), manifest and touch-icon links, and the shared no-cache service worker. The register UI, 6×4 landscape menu grid and cashier controls are unchanged (regression-tested). Stacked on the expenses PWA branch because both share the asset pipeline. Real-device Android install remains an operational check.
## Opening readiness

The register rechecks the server schedule after consecutive read failures and reconnects. Cash errors retain the original command and show a safe diagnostic. Check bill history before collecting again. Reconcile original order can submit the saved cash order. Only return it to the cart after the server verifies that it is unacknowledged. Never infer received stock from a recipe or purchase approval.

## Trial review for 18 December 2026

Reports → Load trial evidence reads the Valayapatty closed shift and its two Lemon Tea bills. Stop if cash, UPI, inventory, or drawer values were real or uncertain. Keep original evidence and resolve actual transfers separately. Never use a simulated refund.

An active AAL2 branch manager independent of the shift cashier supplies references to the cash check, merchant statement and count explanation. Use opaque reference IDs only. A different active AAL2 owner must review these references, confirm all four conditions and approve the exact snapshot. A changed or rejected review must remain unresolved. Reload after a timeout and inspect status. There is no automated posting, approval or deletion.

The two create-only outlet settings records link the evidence digest, bills, journals, shift, reviewers and server timestamps. Only final approval excludes ₹60 cash and ₹20 clearing from the outlet commercial view and future SQL candidate projections. The ₹340 count exception posts nothing. Original journals, drawer history, receipts, GST, finance, stock and opening balances stay untouched. Prior published snapshots and external ledgers are not rewritten. The raw ledger still shows ₹80. Reconcile that difference with the approval record. If a reference was wrong or later evidence contradicts it, escalate for separate audited review.
Release prerequisite — the shared Supabase ledger must separately approve and install the insert-only policy proposed in tests/fixtures/exchange-pg/trial-review-policy.sql. Without it, submissions fail closed. The app does not migrate the database.
