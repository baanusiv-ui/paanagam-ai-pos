# Recipe master release acceptance (PR 110)

Internal Paanagam Valayapatty POS only. Supabase is authoritative; the fixed private Google Sheet is a draft source. Do not publish sheet or encryption credentials.

## Scope
- PM001 hot chocolate premix: trial theoretical output 333 g.
- PM002 pani puri masala: trial theoretical output 64.75 g.
- Measured yield, approved canonical raw-material BOM, active ingredient and semi-finished mapping, valid expiry, reconciled inventory manifest, eligible lots, and balanced accounting journal are required.
- Read-only production rehearsal uses the existing production planner, not a separate inventory engine. It does not create lots, post journals or make recipes active.
- Existing production accounting expenses waste separately; the FIFO costing preview divides full raw cost by usable yield. Display both, rather than silently replacing either. Confirm desired costing policy before actual posting.

## Release gates
1. Consolidated latest head CI including disposable PostgreSQL and browser tests.
2. Verify candidate SQL migrations and permissions with DBA; install only explicitly approved reviewed migrations.
3. Configure a dedicated private Sheets viewer credential in Render secret POS_SHEETS_SERVICE_ACCOUNT_JSON; never commit or expose it. Enable POS_RECIPE_DRAFT_SYNC and POS_PREMIX_FIFO_PREVIEW only after verification.
4. Reconcile worksheet draft IDs and units to canonical POS IDs (including count unit nos instead of each). Do not create duplicate ingredients or overwrite existing approved prices. REVIEW rows remain drafts.
5. Validate actual weights, yields, supplier rates, expiry and dosage. Confirm PM001 and PM002 output ingredients are classified SEMI_FINISHED, not sellable.
6. Approval of immutable saved draft is not live publication. Implement and verify narrowly scoped signed promotion and reversal policy, including existing produced-lot provenance across versions.
7. Existing Google owner store permits read-only dashboard, signed direct purchases and catalogue edits, not production. Do not broaden its general grants. A separately reviewed signed transactional production command must enforce owner scope, recipe version, inventory manifest, lot allocations, audit, idempotency and single-writer controls.
8. Refresh and verify encrypted backup of the current master, preserve key separately.
9. Authenticated production smoke: test first with disposable stock; verify no duplicate deduction when consuming a premix lot at sale, approved price unchanged, and no commercial billing policy change.
10. Website/PBOS exchange only after verified publication through existing interfaces. Do not expose internal cost or recipe data publicly.

No production posting or recipe activation is enabled by this PR. Failed checks are NO-GO, not permission to bypass a hold.
