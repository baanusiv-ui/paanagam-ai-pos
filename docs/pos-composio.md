# POS WhatsApp fallback

The receipt worker uses direct Meta first. Leave POS_META_RECEIPTS_ENABLED and POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED at 0 during provisioning. Do not enable processing with trial messages in the pending queue. Reconcile them through an authorized, audited process before activation.

## Server-only settings

Use a dedicated Composio project and restricted WhatsApp connected account. Store POS_COMPOSIO_API_KEY, POS_COMPOSIO_CONNECTED_ACCOUNT_ID (ca_ prefix) and POS_COMPOSIO_USER_ID in the POS service secret settings. Verify the project, account owner, active status, authorized app and API access. Do not reuse PBOS credentials or change the shared webhook. See [sender and routing requirements](pos-meta-sender-activation.md).

Keep the existing direct Meta configuration. Verify POS_META_GRAPH_VERSION, POS_META_WABA_ID and POS_META_PHONE_ID against the approved sender. POS_META_APP_SECRET and POS_META_VERIFY_TOKEN are required at startup when delivery is enabled. Verify POS_META_ACCESS_TOKEN for direct delivery. The worker can select Composio when the direct token is absent, so never use live dispatch as an account test.

## Acceptance

Run the expressReceiptFallback and posTamilReceiptTemplate tests without real credentials. Check sender identity and Tamil utility template approval read-only. Verify signed callback routing and POS isolation before owner release. Never replay an ambiguous or previously accepted send. To disable fallback, set POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED to 0 and deploy the verified revision. Disable the master switch to stop both routes.
