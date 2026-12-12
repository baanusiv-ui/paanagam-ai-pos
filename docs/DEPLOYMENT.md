# Paanagam POS — DEPLOYMENT

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Existing release process
`.github/workflows/ci.yml` and `pos-validation.yml`; validate actual Cloud Run service/revision before any cutover. Do not modify deployment credentials or billing.

## Gates
Use current-head CI/security evidence, configuration validation and reversible release plan. Preserve DNS, account ownership and secret values. Do not enable paid plans or change live credentials without explicit approval. Verify live health and critical read-only routes after approved releases; record SHA, revision, timestamps and rollback target. Never infer a live deployment from a repository commit.

## Guarded Cloud Build candidate process

The default Cloud Build configuration builds and publishes the container artifact only. It does not deploy a service. The artifact image name is not the existing Cloud Run service name. Explicit candidate creation requires `_DEPLOY_CANDIDATE=true` and `_TARGET_SERVICE=paanagampos`, and checks the existing service in project `cryptic-form-279508`, region `asia-southeast1`. Verify that service identity through authorized Cloud Run access before enabling candidate creation. The build requires the approved browser build key; never use the historical key as a fallback. Candidate creation uses `--no-traffic` and does not intentionally replace service environment variables, scaling parameters, IAM, or secrets. Existing triggers and permissions must be reviewed before using this path.

Before candidate creation, capture the current traffic map, revision readiness, effective runtime identity, image digest and secret binding names (not values). After creation, confirm the traffic map is unchanged and verify candidate readiness. A green build or preview does not establish production authorization, authenticated POS-PBOS export availability, WhatsApp delivery, printer functionality or installed Android PWA acceptance. Do not change DNS or traffic until current-head CI, security clearance, runtime verification and owner release approval are recorded. Keep Firebase configuration and existing credential values unchanged in this phase. See also `docs/pos-key-retirement.md` for the historical-key release blocker.
