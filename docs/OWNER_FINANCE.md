# Owner Investments & Expenses

Owner-only ledger inside the isolated Supabase POS runtime. It works independently of commercial billing and of the cashier launch gate (`POS_EXPRESS_CANDIDATE`, `assertCommercialOpening`). No Firebase, PBOS or campaign-database dependency.

## What it records
Owner capital, additional capital, equipment purchases, pre-opening expenses, daily expenses and petty cash (cash only). Each entry has an amount in paise, IST date, payment method (cash, UPI, bank), supplier/investor details (name, phone, GSTIN), invoice reference, description and an optional bill (JPEG, PNG, WebP or PDF, up to 1.5 MB, content-sniffed). Expense categories reuse the existing DailyExpense vocabulary plus raw materials, transport and other.

Funds = recorded capital minus recorded spending, shown per payment method. Sales are excluded. There are no seed rows, so every balance is zero until real transactions are entered.

## Controls
- Access: verified OWNER with TOTP (aal2) for `paanagam / branch_valayapatty`. Other roles get 403 before any database call; the database re-checks active OWNER membership.
- Storage: `pos.finance_entries`, `pos.finance_attachments`, `pos.finance_audit` (`supabase-runtime/finance.sql`). RLS enabled with deny-all policies; no table privileges for `anon`, `authenticated`, `service_role` or the runtime role. The runtime only has EXECUTE on `pos.finance_command_v1`, which requires a 20-second HMAC proof bound to user, payload and deadline (same broker-key pattern as purchasing).
- Append-only: triggers block UPDATE, DELETE and TRUNCATE, even for the table owner.
- Corrections: an audited REVERSAL row cancels the original (reason of 5+ characters, one reversal per entry). The original stays visible. "Correct" reverses and pre-fills a new entry.
- Duplicates: per-form idempotency key (safe retries); same supplier + invoice number is rejected while the earlier entry is active; an otherwise identical entry needs explicit confirmation.
- Audit: every create and reversal is recorded with actor, time and details.

## Use
Owner sign-in lands on Investments & Expenses (Overview, Add entry, History with filters and audit trail, Reports with date range, CSV download and print). The register opens from the "Open register" button when enabled. CSV cells beginning with `= + - @` are neutralised.

## Deployment
Apply `supabase-runtime/finance.sql` once with a privileged migration role (the runtime role has no DDL). Until then the API returns `NOT_INSTALLED` and the screen says so. Rollback: stop using the screen; the tables are append-only and can be dropped by a privileged role if the module is abandoned. Per `docs/SUPABASE_SHARED_MIGRATIONS.md` the canonical ledger lives in the PBOS repository; this POS-only file must be mirrored there by its owners.

## Tests
`src/services/ownerFinance.test.ts` (validation, summaries, CSV, signed owner-only access), `src/services/ownerFinancePg.test.ts` (real PostgreSQL: zero start, idempotency, duplicates, reversals, immutability, RLS and grants, signature and owner checks) and `tests/finance-browser.check.mjs` (real Chrome at phone width against PostgreSQL). The last two run in CI against the disposable database service.
