# POS Phase 3 — Integration and opening acceptance

Planning target: 20 December 2026. Production release HOLD. Baseline `baba5b31309fd7d04dca84d489b40ec8217e30ae`; no traffic, rules, data or credentials changed by this documentation.

## Evidence at 13 December 2026

| Gate | Evidence | Disposition |
| --- | --- | --- |
| Repository/security | Consolidated main; CI/security successful; protected main. PR #4 synthetic and CI checks passed. | PR #4 has an approval recorded; protected merge requirements and keyless metadata workflow execution remain pending. |
| Deployed rules | Operator read-only named release returned one rules file; Git blob `a0db12e47dd47d69eff5348219780a1123e9a626` matched main. | Exact parity verified at inspection; recheck before release. |
| Runtime identity | Operator reported no user-managed keys; two direct project custom roles, Firestore role conditioned on exact named database. | Verify role contents, inherited grants, live/candidate runtime identities and isolated ADC read. |
| Recovery | Operator reported PITR disabled, zero schedules, no managed backups listed. | HOLD until approved recovery plan, backup and isolated restore evidence. External backup unverified. |
| Website/public menu | Handshake and public menu implementation previously identified. Public endpoint checks from this chat could not retrieve responses. | Live availability unverified, not a confirmed outage. Validate endpoint, outlet, allowlist and images. |
| POS–PBOS | Authenticated export, coverage, replay and value reconciliation tests exist. | Verify signed candidate handshake, approved export scope and authoritative source reconciliation. Do not enable shared replay writes or TTL without approval. |
| POS WhatsApp | Integration, route and transactional tests exist. | PR #7 records owner approval of a shared sender; verify provider identity, one authorized ingress, signed source-specific routing, separate queues and delivery status. Do not activate shared routing or send real messages without owner authorization. |
| PWA/offline | Shared offline checkout tests present. | Isolated mobile/desktop acceptance, token refresh, queued transaction recovery and duplicate prevention. No clearing production browser storage. |
| Opening stock/finance | Existing opening checklist. | Owner-approved counted lots, opening balances, master data, signed evidence; no demo records in production. |

## Execution order

1. Maintain protected main and existing CI/security gates; independent reviewer approves PR #4, then merge and manually dispatch its metadata-only workflow.
2. Confirm live revision traffic remains unchanged, candidate at zero. Validate actual dedicated runtime identity, keyless ADC and effective IAM using separately authorized read-only/isolated checks.
3. Validate website menu and POS-PBOS signed read-only integration with no credential disclosure. Validate POS WhatsApp application isolation, shared sender identity and signed routing as proposed in PR #7, without sending real messages. Verify Cloudflare ingress against PR #6 and complete authenticated PWA acceptance; repository documentation is not fresh live evidence.
4. Obtain approved recovery budget and verified backup/isolated restore evidence. Do not enable paid services or change production settings without explicit authorization.
5. Complete opening inventory/finance reconciliation and installed PWA acceptance using synthetic data in isolation; record rollback and owner approval separately.

Refer to [deployment gates](DEPLOYMENT.md), [opening approval](firebase-opening-approval.md), [integration boundaries](INTEGRATIONS.md), and [Phase 2B PR](https://github.com/baanusiv-ui/paanagam-ai-pos/pull/4). A date, a green test suite, or a preview does not establish production readiness.
