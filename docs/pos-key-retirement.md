# POS hosting cutover and browser key retirement

## Netlify previews

The post-removal build requires VITE_FIREBASE_WEB_API_KEY. Reproducing the build without it yields the expected build-time error. The hosted preview status reports failure, but the Netlify build log and context variable settings have not been verified. Supplying a key alone would leave the build pointed at the production Firebase project, and the existing Netlify route forwards /api calls to production Cloud Run.

Cloud Run is the verified production host. GitHub browser regression and the isolated Firebase Hosting test cover this PR's browser acceptance without a Netlify PR deployment. The repository skips Netlify deploy-preview builds. The Netlify site owner should also disable Deploy Previews in project settings and audit previously published preview URLs. Skipping new builds does not remove old deploys or change the Netlify production context. If visual previews are needed later, use a separate site and only the staging Firebase project metadata, restricted staging browser key, exact HTTPS referrers and Auth domains, synthetic records, and isolated or stubbed APIs. Block all production HTTP endpoints in its acceptance tests. [Netlify Deploy Previews](https://docs.netlify.com/deploy/deploy-types/deploy-previews/)

## Dependencies still blocking retirement

- Both production Cloud Run service URLs and paanagampos.ai.studio serve a browser bundle containing the old key. The tagged candidate bundle contains the replacement. The old Cloud Run revision and its artifact remain the rollback target.
- The only registered Firebase web app returns the old key from its SDK config. Inventory generated SDK config consumers, Hosting reserved configuration and Auth helper behavior before retirement. Verify the web app metadata and Google sign-in against the replacement after any authorized configuration change.
- The custom POS domain, Netlify site, and old Netlify PR preview return HTTP 401 externally. Their owners must verify the served bundles and disable or replace any old-key deployment. Ask owners of each separately authorized AI Studio development, preview and mobile origin whether it still uses the key. Auth authorization alone does not establish key usage.
- Review published artifacts, build variables and old site releases; include managed checkout devices, installed PWAs, offline service-worker caches and long-lived tabs. Let the normal refresh process update the bundle. Have operators reopen the app and sign in again without clearing browser data that could contain unsent checkout commands.
- The seven-day Cloud Monitoring query completed across all returned pages. The old credential recorded 89 Identity Toolkit and 56 Secure Token HTTP 200 requests. There were also 19 HTTP 403 requests spread across Maps-related endpoints and Generative Language. None succeeded in this sample. Treat unknown callers and unobservable clients as unresolved. Recheck per-key counts by service and status across the rollout and rollback windows, for at least one representative operating cycle with all enrolled terminals online. [Cloud API monitoring](https://cloud.google.com/apis/docs/monitoring) · [Filtering API metrics by credential](https://cloud.google.com/blog/topics/developers-practitioners/api-keys-are-open-secrets)

## Approved change window only

Capture the service etag, effective revision map, immutable image digests and baseline health and error rates. Verify prior revision paanagampos-00009-8l5 is ready at 100%, target paanagampos-key-1bc3b47 is ready at 0%, and the current service identity and temporary allowlist cleanup match the approved baseline. The latest ready revision can be the former verification probe. Always use explicit revision names.

Run the change in a quiet window with an approved POS operator and rollback owner. Record read-only baseline health on each supported origin, the exact named database, and the 16-document census. Check direct WhatsApp and Intelligence status without sending messages or writing configuration. Keep shared transaction gates in place. Confirm build platform configuration for any future rebuild requires VITE_FIREBASE_WEB_API_KEY. Do not route traffic to the candidate until the release owner approves.

```powershell
gcloud run services update-traffic paanagampos --project cryptic-form-279508 --region asia-southeast1 --to-revisions paanagampos-key-1bc3b47=100
```

Verify the effective map, HTTP health and immutable browser assets on each supported origin. In a clean browser verify Google sign-in, forced refresh and the named Firestore read, then verify returning users and a managed PWA after a normal reload. Confirm denied origins remain rejected and compare Auth, backend 5xx and integration health with the baseline. Roll back immediately on a routing mismatch, sign-in or refresh regression, failed authorized read or integration health regression. Leave the old key active throughout rollback eligibility.

```powershell
gcloud run services update-traffic paanagampos --project cryptic-form-279508 --region asia-southeast1 --to-revisions paanagampos-00009-8l5=100
```

Verify rollback traffic, health and working Auth with the prior artifact. Retire the old key only after separate approval, successful cutover, cleared dependency inventory, and an observed window without legitimate old-key traffic. Before retirement identify a known-good replacement-key revision for rollback, so recovery no longer relies on the old key. [Cloud Run traffic and rollback](https://cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration)

## Historical Gitleaks remediation

The current source clears Gitleaks. Reachable history retains the old value introduced in e3acda3. Keep the existing scanner unchanged. After the old key is retired, obtain separate repository-owner approval and coordinate a write freeze, branch protections, open PRs, forks, and collaborator recovery.

Capture a private encrypted backup of all refs and verify it with git bundle verify and a restore into a disposable clone. Use a fresh mirror in an isolated private workspace. Feed git-filter-repo --sensitive-data-removal --replace-text an exact literal replacement file supplied privately by the operator, scoped to the confirmed old value. Preserve the configuration file and unrelated edits. Never print or commit the replacement file. Compare every branch and tag against its original ref: verify identical tip trees apart from the exact redaction, preserve development changes and merge relationships, reconcile commit mappings and track signatures that need re-signing. Run git fsck, the full existing scans, and regression suites in the mirror before seeking approval to publish. Coordinate annotation and release changes, affected PR references and cached views with GitHub, and have collaborators re-clone or rebase without reintroducing old history. Keep the verified backup private until the recovery window ends. [GitHub sensitive data removal](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)

## 11 December 2026 verification

The PR security workflow at d845d1e63f18fbeb77c00026f2d6263262523f67 reports one history finding, rule gcp-api-key, at firebase-applet-config.json line 4 in e3acda3ca50dcaab77868b5c7da95837453a41e9. The tracked filename and current-source checks passed. The supplied b8a594ea514ff44cadb5342986c68b1eac6e22ed SHA was unavailable through the repository and was not the commit reported by this workflow. An in-memory equality check matched the flagged browser configuration value to the JavaScript entry currently served by the canonical Cloud Run URL. The old key remains a live deployment dependency. Firebase browser keys identify the project and do not replace Auth or Firestore authorization. API restrictions still matter for quota and any additional permitted APIs. [Firebase browser API keys](https://firebase.google.com/docs/projects/api-keys)

Unauthenticated Firestore collection reads for users, sales and admins on the exact named production database returned HTTP 403 PERMISSION_DENIED. No live write was attempted. The repository's named-database configuration and emulator cover proposed rules and branch authorization. Use authorized read-only Cloud Console or Cloud APIs to compare the deployed rules and effective IAM before signing off production access.

The standalone cloudbuild.yaml Docker step omits Dockerfile's VITE_FIREBASE_WEB_API_KEY build argument. A runtime environment variable alone cannot populate the compiled browser bundle. Keep that legacy build path out of the release until its owner verifies a deployment-managed build input and a zero-traffic build with the approved replacement. Do not copy the historical value into build settings or commit a fallback.

Before retirement, have an authorized operator privately match the historical browser value and the replacement to their API Keys resource names, record their current API and referrer restrictions, and refresh the credential-filtered usage report. Verify the configured build input on each approved origin. For each enrolled Android PWA, record the deployed bundle version, normal reload and sign-in or token renewal outcome, and offline synchronization evidence from an approved isolated rehearsal. Preserve queued transactions and service-worker storage. Keep retirement blocked while any deployment still serves the old key or any legitimate Auth or Secure Token traffic depends on it.
