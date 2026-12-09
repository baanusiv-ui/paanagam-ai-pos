# Paanagam POS — DEPLOYMENT

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Existing release process
`.github/workflows/ci.yml` and `pos-validation.yml`; validate actual Cloud Run service/revision before any cutover. Do not modify deployment credentials or billing.

## Gates
Use current-head CI/security evidence, configuration validation and reversible release plan. Preserve DNS, account ownership and secret values. Do not enable paid plans or change live credentials without explicit approval. Verify live health and critical read-only routes after approved releases; record SHA, revision, timestamps and rollback target. Never infer a live deployment from a repository commit.
