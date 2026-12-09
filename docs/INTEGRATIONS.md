# Paanagam POS — INTEGRATIONS

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Boundaries
Exactly three product repositories: `baanusiv-ui/paanagam-ai-pos`, `baanusiv-ui/Paanagam-website-v2`, `baanusiv-ui/Localboostanalysis`. No new standalone Intelligence application. Preserve existing data, integrations and behavior outside the approved scope.

Operational point of sale: cashier billing, shifts, refunds, inventory/BOM and receipt workflows where already implemented. POS is the operational owner of transactional data; website and Localboostanalysis consume approved projections.

`server.ts`: GET /api/health; POST /api/auth/session; protected `/api/integrations/whatsapp/receipts`, `/api/integrations/whatsapp/messages` (GET), `/api/integrations/whatsapp/retry` (POST); `/api/intelligence/*` integration routes. Discover the exact public menu route and field allowlist in source before changes.

Use explicit provider configuration, server-side secrets, signed or authenticated transport, replay prevention, durable idempotency and auditable delivery status. Validate actual configured endpoints, consent and approvals before live requests; do not create new external services or send real messages in testing. [Security specification](../security_spec.md)
