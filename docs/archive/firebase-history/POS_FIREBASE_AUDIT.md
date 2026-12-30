# POS Phase 2B — Firebase metadata audit

The existing Cloud Run audit is independent and must not receive Firebase permissions. This proposal has no application, data, DNS, deployment, runtime credential, rules or backup mutations. The new audit uses GET only. No Firestore document content, token values, full rules content, or private key material is printed. A successful check is not release approval.

## Immediate operator read-only audit

From an authenticated POS project Cloud Shell, in a trusted checkout of this branch, run:
```bash
python3 scripts/pos-firebase-audit.py --self-test
POS_AUDIT_TOKEN="$(gcloud auth print-access-token --project=cryptic-form-279508)" python3 scripts/pos-firebase-audit.py
```
Do not enable shell tracing or paste tokens. The operator must already have the required read permissions. No cloud resources are created by these commands. A 403 is unverified, not an empty result.

## Dedicated identity proposal (not provisioned)

First verify the project number, check existing pools, providers, roles and service accounts privately, and confirm the required APIs are already enabled. Do not overwrite resources. Protect main and require review of workflow edits before granting trust. A separately approved administrator must create a dedicated pool `pos-firebase-audit`, provider `github-main` and service account `pos-firebase-audit@cryptic-form-279508.iam.gserviceaccount.com`. Do not reuse the existing POS Cloud Run audit or PBOS identity.

Use a project-level custom role with exactly these metadata permissions:
- datastore.databases.getMetadata
- datastore.backupSchedules.list
- datastore.backups.list
- firebaserules.releases.get
- firebaserules.rulesets.get

Grant a separate custom role containing only `iam.serviceAccountKeys.list` on the exact expected dedicated runtime service account `paanagam-pos-runtime@cryptic-form-279508.iam.gserviceaccount.com` (verify this principal and resource-scoped role support first). Do not grant Firestore entity read/list, any data write, backup creation/restore, secret access, owner/editor or token creator. Project-level metadata permission may reveal metadata of other databases/rulesets in the same project; the probe requests only POS resources, and any additional conditional scoping must be verified, not assumed.

Provider issuer: https://token.actions.githubusercontent.com. Map `google.subject=assertion.sub,attribute.repository_id=assertion.repository_id` and require the exact condition:
```
assertion.repository_owner_id=='332356229' && assertion.repository_id=='1472800631' && assertion.ref=='refs/heads/main' && assertion.event_name=='workflow_dispatch' && assertion.workflow_ref=='baanusiv-ui/paanagam-ai-pos/.github/workflows/pos-firebase-audit.yml@refs/heads/main'
```
Grant only roles/iam.workloadIdentityUser on the new audit service account to principalSet://iam.googleapis.com/projects/1000670241728/locations/global/workloadIdentityPools/pos-firebase-audit/attribute.repository_id/1472800631. Inspect inherited grants and conditions. Do not create JSON keys. Do not modify the existing provider.

After review, passing synthetic tests, merge, and administrator provisioning, manually dispatch POS Firebase metadata audit on main. Compare the deployed source SHA-256 with the checked-out source, with only CRLF normalization. No default database fallback. A mismatch requires review; do not deploy rules automatically.

## Runtime IAM evidence (separate operator check)

Use the existing authorized Cloud Shell principal to inspect only metadata. Confirm the candidate and live revision identities separately; the latest ready revision is not necessarily the live revision.
```bash
PROJECT=cryptic-form-279508
REGION=asia-southeast1
SA=paanagam-pos-runtime@$PROJECT.iam.gserviceaccount.com
gcloud run services describe paanagampos --project="$PROJECT" --region="$REGION" --format='json(status.traffic,status.latestReadyRevisionName)'
gcloud run revisions describe paanagampos-adc-68310b7 --project="$PROJECT" --region="$REGION" --format='value(spec.serviceAccountName)'
gcloud run revisions describe paanagampos-00009-8l5 --project="$PROJECT" --region="$REGION" --format='value(spec.serviceAccountName)'
gcloud projects get-iam-policy "$PROJECT" --format=json | jq --arg m "serviceAccount:$SA" '[.bindings[] | select(.members | index($m)) | {role,condition}]'
gcloud iam service-accounts keys list --iam-account="$SA" --project="$PROJECT" --managed-by=user --format='value(keyType)' | wc -l
```
Check command exit statuses (use set -o pipefail for pipelines). Review direct role definitions, database conditions, inherited grants, groups, deny policies and effective permissions privately; direct bindings and zero keys alone do not certify least privilege. Never impersonate a runtime identity or change its permissions without separate approval. An isolated ADC probe is a separate gate. Do not print raw service configuration.

## Recovery evidence

Report PITR status and earliest available time, schedule count, and ready/unexpired backup count for the exact database UID and location. Confirm snapshot age against the approved recovery objective. A listed backup or PITR setting does not prove recoverability. A separate, authorized isolated restore and reconciled control totals are required. No new backup or restore is triggered. Preserve the historical browser key disposition and all existing release gates.

References: https://firebase.google.com/docs/rules/manage-deploy ; https://cloud.google.com/firestore/native/docs/security/iam ; https://cloud.google.com/firestore/docs/reference/rest/v1/projects.locations.backups/list
