# Paanagam POS — SECURITY AUDIT

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Mandatory coverage (all initially NOT VERIFIED for this baseline)
| Check | Evidence required |
|---|---|
| Exposed DB credentials, .env, hardcoded keys | Secret scan of working tree, build output and Git history; rotate confirmed exposed secrets |
| Weak auth, unprotected admin and debug routes | Negative unauthenticated and role tests |
| Client-only authorization, cross-user access, open database or storage | Server/tenant negative tests and deployed rules/policy review |
| Logs, errors and frontend bundles | Redaction and artifact scan; no stack traces or private tokens |
| SQL/NoSQL injection and missing validation | Parameterization and invalid payload regression |
| Webhooks, uploads, SSRF, replay and rate limits | Negative security and concurrency tests |
| Dependencies and supply chain | Dependency audit and CI review |

Track each finding with severity, file/route, reproduction in authorized test environment, fix, regression, evidence SHA, status and owner. Never label all vulnerabilities sealed without evidence.

The security specification and rules must be compared before claiming enforcement. Existing owner bootstrap and legacy integration naming need review; no changes made.

## 2026-12-09 — public artifact security gate
Added a fail-closed scan of browser-published assets after production builds. It checks high-confidence private credential formats and Supabase service-role JWT claims, without logging credential values. Public Firebase configuration and Supabase anon/publishable keys are not rejected by this gate. This supplements, not replaces, source/history scanning and runtime access verification. CI execution and results must be verified on the new commit.

## 2026-12-09 — global dataset authorization
Unpartitioned telemetry, analytics, and mediated snapshot endpoints now require an administrator; branch managers and cashiers may not access or overwrite global datasets until tenant-partitioned persistence is implemented. Order inbox reads are branch filtered; legacy integration writes are administrator-only. Receipt consent requires a boolean true. Added negative HTTP regression tests. Operational impact: existing non-admin clients that previously pushed global telemetry must use the authorized integration or a future partitioned API. No production deployment claimed.

## 2026-12-09 — Firestore financial authorization
Petty cash and journal creation now requires active assigned staff, same branch and authenticated creator/poster UID; pending petty cash cannot claim to be posted already. Financial reads/approvals use assigned branch scope except global administrators. Added emulator positive and negative tests. Client queries must include required branch scope for non-admin reads; live Firestore rules have not been deployed or verified. This does not replace trusted server-side journal generation or verify transaction provenance.
