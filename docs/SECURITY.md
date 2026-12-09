# Paanagam POS — SECURITY

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Mandatory security policy
Deny by default. Authenticate and authorize server-side, enforce tenant/branch/owner scope from verified identity, never user-supplied roles. Keep private credentials server-only in approved secret stores; never commit .env values or print tokens. Validate input and output schemas, use parameterized SQL and safe Firestore query construction; reject unknown fields where appropriate. Restrict CORS, rate-limit sensitive endpoints, protect sessions, validate uploads, prevent SSRF and replay, verify webhook signatures, and redact logs/errors. Browser checks supplement but never replace backend enforcement.

## Existing evidence
[Security specification](../security_spec.md)

The security specification and rules must be compared before claiming enforcement. Existing owner bootstrap and legacy integration naming need review; no changes made.

See [SECURITY_AUDIT.md](SECURITY_AUDIT.md) for required adversarial checks. No security certification is implied.
