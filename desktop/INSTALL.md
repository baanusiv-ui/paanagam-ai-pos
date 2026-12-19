# Paanagam POS · Windows acceptance build

Use a dedicated Windows 10 or 11 x64 test profile in landscape. **Do not take real payments, enter customer information or use a live outlet database.** The supplied packages contain synthetic training stock. They have no production server address or privileged keys. The training owner is simulated. The opening gate is enforced even in training. Use the automated fixtures for dates before 20 December 2026, 05:00 IST.

## Install and verify

1. Download the Windows acceptance artifact from the matching GitHub Actions run. Compare each EXE with SHA256SUMS.txt using Get-FileHash -Algorithm SHA256. These builds are unsigned. Follow your organization's software approval procedure. Do not disable Windows protections.
2. Choose the per-user setup EXE for the desktop shortcut and optional launch at login, or the portable EXE without installation. Both use the same Windows user profile data. Only one instance may run. Daily use needs neither Node nor an external browser.
3. Open the training register. Use Terminal to select an installed Windows printer and 58 or 80 mm roll. Match the driver paper settings. Tick startup only for the installed version. Run a test print. Check paper after any uncertain result. Use Bills to print a copy without repeating payment. Alt+F4 exits.
4. Start a synthetic shift at zero. Test the configurable 4 by 6 layout, cash checkout, hold and retrieve, refund and blind close. Training uses one synthetic tea and 100 ml test stock. Test the final sale with the network disconnected. Test insufficient stock. Training queues remain on the PC and never sync. A locked session requires a fresh unlock.

## Backup and recovery

Use Terminal → Save local backup. Store SQLite snapshots on an access-controlled encrypted drive. They contain business data, receipt information and a Windows-protected grant. Restrict the profile to authorized operators. SQLite WAL uses FULL durability. Do not copy just an open database file.

For recovery, close the application and preserve the complete application data directory including WAL and SHM. Use a separate empty, isolated test profile and the same app version. With the app closed, copy the snapshot as training.sqlite under the app's userData folder (normally %APPDATA%\Paanagam POS). Never mix training and isolated databases. Verify the shift, payments, FIFO, pending events and bills against the source before resuming. Do not overwrite newer records. A snapshot predating unsynced sales requires manual investigation. Re-enrol on a different Windows account. Never operate two copies as active terminals.

## Isolated engineering rehearsal only

Keep the existing web runtime unchanged unless separately authorized. The endpoint is disabled by default. Use the disposable CI PostgreSQL job first. The proposed supabase-runtime/desktop-acceptance.sql is for an empty synthetic acceptance deployment of the existing POS schema only. Do not apply it to production. No live writes, cutover or stock migration are part of installation.

An isolated build uses DESKTOP_ACCEPTANCE_ORIGIN set to a dedicated HTTPS acceptance hostname at bundle time. Configure the isolated server only with POS_DESKTOP_ISOLATED_ACCEPTANCE=1, POS_DESKTOP_ACCEPTANCE_DEVICE matching the UUID shown at login and POS_DESKTOP_PAIRING_DIGEST matching digest(pairingCode) in desktop/protocol.mjs. Use a randomly generated high-entropy device pairing code via an approved private channel. Supply a short-lived staff access token from the existing Supabase sign-in process, pairing code and a new 8–16 digit PIN. Never use a service key. The current build binds one staff identity per profile. Use a dedicated Windows account. Offline sessions expire after eight hours for cashiers and fifteen minutes for elevated staff or after five failed unlocks. Online renewal requires the same staff identity and current MFA for elevated roles.

Stop competing billing writers in the isolated environment. The desktop sends ordered commands to the existing POS service. Authenticated replay recomputes business effects and checks the result before commit. A conflict freezes writes. Retain the SQLite backup and compare the oldest pending UUID, original transaction, journal and lot movements with server evidence. Never delete queue rows to force a match. Resolve late events older than seven days manually. Catalogue maintenance remains in the existing connected workspace, which owns website notifications. PBOS and WhatsApp use existing downstream jobs after server commit. Keep delivery workers and outbound notifications disabled in tests.

## Release holds

This is an acceptance candidate. Before commercial deployment require owner sign-off, real printer and physical power-loss testing, Windows 10 and 11 field checks, protected backup recovery, signing and update review, a trusted provider feed for verified UPI (matching transaction, amount and bank reference), real user enrolment and revocation testing, terminal handover and a reviewed cloud migration and single-writer cutover. The acceptance endpoint does not retire web writers, reconcile deleted master data or automate dispute resolution. Verify actual opening balances, stock, taxes, receipts, PBOS and website delivery separately. Recheck the commercial gate. No test result authorizes live billing.
