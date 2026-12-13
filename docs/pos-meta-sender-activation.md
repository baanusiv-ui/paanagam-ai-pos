# Owner-approved shared WhatsApp sender — POS receipts

## Identity and scope

The owner has approved Paanagam +91 94887 13616 (WABA 1153607770460877, phone ID 1538899789298059, Meta app 2778182889262054) for both POS and PBOS. This supersedes the prior retirement decision. Preserve the POS sender allowlist; do not deregister the number, rotate keys, create another Meta app or revoke subscriptions. No secrets belong in source control.

POS owns receipts and receipt-related enquiries; PBOS owns daily reports, alerts, QR opt-in campaigns and multilingual chatbot. Business applications, authorization, databases and queues remain isolated. Sharing a phone identity is not permission to share customer or confidential financial data indiscriminately.

## Routing and release gates

- Preserve the existing app callback until signed delivery is verified and the owner approves any cutover. The owner showed https://96degree.co.in/api/webhooks/whatsapp as the existing PBOS callback. A previous provider query returned an ngrok callback at phone level and no subscribed app; reconcile these conflicting observations with a live read-only check. Never overwrite a shared callback blindly.
- POS ingress https://pos.96degree.co.in/api/webhooks/whatsapp must not become a competing subscription. Use one authorized ingress and signed, scoped internal routing. Route receipt requests and POS delivery statuses to POS; PBOS messages to PBOS. Dispatch no automatic duplicate replies. Use provider message ID / callback correlation and source-specific idempotency. Preserve durable outbox and no retries for ambiguous acceptance.
- Verify Composio under the owner-selected account with the exact WABA and registered phone. A ChatGPT connector session does not establish a POS runtime integration. Store runtime API credentials server side; verify app identity and required permissions before activation. No API token in source or browser.
- Latest observed code verification was NOT_VERIFIED. Resolve official Meta phone verification and test the actual signed callback and inbox without sending to customers. Do not activate scheduled sends, campaigns or receipt transport without verified configuration, consent, template eligibility and owner release approval.
- India: retain the active registered SIM, follow Meta's official verification and DoT phased SIM-binding requirements. No Cloud API exemption is assumed; no unofficial browser automation. Maintain local receipt printing if messaging is unavailable.
- Preserve branch protection, production traffic, security scans and existing customer/audit records. This change only aligns the source identity and management guard; it does not install a Composio runtime adapter, deploy a gateway or prove live delivery.

## Receipt contract

Preserve the existing PDF upload, approved utility template, service-window checks and durable outbox. Do not repurpose PBOS campaigns as utility receipts. Track accepted, sent, delivered, read, failed and uncertain states independently from PBOS. See the prior activation history in Git.
