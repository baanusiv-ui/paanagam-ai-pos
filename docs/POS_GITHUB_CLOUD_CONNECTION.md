# POS keyless Google Cloud connection

Manual read-only connectivity probe only. No deploy, secret access, API key update, Firebase access or traffic change. Independent of PBOS. No service account JSON key.

## Administrator preflight

Inspect existing pools, providers, IAM and GitHub Actions variables/environments through an authorized session. The GitHub connector cannot inspect secrets or variables metadata. Reuse a verified appropriately scoped identity rather than overwriting resources. Confirm the project number and actual service identity first:

```bash
PROJECT=cryptic-form-279508
NUMBER=1000670241728
POOL=pos-github
PROVIDER=github-main
SA=pos-github-audit
EMAIL="$SA@$PROJECT.iam.gserviceaccount.com"
gcloud projects describe "$PROJECT" --format='value(projectNumber)'
gcloud run services describe paanagampos --project="$PROJECT" --region=asia-southeast1 --format='value(metadata.name)'
gcloud iam workload-identity-pools list --project="$PROJECT" --location=global
gcloud iam service-accounts list --project="$PROJECT" --filter="email=$EMAIL"
```

Stop if the project number differs or any proposed resource exists; review existing provider conditions and IAM before reuse. Do not print service configuration, tokens or key values. Only enable APIs and create IAM resources with administrator authorization.

## New setup only after preflight and authorization

Run in the same authorized shell, with the variables above:

```bash
set -e
test "$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')" = "$NUMBER"
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com --project="$PROJECT"
gcloud iam workload-identity-pools create "$POOL" --project="$PROJECT" --location=global --display-name="POS GitHub"
gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" \
  --project="$PROJECT" --location=global --workload-identity-pool="$POOL" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id" \
  --attribute-condition="assertion.repository_owner_id=='332356229' && assertion.repository_id=='1472800631' && assertion.ref=='refs/heads/main' && assertion.event_name=='workflow_dispatch' && assertion.workflow_ref=='baanusiv-ui/paanagam-ai-pos/.github/workflows/pos-gcp-connection.yml@refs/heads/main'"
gcloud iam service-accounts create "$SA" --project="$PROJECT" --display-name="POS GitHub read-only audit"
gcloud iam service-accounts add-iam-policy-binding "$EMAIL" --project="$PROJECT" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository_id/1472800631"
gcloud run services add-iam-policy-binding paanagampos --project="$PROJECT" --region=asia-southeast1 \
  --member="serviceAccount:$EMAIL" --role=roles/run.viewer
```

If interrupted, inspect state before retrying. Do not broaden trust or grant project-wide roles. Service-scoped viewer can read more configuration than this probe prints; never share unfiltered API responses. If reusing a different verified configuration, set POS_GCP_WIF_PROVIDER and POS_GCP_AUDIT_SA as nonsecret repository variables. Verify no inherited excessive grants.

## Acceptance

After normal review and merge to main, manually dispatch POS Google Cloud connection check on main. This workflow cannot be used before it exists on the default branch. Confirm successful authentication, latest ready revision, traffic and tags. A failed run requires investigation, not broader privileges. Do not bypass the existing security gate or promote the release to enable this probe.

Separate authorization and distinct deployment identity/workflow are required for any writes. Cloud Run update permission can change traffic; a workflow guard is not an IAM boundary. API key investigation and Secret Manager operations require separate scoped access. No existing POS/PBOS runtime identity, credentials, DNS, Firebase records or traffic changed by this PR.

Reference: https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines
