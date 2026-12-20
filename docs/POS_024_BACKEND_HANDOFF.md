# Desktop v0.2.4 and website catalogue handoff

Target desktop commit ed5cf0467c7e4ece0bcaf4e368990319ea3558d9 (PR #70). CI copies shared services into a disposable client checkout. No client UI changes or release uploads. The package alone cannot demonstrate linked-terminal acceptance. Keep training data isolated.

## Antigravity
Use POST /api/candidate/desktop with bearer, X-Terminal and mode=commercial only from the clean paired terminal after approval. Enrollment is an owner AAL2 action. Request session then pull to completion. Preserve device and original event UUID, timestamp and proof on every retry. Stop on conflict. Never automatically create another bill. Stop trading at lease expiry. Use status and revoke before an owner-controlled replacement.

### Paytm on the existing v0.2.4 command bridge

The shared terminal service accepts the following calls through window.paanagamTerminal.command. The pinned renderer is unchanged. IPC replies use {ok,result} or {ok:false,message}. External sandbox and live processing are disabled in the acceptance package.

1. Sign in online and wait for the active shift to sync. Keep the original priced checkout input, UUID, cart, shift, quote fingerprint and exact integer paise amounts. Call {op:'paytmOrder',input} with the UPI portion and no bank reference. Only the first creation returns a short-lived txnToken. Do not log it or add it to checkout input, browser storage, receipts or events. A token does not establish payment. Any customer-facing Paytm payment interaction requires separate approval.
2. Use {op:'paytmStatus',input} to check the original order, including after timeout or restart. Keep the original draft available to the caller. SQLite retains its hash, order identity and status, not a copy of the cart or token. Repeated paytmOrder does not submit another creation. Pending, unknown, rejected, duplicate and review results do not authorize a sale. Never change to cash on an ambiguous result.
3. Only after verified=true, put the returned bank reference on the UPI tender of that same input. Use {op:'checkout',input}. The terminal rechecks status online before its SQLite write. The service checks the provider again before cloud commit. Keep the immutable outbox UUID until acknowledged. A local PAID row is not cloud settlement.
4. The packaged check drives the existing command bridge, including login, signed fixture initiation, restart, status, UPI and split checkout, ACKs and FIFO. It substitutes a loopback service, synthetic identity, controlled clock and generated test merchant key. It does not exercise a customer payment screen, real Supabase login or live Paytm.

Use desktop/product-images.json as a mapping contract. Resolve SKU only through an approved product-to-SKU assignment. Preserve cashier layout, existing IDs, prices, BOM versions, availability and assigned codes. Current POS settings contain ten hot-beverage records and a customized 3 by 3 display. Never auto-import the thirteen sheet rows. Offline icon filenames are relative to icons/. Package only approved PNG files. Render the existing text fallback if absent.

## Claude / website
The public endpoint returns only explicitly public products. A committed edit sends a menu.updated notification. Fetch fresh public data without exposing POS credentials. Never publish price, costs, margins, supplier identifiers or quantities. Approved website derivatives belong under https://96degree.co.in/images/menu/ using the jpg field. No Drive hotlinks. The resolver returns no URL until each SKU has approved rights, exact serving identity, asset review, attribution and confirmed deployment. Archive stems are for review only and use different filenames from the target mapping. Five pairs are candidates. None is activated. Do not substitute filter coffee for Karuppatti or black tea for a distinct recipe.

[Source mapping](https://docs.google.com/spreadsheets/d/16GVAGxeKZpOnR19aBUy4Oet5K82bAPDIfi6z_4V_JU0/edit) and [archive](https://drive.google.com/drive/folders/1Bt8zCBmwDAzBm9qY-jnHimqUv_p6l3fK).

## Owner trial controls
Apply the separate 20261220_trial_review_v1.sql policy only after review. It permits two constrained inserts and does not grant update or delete. Use trialPreview, trialReview by an independent AAL2 manager with three evidence references and trialApprove by a distinct MFA owner bound to the same version and review hash. Only use this route when no cash, UPI or stock actually moved and float/count were simulated. Otherwise stop and reconcile actual settlements. The report excludes approved trial entries while preserving original records and zero opening balances. Review PBOS output before releasing a revised projection.
