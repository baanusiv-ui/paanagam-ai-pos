# Express Cashier in the isolated Supabase candidate

The candidate adapts the screens from PR 26 at 923da1ca5f74e54599c23b8917acb905b277db19.
Only the approved AAL2 owner can use this register. The earlier plugin instructions below
describe the source PR. Its Firebase context, main application shell and build flags do
not activate the SQL register.

Use render.candidate.yaml on a separate origin with the pinned migration branch.
Run node --import tsx supabase-runtime/launch.mjs. Both PAANAGAM_SUPABASE_CANDIDATE
and POS_EXPRESS_CANDIDATE must be 1. Disable POS_EXPRESS_CANDIDATE to roll back to
the sign-in candidate. POS_PBOS_EXCHANGE_REHEARSAL enables candidate publication only.
The in-process scheduler checks every minute, once per 15-minute slot while awake.
A sleeping free service cannot guarantee a publication interval.

Provision only approved candidate master documents through the trusted import process.
The owner mirror, active branch, current dormant GST evidence, verified inventory digest,
products, approved recipes and lots must match the SQL checkout contract. Never load
the CI catalogue into the hosted project. Receipt consent creates a POS-only queue record.
Delivery and payment-provider confirmation remain disabled during acceptance.

Cash recovery stores one pending order without phone data per browser, owner and branch.
Reconnect and reconcile it before collecting more money. Electronic payments and phone
receipts require connectivity. Offline cold start is not supported. Modifiers with stock
impact remain blocked by the checkout engine. Keep the source and all sales data when
disabling the candidate.

## Original plugin notes

Landscape-only, 4 × 6 touch billing screen for the `CASHIER` role. Code: `src/plugins/express-cashier/`. Screenshots: `docs/express-cashier/`.

## Enable / disable (rollback)
- Off by default. Set `VITE_EXPRESS_CASHIER=true` at build time to enable; unset or `false` and rebuild to roll back instantly. No data migration is involved.
- Only `CASHIER` is routed to it (`usesExpressCashier`). Owner, Admin and every other role keep the existing app. Never active in the shared rehearsal build.
- Optional: `VITE_EXPRESS_CASHIER_CARD=false`, `VITE_EXPRESS_CASHIER_SPLIT=false` hide those payment buttons.

## What it reuses (no duplicated business logic)
Auth/session, product catalogue (`products`, 60 s authoritative refresh), `completePosSale` (totals, BOM/FIFO inventory, journals, txId idempotency), `holdPosCart` / `resumeHeldBill` / `deleteHeldBill`, `openNewShift`, `submitBlindShiftClose` + `closeShiftBlind`, `sendWhatsAppReceipt` (consent, idempotency key, durable outbox, server retry/status) and the existing offline outbox.

## Changes to existing code (small, additive)
- `BusinessOSContext`: held-order writes now report storage failure (cart is kept), re-read storage so a second tab cannot retrieve the same order twice, sync across tabs, and write audit entries (hold / retrieve / cancel). `submitBlindShiftClose` accepts optional `remarks`. Held lines store the unit price at hold time.
- `PosBillingModule`: print code moved to `utils/printReceipt.ts` and shared; behaviour unchanged.
- `App.tsx`: one early return for the plugin. `domain.ts`: two optional fields.

## Behaviour notes
- Cart is saved locally and restored after refresh. Each cart has one `txId`; a double tap or repeated submit produces one bill.
- WhatsApp is never awaited. It is queued only with a valid number **and** consent ticked; the success banner shows the server-reported status (a receipt is shown as accepted only if the server reports SENT/DELIVERED/READ). No manual WhatsApp button. Separate from PBOS.
- Shift close uses the existing blind count: totals are shown only after the count is confirmed. Closing is blocked while the cart or any held order exists (retrieve then bill or cancel).
- Hold/retrieve scope is the existing one: the same cashier and outlet.

## Known limits (need owner decisions)
1. **Supabase.** The live POS runs on Firebase; Supabase is an unfinished candidate (`migration/supabase-foundation`) without billing. The plugin uses only context services, so it follows the migration, but no Supabase RLS or migration was added here. The Supabase connector could not authenticate to the project (password error), so the live migration ledger was not inspected.
2. **Production checkout is currently held** by the existing `authoritativeCatalogueRequired` guard in `completePosSale`. The plugin cannot bill in production until that gate is lifted by the approved server-backed checkout.
3. **Holds are per device** (localStorage), as in the existing POS. Cross-terminal duplicate-retrieval prevention needs the server-backed checkout; same-device multi-tab is covered.
4. **Offline held-order recovery** relies on localStorage, not the encrypted outbox.
5. Refunds/cancellations are not offered on this screen; shift close only reports them. Existing role permissions apply elsewhere.
6. Shift state is not persisted across refresh by the existing app (the plugin asks to reopen the shift).
7. Auto-print uses the existing printer setting `autoPrintOnSale` (browser print dialog).
8. Tamil strings need native-speaker review.

## Opening setup diagnostics

If the register cannot load, the verified owner may see a read-only checklist for the owner mirror, active outlet, current unregistered GST evidence, inventory baseline marker, available products and approved recipe links. This diagnostic does not validate stock quantities, reconcile inventory, create records or authorize checkout. Missing values require a separately reviewed master import; do not substitute synthetic catalogue or default balances.

## Main-branch reconciliation

The legacy Firebase-backed cashier and isolated Supabase candidate share ExpressCashier and its UI components. LegacyRegister adapts only the existing BusinessOSContext; candidate auth, SQL checkout and the restricted owner scope remain separate. The legacy feature stays disabled by default. Candidate-only refund history is not exposed through the legacy adapter. Discounted held bills are rejected without consumption, and cart changes are blocked while payment is in flight. No activation, deployment, or data import occurs in this reconciliation.

### Candidate stock receiving

An active branch owner can use Stock to record an untaxed invoice against an ordered purchase with independent approval. The candidate reads the approved procurement master and records receipts separately. Receipt, lots, movements, journal and reconciled stock commit together. A repeated request must match the original and supplier invoice keys are unique. No purchase order creation or approval is available from the register.

### POS receipt delivery

Delivery defaults off. Keep POS_META_RECEIPTS_ENABLED unset in testing. Only the POS service may receive POS_META_ACCESS_TOKEN, POS_META_GRAPH_VERSION, POS_META_PHONE_ID and POS_META_WABA_ID. No PBOS credentials are used. The worker checks the exact approved Tamil utility template, sender, committed sale, acknowledgement and consent. An immutable claim prevents duplicate POSTs. Inspect receiptResults for provider acceptance, suppression, rejection or review. A claim without a result requires manual provider reconciliation. Acceptance does not prove delivery. The worker polls while the service is awake.

## Owner admin: Menu Display

The isolated register exposes Menu Display to the verified OWNER only, even before shift opening. The hidden IDs and revision are outlet-scoped in POS SQL settings; catalogue data, pricing, availability, stock, receipts and held carts are not mutated. Existing and new catalogue products are visible by default. Save requires a current revision and fails closed for unknown IDs. Use the category filter and arrows to reorder visible products. Under Settings → Admin · POS Settings → Billing Menu Configuration, the owner can drag rows, edit display categories and preview 2–6 rows by 3–8 columns. Restore Default resets the draft to all products in catalogue order at 4 × 6. Cancel discards the draft. Saving atomically appends display_menu_audit_<version> with the actor, time and before/after values. Apply the shared menu policy migration before releasing the writer. Offline recovery caches only presentation preferences per organization, outlet and user. Reconnect for authenticated state after a cold start. Online foreground terminals refresh the display every 15 seconds. Stale edits require reopening the dialog. The legacy fallback has no configuration writer. Staff ADMIN/CASHIER access is not enabled by this feature. The shared Supabase migration ledger owns the display policy. Keep tests/fixtures/exchange-pg/menu-display-policy.sql synchronized with it.

Delivery tracking requires POS_META_APP_SECRET and POS_META_VERIFY_TOKEN on the server. The dedicated callback at /api/webhooks/whatsapp checks the raw-body signature, WABA and phone ID. It appends deduplicated status events linked to accepted provider IDs. No incoming customer text or recipient number is stored. Reconcile unconfirmed claims separately.

POS_PUBLIC_MENU_ENABLED=1 permits the read-only /api/v1/public-menu contract for explicitly public, available products. Website publication is independent of cashier display preferences. Leave this off until catalogue publication is approved. The candidate never falls back to demonstration products.

### Opening catalogue

An authenticated outlet owner with MFA can use Manage to import the exact approved HOT_BEVERAGES JSON once. Keep this private file outside the public repository. Its SHA-256 identifies the authorized sheet extract. The settings document is posInventory/branch_valayapatty/settings with ID opening_catalog. Product IDs and prices come from the server. A stale revision, duplicate import or conflicting master fails closed. Prices are entered in INR for Regular only. The other portions remain reference data.

Billing-only items retain payment, GST, sale and refund validation and skip FIFO allocation. A policy change invalidates an outstanding quote. FIFO requires a separately verified operational BOM. The reference recipes preserve original source rows including duplicate water entries and the sugar range. Do not convert utensils or infer yields. GST and zero opening intent in this file do not replace independent reconciliation or dated GST review. Ingredients and staff are read-only lists. Use Stock to receive independently approved purchases.

### Verified zero opening

Use the isolated candidate only. Keep automatic deployment and real receipt dispatch off during acceptance. The existing approved owner mirror, active branch, dedicated database role, MFA broker and shared register settings policies are required. No runtime grants are added.

1. In Manage opening catalogue, import the approved private JSON. Only the three authorized Black Chai variants can bypass FIFO. An unpriced item is unavailable. A FIFO item also requires the owner to link the one approved, matching product BOM under Recipes. Any change to its contents requires a new link. Never infer spoon, pinch or sugar quantities from the reference file.
2. The isolated candidate supports solo-owner approval using the authenticated OWNER AAL2 session. The existing server-side POS owner broker key protects the audit statement with a domain-separated HMAC; retain it for verification of the opening record. No new key or role is created. Older dual-signature records retain their original verification path. The system reconciliation identity is not an independent human reviewer.
3. Use Opening only for an empty outlet. The server reads the approved opening scope in the same serializable transaction. FRESH_START requires pending scope, no historical import, no operational records, current stored unregistered GST evidence through commercial opening, and independently verified legacy-write exclusion. No historical cutoff is requested or recorded for fresh start. The trusted operator must verify actual legacy write denial or disabled access for this outlet and record `legacy_write_exclusion` in the scoped settings as {organizationId, outletId, state: VERIFIED_BLOCKED, method: LEGACY_ACCESS_DISABLED or VERIFIED_LEGACY_WRITE_GUARD, reference, verifiedAt: actual UTC ISO timestamp}. Do not create this record from a source-code assumption or owner chat alone. Runtime has no permission to create or update this evidence. Until verified, the UI and backend fail closed. No production changes are implied. Migration-mode approval retains the existing factual past cutoff and freeze confirmation, matching GST evidence and signature controls. Review the exact statement and approve in the verified owner session. Changed evidence or ingredient master requires a fresh statement. Commercial opening remains 20 December 2026 at 05:00 IST.
4. Approval writes the signed zero financial and inventory statement and reconciliation digest atomically in the outlet inventory document. No journal or stock lot is generated. An existing baseline or prior activity blocks this action. The first shift opens at zero. Stock is received separately against independently approved orders.

An existing GST record, even if invalid, takes precedence over signed opening evidence. The signed opening is not a way to reset a trading outlet. Do not activate the candidate until the required approvals and operational acceptance have been completed.

## Task 03 cashier acceptance

The default landscape grid has four rows and six columns. The existing owner display editor controls web layout and categories. The Windows terminal retains its dedicated 4 × 6 default independently of phone settings. Fullscreen and orientation lock depend on browser permission and user gestures.

Hold and Retrieve share the checkout action lock. The current cart remains in place until a hold succeeds. During a pending claim a second click or keypad selection cannot claim another bill. Recovery rejects empty, oversized and invalid-quantity carts before restoring lines. An uncertain response still requires reconciliation before retrying. Shift validation and tenant, outlet and cashier scope remain server responsibilities.

Run the express cashier unit suite and tests/cashier-display.check.mjs. The Chrome fixture uses simulated responses for delayed hold and simultaneous claim attempts. The isolated PostgreSQL job covers shift, hold, replay and offline reconciliation paths.
