export type InventoryDraft = { ingredients: string[][]; purchases: string[][] };
// The encrypted draft can hold both steps, but each approval covers only one.
export function inventoryStep(draft: InventoryDraft, step: keyof InventoryDraft): InventoryDraft {
  return {
    ingredients: step === 'ingredients' ? draft.ingredients : [],
    purchases: step === 'purchases' ? draft.purchases : [],
  };
}

const encoder = new TextEncoder();
const encode = (bytes: Uint8Array) => {
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw);
};
const decode = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));

// Only the MFA-authorized inventory read returns this owner's scoped draft key.
// Never persist keys, validation results, approval tokens or posting commands.
export async function inventoryDraftStore(material: string) {
  if (!/^[a-f0-9]{64}$/.test(material)) throw Error('Missing draft key');
  const bytes = Uint8Array.from(material.match(/../g)!, pair => parseInt(pair, 16));
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const slot = 'pos.inventory.draft.v1.' + encode(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  let last = localStorage.getItem(slot);
  let generation = 0;
  return {
    async read(): Promise<InventoryDraft | undefined> {
      if (!last) return;
      const [iv, body] = last.split('.');
      const raw = await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv)},key,decode(body));
      const {ingredients,purchases} = JSON.parse(new TextDecoder().decode(raw));
      const valid = (rows:unknown, count:number) => Array.isArray(rows) && rows.every(r =>
        Array.isArray(r) && r.length===count && r.every(v => typeof v==='string'));
      if (!valid(ingredients,6) || !valid(purchases,12)) throw Error('Invalid draft');
      return {ingredients,purchases};
    },
    async save({ingredients,purchases}: InventoryDraft) {
      const current = ++generation;
      let next: string | null = null;
      if (ingredients.length || purchases.length) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const raw = encoder.encode(JSON.stringify({ingredients,purchases}));
        const body = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,raw);
        next = encode(iv)+'.'+encode(new Uint8Array(body));
      }
      if (current !== generation) return false;
      if (localStorage.getItem(slot) !== last) throw Error('Draft changed in another tab');
      if (next === null) localStorage.removeItem(slot);
      else localStorage.setItem(slot,next);
      last = next;
      return true;
    }
  };
}
