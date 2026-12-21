# Desktop v0.2.4 and website catalogue handoff

The opening PR builds the integrated terminal from this branch. Only the acceptance installer and checksum are uploaded. See [opening gates](OPENING-20261222.md).

## Antigravity
Use POST /api/candidate/desktop with bearer, X-Terminal and mode=commercial only from the clean paired terminal after approval. Enrollment is an owner AAL2 action. Request session then pull to completion. Preserve device and original event UUID, timestamp and proof on every retry. Stop on conflict. Never automatically create another bill. Stop trading at lease expiry. Use status and revoke before an owner-controlled replacement.

### Paytm on the existing v0.2.4 command bridge

The cashier requests beginPayment with the fixed UUID, shift, quote and UPI or split amounts. Only the main process receives the commercial token. Its isolated hosted payment page cannot settle a bill. After closing the page, use Check Paytm status. A sealed draft survives restart and requires the original operator. Only a verified status with the exact reference can reach the repeat checkout check. A local sale remains pending cloud ACK. Never substitute another payment for an ambiguous order.

Acceptance uses signed fixture functions only. Live activation, callbacks, merchant reconciliation and physical keypad, display and printer tests remain operator gates.

Use desktop/product-images.json as a mapping contract. Resolve SKU only through an approved product-to-SKU assignment. Preserve cashier layout, existing IDs, prices, BOM versions, availability and assigned codes. Current POS settings contain ten hot-beverage records and a customized 3 by 3 display. Never auto-import the thirteen sheet rows. Offline icon filenames are relative to icons/. Package only approved PNG files. Render the existing text fallback if absent.

## Claude / website
The public endpoint returns only explicitly public products. A committed edit sends a menu.updated notification. Fetch fresh public data without exposing POS credentials. Never publish price, costs, margins, supplier identifiers or quantities. Approved website derivatives belong under https://96degree.co.in/images/menu/ using the jpg field. No Drive hotlinks. The resolver returns no URL until each SKU has approved rights, exact serving identity, asset review, attribution and confirmed deployment. Archive stems are for review only and use different filenames from the target mapping. Five pairs are candidates. None is activated. Do not substitute filter coffee for Karuppatti or black tea for a distinct recipe.

[Source mapping](https://docs.google.com/spreadsheets/d/16GVAGxeKZpOnR19aBUy4Oet5K82bAPDIfi6z_4V_JU0/edit) and [archive](https://drive.google.com/drive/folders/1Bt8zCBmwDAzBm9qY-jnHimqUv_p6l3fK).

## Owner trial controls
Apply the separate 20261220_trial_review_v1.sql policy only after review. It permits two constrained inserts and does not grant update or delete. Use trialPreview, trialReview by an independent AAL2 manager with three evidence references and trialApprove by a distinct MFA owner bound to the same version and review hash. Only use this route when no cash, UPI or stock actually moved and float/count were simulated. Otherwise stop and reconcile actual settlements. The report excludes approved trial entries while preserving original records and zero opening balances. Review PBOS output before releasing a revised projection.
