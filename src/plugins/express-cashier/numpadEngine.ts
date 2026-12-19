// Context-aware numeric-only keypad billing engine for Paanagam POS Express Cashier.
// Supports physical Numpad keys and Num Lock without mouse or alphabetic keyboard.

export type NumpadMode = 'MENU' | 'QTY' | 'AMOUNT' | 'CONFIRM_CANCEL' | 'CONFIRM_CLOSE_SHIFT';

export type NumpadAction =
  | { type: 'NONE' }
  | { type: 'PRODUCT_CODE'; code: string }
  | { type: 'ADD_ITEM' }
  | { type: 'REMOVE_ITEM' }
  | { type: 'SET_QTY'; qty: number }
  | { type: 'SET_AMOUNT_PAISE'; paise: number }
  | { type: 'HOLD' }
  | { type: 'RETRIEVE' }
  | { type: 'PAYMENT' }
  | { type: 'PAY_CASH' }
  | { type: 'PAY_UPI' }
  | { type: 'PAY_SPLIT' }
  | { type: 'REPRINT' }
  | { type: 'REQUEST_CANCEL' }
  | { type: 'CONFIRM_CANCEL' }
  | { type: 'OPEN_SHIFT' }
  | { type: 'REQUEST_CLOSE_SHIFT' }
  | { type: 'CONFIRM_CLOSE_SHIFT' }
  | { type: 'ENTER_CONFIRM' }
  | { type: 'INVALID_CODE'; code: string };

export interface NumpadState {
  mode: NumpadMode;
  buffer: string;
  lastEnterAt: number;
}

export function createNumpadState(): NumpadState {
  return { mode: 'MENU', buffer: '', lastEnterAt: 0 };
}

export function normalizeNumpadKey(key: string, code?: string): string | null {
  if (code) {
    if (code.startsWith('Numpad') && /^Numpad[0-9]$/.test(code)) return code.slice(6);
    if (code === 'NumpadAdd') return '+';
    if (code === 'NumpadSubtract') return '-';
    if (code === 'NumpadMultiply') return '*';
    if (code === 'NumpadDivide') return '/';
    if (code === 'NumpadDecimal') return '.';
    if (code === 'NumpadEnter') return 'Enter';
  }
  if (/^[0-9]$/.test(key)) return key;
  if (key === '+' || key === '-' || key === '*' || key === '/' || key === '.' || key === 'Enter' || key === 'Escape') {
    return key;
  }
  return null;
}

export function handleNumpadKey(
  state: NumpadState,
  rawKey: string,
  rawCode?: string,
  nowMs: number = Date.now(),
): { state: NumpadState; action: NumpadAction } {
  const key = normalizeNumpadKey(rawKey, rawCode);
  if (!key) return { state, action: { type: 'NONE' } };

  if (key === 'Escape') {
    return { state: { ...state, mode: 'MENU', buffer: '' }, action: { type: 'NONE' } };
  }

  // Prevent accidental repeated Enter within 250ms
  if (key === 'Enter' && nowMs - state.lastEnterAt < 250) {
    return { state, action: { type: 'NONE' } };
  }

  if (state.mode === 'CONFIRM_CANCEL') {
    if (key === 'Enter') {
      return { state: { mode: 'MENU', buffer: '', lastEnterAt: nowMs }, action: { type: 'CONFIRM_CANCEL' } };
    }
    return { state: { ...state, mode: 'MENU', buffer: '' }, action: { type: 'NONE' } };
  }

  if (state.mode === 'CONFIRM_CLOSE_SHIFT') {
    if (key === 'Enter') {
      return { state: { mode: 'MENU', buffer: '', lastEnterAt: nowMs }, action: { type: 'CONFIRM_CLOSE_SHIFT' } };
    }
    return { state: { ...state, mode: 'MENU', buffer: '' }, action: { type: 'NONE' } };
  }

  if (state.mode === 'QTY') {
    if (/^[0-9]$/.test(key) && state.buffer.length < 3) {
      return { state: { ...state, buffer: state.buffer + key }, action: { type: 'NONE' } };
    }
    if (key === 'Enter') {
      const qty = Number.parseInt(state.buffer, 10);
      const nextState: NumpadState = { mode: 'MENU', buffer: '', lastEnterAt: nowMs };
      if (!Number.isInteger(qty) || qty < 1 || qty > 999) {
        return { state: nextState, action: { type: 'INVALID_CODE', code: state.buffer } };
      }
      return { state: nextState, action: { type: 'SET_QTY', qty } };
    }
    return { state, action: { type: 'NONE' } };
  }

  if (state.mode === 'AMOUNT') {
    if ((/^[0-9]$/.test(key) || (key === '.' && !state.buffer.includes('.'))) && state.buffer.length < 8) {
      return { state: { ...state, buffer: state.buffer + key }, action: { type: 'NONE' } };
    }
    if (key === 'Enter') {
      const rupees = Number.parseFloat(state.buffer || '0');
      const nextState: NumpadState = { mode: 'MENU', buffer: '', lastEnterAt: nowMs };
      if (!Number.isFinite(rupees) || rupees < 0) {
        return { state: nextState, action: { type: 'INVALID_CODE', code: state.buffer } };
      }
      return { state: nextState, action: { type: 'SET_AMOUNT_PAISE', paise: Math.round(rupees * 100) } };
    }
    return { state, action: { type: 'NONE' } };
  }

  // MENU mode
  if (key === '+') return { state, action: { type: 'ADD_ITEM' } };
  if (key === '-') return { state, action: { type: 'REMOVE_ITEM' } };
  if (key === '*') return { state: { ...state, mode: 'QTY', buffer: '' }, action: { type: 'NONE' } };
  if (key === '/') return { state: { ...state, buffer: '' }, action: { type: 'HOLD' } };
  if (key === '.') return { state: { ...state, mode: 'AMOUNT', buffer: '' }, action: { type: 'NONE' } };
  if (key === 'Enter') {
    return { state: { ...state, lastEnterAt: nowMs, buffer: '' }, action: { type: 'ENTER_CONFIRM' } };
  }

  if (/^[0-9]$/.test(key)) {
    const nextBuf = state.buffer + key;
    if (nextBuf.length < 2) {
      return { state: { ...state, buffer: nextBuf }, action: { type: 'NONE' } };
    }
    const num = Number.parseInt(nextBuf, 10);
    const resetState: NumpadState = { ...state, buffer: '' };
    if (num >= 0 && num <= 89) return { state: resetState, action: { type: 'PRODUCT_CODE', code: nextBuf } };
    if (num === 90) return { state: resetState, action: { type: 'PAYMENT' } };
    if (num === 91) return { state: resetState, action: { type: 'PAY_CASH' } };
    if (num === 92) return { state: resetState, action: { type: 'PAY_UPI' } };
    if (num === 93) return { state: resetState, action: { type: 'PAY_SPLIT' } };
    if (num === 94) return { state: resetState, action: { type: 'HOLD' } };
    if (num === 95) return { state: resetState, action: { type: 'RETRIEVE' } };
    if (num === 96) return { state: resetState, action: { type: 'REPRINT' } };
    if (num === 97) return { state: { ...resetState, mode: 'CONFIRM_CANCEL' }, action: { type: 'REQUEST_CANCEL' } };
    if (num === 98) return { state: resetState, action: { type: 'OPEN_SHIFT' } };
    if (num === 99) return { state: { ...resetState, mode: 'CONFIRM_CLOSE_SHIFT' }, action: { type: 'REQUEST_CLOSE_SHIFT' } };
    return { state: resetState, action: { type: 'INVALID_CODE', code: nextBuf } };
  }

  return { state, action: { type: 'NONE' } };
}
