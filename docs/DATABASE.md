# Paanagam POS — DATABASE

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Schema sources
`firestore.rules`, `security_spec.md`, `src/services/firestoreWhatsAppOutbox.ts`, `src/services/offlineStorage.ts`. Document collections include sales, shifts, journalEntries, users/private, auditLogs and whatsappConfigs; verify exact fields against rules and writers. Store monetary amounts in integer paise; preserve branch scope and immutable finalized records.

## Rules
Inspect current schema and writer/readers before proposing fields. Document primary/foreign keys or document paths, indexes, validation, ownership, retention and audit requirements with exact types in feature changes. Add tested non-destructive migrations; do not invent tables or apply production migrations in a docs task. Use synthetic seed data only. Verify rollback and restoration before destructive changes.
