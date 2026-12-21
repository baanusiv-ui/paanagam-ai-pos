# POS WhatsApp fallback

The receipt worker uses direct Meta first. Leave POS_META_RECEIPTS_ENABLED and POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED at 0 during provisioning. Do not enable processing with trial messages in the pending queue. Reconcile them through an authorized, audited process before activation.

## Server-only settings

Use a dedicated Composio project and restricted WhatsApp connected account. Store POS_COMPOSIO_API_KEY, POS_COMPOSIO_CONNECTED_ACCOUNT_ID (ca_ prefix) and POS_COMPOSIO_USER_ID in the POS service secret settings. Verify the project, account owner, active status, authorized app and API access. Do not reuse PBOS credentials or change the shared webhook. See [sender and routing requirements](pos-meta-sender-activation.md).

Keep the existing direct Meta configuration. Verify POS_META_GRAPH_VERSION, POS_META_WABA_ID and POS_META_PHONE_ID against the approved sender. POS_META_APP_SECRET and POS_META_VERIFY_TOKEN are required at startup when delivery is enabled. Verify POS_META_ACCESS_TOKEN for direct delivery. A missing direct token disables dispatch. Only a failed preflight due to unavailability or an explicit Meta invalid-token rejection permits fallback. Never use live dispatch as an account test.

## Acceptance

Run the expressReceiptFallback and posTamilReceiptTemplate tests without real credentials. Check sender identity and Tamil utility template approval read-only. Verify signed callback routing and POS isolation before owner release. Never replay an ambiguous or previously accepted send. To disable fallback, set POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED to 0 and deploy the verified revision. Disable the master switch to stop both routes.

## No-send release check

The hosted process checks both configured accounts at startup with read-only Graph requests for the allowlisted sender and approved Tamil template. Composio wraps the Graph GETs in its authenticated proxy request. Render logs one POS WhatsApp readiness summary with booleans and outcome codes only. READY indicates matching sender and template, not send permission or delivery. Inventory release holds still block dispatch and billing.

## Optional receipt status relay

Leave the shared subscription, website, PBOS and their credentials unchanged. The POS route POST /api/pos/whatsapp/status stays absent unless a dedicated 32-byte POS_WHATSAPP_RELAY_KEY_HEX is provisioned and the sender IDs match. This is an optional receiver only. It does not configure a publisher.

A separately approved ingress must verify Meta first and forward only POS delivery events. Use exactly five JSON string fields (id, phoneId, wabaId, status, timestamp), never a phone contact or inbound message. The timestamp field is the original Meta event time. Set X-Pos-Timestamp to current Unix seconds. X-Pos-Signature is the lowercase hexadecimal HMAC-SHA256 with the decoded relay key over the UTF-8 prefix pos-status-v1. followed by X-Pos-Timestamp, a period and the exact request bytes. Requests expire after five minutes. Only accepted POS provider IDs can create deduplicated delivery rows. HTTP 204 does not prove a match. Do not enable dispatch before end-to-end callback verification.
