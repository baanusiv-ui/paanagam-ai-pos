# Paanagam development standard

Operational point of sale: cashier billing, shifts, refunds, inventory/BOM and receipt workflows where already implemented. POS is the operational owner of transactional data; website and Localboostanalysis consume approved projections.

## Required workflow
Before nontrivial work read `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/TESTING.md` and relevant entries below. Inspect actual code, schemas, rules, workflows and tests; identify conflicts rather than silently resolving them. The latest explicit owner-approved scope and verified implementation evidence take precedence over historical docs; do not treat undocumented behavior as automatically approved.

- [PRD](docs/PRD.md)
- [DESIGN_SYSTEM](docs/DESIGN_SYSTEM.md)
- [ARCHITECTURE](docs/ARCHITECTURE.md)
- [DATABASE](docs/DATABASE.md)
- [SECURITY](docs/SECURITY.md)
- [CODE_STYLE](docs/CODE_STYLE.md)
- [TESTING](docs/TESTING.md)
- [UX_FLOWS](docs/UX_FLOWS.md)
- [API](docs/API.md)
- [INTEGRATIONS](docs/INTEGRATIONS.md)
- [DEPLOYMENT](docs/DEPLOYMENT.md)
- [SECURITY_AUDIT](docs/SECURITY_AUDIT.md)
- [BUSINESS_RULES](docs/BUSINESS_RULES.md)
- [DATA_PRIVACY](docs/DATA_PRIVACY.md)
- [CHANGELOG](docs/CHANGELOG.md)
- [RECOVERY](docs/RECOVERY.md)
- [PROJECT_STATUS](docs/PROJECT_STATUS.md)

Plan affected files, data/API contracts, permissions and tests. Reuse existing patterns, keep changes focused, preserve existing data and integrations, and avoid unnecessary dependencies. No new standalone Intelligence app. Never reveal secrets or disable tests/security to pass a gate. Do not send real messages or mutate production data in tests. Report actual checks and failures; update affected docs. No deployment, database migration, paid upgrade or destructive cleanup merely because documentation was changed. Existing automated CI/CD may still run normally.
