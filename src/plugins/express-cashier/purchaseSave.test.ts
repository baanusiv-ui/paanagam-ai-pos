import { describe, it, expect, vi } from 'vitest';
import { savePurchase } from './purchaseSave';
const draft = {
  ingredients: [],
  purchases: [['#2', '2026-12-24', 'Supplier', '', 'ing_water', 'Water', '20', 'L', '1.25', '25', 'UPI', '']],
};
const token = 'a'.repeat(64);
describe('single-click purchase save', () => {
  it('validates and posts exactly the same draft once', async () => {
    const run = vi.fn().mockResolvedValueOnce({ token }).mockResolvedValueOnce({ posted: 'receipt' });
    expect(await savePurchase(run, draft)).toEqual({ posted: 'receipt' });
    expect(run.mock.calls).toEqual([[{ draft }], [{ draft, confirm: token }]]);
  });
  it('does not post when validation fails', async () => {
    const run = vi.fn().mockResolvedValue({ error: 'duplicate invoice' });
    expect(await savePurchase(run, draft)).toEqual({ error: 'duplicate invoice' });
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('does not retry an ambiguous confirmation', async () => {
    const run = vi.fn().mockResolvedValueOnce({ token }).mockRejectedValueOnce(Error('network'));
    await expect(savePurchase(run, draft)).rejects.toThrow('network');
    expect(run).toHaveBeenCalledTimes(2);
  });
  it('fails closed without a signed preview', async () => {
    const run = vi.fn().mockResolvedValue({ token: 'invalid' });
    await expect(savePurchase(run, draft)).rejects.toThrow('valid confirmation');
    expect(run).toHaveBeenCalledTimes(1);
  });
});
