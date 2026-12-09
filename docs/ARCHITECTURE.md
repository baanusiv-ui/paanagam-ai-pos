# Paanagam POS — ARCHITECTURE

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Observed stack
React, Vite, TypeScript, Express (`server.ts`), Firebase/Firestore; PWA and offline service code.

## Boundaries
Operational point of sale: cashier billing, shifts, refunds, inventory/BOM and receipt workflows where already implemented. POS is the operational owner of transactional data; website and Localboostanalysis consume approved projections.

Exactly three product repositories: `baanusiv-ui/paanagam-ai-pos`, `baanusiv-ui/Paanagam-website-v2`, `baanusiv-ui/Localboostanalysis`. No new standalone Intelligence application. Preserve existing data, integrations and behavior outside the approved scope.

## Logical flow
UI → validated API/service → authorized persistence or external integration → sanitized response. Verify auth at server boundaries and ownership at data access. Public surfaces consume allowlisted projections only. Use existing service abstractions; no new direct privileged client access.

## Failure behavior
Fail closed on auth/configuration errors; show unavailable or stale data explicitly; bound retries and preserve idempotency. Record decisions and tradeoffs before changing interfaces.

[Security specification](../security_spec.md)
