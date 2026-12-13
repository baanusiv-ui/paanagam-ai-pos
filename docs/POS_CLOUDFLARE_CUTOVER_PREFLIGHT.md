# POS Netlify-to-Cloudflare cutover preflight — 13 December 2026

## Verified baseline
- Cloudflare authoritative zone 96degree.co.in: pos.96degree.co.in CNAME to paanagam-ai-pos.netlify.app, proxied.
- Netlify project paanagam-ai-pos: existing primary URL pos.96degree.co.in, current deploy ready, SSO team login configured. Preserve until rollback is no longer needed. Connected Netlify operations cannot unlink the repository; use owner dashboard if required.
- Cloudflare Git preview production builds disabled; custom preview branch allowlist, synthetic browser key and no custom domain. No production proxy enablement in this phase.
- Successful preview: https://7cecbb93.paanagam-pos-git-preview.pages.dev (deployment 7cecbb93-a71b-4db0-bab9-64a2cd4b7085, commit 69e602bf6a01a74544d74a74189d884365754a41). Git tree be3298d3aab8bb364bdb8f01fdb8ad26a997a376 equals main baba5b31309fd7d04dca84d489b40ec8217e30ae. This is source parity, not production artifact parity; the preview uses synthetic auth config and intentionally blocks /api.
- Direct upload project remains separate and has no POS custom domain. Do not repurpose or delete it without review.
- Main CI 49101978079 passed isolated Cloudflare proxy and synthetic Chromium storage recovery tests.
- Public URL retrieval from chat failed; no outage conclusion. The included smoke workflow checks the immutable preview only, without secrets or writes. A successful check does not certify login, real backend or installed devices.

## Gates before any cutover
1. Keep free-tier services and confirm quota headroom. Keep existing live traffic unchanged. Obtain independent PR review, CI clearance and separately authorized production cutover.
2. Prepare an approved production artifact from reviewed main with the approved replacement Firebase browser key from an existing authorized build environment. No historical-key fallback, no secrets in repo or chat. Verify artifact scanning and that server.mjs is absent. Keep production builds disabled until approved. Do not attach production domain to the synthetic preview artifact.
3. Validate isolated staging authentication, named database access, signed POS-PBOS export, direct POS WhatsApp configuration and installed PWA offline replay. No real messages or sales during testing. Verify same-origin cookie and redirect semantics, referrer restrictions, CORS, rate limits and receipt URLs. Existing production backup/PITR and runtime IAM gates still apply.
4. Record exact current DNS target, proxy state, TLS, Netlify deployment, live Cloud Run revision and traffic split. Confirm existing Netlify origin usable for rollback, including SSO/access implications. Capture offline queue acceptance; preserve hostname and browser storage.
5. Only in an approved window, bind production POS domain to verified production artifact, enable exact-host API proxy and migrate only the POS DNS record as required by Pages domain setup. Verify TLS, same-host login/token refresh, API health, menu/handshake, unauthenticated denial and installed-device acceptance. Do not alter Cloud Run traffic, website or PBOS.
6. Roll back immediately if any gate fails: restore exact captured POS CNAME/proxy settings and prior verified frontend, verify same hostname and queued transactions. No database restore or credential rotation as part of DNS rollback.
7. After approved stabilization, stop/unlink Netlify Git builds in its dashboard, confirm no remaining dependency, then remove netlify.toml and Netlify-specific wiring in a reviewed PR. No site deletion, account-wide GitHub app revocation or credential deletion as part of this preparation.

No DNS changes, deployment changes, production settings, Netlify disconnection, or paid features authorized by this preflight.

## Owner-directed routing migration — 13 December 2026

Owner requested moving POS hosting, redirects and webhook ingress to Cloudflare and stated POS is not live. This authorizes migration preparation and intended domain cutover, not bypassing existing security gates, publishing unverified credentials, or changing Cloud Run traffic.
- Current source exposes one explicit webhook path: GET/POST /api/webhooks/whatsapp. Existing Netlify rewrites /api/* to the fixed Cloud Run origin and /* to SPA index.html. Existing Pages Worker covers both through the /api prefix and Pages Assets fallback; no separate provider callback URL is required when the same POS hostname is retained.
- Preserve direct Cloud Run callback until Meta configuration and verification are confirmed; do not change website or PBOS callback URLs. Use the exact POS domain path for future POS ingress only after routing verification. No new webhook secret or provider credential is needed for an edge proxy. Raw request body, signature and challenge query must survive; backend remains responsible for verification, idempotency and persistence. Added synthetic GET challenge, raw POST, rejection and redirect regression checks.
- Successful immutable preview smoke workflow 49111416390. Cloudflare production config has no environment variables, production deployments remain disabled, and preview builds use a synthetic browser key. Do not attach POS domain to a synthetic build. Need an approved restricted replacement browser build input and protected release review. The existing Netlify site also has SSO access controls; do not unintentionally remove the current access boundary. No actual cutover or provider setting change in this commit.
