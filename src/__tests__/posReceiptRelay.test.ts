import {createHmac, randomBytes} from 'node:crypto';
import {it, expect, vi} from 'vitest';
import {mountReceiptRelay} from '../../supabase-runtime/public-integrations.mjs';

const at='1800000000';
const event={id:'wamid.synthetic',status:'delivered',timestamp:at,phoneId:'1538899789298059',wabaId:'1153607770460877'};
function fixture(key=randomBytes(32).toString('hex')){
 const query=vi.fn(),release=vi.fn(),connect=vi.fn(async()=>({query,release}));
 const post=vi.fn();
 mountReceiptRelay({post},{connect},{raw:()=>null},{
  POS_META_PHONE_ID:event.phoneId,POS_META_WABA_ID:event.wabaId,POS_WHATSAPP_RELAY_KEY_HEX:key
 },()=>Number(at)*1000);
 async function relay(data:object,issued=at,valid=true){
  const body=Buffer.from(JSON.stringify(data));
  const sig=createHmac('sha256',Buffer.from(key,'hex')).update('pos-status-v1.'+issued+'.').update(body).digest('hex');
  const sendStatus=vi.fn();
  await post.mock.calls[0][2]({body,get:(h:string)=>h==='x-pos-timestamp'?issued:valid?sig:'invalid'},{sendStatus});
  return sendStatus.mock.calls[0][0];
 }
 return {query,release,connect,post,relay};
}
it('does not mount an unconfigured relay',()=>expect(fixture('').post).not.toHaveBeenCalled());
it('rejects invalid signatures, stale requests, other senders and extra contact data before SQL',async()=>{
 const f=fixture();
 expect(await f.relay(event,at,false)).toBe(401);
 expect(await f.relay(event,'1799999600')).toBe(401);
 expect(await f.relay({...event,phoneId:'other'})).toBe(400);
 expect(await f.relay({...event,recipient:'redacted'})).toBe(400);
 expect(f.connect).not.toHaveBeenCalled();
});
it('only correlates accepted POS results and deduplicates status events',async()=>{
 const f=fixture();
 expect(await f.relay(event)).toBe(204);
 expect(await f.relay(event)).toBe(204);
 const [sql,args]=f.query.mock.calls[0];
 expect(sql).toContain("body->>'state'='ACCEPTED'");
 expect(sql).toContain("body->>'providerId'=$4");
 expect(sql).toContain("from matching where (select count(*) from matching)=1 on conflict do nothing");
 expect(args).toEqual([expect.any(String),'delivered',at,event.id]);
 expect(f.query.mock.calls[1][1]).toEqual(args);
 expect(f.release).toHaveBeenCalledTimes(2);
});
