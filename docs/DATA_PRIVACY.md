# Paanagam POS — DATA PRIVACY

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Data handling
Collect minimum necessary customer/staff data; restrict access by verified identity and purpose; mask identifiers in logs and exports. Keep consent and opt-outs for marketing, honor approved retention/deletion and avoid deleting required records without review. Use synthetic test data and encrypted transport. Exact retention periods and jurisdictional obligations require owner/legal review; do not invent them.

`firestore.rules`, `security_spec.md`, `src/services/firestoreWhatsAppOutbox.ts`, `src/services/offlineStorage.ts`. Document collections include sales, shifts, journalEntries, users/private, auditLogs and whatsappConfigs; verify exact fields against rules and writers. Store monetary amounts in integer paise; preserve branch scope and immutable finalized records.
