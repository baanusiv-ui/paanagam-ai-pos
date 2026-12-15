import type { Language } from '../../types/domain';

const EN = {
  shiftOpen: 'Shift open', shiftClosed: 'Shift closed', online: 'Online', offline: 'Offline', sync: 'Sync',
  fullscreen: 'Full screen', closeShift: 'Close shift', logout: 'Logout', all: 'All', items: 'items',
  hold: 'Hold', retrieve: 'Retrieve', payBill: 'Pay & Bill', unavailable: 'Unavailable', noProducts: 'No products in the catalogue yet.',
  unitPrice: 'Unit price', quantity: 'Quantity', subtotal: 'Subtotal', add: 'Add', update: 'Update', remove: 'Remove', cancel: 'Cancel',
  size: 'Size', extras: 'Extras', heldOrders: 'Held orders', noHeld: 'No held orders.', preview: 'Preview', take: 'Retrieve', discard: 'Cancel order',
  confirmDiscard: 'Cancel this held order?', cartBusy: 'Hold or finish the current order first.', heldGone: 'That order is no longer available.',
  heldChanged: 'This order has items that are no longer sold. Cancel it and bill again.', priceChanged: 'Prices changed since this was held. Current prices apply.',
  holdFailed: 'Could not save the held order. The cart is unchanged.', heldSaved: 'Order held', dineIn: 'Dine in', takeaway: 'Takeaway',
  total: 'Total', payable: 'To pay', cash: 'Cash', upi: 'UPI', card: 'Card', split: 'Cash + UPI', cashReceived: 'Cash received', exact: 'Exact', clear: 'Clear',
  change: 'Balance to return', short: 'Cash received is less than the total.', splitError: 'Enter a cash part smaller than the total.', splitCash: 'Cash part', upiPart: 'UPI part',
  confirmUpi: 'Check the money has arrived before completing.', phone: 'Customer WhatsApp number (optional)', consent: 'Customer agreed to get the bill on WhatsApp',
  noSend: 'Bill will not be sent: needs a valid number and agreement.', backMenu: 'Back to menu', editOrder: 'Edit order', complete: 'Complete payment', processing: 'Saving…',
  paid: 'Payment successful', waQueued: 'WhatsApp bill queued', waSent: 'WhatsApp bill accepted by WhatsApp', waDisabled: 'WhatsApp is off. Bill not sent.', waFailed: 'WhatsApp bill not sent', waPending: 'Queuing WhatsApp bill…',
  billError: 'Billing did not finish. Check the bill history before taking payment again.',
  openShift: 'Open your shift', openingCash: 'Opening cash in drawer (₹)', pettyFloat: 'Petty cash float (₹)', start: 'Start shift', openError: 'Enter the opening cash.',
  countCash: 'Count the drawer', notes: 'notes', coins: 'Coins (₹)', pettyCounted: 'Petty cash counted (₹)', remarks: 'Closing remarks', confirmCount: 'Confirm count',
  countHint: 'Totals appear after you confirm the count.', clearFirst: 'Before closing, bill or cancel the current cart and every held order.',
  opening: 'Opening cash', bills: 'Completed bills', gross: 'Gross sales', net: 'Net sales', cashIn: 'Cash collected', upiIn: 'UPI collected', cardIn: 'Card collected',
  refunds: 'Refunds', cancellations: 'Cancellations', pending: 'Pending held orders', expected: 'Expected closing cash', actual: 'Actual closing cash', difference: 'Difference',
  print: 'Print shift summary', closeLogout: 'Close shift and logout', back: 'Back', closeFailed: 'Could not close the shift.',
  rotate: 'Turn your device sideways to bill.',
};

const TA: typeof EN = {
  shiftOpen: 'ஷிஃப்ட் திறப்பு', shiftClosed: 'ஷிஃப்ட் மூடியது', online: 'ஆன்லைன்', offline: 'ஆஃப்லைன்', sync: 'ஒத்திசை',
  fullscreen: 'முழுத்திரை', closeShift: 'ஷிஃப்ட் மூடு', logout: 'வெளியேறு', all: 'அனைத்தும்', items: 'பொருட்கள்',
  hold: 'நிறுத்து', retrieve: 'மீட்டெடு', payBill: 'பணம் & பில்', unavailable: 'இல்லை', noProducts: 'பொருட்கள் இன்னும் சேர்க்கப்படவில்லை.',
  unitPrice: 'ஒன்றின் விலை', quantity: 'எண்ணிக்கை', subtotal: 'கூட்டுத்தொகை', add: 'சேர்', update: 'மாற்று', remove: 'நீக்கு', cancel: 'ரத்து',
  size: 'அளவு', extras: 'கூடுதல்', heldOrders: 'நிறுத்திய ஆர்டர்கள்', noHeld: 'நிறுத்திய ஆர்டர் இல்லை.', preview: 'பார்', take: 'மீட்டெடு', discard: 'ஆர்டரை ரத்து செய்',
  confirmDiscard: 'இந்த ஆர்டரை ரத்து செய்யவா?', cartBusy: 'முதலில் தற்போதைய ஆர்டரை நிறுத்தவும் அல்லது முடிக்கவும்.', heldGone: 'அந்த ஆர்டர் இனி இல்லை.',
  heldChanged: 'இதில் உள்ள சில பொருட்கள் இனி விற்பனையில் இல்லை. ரத்து செய்து மீண்டும் பில் செய்யவும்.', priceChanged: 'விலை மாறியுள்ளது. தற்போதைய விலை பொருந்தும்.',
  holdFailed: 'ஆர்டரை சேமிக்க முடியவில்லை. கூடை அப்படியே உள்ளது.', heldSaved: 'ஆர்டர் நிறுத்தப்பட்டது', dineIn: 'இங்கே', takeaway: 'பார்சல்',
  total: 'மொத்தம்', payable: 'செலுத்த வேண்டியது', cash: 'ரொக்கம்', upi: 'UPI', card: 'கார்டு', split: 'ரொக்கம் + UPI', cashReceived: 'பெற்ற ரொக்கம்', exact: 'சரியான தொகை', clear: 'அழி',
  change: 'திருப்பித் தர வேண்டியது', short: 'பெற்ற ரொக்கம் மொத்தத்தை விட குறைவு.', splitError: 'மொத்தத்தை விட குறைவான ரொக்கத் தொகையை உள்ளிடவும்.', splitCash: 'ரொக்கப் பங்கு', upiPart: 'UPI பங்கு',
  confirmUpi: 'முடிக்கும் முன் பணம் வந்ததா என சரிபார்க்கவும்.', phone: 'வாடிக்கையாளர் வாட்ஸ்அப் எண் (விருப்பம்)', consent: 'வாட்ஸ்அப்பில் பில் பெற வாடிக்கையாளர் ஒப்புக்கொண்டார்',
  noSend: 'பில் அனுப்பப்படாது: சரியான எண்ணும் ஒப்புதலும் தேவை.', backMenu: 'மெனுவுக்குத் திரும்பு', editOrder: 'ஆர்டரைத் திருத்து', complete: 'பணம் பெற்றதை முடி', processing: 'சேமிக்கிறது…',
  paid: 'பணம் பெறப்பட்டது', waQueued: 'வாட்ஸ்அப் பில் வரிசையில் உள்ளது', waSent: 'பில்லை வாட்ஸ்அப் ஏற்றுக்கொண்டது', waDisabled: 'வாட்ஸ்அப் முடக்கப்பட்டுள்ளது. பில் அனுப்பப்படவில்லை.', waFailed: 'வாட்ஸ்அப் பில் அனுப்பப்படவில்லை', waPending: 'வாட்ஸ்அப் பில் தயாராகிறது…',
  billError: 'பில் முடியவில்லை. மீண்டும் பணம் வாங்கும் முன் பில் வரலாற்றைப் பார்க்கவும்.',
  openShift: 'உங்கள் ஷிஃப்டைத் திறக்கவும்', openingCash: 'ஆரம்ப ரொக்கம் (₹)', pettyFloat: 'சில்லறைச் செலவு இருப்பு (₹)', start: 'ஷிஃப்ட் தொடங்கு', openError: 'ஆரம்ப ரொக்கத்தை உள்ளிடவும்.',
  countCash: 'பணப்பெட்டியை எண்ணவும்', notes: 'நோட்டுகள்', coins: 'நாணயங்கள் (₹)', pettyCounted: 'எண்ணிய சில்லறைச் செலவுப் பணம் (₹)', remarks: 'குறிப்புகள்', confirmCount: 'எண்ணிக்கையை உறுதிசெய்',
  countHint: 'உறுதிசெய்த பின் மொத்தங்கள் தெரியும்.', clearFirst: 'மூடும் முன் தற்போதைய கூடையையும் நிறுத்திய ஆர்டர்களையும் முடிக்கவும் அல்லது ரத்து செய்யவும்.',
  opening: 'ஆரம்ப ரொக்கம்', bills: 'முடிந்த பில்கள்', gross: 'மொத்த விற்பனை', net: 'நிகர விற்பனை', cashIn: 'ரொக்க வசூல்', upiIn: 'UPI வசூல்', cardIn: 'கார்டு வசூல்',
  refunds: 'பணம் திருப்பியது', cancellations: 'ரத்துகள்', pending: 'நிலுவை ஆர்டர்கள்', expected: 'எதிர்பார்க்கும் ரொக்கம்', actual: 'உள்ள ரொக்கம்', difference: 'வித்தியாசம்',
  print: 'ஷிஃப்ட் சுருக்கம் அச்சிடு', closeLogout: 'ஷிஃப்ட் மூடி வெளியேறு', back: 'பின்', closeFailed: 'ஷிஃப்டை மூட முடியவில்லை.',
  rotate: 'பில் செய்ய சாதனத்தை கிடைமட்டமாகத் திருப்பவும்.',
};

export type Copy = typeof EN;
export const COPY: Record<Language, Copy> = { en: EN, ta: TA };
