import {it,expect,vi,afterEach} from 'vitest';
import {inventoryDraftStore,inventoryStep} from '../plugins/express-cashier/inventoryDraft';

afterEach(()=>{vi.unstubAllGlobals()});
it('restores only the current owner draft, never approval evidence or stale edits', async()=>{
  const slots = new Map<string,string>();
  vi.stubGlobal('localStorage',{
    getItem:(k:string)=>slots.get(k)??null,
    setItem:(k:string,v:string)=>slots.set(k,v),
    removeItem:(k:string)=>slots.delete(k),
  });
  const owner='ab'.repeat(32);
  const cache=await inventoryDraftStore(owner);
  const row=(payment:string,expiry:string)=>[...Array(10).fill(''),payment,expiry];
  const draft={ingredients:[],purchases:[row('CASH','2027-02-01'),row('BANK','2027-02-02')],confirm:'never-save'};
  await Promise.all([cache.save({ingredients:[],purchases:[row('CREDIT','')]}),cache.save(draft)]);
  expect(slots.size).toBe(1);
  expect(JSON.stringify([...slots])).not.toMatch(/CASH|BANK|2027-02|never-save/);
  expect(await (await inventoryDraftStore('cd'.repeat(32))).read()).toBeUndefined();
  const restored=await inventoryDraftStore(owner);
  expect(await restored.read()).toEqual({ingredients:[],purchases:draft.purchases});
  await restored.save({ingredients:[],purchases:[]});
  expect(slots.size).toBe(0);
  await expect(cache.save(draft)).rejects.toThrow(/another tab/);
});

it('isolates the selected preview and retains the opposite draft after posting', () => {
  const draft = { ingredients: [['coffee']], purchases: [['invoice']] };
  const master = inventoryStep(draft, 'ingredients');
  const purchases = inventoryStep(draft, 'purchases');
  expect(master).toEqual({ ingredients: [['coffee']], purchases: [] });
  expect(purchases).toEqual({ ingredients: [], purchases: [['invoice']] });
  expect(draft).toEqual({ ingredients: [['coffee']], purchases: [['invoice']] });
});
