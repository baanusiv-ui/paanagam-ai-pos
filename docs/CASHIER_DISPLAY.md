# Cashier display acceptance

The installed cashier app requests fullscreen and landscape. The browser can decline either. After the cashier role is verified, the register requests fullscreen while the login gesture is active, or on the next eligible tap. After resume, tap a category to restore fullscreen. Tools → Full screen remains available. A manual exit through Tools is respected until manually re-enabled or the register is remounted.

The grid keeps 24 positions. Check wrapped names, prices, quantity badges and the four footer actions in English and Tamil. Product photographs are optional in the quantity popup. Owner dashboard and Expenses retain their own display behavior.

Run the isolated test with Chrome installed using `node tests/cashier-display.check.mjs` or set CHROME_BIN to the local Chromium path. Chrome emulation verifies layout and simulated permission outcomes. Confirm Android system bars and orientation on the installed app between shifts. Do not clear site data, uninstall, force a refresh, or create a sale for this check.
