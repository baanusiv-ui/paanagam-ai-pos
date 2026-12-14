import { jsPDF } from 'jspdf';
import {
  PaymentMethod,
  PaymentSplit,
  Product,
  ProductModifier,
  ProductSizeVariant,
  ReceiptLanguage,
  Sale,
  SaleItem,
} from '../types/domain';
import { formatISTDate, formatISTTime } from '../utils/formatters';

export interface CartLineInput {
  product: Product;
  qty: number;
  selectedModifiers: ProductModifier[];
  sizeVariant?: ProductSizeVariant;
  substitutionOverrides?: Record<string, string>;
  orderType?: 'DINE_IN' | 'TAKEAWAY';
}

export interface CalculatedTotals {
  items: SaleItem[];
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
}

export function resolveUnitPriceForSize(
  product: Product,
  sizeVariant?: ProductSizeVariant
): number {
  if (!sizeVariant || !product.sizeOptions || product.sizeOptions.length === 0) {
    return product.pricePaise;
  }
  const match = product.sizeOptions.find((s) => s.variant === sizeVariant);
  return match ? match.pricePaise : product.pricePaise;
}

export function calculatePosTotals(
  lines: CartLineInput[],
  discountPercent = 0,
  loyaltyRedeemPaise = 0
): CalculatedTotals {
  let rawSubtotalPaise = 0;
  let totalTaxPaise = 0;

  const computedItems: SaleItem[] = lines.map(
    ({ product, qty, selectedModifiers, sizeVariant, orderType }) => {
      const basePrice = resolveUnitPriceForSize(product, sizeVariant);
      const modifierTotalPaise = selectedModifiers.reduce((acc, m) => acc + m.pricePaise, 0);
      const grossUnitPaise = basePrice + modifierTotalPaise;
      const grossLinePaise = grossUnitPaise * qty;

      let netLinePaise = grossLinePaise;
      let taxPaise = 0;
      const rate = product.taxRatePercent;

      if (rate > 0) {
        if (product.taxInclusive) {
          netLinePaise = Math.round((grossLinePaise * 100) / (100 + rate));
          taxPaise = grossLinePaise - netLinePaise;
        } else {
          netLinePaise = grossLinePaise;
          taxPaise = Math.round((grossLinePaise * rate) / 100);
        }
      }

      rawSubtotalPaise += netLinePaise;
      totalTaxPaise += taxPaise;

      return {
        productId: product.id,
        name:
          sizeVariant && sizeVariant !== 'REGULAR'
            ? `${product.name} (${sizeVariant})`
            : product.name,
        tamilName: product.tamilName,
        qty,
        sizeVariant: sizeVariant || 'REGULAR',
        unitPricePaise: basePrice,
        modifierNames: selectedModifiers.map((m) => m.name),
        modifierIds: selectedModifiers.map((m) => m.id),
        modifierTotalPaise,
        taxRatePercent: rate,
        taxPaise,
        lineTotalPaise: netLinePaise + taxPaise,
        fifoCostPaise: 0,
        department: product.department,
        ...(orderType ? { orderType } : {}),
      };
    }
  );

  const clampedPct = Math.max(0, Math.min(100, discountPercent));
  const pctDiscountPaise = Math.round((rawSubtotalPaise * clampedPct) / 100);
  const discountPaise = Math.min(rawSubtotalPaise, pctDiscountPaise + Math.max(0, loyaltyRedeemPaise));

  const discountRatio =
    rawSubtotalPaise > 0 ? (rawSubtotalPaise - discountPaise) / rawSubtotalPaise : 1;
  const adjustedTaxPaise = Math.round(totalTaxPaise * discountRatio);
  const totalPaise = Math.max(0, rawSubtotalPaise - discountPaise + adjustedTaxPaise);

  return {
    items: computedItems,
    subtotalPaise: rawSubtotalPaise,
    discountPaise,
    taxPaise: adjustedTaxPaise,
    totalPaise,
  };
}

/** Parse cashier-entered INR exactly, without rounding or accepting scientific notation. */
export function parseTenderRupees(value: string): number {
  const cleaned = value.trim();
  if (!cleaned) return 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) throw Error('Enter a nonnegative rupee amount with at most two decimal places.');
  const [whole, fraction = ''] = cleaned.split('.');
  const amount = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('Payment amount exceeds supported range.');
  return Number(amount);
}

export function validateSplitPayments(
  totalPaise: number,
  splits: PaymentSplit[],
  allowCredit = false
): { valid: boolean; paidPaise: number; paymentMethod: PaymentMethod; error?: string } {
  if (!Number.isSafeInteger(totalPaise) || totalPaise < 0 || !Array.isArray(splits)) {
    return { valid: false, paidPaise: 0, paymentMethod: 'SPLIT', error: 'Invalid payable amount or payment splits.' };
  }
  if (splits.some(s => !s || !['CASH', 'UPI', 'CARD', 'ONLINE', 'LOYALTY'].includes(s.method) ||
      !Number.isSafeInteger(s.amountPaise) || s.amountPaise <= 0)) {
    return { valid: false, paidPaise: 0, paymentMethod: 'SPLIT', error: 'Payment splits must use valid methods and positive integer paise.' };
  }
  const paidPaise = splits.reduce((sum, s) => sum + s.amountPaise, 0);
  if (!Number.isSafeInteger(paidPaise) || paidPaise > totalPaise) {
    return { valid: false, paidPaise: Number.isSafeInteger(paidPaise) ? paidPaise : 0, paymentMethod: 'SPLIT', error: 'Payment exceeds the payable amount; record only the settled tender.' };
  }
  if (splits.length === 0 && !allowCredit) {
    return {
      valid: false,
      paidPaise: 0,
      paymentMethod: 'CASH',
      error: 'At least one payment split is required.',
    };
  }
  if (!allowCredit && paidPaise < totalPaise) {
    return {
      valid: false,
      paidPaise,
      paymentMethod: 'SPLIT',
      error: `Payment short by ₹${((totalPaise - paidPaise) / 100).toFixed(2)}.`,
    };
  }
  const paymentMethod: PaymentMethod =
    splits.length === 0 ? 'CREDIT' : splits.length === 1 ? (splits[0].method === 'LOYALTY' ? 'SPLIT' : splits[0].method) : 'SPLIT';

  return { valid: true, paidPaise, paymentMethod };
}

export function isDuplicateSaleTx(existingSales: Sale[], txId: string): boolean {
  return existingSales.some((s) => s.txId === txId);
}

function rupeesStr(paise: number): string {
  return (paise / 100).toFixed(2);
}

function formatOrderTypeLabel(orderType: Sale['orderType'], lang: 'en' | 'ta' = 'en'): string {
  if (orderType === 'DINE_IN_TAKEAWAY') {
    return lang === 'ta' ? 'உள்ளே + பார்சல் (Dine In + Takeaway)' : 'Dine In + Takeaway';
  }
  if (orderType === 'DINE_IN' || orderType === 'QR_TABLE') {
    return lang === 'ta' ? 'உள்ளே உணவு (Dine In)' : 'Dine In';
  }
  if (orderType === 'TAKEAWAY') {
    return lang === 'ta' ? 'பார்சல் (Takeaway)' : 'Takeaway';
  }
  return orderType.replace(/_/g, ' ');
}

function showReceiptTax(sale: Sale): boolean {
  return sale.gstTreatment?.mode !== 'DORMANT_UNREGISTERED' || sale.taxPaise !== 0;
}

export function formatWhatsAppReceiptText(
  sale: Sale,
  language: ReceiptLanguage = 'ta'
): string {
  const dateStr = formatISTDate(sale.createdAt);
  const timeStr = formatISTTime(sale.createdAt);

  const itemized = sale.items
    .map((item) => {
      const label =
        language === 'ta'
          ? (item.tamilName?.trim() || item.name)
          : language === 'en'
          ? item.name
          : `${item.name} / ${item.tamilName}`;
      const modeTag =
        sale.orderType === 'DINE_IN_TAKEAWAY' && item.orderType
          ? ` [${language === 'ta' ? (item.orderType === 'DINE_IN' ? 'இங்கே சாப்பிட' : 'பார்சல்') : (item.orderType === 'DINE_IN' ? 'Dine In' : 'Takeaway')}]`
          : '';
      return `• ${label}${modeTag} × ${item.qty}  —  ₹${rupeesStr(item.lineTotalPaise)}`;
    })
    .join('\n');

  if (language === 'ta') {
    const paymentLabels = { CASH: 'ரொக்கம்', UPI: 'யுபிஐ (UPI)', CARD: 'அட்டை', ONLINE: 'இணையவழி', SPLIT: 'பல கட்டண முறைகள்', CREDIT: 'கடன்' };
    const statusLabels = { PAID: 'செலுத்தப்பட்டது', PARTIAL: 'பகுதி செலுத்தப்பட்டது', CREDIT: 'கடன்', REFUNDED: 'திருப்பிச் செலுத்தப்பட்டது' };
    return [
      'பானகம் கஃபே',
      'காபியும் கதையும்',
      'வளையப்பட்டி, நாமக்கல்',
      '',
      `பில் எண்: ${sale.billNumber}`,
      `தேதி: ${dateStr}`,
      `நேரம்: ${timeStr}`,
      '',
      itemized,
      '',
      `கூட்டுத்தொகை: ₹${rupeesStr(sale.subtotalPaise)}`,
      `தள்ளுபடி: ₹${rupeesStr(sale.discountPaise)}`,
      ...(showReceiptTax(sale)?[`வரி (GST): ₹${rupeesStr(sale.taxPaise)}`]:[]),
      `மொத்தம்: ₹${rupeesStr(sale.totalPaise)}`,
      '',
      `கட்டண முறை: ${paymentLabels[sale.paymentMethod]}`,
      `கட்டண நிலை: ${statusLabels[sale.paymentStatus]}`,
      '',
      'நன்றி! மீண்டும் வருக ☕',
    ].join('\n');
  }

  if (language === 'en') {
    return [
      'PAANAGAM CAFÉ',
      'Valayapatty, Namakkal',
      '',
      `Bill No: ${sale.billNumber}`,
      `Date: ${dateStr}`,
      `Time: ${timeStr}`,
      '',
      itemized,
      '',
      `Subtotal: ₹${rupeesStr(sale.subtotalPaise)}`,
      `Discount: ₹${rupeesStr(sale.discountPaise)}`,
      ...(showReceiptTax(sale)?[`Tax: ₹${rupeesStr(sale.taxPaise)}`]:[]),
      `Total: ₹${rupeesStr(sale.totalPaise)}`,
      '',
      `Payment Mode: ${sale.paymentMethod}`,
      `Payment Status: ${sale.paymentStatus}`,
      '',
      'Thank you for visiting Paanagam Café.',
    ].join('\n');
  }

  return [
    'பானகம் | PAANAGAM CAFÉ',
    'காபியும் கதையும்',
    'Valayapatty, Namakkal',
    '',
    `Bill No: ${sale.billNumber}`,
    `Date: ${dateStr}`,
    `Time: ${timeStr}`,
    '',
    itemized,
    '',
    `Subtotal: ₹${rupeesStr(sale.subtotalPaise)}`,
    `Discount: ₹${rupeesStr(sale.discountPaise)}`,
    ...(showReceiptTax(sale)?[`Tax: ₹${rupeesStr(sale.taxPaise)}`]:[]),
    `Total: ₹${rupeesStr(sale.totalPaise)}`,
    '',
    `Payment Mode: ${sale.paymentMethod}`,
    `Payment Status: ${sale.paymentStatus}`,
    '',
    'நன்றி! மீண்டும் வருக ☕',
    'Thank you for visiting Paanagam Café.',
  ].join('\n');
}

export function buildReceiptPdfDocument(
  sale: Sale,
  logoDataUrl?: string
): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: [80, 175] });
  let y = 10;

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'JPEG', 30, y, 20, 20);
      y += 23;
    } catch {
      // Fallback cleanly to text header if logo image cannot decode
    }
  }

  doc.setFontSize(11);
  doc.text('PAANAGAM CAFE', 40, y, { align: 'center' });
  y += 5;
  doc.setFontSize(8);
  doc.text('Kaapiyum Kadhaiyum · Valayapatty, Namakkal', 40, y, { align: 'center' });
  y += 6;
  doc.line(5, y, 75, y);
  y += 5;

  doc.text(`Bill No: ${sale.billNumber}`, 6, y);
  y += 4;
  doc.text(`Date: ${formatISTDate(sale.createdAt)}  ${formatISTTime(sale.createdAt)}`, 6, y);
  y += 4;
  doc.text(`Order: ${formatOrderTypeLabel(sale.orderType, 'en')}`, 6, y);
  y += 5;
  doc.line(5, y, 75, y);
  y += 5;

  for (const item of sale.items) {
    const modeTag =
      sale.orderType === 'DINE_IN_TAKEAWAY' && item.orderType
        ? ` [${item.orderType === 'DINE_IN' ? 'Dine In' : 'Takeaway'}]`
        : '';
    doc.text(`${item.name}${modeTag} x${item.qty}`, 6, y);
    doc.text(`Rs.${rupeesStr(item.lineTotalPaise)}`, 74, y, { align: 'right' });
    y += 4.5;
  }

  y += 2;
  doc.line(5, y, 75, y);
  y += 5;
  doc.text('Subtotal:', 6, y);
  doc.text(`Rs.${rupeesStr(sale.subtotalPaise)}`, 74, y, { align: 'right' });
  y += 4;
  doc.text('Discount:', 6, y);
  doc.text(`-Rs.${rupeesStr(sale.discountPaise)}`, 74, y, { align: 'right' });
  y += 4;
  if (showReceiptTax(sale)) {
    doc.text('GST:', 6, y);
    doc.text(`Rs.${rupeesStr(sale.taxPaise)}`, 74, y, { align: 'right' });
    y += 5;
  }

  doc.setFontSize(10);
  doc.text('TOTAL:', 6, y);
  doc.text(`Rs.${rupeesStr(sale.totalPaise)}`, 74, y, { align: 'right' });
  y += 6;

  doc.setFontSize(8);
  doc.text(`Payment: ${sale.paymentMethod} (${sale.paymentStatus})`, 6, y);
  y += 7;
  doc.text('Thank you for visiting Paanagam Cafe!', 40, y, { align: 'center' });

  return doc;
}

/** Rebuild the cart from authoritative local catalog records before transaction planning.
 * Server authorization and shared atomic commit remain separate requirements. */
export function validateCanonicalCart(lines:CartLineInput[],catalog:Product[],allowResale=false):CartLineInput[]{
 if(!lines.length||lines.length>200)throw Error('Cart must contain 1–200 lines.');
 return lines.map(line=>{
  const product=catalog.find(p=>p.id===line.product.id);
  if(!product||!product.available||(!allowResale&&product.productType==='RESALE'))throw Error('Item is unavailable or resale posting is not enabled.');
  if(!Number.isSafeInteger(line.qty)||line.qty<=0||line.qty>10000)throw Error('Invalid item quantity.');
  if(line.sizeVariant&&line.sizeVariant!=='REGULAR'&&!product.sizeOptions?.some(s=>s.variant===line.sizeVariant))throw Error('Selected size is no longer available.');
  if(!Number.isSafeInteger(resolveUnitPriceForSize(product,line.sizeVariant))||resolveUnitPriceForSize(product,line.sizeVariant)<0||!Number.isFinite(product.taxRatePercent)||product.taxRatePercent<0||product.taxRatePercent>100)throw Error('Invalid catalog pricing.');
  const ids=line.selectedModifiers.map(m=>m.id);
  if(new Set(ids).size!==ids.length)throw Error('Duplicate modifiers.');
  const selectedModifiers=ids.map(id=>{
   const m=product.modifiers.find(m=>m.id===id);
   if(!m||!Number.isSafeInteger(m.pricePaise)||m.pricePaise<0)throw Error('Invalid or unavailable modifier.');
   return m;
  });
  return {...line,product,selectedModifiers};
 });
}
