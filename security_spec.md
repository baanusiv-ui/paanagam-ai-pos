# Paanagam Business OS — Firestore Security Specification

## 1. Data Invariants
- Every document write requires an authenticated, email-verified user (`request.auth != null && request.auth.token.email_verified == true`), except explicit admin-bootstrapped documents.
- Cashiers cannot read `journalEntries`, `whatsappConfigs`, `auditLogs`, or other cashiers' `sales` or `shifts`.
- Completed `sales` and `journalEntries` are append-only (`allow delete: if false`); `journalEntries` must satisfy `totalDebitPaise == totalCreditPaise`.
- Closed `shifts` lock submitted physical counts (`status == 'CLOSED'`) and cannot be modified by cashiers; only administrators can reopen.
- PII (`email`, `phone`) is isolated under `/users/{userId}/private/{docId}` readable only by owner or verified admin.
- All document IDs match `^[a-zA-Z0-9_\-]+$` and length <= 128; all strings enforce `.size()` upper bounds.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read/write to `/sales/sale_1`.
2. Self-assigning `role: "SUPER_ADMIN"` when creating `/users/{uid}`.
3. Cashier reading `/journalEntries/je_1` or `/whatsappConfigs/default`.
4. Cashier updating a closed shift (`status: "CLOSED"`) to alter `cashVariancePaise`.
5. Unbalanced journal entry where `totalDebitPaise != totalCreditPaise`.
6. Shadow field injection (`isAdmin: true` or `extraField: 1`) on `/sales/{id}` create.
7. Oversized ID poisoning (`id.size() > 128` or special chars `../`).
8. Unverified email spoofing (`email_verified == false`) claiming admin email.
9. Reading another user's `/users/{otherUid}/private/info` PII document.
10. Modifying immutable `createdAt` or `cashierUid` on `/sales/{saleId}` update.
11. Unbounded `list` scraping on `/auditLogs` by non-admin user.
12. Deleting an immutable `/auditLogs/{id}` or `/journalEntries/{id}` record.
