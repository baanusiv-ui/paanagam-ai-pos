# POS Cloudflare hosting — operational record

## Active ingress (2026-12-13)
- URL: https://pos.96degree.co.in
- Cloudflare Worker: paanagam-pos-origin-gateway
- Source: [origin-gateway.mjs](../deploy/cloudflare/origin-gateway.mjs), copied from the deployed Worker.
- Exact Worker route: pos.96degree.co.in/*; route ID d32636e5669b4b53aa022aa8c9adac86; fail-open disabled.
- Cloudflare DNS record c5b12ff56c6c25edd8e345c0ed03c1e6: proxied CNAME to paanagampos-1000670241728.asia-southeast1.run.app, automatic TTL.
- Worker workers.dev and preview URLs disabled. Automatic Cloudflare Pages preview and production deployments disabled. No new preview deployments or synthetic Firebase build configurations for the operational POS.
- Cloud Run continues serving the real frontend, PWA, API and Firebase configuration. All paths and query strings are proxied to the existing origin. The Worker forwards request bodies and authorization/signature headers, preserves upstream response status, handles same-origin redirects, strips hop-by-hop/forwarding headers, and disables caching.
- POS webhook path /api/webhooks/whatsapp is routed to the same backend. Existing provider callback settings are unchanged; provider challenge and delivery verification remain required. PBOS and website remain independent.
- Netlify routing dependency removed. Netlify project deletion remains pending because connected operations do not support deletion. Former team SSO no longer applies on this ingress; existing Firebase staff and backend authorization are retained. Full authenticated acceptance remains required.

## Evidence
- POS hostname health responded status ok through the new Worker before DNS replacement.
- After DNS change, Cloudflare browser inspection verified the POS hostname serves an app shell, JS asset reference and PWA manifest reference. Unauthenticated WhatsApp status request rejected.
- No business records, Firebase credentials, database settings, Cloud Run revisions or traffic split changed. No paid services enabled.
- Existing CI and security gates remain required. Protected branch review and remaining launch approval requirements remain in effect; these ingress checks are not release certification.

## Maintenance and recovery
- Maintain deployed gateway source under review. Do not deploy automatically from PRs.
- Verify staff sign-in/token refresh, authorized POS APIs, installed PWA and pending transaction preservation using approved real configuration and records; do not seed demo data.
- Confirm exact Meta POS callback and signature verification before any provider-side changes.
- Keep old Netlify project until owner approves permanent removal after acceptance; before removal, fallback is the prior proxied CNAME paanagam-ai-pos.netlify.app plus removal of only the new Worker route. After removal, Netlify is not a rollback option; retain reviewed Worker versions and current Cloud Run rollback process.
- Preserve the domain and browser storage. Do not modify other Cloudflare routes or credentials.
