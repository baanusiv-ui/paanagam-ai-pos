# Paanagam POS — RECOVERY

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Restore and rollback
Identify last known-good commit and actual deployed revision. Record incident impact, preserve audit records and stop unsafe retries; avoid destructive rollback. Test database backup restoration in an isolated environment using approved access and synthetic or properly protected data. Preserve durable encryption keys and idempotency records. Verify tenant permissions, data invariants and public health after recovery. Actual backup schedule, retention, RPO and RTO remain to be verified; no backup was performed.

`.github/workflows/ci.yml` and `pos-validation.yml`; validate actual Cloud Run service/revision before any cutover. Do not modify deployment credentials or billing.
