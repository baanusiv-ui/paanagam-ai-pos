# Paanagam POS — CODE STYLE

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Conventions
Use existing TypeScript patterns; retain current names, import conventions, module boundaries and error response shape. Prefer focused functions, reuse existing helpers and components, avoid unrelated refactors and duplicate dependencies. Explicitly validate untrusted data and avoid unsafe casts. Comments explain why and non-obvious invariants. Preserve test fixtures and migrations. Use checked-in npm scripts as formatting/typecheck authority; no formatter is mandated unless configured.
