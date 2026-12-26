# Internal production review

Keep all releases and stock posting on hold. Use the existing Google owner session. Preview and acceptance require POS_PREMIX_FIFO_PREVIEW. Both run in read-only transactions. Neither switch enables stock posting.

Review candidate SQL in a disposable database first. After the existing Google broker, inventory import, ingredient registration, BOM draft and version review prerequisites, review pos-metric-ingredient-registration-candidate.sql, pos-approved-semi-bom-candidate.sql and pos-premix-config-candidate.sql under docs/sql. No automatic installation. The metric registration path also needs POS_MASTER_INGREDIENT_CREATE_APPROVED, POS_MASTER_CLASSIFIED_INGREDIENT_APPROVED and POS_MASTER_METRIC_SEMI_FINISHED_APPROVED. Counted items retain their separate gate.

POS_PREMIX_CONFIG_APPROVED gates owner configuration only. The immutable draft uses the output ingredient ID for review with POS_MASTER_BOM_VERSION_REVIEW_APPROVED. Approval records a decision. Publication and activation require independent inventory baseline reconciliation and verified production authority. Never create a sale SKU for the intermediate.

Use existing unique Coffee powder and Water masters for 250 g and 1250 ml. Confirm the inactive Coffee Decoction output in ml, a measured 800 ml expected yield and owner-provided shelf life. Check for any existing output before registration. Record actual usable yield separately. A finished draft requires POS_MASTER_BOM_DRAFT_APPROVED and an active, approved, reconciled production mapping. Keep prod_filter_kaapi at 2000 paise per 100 ml with 30 ml decoction, 70 ml milk and 5 g sugar. Suggested prices require owner approval and never update prices here.
