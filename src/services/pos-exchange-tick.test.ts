import {afterEach,it,expect,vi} from 'vitest';
import {createPosExchangeTick} from './pos-exchange-tick';
afterEach(()=>vi.unstubAllEnvs());
const enable=()=>{vi.stubEnv('PAANAGAM_SUPABASE_CANDIDATE','1');vi.stubEnv('POS_PBOS_EXCHANGE_REHEARSAL','1');};
const pool={connect:async()=>{throw Error('injected runner only');}};
const result={revision:1,state:'published' as const,authoritative:false as const};
it('uses IST calendar day and one successful run per 15-minute slot',async()=>{
 enable();let date=new Date('2026-12-15T18:29:59Z');const run=vi.fn(async()=>result);
 const tick=createPosExchangeTick({pool,clock:()=>date,run});
 expect(await tick()).toMatchObject({state:'complete',day:'2026-12-15'});
 expect(await tick()).toMatchObject({state:'already_run'});
 date=new Date('2026-12-15T18:30:00Z');expect(await tick()).toMatchObject({state:'complete',day:'2026-12-16'});
 expect(run).toHaveBeenCalledTimes(2);
});
it('retries transaction serialization only and leaves failed slot eligible for reconciliation',async()=>{
 enable();const run=vi.fn(async()=>result).mockRejectedValueOnce(Object.assign(Error('serialization'),{code:'40001'})).mockRejectedValueOnce(Error('unknown commit'));
 const tick=createPosExchangeTick({pool,clock:()=>new Date('2026-12-15T00:00:00Z'),run});
 expect(await tick()).toMatchObject({state:'reconciliation_required'});expect(run).toHaveBeenCalledTimes(2);
 expect(await tick()).toMatchObject({state:'complete'});expect(run).toHaveBeenCalledTimes(3);
});
it('blocks overlapping ticks and disabled mode',async()=>{
 enable();let resolve!:(v:typeof result)=>void;const run=vi.fn(()=>new Promise<typeof result>(r=>{resolve=r;}));
 const tick=createPosExchangeTick({pool,clock:()=>new Date('2026-12-15T00:00:00Z'),run});
 const first=tick();expect(await tick()).toMatchObject({state:'busy'});resolve(result);await first;
 vi.stubEnv('POS_PBOS_EXCHANGE_REHEARSAL','0');expect(await tick()).toMatchObject({state:'disabled'});expect(run).toHaveBeenCalledTimes(1);
});

it('loyalty opt-in alone cannot start the exchange worker',async()=>{
 vi.stubEnv('POS_PBOS_LOYALTY_REHEARSAL','1');
 vi.stubEnv('POS_PBOS_EXCHANGE_REHEARSAL','0');
 const run=vi.fn(async()=>result);
 expect(await createPosExchangeTick({pool,run})()).toEqual({state:'disabled'});
 expect(run).not.toHaveBeenCalled();
});
