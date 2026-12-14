# Opening rehearsal and production approval

The target is project `cryptic-form-279508`, database `ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3` (Singapore, Enterprise Native). Greenfield status awaits the outlet owner and an independent reviewer. Two live inventory storage keys were attributed to the same AI Studio development origin in separate Chrome profiles. Preserve both profiles. Have the device owner identify the preview and its branch in its original authenticated context. Require a privately reviewed disposition before closing the source inventory. Preserve the 13 audit documents and the three existing WhatsApp and Intelligence documents throughout.

## Runtime identity and ADC

Prepare a dedicated account named `paanagam-pos-runtime@cryptic-form-279508.iam.gserviceaccount.com`. Approve account creation and Cloud Run revision attachment separately. Use the attached identity through ADC, without a key file, embedded token, or shared Compute Engine default identity. Give the release operator service account act-as access on that account only. Keep Rules, recovery, IAM administration and user provisioning with separate operators.

Draft a database-conditioned custom data role with `datastore.databases.get` for transactions and `datastore.entities.get`, `list`, `create` and `update` for the supported data operations. Bind at project level with condition `resource.name == 'projects/cryptic-form-279508/databases/ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3'` and verify the actual permission checks. Test denied access to other databases and writes from the wrong identity in staging. Give Firebase Auth user lookup (`firebaseauth.users.get`, used for token revocation checks) separately at the project level. Grant Secret Manager accessor on individual secrets only if the approved deployment uses those secrets. IAM authorizes server access independently of Firebase rules. Review inherited permissions and approval before replacing the current attached identity. [Firestore IAM](https://cloud.google.com/firestore/docs/security/iam) · [Cloud Run service identity](https://cloud.google.com/run/docs/securing/service-identity)

Run `npx tsx scripts/firebase-adc-probe.ts` independently of the Firebase CLI session. From a reviewed Cloud Run verification execution, set `POS_EXPECTED_RUNTIME_ACCOUNT` to the approved account and run the same probe with Cloud Run service environment present. It checks metadata identity, obtains an ADC token in memory and runs a fieldless limited query against the named database. Record the revision and result. Local ADC in the preparation workspace failed before Firestore was contacted.

## Browser API key staging acceptance

Use a separate staging key and Firebase project, with the approved staging HTTPS origin listed explicitly. For production, list the verified production HTTPS origins explicitly. Use a separate development key for local requests. Avoid shared-hosting wildcards. Start with Identity Toolkit, Secure Token and Firestore. Add other Firebase endpoints only when a browser trace establishes a required dependency. Leave Cloud SQL Admin out of the proposal. Verify project-wide Cloud SQL dependency inventories before any separate change to IAM or API enablement. [Firebase API keys](https://firebase.google.com/docs/projects/api-keys) · [Google Cloud API key restrictions](https://cloud.google.com/api-keys/docs/add-restrictions-api-keys)

| Staging exercise | Required evidence |
| --- | --- |
| Approved origin | Google sign-in, reload and token refresh complete; observe only sanctioned browser API targets with keys and tokens redacted. |
| Staff and owner | Allowed Firestore reads, denied cross-branch reads, denied self-promotion and signed-out access; confirm named database routing. |
| Unapproved origin | The same key is refused by Google on an isolated origin for a supported request; retain only status and service name. |
| Direct WhatsApp and Intelligence | Confirm backend health and approved sandbox behavior; keep production sends and callbacks outside the staging test. |
| Cloud SQL | Complete the staging flows with Cloud SQL Admin absent and have the deployment owner review service dependencies before authorizing a restriction change. |

Existing emulator and browser suites use synthetic credentials. Live restricted-key dependency validation needs an approved staging project, origins and key.

## Named rules and rollback

Antigravity should use these commands only after protected merge and separate rules deployment approval for the exact merged commit. Verify the active rules release and archive its ruleset. Compare the captured release again immediately before deploying. The root production configuration has one named Firestore rules target. The loopback emulator configuration rejects deployment.

```powershell
$project = 'cryptic-form-279508'
$db = 'ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3'
node --test tests/firebase-config.check.mjs
if ($LASTEXITCODE -ne 0) { throw 'Firebase configuration check failed' }
$release = "projects/$project/releases/cloud.firestore/$db"
$uri = "https://firebaserules.googleapis.com/v1/$release"
$headers = @{ Authorization = "Bearer $(gcloud auth print-access-token)" }
$before = Invoke-RestMethod -Method Get -Uri $uri -Headers $headers
$rollbackRuleset = $before.rulesetName
if ($before.name -ne $release -or $rollbackRuleset -notlike "projects/$project/rulesets/*") { throw 'Unexpected rules release' }
$archive = Read-Host 'Absolute path in the approved private change archive'
$priorRules = Invoke-RestMethod -Method Get -Uri "https://firebaserules.googleapis.com/v1/$rollbackRuleset" -Headers $headers
@{ release = $before; ruleset = $priorRules } | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $archive
if ((Invoke-RestMethod -Method Get -Uri $uri -Headers $headers).rulesetName -ne $rollbackRuleset) {
  throw 'Release changed after capture'
}
firebase deploy --config firebase.json --only firestore:rules --project $project
if ($LASTEXITCODE -ne 0) { throw 'Rules deployment failed' }
Invoke-RestMethod -Method Get -Uri $uri -Headers $headers
```

If rollback is approved, use the previously archived ruleset identifier. Check that the current release is the ruleset deployed by this change before rolling back. Re-run authorized and denied access smoke checks after verifying the restored pointer.

```powershell
$body = @{
  release = @{ name = $release; rulesetName = $rollbackRuleset }
  updateMask = 'rulesetName'
} | ConvertTo-Json -Depth 3
Invoke-RestMethod -Method Patch -Uri $uri -Headers $headers -ContentType 'application/json' -Body $body
if ((Invoke-RestMethod -Method Get -Uri $uri -Headers $headers).rulesetName -ne $rollbackRuleset) {
  throw 'Rollback verification failed'
}
```

[Named database rules](https://firebase.google.com/docs/firestore/security/get-started#deploying_rules) · [Firebase Rules release patch](https://firebase.google.com/docs/reference/rules/rest/v1/projects.releases/patch)

## Recovery budget and rehearsal

Approve delete protection first. Price a short-retention weekly backup as the lowest-frequency candidate, with a quoted recovery point of up to seven days. Approve a daily schedule or PITR if that recovery point is insufficient. Let the first managed backup finish before opening and restore it into a new isolated database with no production callbacks or integrations attached. Record restore time and compare all existing document IDs and content hashes privately, plus index and rules readiness. Set a review date to retire the isolated restore after sign-off. Budget for Singapore Enterprise backup GiB-month, restore GiB, restored database storage and operations, and separate PITR storage if approved. Use actual billable database size and current SKU pricing. A synthetic emulator export/reimport does not establish managed recovery. [Enterprise pricing](https://cloud.google.com/firestore/enterprise/pricing) · [Backups and restore](https://firebase.google.com/docs/firestore/backups) · [PITR](https://cloud.google.com/firestore/docs/use-pitr)

## Private opening evidence and activation

Use `npx tsx scripts/pos-opening-rehearsal.ts --plan MANIFEST` offline. Have the independently enrolled outlet owner and reviewer each sign the UTF-8 bytes of `paanagam-pos-opening-v1:` followed by the manifest digest. Keep private signing keys and source files outside the repository. Run `--stage MANIFEST APPROVALS TRUSTED_PUBLIC_KEYS` only in the loopback demo emulator. Rehearsal writes a single create-only transaction in the dedicated rehearsal namespace. Exact replay checks the signed evidence and rows. An administrator can still change emulator data. For real opening evidence, approve retention-controlled storage or an equivalent immutable record with independent custody, containing the signed canonical manifest, approvals, independent control totals and write receipt.

Before production activation, independently reconcile approved products, recipe versions, lots, inventory values and balanced financial evidence, including confirmed zero balances. Verify staff UID, role and branch roster, document disposition for all browser sources, freeze legacy browser inventory writers, and verify offline checkout handling. Require replay, contention, branch isolation, inventory and journal atomicity checks in staging and a separately reviewed production promotion. Shared checkout and shared procurement and stock-audit posting still enforce their emulator fences. The rehearsal is deliberately isolated from operational POS state and does not authorize lifting those fences. Keep existing direct WhatsApp and Intelligence paths in the production acceptance checklist.
## Credential closure and staging probe

Use an approved isolated Firebase staging project and two exact HTTPS origins. Store a private JSON with `projectId`, `apiKey`, `allowedOrigin` and `deniedOrigin`. Set `POS_BROWSER_TOOL_PATH` to the installed Playwright module, then run `node scripts/firebase-browser-key-probe.mjs PRIVATE_STAGING_CONFIG`. Use a fresh Chromium profile. The script serves an in-memory page for each origin and contacts only the Identity Toolkit public project config endpoint. It requires a 200 with the expected staging project and Auth authorized domain, then a 403 with Google's explicit HTTP referrer rejection. It retains no browser state and reports only the pass status or failed phase. Follow with real staging Google sign-in, token refresh and named Firestore reads using approved test users. The first probe covers the key's referrer restriction only. [Identity Toolkit project endpoint](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/TopLevel/getProjects)

The redacted scan shows one finding in the current tree and one in reachable history, both the Firebase web config line. Review the restrictions even though Firebase web keys are public identifiers. For production, keep explicit HTTPS referrers and only staging-proven service targets; leave Cloud SQL Admin out of the proposed list. Use the VITE_FIREBASE_WEB_API_KEY Docker build argument for Cloud Run and the matching Vite build variable for frontend deployment contexts. It overrides only the browser key for the configured Firebase project. The staging deployment must already target the isolated staging Firebase project before applying its key. The checked-in fallback preserves existing builds until deployment settings are verified. Verify the staged build, Google sign-in, refresh, and Firestore flows with a restricted replacement. Once those settings are available, remove the checked-in value and verify failure behavior when the build setting is absent. Confirm the production origin inventory before switching clients and restricting or retiring the old key. Historical exposure remains visible to the full-history scanner after source removal. Any reachable-history cleanup needs separate repository-owner approval and coordination across branches and tags. Keep the finding and current checks active until remediation is verified. [Firebase API keys](https://firebase.google.com/docs/projects/api-keys)
