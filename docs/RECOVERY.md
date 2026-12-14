# Paanagam POS — RECOVERY

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Restore and rollback
Identify last known-good commit and actual deployed revision. Record incident impact, preserve audit records and stop unsafe retries; avoid destructive rollback. Test database backup restoration in an isolated environment using approved access and synthetic or properly protected data. Preserve durable encryption keys and idempotency records. Verify tenant permissions, data invariants and public health after recovery. Actual backup schedule, retention, RPO and RTO remain to be verified; no backup was performed.

`.github/workflows/ci.yml` and `pos-validation.yml`; validate actual Cloud Run service/revision before any cutover. Do not modify deployment credentials or billing.

## 2026-12-14 launch gate update

Live metadata runs 49184073740 and 49194197788 verified the named database and deployed rules parity, zero runtime user-managed keys, zero backup schedules, PITR disabled and deletion protection disabled. Both filtered backup inventories returned HTTP 400 (camelCase and protobuf field spelling respectively); no ready-backup count can be inferred. The additional diagnostic categorizes bounded provider error bodies with fixed labels, never logs raw error content, and does not widen read scope or change release gates. Live diagnostic acceptance remains pending.

Existing workspace snapshots in `src/services/backupRecoveryService.ts` are browser-local, with memory fallback, optional encryption and a partial catalog restore preview. They are not authoritative Firestore backups. The current encryption path has a built-in fallback passphrase and a plaintext fallback when Web Crypto is unavailable; a flag alone does not establish encryption. FNV-1a is not cryptographic integrity. Treat this feature as legacy and not approved for sensitive production recovery until separately hardened and end-to-end tested. No customer, staff or sales data should be exported using this path for launch certification.

Recovery options: (1) enable managed backup/PITR after explicit billing approval, then prove isolated restore; (2) separately approve a scoped, encrypted, server-side consistent snapshot with external protected storage, complete collection/record manifest, authenticated integrity, owner-held keys, retention, recovery objectives, and isolated restore with counts and financial reconciliation. Synthetic testing alone cannot satisfy live recovery. No billing, IAM, database, storage or traffic changes authorized here. Firebase consolidation remains deferred until both applications are deployed and stable; the launch recovery gate remains HOLD.
