# Paanagam POS — INTEGRATIONS

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Boundaries
Exactly three product repositories: `baanusiv-ui/paanagam-ai-pos`, `baanusiv-ui/Paanagam-website-v2`, `baanusiv-ui/Localboostanalysis`. No new standalone Intelligence application. Preserve existing data, integrations and behavior outside the approved scope.

Operational point of sale: cashier billing, shifts, refunds, inventory/BOM and receipt workflows where already implemented. POS is the operational owner of transactional data; website and Localboostanalysis consume approved projections.

`server.ts`: GET /api/health; POST /api/auth/session; protected `/api/integrations/whatsapp/receipts`, `/api/integrations/whatsapp/messages` (GET), `/api/integrations/whatsapp/retry` (POST); `/api/intelligence/*` integration routes. Discover the exact public menu route and field allowlist in source before changes.

Use explicit provider configuration, server-side secrets, signed or authenticated transport, replay prevention, durable idempotency and auditable delivery status. Validate actual configured endpoints, consent and approvals before live requests; do not create new external services or send real messages in testing. [Security specification](../security_spec.md)


## POS catalogue change notification (Supabase candidate)

After an authenticated OWNER AAL2 `editCatalogue` transaction commits, the POS server sends one bounded HTTPS POST to `https://96degree.co.in/api/webhooks/pos-menu`: JSON `{"event":"menu.updated","outletId":"valayapatty-namakkal"}`, with the server-only `POS_MENU_SYNC_TOKEN` as a Bearer credential. No redirects or catalogue contents are sent. Notification failure or missing configuration must not undo or retry the committed edit; the owner sees whether the website acknowledged the refresh. No event is emitted for rejected commands, reads, or billing-display preferences.

Website PR #37 (`c89497ec0386f862dbd0ed6d21103c7d266a7ae0`) matches this endpoint, exact two-field payload, token minimum length and explicit `ok: true` acknowledgement after an authoritative POS menu read. It also refreshes visible public menu pages every 60 seconds and on tab return. Acknowledgement does not establish publication of every catalogue item; the opening-book public projection mapping is a separate acceptance gap.

Before release, ensure website PR #37 is approved, merged and deployed through its existing gates, provision the same new server-side token in each approved secret store without exposing it, and retain the existing public-menu allowlist. Apply and verify the shared display/audit policy migration under separate authorization before enabling the owner display writer. This change does not publish opening-book entries automatically, enable a public projection, grant database permissions or deploy either application. Keep the current deployed POS until current-head CI, security, authenticated acceptance, idle register and rollback readiness are confirmed.
