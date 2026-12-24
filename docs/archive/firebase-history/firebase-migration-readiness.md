# POS Firestore migration readiness

The tracked app configuration identifies project `cryptic-form-279508` and named database `ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3`. The December 11, 2026 read-only preflight verified the named Enterprise Native database, authenticated document reads, and the active rules release. Compare the deployed rules against the exact proposed release commit. The sole production rules target is in `firebase.json`. Default-database loopback tests use `firebase.emulator.json`. See the [opening approval checklist](firebase-opening-approval.md) for production readiness.

## Resolve production preflight gates

- Use a dedicated read-only identity for subsequent discovery. The Firebase CLI operator authenticated successfully and had broader project-level permissions. The Admin SDK ADC probe could not obtain credentials. Test the intended runtime identity against the named database separately.
- Establish the authoritative migration source. The named database census found operational metadata but no POS master, inventory, or financial source records. Obtain verified source exports, including approved offline evidence where applicable, before mapping destination records or computing reconciliation totals.
- Obtain an authorized backup and rehearse a restore in isolation. The backup checks did not produce a restore point for the named database. Capture source and destination control totals before opening a cutover window.

## Review the Firebase key

The same configuration field is flagged in the current source and in Git history, starting at `e3acda3ca50dcaab77868b5c7da95837453a41e9`. Its use in browser Firebase initialization establishes its intended purpose. Cloud metadata confirmed the key matches the registered Firebase web app. Review its browser referrer restrictions and service allowlist with the credential administrator before requesting an exception. Record the evidence by resource identifier without copying the key. Keep Gitleaks reporting the finding while key-policy review is open.

## Run the emulator discovery report

Run against an isolated fixture project with synthetic data.

```sh
firebase emulators:exec --config firebase.emulator.json --project demo-paanagam-pos --only firestore "npx tsx scripts/firestore-migration-dry-run.ts --dry-run"
```

The version 1 report recursively counts observed collection paths, checks operational raw and finished inventory digests, validates shared journal totals against their lines, and lists failures for review. The command reads only and can be restarted from the beginning. Empty collections are absent from the report. An empty report supplies no cutover evidence.

## Prepare cutover evidence

1. Verify access to the exact project, database, and runtime service account. Provision active UID-bound staff profiles and verify at least one owner in a staging rehearsal. Any browser administration also requires an explicit server-provisioned `admins/{uid}` record.
2. Save an authorized backup and record its timestamp, database, and inventory and financial control totals. Test recovery in an isolated database. Inventory source ownership includes Firestore, workstation-local records and pending queues, and any API or job with Admin credentials.
3. Obtain an outlet-by-outlet export and map actual source records to destination IDs. Retain source IDs, timestamps, outlet, linkage, and accounting provenance. Include exact sales and acknowledgement identities. Preserve legacy offline records and hold entries without matching authoritative evidence for review.
4. For each outlet, independently verify source and destination counts, opening quantities, lot invoice values, recipe versions and production provenance, FIFO/FEFO inputs, finished and packing value, journal line balances, sales and refund identities, GST, shifts, petty cash, and bank settlements. Record every unresolved difference and retain the original discrepancy for review.
5. Store an immutable signed cutover manifest tied to the export and report. The inventory document currently carries operational digests that change on writes. Confirm immutable evidence and the revision that cites it before using that document to support cutover.
6. Rehearse a resumable importer against the verified mapping. Existing destination records must match verified content before an import can record success. Exercise interruption, repeated apply, and rollback with synthetic fixtures. No production importer is included because the source schema and evidence are still unverified.
7. Hold affected writers during the controlled production window. When a `posInventory/{branchId}` root exists, the proposed rules fence the listed legacy Firestore transaction paths for that outlet. Rules cannot affect Admin writes or local workstation state. Verify those writers are fenced independently and that shared operations start from the reconciled revision. Deploy the rules and change write ownership only after all release gates and authorization are recorded.

## Rollback

Pause transactional writers for the affected outlet and retain the shared fence so legacy clients cannot resume during recovery. Preserve a second export of post-cutover sales, acknowledgements, stock movements, and journals. If verified shared transactions exist, reconcile and replay them by exact ID into an isolated restored copy before approving any switch back. Reconcile stock, settlements, tax, and journal totals to both exports. Restore the prior application and reviewed rules only after confirming there is one authorized writer, the recovery copy is verified, and the operator has authorized the switch. Retain the original database and both exports for investigation.
