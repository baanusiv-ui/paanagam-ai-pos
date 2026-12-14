# Paanagam Café opening approval

Target opening date is 20 December 2026 (owner-revised). The date is a planning target, not production release authorization. Treat the named Firebase database as a greenfield candidate until the outlet owner and independent reviewer have resolved browser and offline evidence and confirmed whether another system holds authoritative transactions.

## Approval checklist

| Gate | Evidence to approve |
| --- | --- |
| System of record | Inventory the POS origins and browser profiles on each cashier or manager device. Preserve branch and account context. Reconcile local inventory state, backup metadata and any unacknowledged checkout commands against independent records. Approve greenfield only if any identified historical activity has a documented disposition. |
| Preservation | Record a consistent server-side inventory of the existing documents. Keep audit history and the WhatsApp and Intelligence configurations in place. Validate their IDs and contents in an isolated restore. Exclude those collections from initialization writes. Keep direct POS WhatsApp credentials, gateway, callbacks and outbox independent of PBOS. |
| Runtime identity | Approve a dedicated keyless Cloud Run service account with only the Firestore permissions used by the POS backend. Use a separate discovery and backup operator. Verify ADC and an authorized read from the exact named database in the intended runtime. Record the active revision and identity. |
| Web API key | Identify approved POS production and staging origins and separately verify local development requirements. Compare actual browser SDK requests in isolated rehearsal against Authentication, Secure Token, Firestore and any other used Firebase API. Test Google sign-in and refresh, Firestore reads, and unchanged direct WhatsApp and Intelligence behavior. Remove Cloud SQL Admin from the proposed allowlist after dependency sign-off. Review the remaining service targets and HTTP referrers before an approved Cloud change. |
| Named rules | Review `firebase.json` on the exact merged commit. Its sole rules target is `ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3` in `cryptic-form-279508`. Use `firebase.emulator.json` for default-database loopback tests. Validate the release diff, safe reads and writes, branch isolation, and shared-writer fence before authorizing a deployment. |
| Recovery | Approve billing, retention and the recovery budget. Enable delete protection, consider PITR for short-window recovery, and schedule a retained backup. Do an isolated managed restore before opening. Preserve document IDs, compare counts and content digests, verify configuration records, and confirm the restored environment has integrations disconnected. Record the restore time, proof, and responsible operator. |
| Owner and staff | Resolve each employee via verified Google sign-in in Firebase Auth. Record the exact UID, approved role and assigned outlet in a private roster. A second operator checks the roster, then an authorized backend operator provisions the branch and `users/{uid}` using the schema below. Browser admin also needs the separate server-provisioned `admins/{uid}` grant. Have the nominated owner and one staff member rehearse sign-in, revocation and branch isolation in staging. |
| Opening baseline | Obtain signed product and ingredient masters, approved recipe versions and packing rules, supplier records, counted inventory and independently vouched opening financial balances. Use the checklist below. Authorize one write window only after no unexplained differences remain. |

## UID-bound provisioning

Record the branch ID and an active branch with an approved name and owner UID. Build each staff profile from the private roster using `uid`, `displayName`, `role`, `branchId`, `active` and `createdAt`. The profile document ID must equal the Firebase UID. Branch ID, role and activation are privileged assignments. Explicitly approve any admin marker. Retain an operator audit entry and require an independent check before enabling the user.

## Opening evidence to collect

Keep the manifest private. Record the outlet and opening cutoff, export or approval references, source hashes, records and control totals, preparer and independent reviewer. Keep immutable approvals and the approved baseline separate from subsequent operational inventory revisions.

- Approve product IDs, prices, tax treatment, ingredient IDs and unit conversions. Link the exact released recipes and packing specifications.
- Verify supplier identities and original invoices. Count each opening lot and preserve quantity, dates, expiry, location, unit of measure, invoice value and lot provenance. Reconcile total quantity and value before enabling FIFO or FEFO. Record independently approved dispositions for unresolved records.
- List opening cash, petty cash and bank balances with actual counted cash, statements and supporting evidence. Reconcile each amount to a balanced journal and record the approval. Document verified zero opening balances explicitly.
- Quarantine unverifiable sources or unacknowledged offline records and preserve their identities. Exclude samples, demo balances and estimated historical transactions. Initialize only the reviewed master data, opening lots and opening balances.

## Cost and recovery review

Confirm Singapore Enterprise pricing and the billing plan before requesting changes. Estimate PITR using average GiB retained over time, backup storage using the total GiB-month across retained snapshots, and a rehearsal using its restore GiB plus the storage and operations of the isolated restored database. Include export storage and network fees where applicable. Price the selected retention and review the budget together with the operator. No production recovery changes are part of this branch.

[Firestore Enterprise pricing](https://cloud.google.com/firestore/enterprise/pricing) · [Backup and restore](https://firebase.google.com/docs/firestore/backups)
