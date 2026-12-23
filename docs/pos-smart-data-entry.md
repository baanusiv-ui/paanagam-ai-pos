# Smart Data Entry — private workbook setup

Phase 1 spreadsheet retrieval is read-only: owner Google session → fixed private Google workbook → draft preview → editable grid → POS reference review. Sheet retrieval never writes to the workbook or Supabase. Phase 2 purchases can be posted only via the existing authenticated purchase command, a current server-signed preview and explicit owner confirmation. Commercial release safeguards remain unchanged.

## Configure direct pull
1. In an approved Google Cloud project, enable the Google Sheets API and create a dedicated service account with no project-wide roles or domain-wide delegation.
2. Share only Paanagam POS Data Entry (spreadsheet ID `15-V17ZEYT0LG7Vo9ZYZKWfWmPWcgtSZZBahWR-SnhMk`) with that service account as Viewer. Do not publish the workbook or grant public access.
3. Set the dedicated credential JSON in the Render POS service's secret environment configuration as `POS_SHEETS_SERVICE_ACCOUNT_JSON`. Never commit or transmit a key in a chat or a browser.
4. Deploy only after CI and owner acceptance. On the existing Google-only owner dashboard, open Smart Data Entry and pull Products. Confirm Filter Coffee ₹20, no data writes, and denied access with a non-owner session. Verify all eight tabs.
5. Removing the secret or revoking workbook access disables direct pull without changing POS sign-in or billing. Paste fallback remains available.

Use ISO date text (YYYY-MM-DD), INR values without currency symbols, existing POS IDs for recipes and purchases, and exact workbook headers. Max 500 data rows and 150 KB per pull. POS reference review is advisory, not a database validation token.

## Purchase bridge
Use existing supplier and ingredient IDs, exact invoice references, actual payment method and valid dates. Select one payment method per import. Line Reference is a worksheet duplicate check; the POS receipt engine enforces unique ingredients per invoice. External Batch values are rejected because the existing engine generates FIFO lot IDs. A server preview is required and shows all invoice lines. On uncertain posting outcome, check Import History before retrying. No automatic posting or writeback to the workbook occurs.

## Draft product and recipe review
Product rows compare IDs, names and current selling prices against POS references. Recipe rows are grouped by product and version; costing uses only verified posted purchase rates and compatible metric or count units, divided by a consistent whole-number yield. Enter gross ingredient quantities. No loss, density, energy, labour or packaging factors are inferred. Suggested price equals three times rounded ingredient cost per serving. Missing purchase evidence or ambiguous references withhold the suggestion. No product creation, recipe approval or selling-price writes occur through this draft review.

## Remaining release gate
For the other modules, implement authoritative server-side validation and separate approved, idempotent commits, preserving the immutable opening catalogue and audited purchase/FIFO/finance transaction services. Never auto-approve recipes or create stock. Sync results to Sheets only after explicit authorization of a narrowly scoped write path. Verify authenticated integration end-to-end before any live posting.
