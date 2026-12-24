# Historical POS Firebase browser identifier disposition

Date: 2026-12-13. Owner explicitly authorized only the exact verified POS historical fingerprint, accepted the documented residual risk, preserved all other scans, and authorized CI reruns. No production promotion.

## Evidence

- Security run 48972751639 at frozen release head 68310b71ca5cdc935172d1b9739e911bed991f8b found one historical gcp-api-key occurrence; current source and filename scans passed.
- Security run 49091217453 on cloud-connection PR #3 found the same historical occurrence and a separate current-source occurrence inherited from main. The current-source occurrence is NOT dispositioned and must remain detected.
- Historical firebase-applet-config.json at the reported commit identifies project cryptic-form-279508 and contains exactly one matching apiKey on line 4.
- Owner-supplied Cloud Shell metadata identifies project number 1000670241728 and resource acac8133-cc8e-4d5d-b2c6-3e7a84f23738, Browser key (auto created by Firebase). Private comparison of its key-string digest with the exact historical value returned MATCH in the owner's terminal. No key or digest included here.
- Reference evidence: https://github.com/baanusiv-ui/paanagam-ai-pos/pull/2#issuecomment-7669909948
- Firebase describes client API keys as project/app identifiers rather than authorization secrets for Firebase data: https://firebase.google.com/docs/projects/api-keys

## Scope

Only e3acda3ca50dcaab77868b5c7da95837453a41e9:firebase-applet-config.json:gcp-api-key:4 is added to .gitleaksignore. No rule disablement, path-wide exception, workflow change, scanner version change, source exception, history rewrite or credential change. New findings remain blocking, including the same identifier in current tracked source.

## Residual risk — not cleared by CI

The owner-supplied metadata lists 27 API targets and empty browserKeyRestrictions. Cloud SQL Admin, Logging and Firebase AI Logic are included; direct Generative Language API is absent. This does not establish protection against indirect AI usage, quota or billing abuse, or misconfigured authorization. Review API necessity, referrers, Rules, App Check, IAM, quotas and usage separately. The original key may still serve production and rollback clients. Earlier replacement-key candidate tests are documented in PR #2, but current replacement resource metadata, full client migration and installed-PWA refresh remain unverified. No key restriction or retirement authorized by this change. Separate incident disposition remains mandatory. Reassess before any cutover and after restriction/usage changes.

## Verification

Run unchanged application CI, POS validation and full history/current-source security scans. Record actual results; pending until CI completes. A green historical scan does not authorize merge, deployment or production traffic promotion. PR #3 must receive the source cleanup through the normal reviewed integration path before its current-source check can pass.
