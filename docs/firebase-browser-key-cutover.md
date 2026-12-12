# Browser key cutover and Cloud Run identity attachment

## Browser API key staging

The pinned POS Web SDK sends the browser key to Identity Toolkit (`identitytoolkit.googleapis.com`) for configuration and federated sign-in, Secure Token (`securetoken.googleapis.com`) for refresh, and Firestore (`firestore.googleapis.com`) via the WebChannel client. These three services are the initial restriction list. OAuth popup pages and Firebase Auth handler routes also need approved HTTPS origins and OAuth redirect configuration. They are part of the browser flow, separate from Google API key service targets. The POS initializes no Storage, Messaging, App Check, Analytics or Remote Config browser SDK. The browser makes no Cloud SQL Admin calls. Leave `sqladmin.googleapis.com` out of the proposed browser key allowlist and keep service enablement and unrelated IAM outside the key change. [Firebase API key restrictions](https://firebase.google.com/docs/projects/api-keys) · [API Keys update](https://cloud.google.com/api-keys/docs/reference/rest/v2/projects.locations.keys/patch)

Use a separate Spark staging Firebase project with Google sign-in, one Standard Native `(default)` database and a simple static HTTPS origin. The probe needs one synthetic document and no Cloud Run backend, production proxy, paid recovery, copied data, or outbound integrations. Use a second HTTPS origin for the negative referrer test. Named database routing remains covered by the emulator suite and requires an approved already-billed isolated project for a managed named-database rehearsal. Google requires billing to create a named database. [Firebase pricing plans](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans) · [Firestore pricing](https://cloud.google.com/firestore/pricing)

For the isolated project only, authorize its exact staging host in Firebase Auth and configure the Google provider. Restrict the staging key to the three API targets and the exact approved HTTPS referrers, including the Firebase Auth handler origin if the popup flow requires it. Keep the denied origin outside the key restriction and the Auth allowlist. Use the existing `scripts/firebase-browser-key-probe.mjs` to require an allowed 200 for the verified project and an origin-dependent Google 403 on the same endpoint. Set projectNumber in the private probe input if Identity Toolkit returns the numeric project identifier. The probe preserves Google's reported reason, which can be generic PERMISSION_DENIED. Use `tests/browser/firebase-key-staging.rules` in the isolated staging database and seed only `browserKeyProbe/allowed` with `synthetic: true`.

Build the standalone test page into an empty private staging site directory. Bundle `tests/browser/firebase-key-staging.mjs` using `npx esbuild tests/browser/firebase-key-staging.mjs --bundle --format=esm --outfile=STAGE_DIRECTORY/firebase-key-staging.mjs`. Copy the corresponding HTML as `index.html`. Provide `firebase-probe-config.json` next to the HTML with `projectId`, `apiKey`, `authDomain` equal to the staging project's Firebase Auth domain, and exact `allowedOrigin`. Publish only that probe directory on the approved staging origin. The key is browser-visible. Keep the configuration outside version control. Run the Google popup with an approved staging test user, force refresh, verify the synthetic read, and verify signed-in denied and signed-out requests. Record only result codes and service hostnames. Use a clean profile, without request traces containing tokens or full URLs. The standalone harness has no production API proxy.

The no-billing paanagam-pos-staging project now hosts the probe. The firebaseapp.com origin is allowed and the web.app origin is denied. Staging uses its own Standard Native default database, Google Auth provider, rules and synthetic marker. The dedicated staging account completed the hosted Google popup, forced token refresh, authenticated synthetic read, authenticated denied read and signed-out denied read. The on-page pass was independently corroborated by the staging Auth backend listing one Google-linked test account. The origin probe separately returned 200 on the allowed origin and 403 on the denied origin.

## Production key and Gitleaks

Final referrers must come from the approved production browser origins and observed Auth handler traffic. Exclude disposable PR previews, local origins and wildcard shared hosting domains. Keep `identitytoolkit.googleapis.com`, `securetoken.googleapis.com` and `firestore.googleapis.com` as the staging-proven minimum if the isolated run succeeds. Stage the no-Cloud-SQL restriction on a replacement key before changing the original. Capture the existing key resource ID, etag and restrictions in the private change record, without requesting or logging the key string. Prepare an API Keys v2 update with updateMask=restrictions, browserKeyRestrictions.allowedReferrers set to the verified exact list, and apiTargets set to the three staged services. Use the captured etag to reject concurrent changes. Verify the resulting metadata and retain the previous restriction object for authorized rollback. Set `VITE_FIREBASE_WEB_API_KEY` in every approved frontend/image build context, verify the new bundle includes the supplied production key and excludes the fallback, and smoke-test Google sign-in, forced refresh and named Firestore reads. Firebase Auth browser storage uses the key as part of its namespace, so expect a fresh sign-in during key cutover. Once verified, remove the apiKey field from firebase-applet-config.json and make the deployment-managed key mandatory for production releases. Keep the Firebase project, app and database metadata in the JSON because the server and browser also use it. Verify that a release build fails with the key unset and that its generated JavaScript contains the configured replacement and no tracked fallback. Retain the prior known-good deployment artifacts and their restricted key for the approved rollback window. Coordinate old-key retirement separately.

Redacted comparison verified that the working-tree finding and the finding introduced by commit `e3acda3` contain the same key for the same project. Keep both scans active. Removing the fallback addresses the current tree. Restricting and retiring the old key addresses credential exposure. Reachable history will still report it. Obtain separate repository-owner approval before any coordinated rewrite, and verify refs, tags, open PRs, forks and collaborator recovery first.

## Cloud Run identity attachment and rollback

Use only during a separately approved release. Capture the current service template identity, ready revision, exact traffic map and rollback revision. Stop if the traffic map differs from the expected single revision at 100%, then review the actual map before proceeding. Preserve the image and all secret mounts, integration settings and project/database selection. Create a candidate with zero traffic through a service identity update. Verify candidate readiness and review its revision diff before any traffic change. The accepted isolated verification already proved keyless ADC. Keep production WhatsApp sends outside the smoke checks.

```powershell
$project = 'cryptic-form-279508'
$region = 'asia-southeast1'
$service = 'paanagampos'
$account = 'paanagam-pos-runtime@cryptic-form-279508.iam.gserviceaccount.com'
$prior = gcloud run services describe $service --project $project --region $region --format=json | ConvertFrom-Json
$traffic = @($prior.status.traffic | Where-Object { $_.percent -gt 0 })
if ($LASTEXITCODE -ne 0 -or $traffic.Count -ne 1 -or $traffic[0].percent -ne 100 -or !$traffic[0].revisionName) {
  throw 'Review the live traffic map before proceeding.'
}
$priorRevision = $traffic[0].revisionName
$priorIdentity = $prior.spec.template.spec.serviceAccountName
if (!$priorIdentity) { throw 'Could not verify the rollback identity.' }
gcloud run services update $service --project $project --region $region --service-account $account --no-traffic
if ($LASTEXITCODE -ne 0) { throw 'Candidate revision creation failed.' }
gcloud run services describe $service --project $project --region $region --format=json
```

After approval, route only to the explicitly reviewed ready candidate using `gcloud run services update-traffic ... --to-revisions CANDIDATE=100`. For rollback, route to the saved revision and verify the effective traffic and read-only health before restoring the template identity, if required.

```powershell
gcloud run services update-traffic $service --project $project --region $region --to-revisions "$priorRevision=100"
if ($LASTEXITCODE -ne 0) { throw 'Traffic rollback failed.' }
gcloud run services update $service --project $project --region $region --service-account $priorIdentity --no-traffic
if ($LASTEXITCODE -ne 0) { throw 'Template identity rollback failed.' }
gcloud run services describe $service --project $project --region $region --format=json
```

[Configure Cloud Run service identity](https://cloud.google.com/run/docs/configuring/services/service-identity) · [Cloud Run traffic and rollbacks](https://cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration)

## Production candidate verification

The zero-traffic production candidate served the replacement key, and the prior revision remained ready at 100% traffic. A temporary, separately approved Cloud Run tag served a read-only probe using the same browser key. The approved production POS account completed Google sign-in, forced token refresh, a server read on the named Firestore database and signed-out read rejection. A separate denied HTTPS origin returned HTTP 403 from Identity Toolkit and Secure Token. The temporary referrer and Auth domain were removed, and the tag was restored to the original zero-traffic candidate. The production census still contained all 16 documents.

Browser builds now require VITE_FIREBASE_WEB_API_KEY. CI uses a synthetic value to validate the build and scan generated assets. Real deployment contexts must provide their deployment-managed browser key. The earlier reachable-history finding remains subject to the unchanged Gitleaks check and separate history authorization.
