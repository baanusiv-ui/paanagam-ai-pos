import {afterEach,describe,it,expect,vi} from 'vitest';
import {publishPosCandidateSnapshot} from './pos-pbos-exchange';
import {posRehearsalFixture as fixture} from './__fixtures__/pbos-pos-rehearsal-snapshot';
afterEach(()=>vi.unstubAllEnvs());
const enable=()=>{vi.stubEnv('PAANAGAM_SUPABASE_CANDIDATE','1');vi.stubEnv('POS_PBOS_EXCHANGE_REHEARSAL','1');};
describe('restricted POS candidate exchange',()=>{
 it('publishes only the existing reconciled aggregate contract',async()=>{
  enable();const q=vi.fn(async(_sql:string,_args:unknown[])=>({rows:[{revision:1}]}));
  expect(await publishPosCandidateSnapshot(q,fixture,fixture.day,1)).toMatchObject({state:'published',authoritative:false});
  const [sql,args]=q.mock.calls[0];expect(sql).toContain('on conflict');expect(args.slice(0,4)).toEqual(['paanagam','branch_valayapatty',fixture.day,1]);expect(args[6]).toBe(2000);
  expect(JSON.parse(String(args[13]))).toEqual(fixture.sales.productDemand);expect(JSON.parse(String(args[14]))).toEqual(fixture.inventory.rows);
 });
 it('rejects invalid scope, contact fields and authority claims before any write',async()=>{
  enable();const q=vi.fn(async()=>({rows:[]}));
  for(const invalid of [{...fixture,outletId:'other'},{...fixture,customerPhone:'synthetic'},{...fixture,authoritative:true},{...fixture,productionExportAllowed:true}])await expect(publishPosCandidateSnapshot(q,invalid,fixture.day,1)).rejects.toThrow();
  expect(q).not.toHaveBeenCalled();
 });
 it('accepts an exact duplicate, rejects changed revision and fails closed outside candidate',async()=>{
  enable();const q=vi.fn(async():Promise<{rows:Record<string,unknown>[]}>=>( {rows:[]} )).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{revision:1}]});
  expect((await publishPosCandidateSnapshot(q,fixture,fixture.day,1)).state).toBe('already_published');
  await expect(publishPosCandidateSnapshot(q,fixture,fixture.day,1)).rejects.toThrow('revision conflict');
  vi.stubEnv('POS_PBOS_EXCHANGE_REHEARSAL','0');await expect(publishPosCandidateSnapshot(q,fixture,fixture.day,2)).rejects.toThrow('isolated');
 });
});

it('rejects unreconciled and unexpected hourly fields before SQL write',async()=>{
 enable();const q=vi.fn(async(_sql:string,_args:unknown[])=>({rows:[{revision:1}]}));
 const hours=[{hour:5,bills:1,refundEvents:0,grossCollectedPaise:1890,refundPaise:0,netCollectionsPaise:1890}];
 await expect(publishPosCandidateSnapshot(q,fixture,fixture.day,1,[{...hours[0],phone:'synthetic'}])).rejects.toThrow();
 await expect(publishPosCandidateSnapshot(q,fixture,fixture.day,1,[{...hours[0],grossCollectedPaise:1889}])).rejects.toThrow();
 expect(q).not.toHaveBeenCalled();
 await expect(publishPosCandidateSnapshot(q,fixture,fixture.day,1,hours)).resolves.toMatchObject({state:'published'});
 expect(JSON.parse(String(q.mock.calls[0][1][16]))).toEqual(hours);
});
