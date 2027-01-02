import type { Product } from '../types/domain';
type PaymentMethod = 'cash' | 'card' | 'upi';
type SaleChannel = 'takeaway' | 'dine-in' | 'delivery';

export interface VoiceMatchedItem {
  product: Product;
  quantity: number;
}

export interface VoiceOrderParseResult {
  items: VoiceMatchedItem[];
  paymentMethod?: PaymentMethod;
  channel?: SaleChannel;
  action?: 'clear_cart' | 'hold_order';
  unmatchedText?: string;
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  to: 2,
  too: 2,
  three: 3,
  four: 4,
  for: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  dozen: 12,
  // Tamil
  ஒரு: 1,
  ஒன்று: 1,
  ஒன்னு: 1,
  இரண்டு: 2,
  ரெண்டு: 2,
  மூன்று: 3,
  மூணு: 3,
  நான்கு: 4,
  நாலு: 4,
  ஐந்து: 5,
  அஞ்சு: 5,
  ஆறு: 6,
  ஏழு: 7,
  எட்டு: 8,
  ஒன்பது: 9,
  பத்து: 10,
  // Tanglish
  oru: 1,
  onnu: 1,
  ondru: 1,
  rendu: 2,
  irandu: 2,
  moonu: 3,
  moondru: 3,
  naalu: 4,
  naanku: 4,
  anju: 5,
  ainthu: 5,
  aaru: 6,
  ezhu: 7,
  ettu: 8,
  onbathu: 9,
  pathu: 10,
};

const PRODUCT_ALIASES: Record<string, string[]> = {
  'prod-jaggery-paanagam': [
    'paanagam',
    'panagam',
    'panakam',
    'jaggery',
    'karupatti',
    'பானகம்',
    'கருப்பட்டி',
    'கருப்பட்டி பானகம்',
  ],
  'prod-sukku-malli': [
    'sukku',
    'malli',
    'kaapi',
    'kapi',
    'coffee',
    'herbal coffee',
    'சுக்கு',
    'மல்லி',
    'சுக்கு மல்லி',
    'காபி',
  ],
  'prod-millet-pongal': [
    'pongal',
    'ven pongal',
    'samai',
    'millet',
    'பொங்கல்',
    'வெண்பொங்கல்',
    'சாமை',
  ],
  'prod-paruppu-vadai': [
    'vadai',
    'vada',
    'paruppu',
    'masala vada',
    'fritter',
    'வடை',
    'பருப்பு வடை',
    'பருப்பு',
  ],
  'prod-vetiver-neer-mor': [
    'neer mor',
    'neermor',
    'mor',
    'moru',
    'buttermilk',
    'vetiver',
    'நீர்மோர்',
    'மோர்',
    'வெட்டிவேர்',
  ],
  'prod-ragi-kozhi-combo': [
    'combo',
    'breakfast combo',
    'heritage combo',
    'special combo',
    'காம்போ',
    'காலை காம்போ',
  ],
};

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,;!?()/\\|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseLeadingQuantity(tokens: string[]): { qty: number; remaining: string[] } {
  if (tokens.length === 0) return { qty: 1, remaining: [] };
  const first = tokens[0];
  if (/^\d+$/.test(first)) {
    const parsed = parseInt(first, 10);
    if (parsed > 0 && parsed <= 99) {
      return { qty: parsed, remaining: tokens.slice(1) };
    }
  }
  if (NUMBER_WORDS[first] !== undefined) {
    return { qty: NUMBER_WORDS[first], remaining: tokens.slice(1) };
  }
  return { qty: 1, remaining: tokens };
}

function parseTrailingQuantity(tokens: string[]): { qty: number | null; remaining: string[] } {
  if (tokens.length < 2) return { qty: null, remaining: tokens };
  const last = tokens[tokens.length - 1];
  if (/^\d+$/.test(last)) {
    const parsed = parseInt(last, 10);
    if (parsed > 0 && parsed <= 99) {
      return { qty: parsed, remaining: tokens.slice(0, -1) };
    }
  }
  if (NUMBER_WORDS[last] !== undefined) {
    return { qty: NUMBER_WORDS[last], remaining: tokens.slice(0, -1) };
  }
  return { qty: null, remaining: tokens };
}

function scoreProductMatch(clause: string, product: Product): number {
  const normClause = normalizeText(clause);
  if (!normClause) return 0;

  const skuLower = product.sku.toLowerCase();
  if (skuLower && normClause.includes(skuLower)) return 100;

  const nameEn = normalizeText(product.name);
  const nameTa = normalizeText(product.tamilName || '');
  if (normClause.includes(nameEn) || (nameTa && normClause.includes(nameTa))) return 90;

  const aliases = PRODUCT_ALIASES[product.id] ?? [];
  let bestAliasScore = 0;
  for (const alias of aliases) {
    const normAlias = normalizeText(alias);
    if (!normAlias) continue;
    if (normClause === normAlias) return 95;
    if (normClause.includes(normAlias)) {
      bestAliasScore = Math.max(bestAliasScore, 70 + Math.min(normAlias.length, 20));
    }
  }
  if (bestAliasScore > 0) return bestAliasScore;

  // Generic word overlap fallback for dynamically added products
  const clauseTokens = normClause.split(' ').filter((t) => t.length >= 3);
  const productTokens = `${nameEn} ${nameTa}`.split(' ').filter((t) => t.length >= 3);
  let overlap = 0;
  for (const ct of clauseTokens) {
    if (productTokens.some((pt) => pt === ct || (pt.length >= 4 && pt.startsWith(ct)))) {
      overlap += 1;
    }
  }
  return overlap > 0 ? overlap * 25 : 0;
}

function findBestProduct(clause: string, products: Product[]): Product | null {
  let best: Product | null = null;
  let bestScore = 0;
  for (const p of products) {
    if (!p.available || p.productType === 'RESALE') continue;
    const score = scoreProductMatch(clause, p);
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return bestScore >= 25 ? best : null;
}

export function parseVoiceOrder(transcript: string, products: Product[]): VoiceOrderParseResult {
  const result: VoiceOrderParseResult = { items: [] };
  const normalized = normalizeText(transcript);
  if (!normalized) return result;

  // Cart-level commands
  if (
    /(clear|reset|empty)\s+(cart|bill|order)|கார்ட்\s*அழி|பில்\s*அழி/.test(normalized)
  ) {
    result.action = 'clear_cart';
    return result;
  }

  if (/(hold|pause)\s+(order|bill)|பில்\s*நிறுத்து|நிறுத்தி\s*வை/.test(normalized)) {
    result.action = 'hold_order';
    return result;
  }

  // Optional payment method detection
  if (/\b(upi|gpay|phonepe|paytm)\b|யூபிஐ/.test(normalized)) {
    result.paymentMethod = 'upi';
  } else if (/\bcash\b|ரொக்கம்|பணம்/.test(normalized)) {
    result.paymentMethod = 'cash';
  } else if (/\bcard\b|கார்டு/.test(normalized)) {
    result.paymentMethod = 'card';
  }

  // Optional channel detection
  if (/\b(takeaway|take away|parcel)\b|பார்சல்/.test(normalized)) {
    result.channel = 'takeaway';
  } else if (/\b(dine in|dinein)\b|இங்கே/.test(normalized)) {
    result.channel = 'dine-in';
  } else if (/\bdelivery\b|டெலிவரி/.test(normalized)) {
    result.channel = 'delivery';
  }

  // Split utterance into item clauses using English & Tamil conjunctions or commas
  const rawClauses = transcript
    .split(/[,&+]|\b(?:and|plus|with|then)\b|(?:மற்றும்|அப்புறம்|கூட)/gi)
    .map((c) => c.trim())
    .filter(Boolean);

  // Also split inline runs like "2 paanagam 3 vadai" when a number follows non-number words
  const expandedClauses: string[] = [];
  for (const clause of rawClauses) {
    const tokens = normalizeText(clause).split(' ').filter(Boolean);
    let current: string[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const isQty = /^\d+$/.test(tok) || NUMBER_WORDS[tok] !== undefined;
      if (i + 1 < tokens.length && isQty && current.length > 0 && findBestProduct(current.join(' '), products)) {
        expandedClauses.push(current.join(' '));
        current = [tok];
      } else {
        current.push(tok);
      }
    }
    if (current.length > 0) expandedClauses.push(current.join(' '));
  }

  const quantityMap = new Map<string, VoiceMatchedItem>();
  const unmatched: string[] = [];

  for (const clause of expandedClauses) {
    const tokens = normalizeText(clause)
      .split(' ')
      .filter((t) => t && !['add', 'give', 'me', 'please', 'bill', 'order', 'கொடு', 'போடு', 'சேர்'].includes(t));

    if (tokens.length === 0) continue;

    // Try leading quantity first ("2 paanagam"), then trailing ("paanagam 2")
    const lead = parseLeadingQuantity(tokens);
    let qty = lead.qty;
    let searchTokens = lead.remaining;

    if (qty === 1 && lead.remaining.length === tokens.length) {
      const trail = parseTrailingQuantity(tokens);
      if (trail.qty !== null) {
        qty = trail.qty;
        searchTokens = trail.remaining;
      }
    }

    const searchPhrase = searchTokens.join(' ');
    const matched = findBestProduct(searchPhrase || clause, products);
    if (matched) {
      const existing = quantityMap.get(matched.id);
      if (existing) {
        existing.quantity += qty;
      } else {
        quantityMap.set(matched.id, { product: matched, quantity: qty });
      }
    } else {
      unmatched.push(clause);
    }
  }

  result.items = Array.from(quantityMap.values());
  if (unmatched.length > 0) {
    result.unmatchedText = unmatched.join(', ');
  }
  return result;
}
