import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { IntelligenceExportCandidateRepository } from './intelligenceExportCandidateRepository';

const day='2026-12-20',branch='branch_valayapatty';
function setup(count=0) {
  const get=vi.fn(async (query:{path:string})=>({size:query.path.endsWith('/sales')?count:0,docs:[]}));
  const ref=(path:string):any=>({path,collection:(name:string)=>ref(path+'/'+name),doc:(name:string)=>ref(path+'/'+name),limit:()=>ref(path)});
  const collection=vi.fn(ref);
  const runTransaction=vi.fn(async (fn:(tx:unknown)=>Promise<unknown>,_options:unknown)=>fn({get}));
  return {repo:new IntelligenceExportCandidateRepository({collection,runTransaction} as unknown as Firestore),get,collection,runTransaction};
}
function enable() {
  vi.stubEnv('NODE_ENV','test');
  vi.stubEnv('FIRESTORE_EMULATOR_HOST','127.0.0.1:8080');
  vi.stubEnv('POS_SHARED_REHEARSAL_ENABLED','true');
}
afterEach(()=>vi.unstubAllEnvs());
describe('read-only candidate source',()=>{
  it('refuses production and foreign branch requests before touching the database',async()=>{
    enable();
    const s=setup();
    vi.stubEnv('NODE_ENV','production');
    await expect(s.repo.sales(branch,day)).rejects.toThrow();
    vi.stubEnv('NODE_ENV','test');
    await expect(s.repo.sales('other',day)).rejects.toThrow();
    await expect(s.repo.inventory(branch,'2026-02-30')).rejects.toThrow();
    expect(s.collection).not.toHaveBeenCalled();
  });
  it('reads only scoped ledger collections using a read-only transaction',async()=>{
    enable();
    const s=setup();
    expect(await s.repo.sales(branch,day)).toMatchObject({authoritative:false,totals:{bills:0}});
    expect(s.runTransaction).toHaveBeenCalledWith(expect.any(Function),{readOnly:true});
    expect(s.get.mock.calls.map(([q])=>q.path)).toEqual(['posInventory/branch_valayapatty/sales','posInventory/branch_valayapatty/refundRecords','posInventory/branch_valayapatty/journals']);
  });
  it('rejects oversized snapshots rather than exporting partial aggregates',async()=>{
    enable();
    const s=setup(1001);
    await expect(s.repo.sales(branch,day)).rejects.toThrow('no partial export');
    expect(s.get).toHaveBeenCalledTimes(1);
  });
});
