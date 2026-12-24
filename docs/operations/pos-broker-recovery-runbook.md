# POS Google broker recovery and owner acceptance

Prepared 24 December 2026. Reference application commit aad45a94df85a13774404451083391c03cbc3666.
This is a review-only recovery plan, not authorization to modify production, deploy, enable commercial billing, rotate credentials, or grant backup access.

## Verified baseline
- Backup run 51526940671, artifact 17743182853: 12 application tables restored in disposable PostgreSQL 17; row counts and SHA-256 fingerprints matched, AES-256 roundtrip passed. Artifact expires 31 December 2026. Retain an encrypted private copy separately from its passphrase.
- This archive excludes private pos_google tables, signing key, managed authentication and storage files. It is not a full project restore.
- Current catalogue version 22 has hot_ginger priced at 2000 paise; owner-approved target is 1700. Filter Coffee is 2000 paise and disabled. Preserve original catalogue version and history.
- Five installed administration functions have execute access restricted to paanagam_pos_runtime, with anonymous, authenticated, service_role and backup roles denied. Do not reinstall existing objects.

## Recovery boundaries
1. Preserve current approved owner records and authorization configuration through an explicitly reviewed, encrypted, restricted export of persistent broker records. Do not grant the existing general backup role unrestricted access to pos_google. Review the exact columns and retention requirements first. Do not export signing material, active session tokens, or one-time challenges into ordinary backup artifacts.
2. Maintain encrypted, independently verified recovery coverage for persistent purchase evidence, product creation evidence, BOM drafts and review events. Empty tables still require schema recovery. Keep the approved schema definitions and grant statements pinned to reviewed repository commits.
3. Recreate rate-limit/budget and transient session/challenge state only under an approved, fail-closed recovery procedure. Require fresh verified Google sign-in after recovery; do not reuse old challenges or revive expired sessions. Verify owner membership, organization and outlet scope before accepting any owner action.
4. Preserve the broker key securely outside the application archive using an approved secret manager or documented coordinated rotation on recovery. Rotation must coordinate both database and runtime configuration, invalidate old proofs, and be tested in isolation. Never print signing material, credential values, or session tokens.
5. Inventory any actual finance attachment storage objects and verify encrypted recovery separately. The application table archive is not a backup of the objects themselves.
6. In a disposable environment, recreate schema and grants, restore approved persistent records, verify count/content fingerprints, test fresh Google login and denial of stale sessions, unauthorized roles, wrong outlet, and changed or replayed signed requests. Confirm no commerce, receipt, or printer action is enabled. Keep production untouched until owner approval and full recovery evidence.

## Owner acceptance (production, authenticated owner only)
- Sign in at https://pos.96degree.co.in using existing Google owner account. No new login bypass, MFA change, or access token transfer.
- In the catalogue editor, review Ginger Tea (hot_ginger), confirm expected catalogue version, change only the selling price to ₹17, save using the normal editCatalogue owner action, then reload and verify persisted price, version, digest and owner audit history. Do not edit the JSON or digest directly in SQL. Confirm Filter Coffee remains ₹20 and disabled.
- Navigate menu, ingredients, BOM, purchases, stock/FIFO, finance, expenses, reports, staff and settings. Verify each module's authorized read view and available controls. For create/edit flows use preview only unless the owner explicitly approves real data. Do not create artificial production stock, recipes, purchases or sales.
- Check disabled product preview, zero-stock ingredient registration preview, packaging/inactive semi-finished preview, draft BOM preview and version review. Do not activate a product, approve a recipe or change stock without separate approval.
- Record actual screen/response evidence; source tests and function grants alone do not establish authenticated browser acceptance.
- Keep commercial billing, checkout, payments, printing, deployment and unrelated website/PBOS/QR campaign changes on hold.

## Release gate
GO for read-only acceptance and owner-authorized price correction through the existing signed editor. HOLD for full recovery verification, actual authenticated acceptance and commercial billing. This runbook grants no new database permissions and changes no environment values.
