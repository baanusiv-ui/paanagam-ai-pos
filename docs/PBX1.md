# PBX1 receipt printer

For Valayapatty, the owner opens Express Cashier → Printer Settings. The default is PBX1, USB, 80 mm and automatic printing. No hardware ID is assumed.

1. Power the printer, load thermal paper and attach it to the Android till using a USB-C OTG data adapter. Use Chrome over HTTPS. Close other apps holding the USB device.
2. Choose Detect and select the actual printer in the browser picker. Confirm its name and USB identifiers. Choose Connect. The app checks a printer-class or vendor-specific bulk OUT endpoint and claims and releases the interface. The owner must grant access on each till. Keep only one matching device attached.
3. Choose Test Print before opening any shift. Verify the test label, paper feed and right edge. Test printing has no sale, ledger, stock or WhatsApp operation. A successful USB transfer does not establish paper delivery.
4. For narrow paper choose 58 mm, Save and test again. Use 80 mm for the PBX1. Disconnect disables automatic printing for the outlet. Revoke the local permission separately in browser site settings if retiring the device.

## Alternatives

If Android does not expose the USB interface, configure the optional RawBT Android print service for the printer in USB mode, then choose Android in Printer Settings, Save and Test Print. The app hands ESC/POS bytes to the installed Android package. Some Android browsers require a user tap. Check output before retrying. No cloud print account or server is used. On Windows use browser printing with the installed system printer and matching paper width if its driver owns USB.

## Operation

Confirmed payments request one print. If disconnected or a response was lost, check paper first, then open Bills during the active shift, select the confirmed bill and choose Reprint or Browser print. Copies are marked REPRINT. Never repeat payment to obtain a receipt. The phone number, payment references and WhatsApp credentials are excluded. The ESC/POS text profile uses printable ASCII and INR. Use the English catalogue names for this printer profile. WhatsApp delivery stays independent.
