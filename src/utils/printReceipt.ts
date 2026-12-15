import { formatWhatsAppReceiptText } from '../engines/posEngine';
import type { ReceiptLanguage, ReceiptPrinterConfig, Sale } from '../types/domain';

/** Opens the browser print dialog for plain text at thermal paper width. */
export function printText(fullText: string, paperWidthMm: number): void {
  const widthCss = paperWidthMm === 58 ? '58mm' : '80mm';
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.srcdoc = `<!doctype html><html><body style="font-family:monospace;white-space:pre-wrap;padding:8px;font-size:11px;width:${widthCss};margin:0;">${fullText
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')}</body></html>`;
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => iframe.remove(), 1500);
    }
  };
  document.body.appendChild(iframe);
}

export function printThermalReceipt(sale: Sale, config: ReceiptPrinterConfig, language: ReceiptLanguage): void {
  const rawBody = formatWhatsAppReceiptText(sale, language);
  const headerLines = [
    config.headerEnglish,
    config.headerTamil,
    config.gstin ? `GSTIN: ${config.gstin}` : '',
    '--------------------------------',
  ]
    .filter(Boolean)
    .join('\n');
  const footerLines = [
    '--------------------------------',
    config.footerNote,
  ]
    .filter(Boolean)
    .join('\n');
  const fullText = `${headerLines}\n${rawBody}\n${footerLines}`;
  printText(fullText, config.paperWidthMm);
}
