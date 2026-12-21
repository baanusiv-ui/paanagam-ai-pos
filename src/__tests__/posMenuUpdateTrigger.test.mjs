import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyWebsiteMenuUpdated } from '../../supabase-runtime/menu-update-trigger.mjs';
import { cashierCommand } from '../services/expressCandidate.ts';
import { mountCashier } from '../../supabase-runtime/cashier.mjs';

vi.mock('../services/expressCandidate.ts',()=>({cashierCommand:vi.fn()}));
vi.mock('../services/outletPurchasing.ts',()=>({purchase:vi.fn()}));
vi.mock('../services/zeroOpening.ts',()=>({
 assertCommercialOpening:vi.fn(),operationalOpeningAt:'2026-12-20T00:00:00Z'
}));

const token='x'.repeat(40);
describe('POS website menu trigger',()=>{
 it('sends only a scoped authenticated event to the fixed website endpoint',async()=>{
  const send=vi.fn(async()=>({ok:true,json:async()=>({ok:true,itemCount:1})}));
  expect(await notifyWebsiteMenuUpdated({POS_MENU_SYNC_TOKEN:token},send)).toBe('refreshed');
  expect(send).toHaveBeenCalledOnce();
  const [url,options]=send.mock.calls[0];
  expect(url).toBe('https://96degree.co.in/api/webhooks/pos-menu');
  expect(options.method).toBe('POST');
  expect(options.redirect).toBe('error');
  expect(options.cache).toBe('no-store');
  expect(options.signal).toBeInstanceOf(AbortSignal);
  expect(options.headers.Authorization).toBe('Bearer '+token);
  expect(JSON.parse(options.body)).toEqual({event:'menu.updated',outletId:'valayapatty-namakkal'});
 });
 it('fails closed when the website rejects or is unreachable',async()=>{
  expect(await notifyWebsiteMenuUpdated({POS_MENU_SYNC_TOKEN:token},async()=>({ok:false}))).toBe('unavailable');
  expect(await notifyWebsiteMenuUpdated({POS_MENU_SYNC_TOKEN:token},async()=>{throw Error('network');})).toBe('unavailable');
 });
 it('never certifies an empty, missing or malformed catalogue count',async()=>{
  for(const itemCount of [0,undefined,-1,'1',1.5]){
   const ack=async()=>({ok:true,json:async()=>({ok:true,itemCount})});
   expect(await notifyWebsiteMenuUpdated({POS_MENU_SYNC_TOKEN:token},ack)).toBe('unavailable');
  }
 });
 it('requires an explicit successful website acknowledgement',async()=>{
  expect(await notifyWebsiteMenuUpdated({POS_MENU_SYNC_TOKEN:token},async()=>({ok:true,json:async()=>({ok:false})}))).toBe('unavailable');
  expect(await notifyWebsiteMenuUpdated({POS_MENU_SYNC_TOKEN:token},async()=>({ok:true,json:async()=>{throw Error('invalid JSON');}}))).toBe('unavailable');
 });
 it('does not send without configuration',async()=>{
  const send=vi.fn();
  expect(await notifyWebsiteMenuUpdated({},send)).toBe('not_configured');
  expect(await notifyWebsiteMenuUpdated({POS_MENU_SYNC_TOKEN:'short'},send)).toBe('not_configured');
  expect(send).not.toHaveBeenCalled();
 });
});

describe('committed catalogue notifications',()=>{
 const send=vi.fn();
 let authorize, handler;
 function request(op='editCatalogue'){
  const res={status:vi.fn(),json:vi.fn()};
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return {res,run:()=>handler({body:{op,input:{}},get:()=> 'synthetic-session'},res)};
 }
 beforeEach(()=>{
  vi.stubEnv('POS_EXPRESS_CANDIDATE','1');
  vi.stubEnv('POS_MENU_SYNC_TOKEN',token);
  vi.stubGlobal('fetch',send);
  vi.mocked(cashierCommand).mockReset();
  send.mockReset().mockResolvedValue({ok:true,json:async()=>({ok:true,itemCount:1})});
  authorize=vi.fn().mockResolvedValue({ok:true,role:'OWNER',aal:'aal2'});
  const post=vi.fn((path,middleware,fn)=>{handler=fn;});
  mountCashier({post},{authorize,scope:{},pool:{}},{json:()=>()=>{}},()=>Date.parse('2026-12-21T00:00:00Z'));
  expect(post).toHaveBeenCalledOnce();
 });
 afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
 it('waits for the committed command and sends one authenticated event',async()=>{
  let finish,began;
  const started=new Promise(resolve=>{began=resolve;});
  vi.mocked(cashierCommand).mockImplementation(()=>new Promise(resolve=>{finish=resolve;began();}));
  const {res,run}=request();
  const pending=run();
  await started;
  expect(cashierCommand).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  finish({version:2});
  await pending;
  expect(send).toHaveBeenCalledOnce();
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({event:'menu.updated',outletId:'valayapatty-namakkal'});
  expect(res.json).toHaveBeenCalledWith({ok:true,result:{version:2,websiteSync:'refreshed'}});
 });
 it('sends nothing for unauthorized requests or failed commands',async()=>{
  authorize.mockResolvedValueOnce({ok:false,status:403});
  const denied=request();
  await denied.run();
  expect(denied.res.status).toHaveBeenCalledWith(403);
  expect(cashierCommand).not.toHaveBeenCalled();
  vi.mocked(cashierCommand).mockRejectedValueOnce(Error('Stale revision'));
  const rejected=request();
  await rejected.run();
  expect(rejected.res.status).toHaveBeenCalledWith(409);
  expect(send).not.toHaveBeenCalled();
 });
 it('notifies once only after a successful serialization retry',async()=>{
  vi.mocked(cashierCommand)
   .mockRejectedValueOnce(Object.assign(Error('retry'),{code:'40001'}))
   .mockResolvedValueOnce({version:3});
  const {res,run}=request();
  await run();
  expect(cashierCommand).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledOnce();
  expect(res.json).toHaveBeenCalledWith({ok:true,result:{version:3,websiteSync:'refreshed'}});
 });
 it('reports website failure without replaying or rejecting a committed edit',async()=>{
  vi.mocked(cashierCommand).mockResolvedValue({version:4});
  send.mockRejectedValueOnce(Object.assign(Error('unreachable'),{code:'40001'}));
  const {res,run}=request();
  await run();
  expect(cashierCommand).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledOnce();
  expect(res.json).toHaveBeenCalledWith({ok:true,result:{version:4,websiteSync:'unavailable'}});
 });
 it('does not notify for billing display changes or catalogue reads',async()=>{
  vi.mocked(cashierCommand).mockResolvedValue({version:5});
  for(const op of ['saveMenuDisplay','billingMenu','menuDisplay','catalogue']){
   const {res,run}=request(op);
   await run();
   expect(res.json).toHaveBeenCalledWith({ok:true,result:{version:5}});
  }
  expect(send).not.toHaveBeenCalled();
 });
});
