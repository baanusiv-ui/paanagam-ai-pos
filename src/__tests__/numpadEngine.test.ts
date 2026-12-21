import { describe, expect, it } from 'vitest';
import { createNumpadState, handleNumpadKey } from '../plugins/express-cashier/numpadEngine';

describe('Express Cashier numeric-only keypad engine', () => {
  it('maps 00-89 to product codes and 90-99 to cashier functions', () => {
    let s = createNumpadState();
    ({ state: s } = handleNumpadKey(s, '0', 'Numpad0', 1000));
    const p = handleNumpadKey(s, '1', 'Numpad1', 1010);
    expect(p.action).toEqual({ type: 'PRODUCT_CODE', code: '01' });

    const cases: Array<[string, string, string]> = [
      ['9', '0', 'PAYMENT'],
      ['9', '1', 'PAY_CASH'],
      ['9', '2', 'PAY_UPI'],
      ['9', '3', 'PAY_SPLIT'],
      ['9', '4', 'HOLD'],
      ['9', '5', 'RETRIEVE'],
      ['9', '6', 'REPRINT'],
      ['9', '8', 'OPEN_SHIFT'],
    ];
    for (const [d1, d2, expected] of cases) {
      let st = createNumpadState();
      ({ state: st } = handleNumpadKey(st, d1, undefined, 2000));
      const res = handleNumpadKey(st, d2, undefined, 2010);
      expect(res.action.type).toBe(expected);
    }
  });

  it('requires Enter confirmation for cancel (97) and close shift (99)', () => {
    let s = createNumpadState();
    ({ state: s } = handleNumpadKey(s, '9', undefined, 1000));
    const reqCancel = handleNumpadKey(s, '7', undefined, 1010);
    expect(reqCancel.action.type).toBe('REQUEST_CANCEL');
    const confCancel = handleNumpadKey(reqCancel.state, 'Enter', 'NumpadEnter', 1500);
    expect(confCancel.action.type).toBe('CONFIRM_CANCEL');

    s = createNumpadState();
    ({ state: s } = handleNumpadKey(s, '9', undefined, 2000));
    const reqClose = handleNumpadKey(s, '9', undefined, 2010);
    expect(reqClose.action.type).toBe('REQUEST_CLOSE_SHIFT');
    const confClose = handleNumpadKey(reqClose.state, 'Enter', 'NumpadEnter', 2500);
    expect(confClose.action.type).toBe('CONFIRM_CLOSE_SHIFT');
  });

  it('prevents product codes from triggering during QTY (*) and AMOUNT (.) entry', () => {
    let s = createNumpadState();
    ({ state: s } = handleNumpadKey(s, '*', 'NumpadMultiply', 1000));
    ({ state: s } = handleNumpadKey(s, '9', 'Numpad9', 1010));
    ({ state: s } = handleNumpadKey(s, '1', 'Numpad1', 1020));
    const qtyRes = handleNumpadKey(s, 'Enter', 'NumpadEnter', 1500);
    expect(qtyRes.action).toEqual({ type: 'SET_QTY', qty: 91 });

    ({ state: s } = handleNumpadKey(qtyRes.state, '.', 'NumpadDecimal', 2000));
    ({ state: s } = handleNumpadKey(s, '9', 'Numpad9', 2010));
    ({ state: s } = handleNumpadKey(s, '0', 'Numpad0', 2020));
    ({ state: s } = handleNumpadKey(s, '.', 'NumpadDecimal', 2030));
    ({ state: s } = handleNumpadKey(s, '5', 'Numpad5', 2040));
    const amtRes = handleNumpadKey(s, 'Enter', 'NumpadEnter', 2500);
    expect(amtRes.action).toEqual({ type: 'SET_AMOUNT_PAISE', paise: 9050 });
  });

  it('debounces accidental repeated Enter within 250ms', () => {
    const s = createNumpadState();
    const first = handleNumpadKey(s, 'Enter', 'NumpadEnter', 1000);
    expect(first.action.type).toBe('ENTER_CONFIRM');
    const second = handleNumpadKey(first.state, 'Enter', 'NumpadEnter', 1100);
    expect(second.action.type).toBe('NONE');
  });
});
