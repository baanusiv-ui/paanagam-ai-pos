import { buildWorkbook, readWorkbookParts } from './recipeXlsx';
import { zipSync, strToU8 } from 'fflate';

export const headers = [
  'ingredient_id name storage_unit status sop_ids notes'.split(' '),
  'purchase_ref purchase_date supplier supplier_phone ingredient_id name quantity purchase_unit rate_inr amount_inr payment_method expiry_date'.split(
    ' ',
  ),
];
const sheets = ['Ingredients', 'Purchases', 'Instructions'];
export function template() {
  const parts = readWorkbookParts(buildWorkbook([headers[0]]));
  const files: Record<string, Uint8Array> = {};
  for (const [key, value] of parts) files[key] = strToU8(value.replace('RecipePlan', sheets[0]));
  for (const n of [2, 3]) {
    const rows =
      n === 2
        ? [headers[1]]
        : [
            ['Fill only one sheet per upload. Retain both header rows.'],
            ['1. Register Ingredients at zero stock.'],
            ['2. Record Purchases for registered ingredients in a separate workbook.'],
            ['Use NEW or EXISTING. REVIEW rows are excluded.'],
            ['Use g, kg, ml, L or nos. Dates YYYY-MM-DD.'],
            ['purchase_ref is optional. Enter the supplier invoice number when issued.'],
            ['Without an invoice, leave it blank for the first purchase per supplier and date.'],
            ['Use #2, #3 etc. for separate purchases that day. Repeat the same reference for all lines of a purchase.'],
            ['Payment CASH, UPI, BANK or CREDIT. No GST. Enter actual costs only.'],
          ];
    const path = 'xl/worksheets/sheet' + n + '.xml';
    files[path] = strToU8(readWorkbookParts(buildWorkbook(rows)).get('xl/worksheets/sheet1.xml')!);
    for (const key of ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', '[Content_Types].xml']) {
      const xml = new TextDecoder().decode(files[key]);
      const tag = xml.match(
        /<(?:sheet |Relationship |Override )[^>]*sheet1\.xml[^>]*\/>|<sheet name="Ingredients"[^>]*\/>/,
      )![0];
      files[key] = strToU8(
        xml.replace(
          tag,
          tag +
            tag
              .replace('Ingredients', sheets[n - 1])
              .replace('sheet1.xml', 'sheet' + n + '.xml')
              .replace('rId1', 'rId' + n)
              .replace('sheetId="1"', 'sheetId="' + n + '"'),
        ),
      );
    }
  }
  return zipSync(files);
}
export function parseInventory(bytes: Uint8Array) {
  const parts = readWorkbookParts(bytes);
  function xml(key: string) {
    const s = parts.get(key);
    if (!s || /<!DOCTYPE|<!ENTITY/i.test(s)) throw Error('Missing or unsafe worksheet');
    const doc = new DOMParser().parseFromString(s, 'application/xml');
    if (doc.querySelector('parsererror')) throw Error('Invalid XML');
    return doc;
  }
  const find = (d: Document | Element, t: string) => Array.from(d.getElementsByTagNameNS('*', t));
  const rels = find(xml('xl/_rels/workbook.xml.rels'), 'Relationship');
  const tabs = find(xml('xl/workbook.xml'), 'sheet');
  const shared = parts.has('xl/sharedStrings.xml')
    ? find(xml('xl/sharedStrings.xml'), 'si').map((e) => e.textContent)
    : [];
  if (rels.some(r=>r.getAttribute('TargetMode')==='External') ||
      new Set(rels.map(r=>r.getAttribute('Id'))).size!==rels.length)
    throw Error('Duplicate or external workbook relationship.');
  const seenPaths=new Set<string>();
  if (tabs.length !== 3) throw Error('Use the three-sheet template');
  const data = sheets.map((name, index) => {
    const tab = tabs.find((t) => t.getAttribute('name') === name);
    const id = tab?.getAttributeNS(
      'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
      'id',
    );
    const path = rels
      .find((r) => r.getAttribute('Id') === id)
      ?.getAttribute('Target')
      ?.replace(/^\/xl\//, '');
    if (!path || !/^worksheets\/sheet\d+\.xml$/.test(path)) throw Error('Missing ' + name);
    if(seenPaths.has(path)||tab?.getAttribute('state')==='veryHidden')throw Error('Invalid sheet mapping for '+name);
    seenPaths.add(path);
    const doc = xml('xl/' + path);
    if (index === 2) return [];
    const rows: string[][] = [];
    let lastRow=0;
    let total = 0,
      footer = false;
    for (const row of find(doc, 'row')) {
      const n = Number(row.getAttribute('r')),
        values: string[] = [];
      if(!Number.isSafeInteger(n)||n<=lastRow||n>1048576||row.getAttribute('hidden')==='1'||row.getAttribute('hidden')==='true')
        throw Error(name+' invalid, hidden or repeated row '+n);
      lastRow=n;
      for (const c of find(row, 'c')) {
        const ref = c.getAttribute('r') || '',
          j = ref.charCodeAt(0) - 65;
        if (j < 0 || j >= headers[index].length || ref !== ref[0] + n || values[j] != null)
          throw Error(name + ' invalid cell ' + ref);
        const f = find(c, 'f')[0]?.textContent;
        if (
          f != null &&
          !(index === 1 && j === 9 && (f === 'G' + n + '*I' + n || /^SUM\(J2:J\d+\)$/.test(f)))
        )
          throw Error('Unsupported formula ' + ref);
        const type = c.getAttribute('t') || 'n',
          raw = find(c, 'v')[0]?.textContent || '';
        if (!['inlineStr', 's', 'str', 'n'].includes(type)) throw Error('Invalid ' + ref);
        if(type==='s'&&!/^\d+$/.test(raw))throw Error(name+' invalid shared text '+ref);
        const v = type === 's' ? shared[Number(raw)] : type === 'inlineStr' ? c.textContent : raw;
        if (v == null || v.length > 500) throw Error('Check ' + ref);
        values[j] = v.trim();
        if (index === 1 && (j === 1 || j === 11) && type === 'n' && /^\d{5}$/.test(raw))
          values[j] = new Date((+raw - 25569) * 86400000).toISOString().slice(0, 10);
      }
      if (!values.some(Boolean)) continue;
      if (!rows.length) {
        if (
          n !== 1 ||
          ![headers[index].join('|'), headers[index].slice(0, index ? 11 : 6).join('|')].includes(
            values.join('|'),
          )
        )
          throw Error('Check ' + name + ' headers');
      } else if (index && values[8] === 'Total' && !values.some((v, k) => v && k !== 8 && k !== 9)) {
        if (footer || Math.round(Number(values[9]) * 100) !== total) throw Error('Purchase total mismatch');
        footer = true;
        continue;
      } else if (index) {
        if (footer) throw Error('Unexpected row after total');
        const amount=Math.round(Number(values[6])*Number(values[8])*100);
        if(!Number.isSafeInteger(amount)||amount<=0||Number(values[6])<=0||
           (values[9]&&Number(values[9])!==amount/100))throw Error('Purchases row '+n+' · check quantity, rate and total');
        total += amount;
      }
      const normalized = headers[index].map((_, j) => values[j] || '');
      // Normalize case only for enum-like values; do not guess payment, invoice or quantity.
      if (index === 1) {
        const payment = normalized[10].toUpperCase();
        if (payment && !['CASH', 'UPI', 'BANK', 'CREDIT'].includes(payment)) {
          throw Error('Purchases row ' + n + ' · ' + normalized[5] + ' · choose CASH, UPI, BANK or CREDIT');
        }
        normalized[10] = payment;
      }
      rows.push(normalized);
    }
    if (!rows.length) throw Error('Missing headers');
    return rows.slice(1);
  });
  if(data[0].length&&data[1].length)throw Error('Use separate uploads for ingredients and purchases.');
  return { ingredients: data[0], purchases: data[1] };
}
