# Paanagam Windows x64 v0.2.4 · Operational acceptance

**No live cutover.** Use a dedicated Windows test profile. The first launch opens training. Set the owner training PIN privately before handing the PC to staff. This local PIN cannot authorize cloud access. Training runs a synthetic ledger with a practice clock and has no sync path. A clean profile starts with one training tea product and 100 ml of synthetic stock. Existing SQLite profiles retain their data. Do not treat any demonstration as commercial approval.

## Install

1. Compare the SHA256 of the selected EXE against SHA256SUMS.txt using Get-FileHash. The packages are unsigned. Follow Windows software approval procedures. Never disable protections.
2. Use Paanagam-POS-Setup-x64.exe for a per-user install and desktop shortcut, or a separately verified portable build. The PR artifact includes the installer only. No Node, compilation or external browser is required. Both variants use the same per-user application data. Run one at a time.
3. Set Windows to landscape. The application starts fullscreen on a landscape display. Portrait terminals pause billing until rotated. Alt+F4 exits. Lock the session between users.
4. Open Terminal, select the installed PBX1 Windows print queue and driver roll width (58 or 80 mm). Configure optional startup for the installed build. Test print. An OS spool acknowledgment cannot prove paper delivery. Automatic printing respects the POS printer enablement setting. Verify paper and Bills before a numeric copy. Never repeat payment to fix printing.
5. Follow NUMPAD_QUICK_REFERENCE.md. Check the mode, opening amounts, current prices, balances and actual received lots. Zero GST and the official opening gate remain in the shared POS engine.

## Enrollment and access

Connected operation requires a separately reviewed POS runtime deployment. This release performs no server installation or database migration. The owner can choose Linked terminal at unlock using the training PIN. Relaunch separates the database, cart storage and credentials. Returning to training locks cloud operations. Commercial access is denied unless separately enabled by the operator and enrolled by an active MFA owner. Never send a token or pairing code in chat.

1. Record the UUID displayed by the linked profile. The POS operator must privately provision a unique high-entropy device pairing code and configure its digest and the approved UUID on the POS server. The distributed build contacts only https://pos.96degree.co.in for linked sessions. Confirm that host serves the approved API before enrollment. Do not connect during training.
2. The MFA owner authenticates with a short-lived Supabase POS staff access token and pairing code, checks Enroll terminal, enters a numeric PIN and submits. Enrollment alone does not start a shift. Then sign in with the designated staff identity and an 8–16 digit PIN. The local linked profile is bound to the first staff identity. Different Windows profiles require separate review. Never enter a privileged database, service, website or PBOS secret.
3. For offline unlock leave token and pairing fields empty. Cashier grants last at most eight hours and elevated grants fifteen minutes. Five failed unlocks require online renewal. Online renewal uses the same account. A server authorization rejection stops the local session. Windows protects the linked grant. Secure the Windows profile and disk, including backups.
4. Sync pushes pending UUIDs in order before pulling catalogue, prices, BOMs, purchase orders, receipts and FIFO lots. Stop on conflict. Preserve the pending UUID, original bills and server evidence. Do not purge the queue or re-enter the order. More than seven days offline requires reconciliation. No UPI may be accepted without matching bank evidence. Approved WhatsApp receipts need contact and consent. Delivery status must be verified separately.

## Backup and recovery

Owner → Terminal → Save local backup. Store the snapshot on an encrypted, access-controlled drive. Preserve the entire application folder including WAL and SHM after a failure. Never copy an open SQLite file by itself. Restore only into a separate, empty, disconnected profile with the app closed, under the same app version and matching mode filename in the Electron userData directory (normally %APPDATA%\\Paanagam POS). The files are training.sqlite, isolated.sqlite for engineering fixtures, and commercial.sqlite for the linked outlet. Never rename one mode into another. Restore Windows-protected credentials only through approved re-enrollment. Compare the ledger, count, outstanding UUIDs and FIFO before resuming. Never run a recovered copy alongside the primary device.

## Operator release holds

The proposed SQL in supabase-runtime/desktop-acceptance.sql is a disposable test fixture. A separate reviewed shared-ledger migration and explicit owner acceptance are mandatory before production. Keep POS_DESKTOP_COMMERCIAL_APPROVED and POS_DESKTOP_SINGLE_WRITER unset. Once separately approved, the server requires both flags set to 1, POS_DESKTOP_DEVICE, POS_DESKTOP_PAIRING_DIGEST (digest of the random pairing string using desktop/protocol.mjs), and the active owner enrollment. Never enable a second writer. Acceptance infrastructure uses a separate database and POS_DESKTOP_ISOLATED_ACCEPTANCE with POS_DESKTOP_ACCEPTANCE_DEVICE. Verify role permissions, revocation, clock, agent downtime, owner handover, stock and zero balances.

Server integration jobs use the existing POS-side exchange publisher. PBOS retains its own reader. Website updates require the separate POS_MENU_SYNC_TOKEN. Receipt dispatch uses the independent Meta worker. Enable downstream workers only after separate approval, including POS_DESKTOP_DELIVERY_ENABLED and the existing PBOS/receipt controls. No external messaging or production deployment is part of these tests.

Physically check Windows 10 and 11, real keypad/focus, landscape/rotation, PBX1 paper width, Tamil output, paper-out, disconnect, recovery and duplicate-free copies. Test controlled power loss, actual offline restart, restoration, verified UPI and split settlement, consent delivery, real tenant enrollment and reconciliation against authorized evidence before sign-off. Never use a live payment or customer message as a test without permission.
