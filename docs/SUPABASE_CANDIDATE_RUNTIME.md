# Supabase candidate runtime — POS

Official SDK and pg dependencies are pinned with registry integrity lock under supabase-runtime. Install both root and nested locked dependencies; build the independent candidate with `npx --no-install vite build --config vite.supabase-candidate.config.ts`. The output is dist-supabase-candidate and is separate from the existing Firebase build. The entrypoint is `node supabase-runtime/launch.mjs` from the repo root; it binds loopback only. Do not expose the candidate on a live PWA origin or reuse the old service worker.

The candidate uses email/password and Google PKCE, invitation token-hash verification, TOTP MFA enrollment/challenge, online getUser plus verified getClaims, and the existing private membership resolver. Public registration is not offered. Verified administrators can access the POS invitation/approval API and status UI. Browser receives only the project publishable key. Session storage is tab-scoped; never copy access/refresh/provider tokens into logs. The server performs scope validation and rejects public, wrong-app and stale/invalid tokens. The SDK adapters are not a replacement for real session and revocation acceptance.

Required server-only runtime configuration: PAANAGAM_SUPABASE_CANDIDATE=1, SUPABASE_PUBLISHABLE_KEY, POS_SUPABASE_DATABASE_URL (dedicated direct project connection with TLS), SUPABASE_DATABASE_CA. Store secrets in an approved secret manager. Do not put them in git, shell history, chat, browser env, build output or logs. No postgres/admin database credentials. Startup requires exact role paanagam_pos_runtime, no superuser/BYPASSRLS, correct schema and opening scope, no other application schema usage, and broker execution only. Dedicated runtime role provisioning and narrowly scoped resolver/management permissions remain a release gate; existing auth tables are managed by Supabase and must not be altered to bypass access controls.


Fresh start is owner-approved: no historical business-record import. This candidate does not include the whole POS/PBOS business application. Remaining database repository ports, fine-grained permission checks, opening master approval, offline recovery, WhatsApp separation and production acceptance must still pass. No change to Firebase production, cloud traffic, billing, or existing provider credentials.

Opening is limited to the existing verified owner with a live TOTP-bound session.
Provision a unique random 32-byte key per app in the deployment secret store as
POS_OWNER_BROKER_KEY_HEX (lowercase hex). A privileged provisioning job
must bind the matching bytes to pos.owner_broker_key.material without logging.
Keep the raw resolver revoked. The server signs only after SDK verification.
Proofs permit a repeated membership check for up to 20 seconds, confer no DML,
and recheck live session and membership every time. The signer is trusted.
Rotate by stopping the candidate, replacing both copies and restarting.
For IPv4 set POS_SESSION_POOLER_HOST to the verified Mumbai session pooler
and use the project-qualified runtime username on 5432 with matching trusted CA.
Disable the candidate and revoke broker EXECUTE to roll back. Keep LOGIN disabled
until hosted acceptance. No staff invitations, OAuth or Auth admin secret required.
