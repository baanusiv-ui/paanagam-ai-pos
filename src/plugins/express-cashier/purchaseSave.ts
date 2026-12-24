import type { InventoryDraft } from './inventoryDraft';
// One user action; preserve the existing server-signed preview and commit protocol.
// Never retry a confirmation automatically: it may already have committed.
export async function savePurchase(run: (input: unknown) => Promise<any>, draft: InventoryDraft) {
  if (draft.ingredients.length || !draft.purchases.length) throw Error('Select purchase lines first.');
  const preview = await run({ draft });
  if (preview?.error) return preview;
  if (typeof preview?.token !== 'string' || !/^[a-f0-9]{64}$/.test(preview.token)) {
    throw Error('Purchase validation did not return a valid confirmation.');
  }
  const result = await run({ draft, confirm: preview.token });
  if (result?.error) return result;
  if (typeof result?.posted !== 'string' || !result.posted) {
    throw Error('Purchase acknowledgement unavailable. Check Purchase history before retrying.');
  }
  return result;
}
