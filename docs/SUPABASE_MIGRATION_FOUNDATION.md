# Firebase to Supabase migration foundation

Baseline: `1ba62b4b2d9ba4ac2906bcc2765a97445bf6b671`. Target: existing Paanagam Cloud project `dmazzhiyljwxwthkzsuv`, private `pos` schema in Mumbai. One PostgreSQL database, two schemas; project-wide administrators remain privileged, so this is logical isolation, not separate physical databases. No live cutover or billing upgrade in this branch.

## Governing clean-start decision — 2026-12-15

The owner confirmed that Firebase contains no historical database data to retain and authorized proceeding without historical business-record import. This supersedes any export/import or historical reconciliation requirement below **for the empty opening baseline only**. No historical business record has been imported. Do not delete Firebase, rotate existing keys, or assume Firebase Auth, integration credentials, Storage, scheduled jobs, external providers, pending outboxes or existing SQL data are empty. Inspect those independently before retiring old writers. Do not copy credentials or automatically assign owner access.

Paanagam Cloud now has a private pos.opening_scope record for the provisional organization key `paanagam`, internal outlet key `branch_valayapatty`, and existing public slug `valayapatty-namakkal`. The record remains pending and is not authorization or a live release. Confirm the identifier mapping against each application's existing runtime RBAC before using it. Start with zero historic balances, no fixture products, stock, bills, customer records, or fictitious opening journals. Enter only separately approved master data and actual measured opening stock or purchases, after authenticated owner provisioning. Preserve existing app roles, independent POS/PBOS WhatsApp, public menu and export contracts, and the full CI/device acceptance gates. Historical export is no longer a release blocker for the approved fresh opening. Source decommissioning and production traffic remain separate decisions.

## Actual dependency mapping

- Replace `src/services/firebase.ts` browser auth/config and Firebase Admin session verification with native Supabase Auth and server-side outlet/role checks.
- Port `posSharedCheckoutRepository.ts`, `posProcurementRepository.ts`, `posStockAuditRepository.ts`, `posRecoveryRehearsalRepository.ts`, `intelligenceExportCandidateRepository.ts`, `firestoreWhatsAppOutbox.ts` to transaction-safe SQL repositories. Keep pure business engines and integer-paise accounting.
- Preserve `offlineStorage.ts` encryption and `sharedOfflineCheckout.ts` acknowledgement identity; replace Firestore persistence with durable local outbox, server idempotency keys, exact committed response replay and explicit conflict handling.
- Translate Firestore rules into deny-by-default outlet authorization and SQL transaction constraints. Protect product/BOM activation, opening stock, FIFO/FEFO, refunds, drawer handover and balanced journal posting. Never import fixture balances.
- Keep direct Meta POS receipts independent, signed webhook verification, durable delivery deduplication and PBOS export contracts. Do not activate currently disabled production rehearsal endpoints.
- Source census last owner-confirmed: 24 matching documents in production and recovery, zero products; re-export and reconcile at migration time, do not assume this is current.

## Required migration order

1. Run `node scripts/firebase-dependency-inventory.mjs` against a pinned commit and retain the report privately. Review dynamic imports, CI, lockfiles, archived code, browser bundle, server bundle and deployment settings; pattern matching is not proof of absence.
2. Inventory actual source documents/subcollections, Firebase Auth identities, any Storage objects, scheduled jobs, environment variable names and integration dependencies. Use approved keyless source access; do not print secrets, export password material into chat or commit private snapshots. Capture IDs, types, timestamps, counts and canonical hashes; reconcile source state at a fixed snapshot. Distinguish source authentication from Google service OAuth.
3. Implement versioned relational migrations inside the private application schema, with tenant/outlet foreign keys, RLS and explicit narrowly scoped roles. No shared service_role key in clients, no public grants, no cross-app unrestricted credentials. Keep PBOS and POS separate even though they share auth infrastructure; use explicit application membership and outlet mapping. Do not expose raw archive tables or integration credentials through Data API.
4. Implement and test SQL adapter and native Supabase Auth, then switch only isolated test builds. Preserve offline queue schema and replay semantics. Firebase sessions cannot simply be treated as Supabase sessions; use reviewed identity mapping and reauthentication. Storage and notification replacements only where verified in inventory.
5. Dry-run export/import and reconcile row counts, document identity map, data hashes, money, lot quantities, references and auth mapping. No real customer messages, no synthetic production sales. Verify anonymous denial, cross-app denial, cross-tenant denial, atomic transactions and rollback. No migration of unreviewed credentials.
6. Run full CI, device/browser acceptance and end-to-end integration tests. Confirm backup/restore on target and budget. Free plan does not automatically provide equivalent production backup/PITR guarantees.
7. Cut over only after approved release gates: stop old writers, drain pending outboxes without duplicate dispatch, capture final delta, verify totals, switch explicit target and maintain rollback snapshot. Never dual-write uncoordinated ledgers. Retain Firebase resources and original keys through rollback acceptance. Remove runtime SDKs, workflows and active configuration only after all required functionality and dependency closure are verified; archive retention is separate.

## Reference guides

- https://supabase.com/kb/guides/migrate-from-firestore-data
- https://supabase.com/kb/guides/migrate-from-firebase-auth
- https://supabase.com/docs/guides/database/postgres/row-level-security

This foundation is an inventory and migration specification, not a completed application port. No production data, OAuth credentials, database grants or traffic have been changed.
