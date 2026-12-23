# POS Google-only dashboard · independent review

Reconciled with main 5ae1bb0 including PRs #88–#91. This supersedes the optional owner path from PR #77 (d68ac0a). It reuses its proof, session policy, browser, HTTP, authorization, database adapter, proposal and tests. Do not merge #77 separately. No PBOS code or policy changes.

## Activation prerequisites

The required MFA path keeps private-browser opt-in, authorized direct purchases with optional supplier invoices and the finance projection. Google-only sessions ignore that storage preference. The operational allowlist below applies only to verified, pinned Google owners at actual AAL1.

The default and recovery setting is `POS_OWNER_AUTH_POLICY=required`. No hosted SQL, live identity linkage or deployment was performed. The Google-only policy is restricted to the hosted preview. Never enable it on a staff service.

1. Verify the two approved existing owners independently. Obtain each existing Supabase user UUID and immutable Google subject through a trusted private process. No submitted email, OAuth metadata alone, browser-supplied subject or first-login link counts as approval. Both users must already have exactly one corresponding verified Google identity and an active Valayapatty owner membership. If either link is missing, stop. This PR does not create accounts or link identities. The two normalized email digests in the proposal restrict operator input to the owner-approved addresses. They are identifiers, not secrets.
2. Review [the exact PostgreSQL proposal](../supabase/operations-proposals/google-owner-broker.sql) with the shared database maintainer. After separate approval only, install as the trusted database owner with access to existing private POS and Auth relations, pgcrypto in extensions and forced RLS support. Keep pos_google outside exposed schemas and outside POS inventory dumps. No new runtime grants to Auth, membership, broker key or other apps. The private session tables are disposable. Preserve the two approvals separately under restricted access for disaster recovery.
3. For initial provisioning only, execute the following parameterized statements in one private admin transaction. Bind UUID and Google subject for each approved owner as parameters 1–2 and 3–4. Require two inserted rows and a single true readiness result before commit. Roll back otherwise. Never paste values in PRs, logs or chat.

```sql
BEGIN;
INSERT INTO pos_google.approved_owner(user_id,google_subject,email_digest)
SELECT u.id, i.provider_id, encode(sha256(convert_to(lower(u.email),'UTF8')),'hex')
FROM (VALUES ($1::uuid,$2::text),($3::uuid,$4::text)) AS pin(uid,subject)
JOIN auth.users u ON u.id=pin.uid
JOIN auth.identities i ON i.user_id=pin.uid AND i.provider='google' AND i.provider_id=pin.subject;
SELECT pos_google.ready();
-- COMMIT only after both checks, otherwise ROLLBACK.
```

4. Verify the existing Google Web client ID exported by google-session-policy.mjs matches the approved Google Cloud client and Supabase Google provider. Keep provider nonce validation on. Verify both exact Authorized JavaScript origins on the same pinned Google Web client, `https://paanagam-pos-supabase-candidate.onrender.com` and `https://pos.96degree.co.in`. Do not authorize wildcard origins. Confirm provider settings prevent unwanted account creation. The broker refuses an unknown identity before signInWithIdToken and checks the returned user again. No provider or global MFA configuration changes are included.
5. After approval only, keep the existing isolated candidate configuration, broker key, verified TLS database role, `PAANAGAM_SUPABASE_CANDIDATE=1`, `POS_EXPRESS_CANDIDATE=1`, Render-supplied `RENDER=true`, Node 22+ and locked npm installs. Set `POS_GOOGLE_OWNER_ORIGIN=https://paanagam-pos-supabase-candidate.onrender.com`, `POS_OWNER_AUTH_POLICY=google_only` and leave the old PKCE preview off. No Google client secret belongs in this app. Startup requires both pins to pass readiness. The isolated lockfile pins google-auth-library 11.4.1.
6. Confirm config reports ownerPreview and the expected public Google client ID. Release must show webBilling, desktopBilling, receiptWorker and exchangeWorker false. On Windows and Android verify only Continue with Google appears, both owners see dashboard, stock, purchase preview and reports, refresh works, sign-out removes access and foreign identities fail. Never perform a hosted transaction as a smoke test.

## Security boundaries

- Google Identity Services uses the pinned audience and a hash of a fresh server nonce. A short-lived Secure, HttpOnly, SameSite=Strict host cookie binds the challenge to one browser. Same-origin JSON POST, fixed Origin, Fetch Metadata, bounded body, per-process budget and shared per-operation limit of 30 per minute. A new challenge in another tab replaces the cookie. Retry with a new challenge after five minutes.
- Atomic reservation precedes Google verification. The same signed token and raw nonce go to an isolated Supabase SDK client only after matching verified email, pinned subject and live membership. Completion rechecks session and identity in a single transaction. Never log requests, headers, credentials, tokens or SQL bind values. Expired rows are pruned on subsequent traffic.
- Supabase AAL1 remains AAL1. Only the exact minted session can use the binding. The tab uses separate sessionStorage. Renewed tokens must retain the session ID and cannot extend the original binding beyond Google expiry or one hour. Session existence, online user and live membership are checked on every request. Sign-out uses the SDK local scope, session removal invalidates lookup. A previously rendered dashboard is rechecked on focus, pageshow and every minute.
- The app checks live owner membership without creating a register mirror. A retired CASHIER record (active exactly false, same UID and outlet) is separate from the broker-verified owner role. An inactive outlet, disabled OWNER record, active conflicting role or mismatched identity still denies workspace and inventory access. No shift is required. POST /api/candidate/cashier with op workspace returns HTTP 409 REGISTER_MEMBERSHIP for register record conflicts. Staff deployments and PBOS remain independent.

## Operational permissions

| Operation | Google policy |
| --- | --- |
| Workspace, billing menu, ingredients, balances, movements, purchase history | Scoped reads only |
| Direct purchase preparation | Existing ingredients only, signed preview, optional supplier invoice under #89 |
| Confirmation | Explicit Confirm, same owner, outlet, session, baseline, supplier revision and exact draft. Both Google binding and original Auth session must be under five minutes old. Renewing a token does not reset either clock. |
| Investments and Expenses, supplier credit at purchase, consolidated cash flow | Finance list and existing receipt projections only. Credit at purchase does not establish the current unpaid balance. |
| Other operations | Denied, including master changes, stock adjustments, finance writes, attachments, register, printer, payments, refunds, roles, accounts and desktop. WhatsApp and PBOS workers stay off. |

Before considering activation verify the existing POS broker key, membership and checkout document permissions, reconciled inventory baseline, then review supabase-runtime/finance.sql and supabase-runtime/inventory_import.sql in that order before the private proposal. This is a first-install proposal. Do not rerun over an existing schema. Confirm that the encrypted backup and restore plan covers pos_google.purchase_evidence and the owner pins separately from ephemeral sessions.

The signed purchase wrapper checks live identity, binding age and a short server proof. A unique preview digest and audit ID protect immutable evidence. Evidence, existing invoice checks, receipts, inventory journals, movements and lots commit together or roll back. No manual finance entry is created. After an uncertain result check purchase history before retrying. Test only against the isolated fixture.

## Rollback

Restore `POS_OWNER_AUTH_POLICY=required`, leave the PKCE preview disabled and restart the approved candidate revision under change control. No Google routes are mounted in required mode. Confirm PR #86 enrollment and existing authenticator verification, AAL2 and fresh owner membership. Verify previous AAL1 Google sessions are refused and billing holds are unchanged. If rolling back the binary, use the last reviewed main revision 5ae1bb0. Keep all factors and users intact. No database downgrade is needed. Retain purchase evidence and posted inventory. Required mode restores the existing MFA owner purchase permissions. Allow bindings to expire before reactivation. Do not restore a database or change global MFA.

## Evidence

Run `npm run lint`, `node scripts/build-isolated-pos.mjs` and the candidate Vite build. The browser CI job runs scripts/browser-google-owner.mjs and scripts/browser-owner-mfa.mjs. The isolation workflow runs tests/owner-dashboard-boundaries.check.mjs plus the PR #77 suites against an isolated PostgreSQL 17 service. Signature tests use a local ephemeral signer and the actual library. GIS and Supabase are simulated in Chromium. Provider configuration, live identity links and live device acceptance remain unverified.

References: [Google ID verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), [Google setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid), [Supabase Google sign-in](https://supabase.com/docs/guides/auth/social-login/auth-google).

## Login diagnostics for both POS hosts

Keep POS_GOOGLE_OWNER_ORIGIN set to the reviewed Render origin. The two exact HTTPS origins above are compiled into the server allowlist. The custom-domain proxy must preserve Origin, Sec-Fetch-Site, Cookie and Set-Cookie. No forwarded host is trusted for authorization. Each browser must finish sign-in on the same origin that issued its challenge. Reload open tabs after upgrading to request a new origin-bound challenge.

- ORIGIN_DENIED or SITE_DENIED indicates the origin or same-origin fetch check failed. Check proxy behavior before changing any provider configuration.
- GIS_LOAD, GIS_INIT or GIS_TIMEOUT indicates a script, initialization or startup failure. Check the pinned client and its authorized JavaScript origins. Keep CSP restrictions intact.
- COOKIE_MISSING indicates the host-only cookie was absent or ambiguous. Retry on the same tab with site cookies allowed.
- CHALLENGE_INVALID or CHALLENGE_EXPIRED requires a new challenge. The browser measures elapsed time, while the server and database enforce absolute expiration.
- SESSION_STORAGE or SESSION_INSTALL requires working tab storage. SESSION_CHECK indicates a session check or sign-out problem.
- EXCHANGE_DENIED deliberately hides account details. Server diagnostics record a fixed stage only, covering reservation, Google verification, owner check, provider exchange, signed session proof or binding. Never collect URLs with parameters, headers, raw exceptions, provider responses or credentials.

After separately approved deployment, verify each origin independently in a fresh tab with an approved owner. Check dashboard access, refresh and sign-out. Confirm release holds without posting any test transaction. No SQL, key rotation or factor changes are required.
