import { describe, expect, it, vi } from 'vitest';
import { notifyWebsiteMenuUpdated } from '../../supabase-runtime/menu-update-trigger.mjs';
const token='x'.repeat(40);
describe('POS website menu trigger',()=>{
 it('sends only a scoped authenticated event to the fixed website endpoint',async()=>{
  const send=vi.fn(async()=>({ok:true,json:async()=>({ok:true})}));
  expect(await notifyWebsiteMenuUpdated({POS_MENU_SYNC_TOKEN:token},send)).toBe('refreshed');
  expect(send).toHaveBeenCalledOnce();
  const [url,options]=send.mock.calls[0];
  expect(url).toBe('https://96degree.co.in/api/webhooks/pos-menu');
  expect(options.method).toBe('POST');
  expect(options.redirect).toBe('error');
  expect(options.headers.Authorization).toBe('Bearer '+token);
  expect(JSON.parse(options.body)).toEqual({event:'menu.updated',outletId:'valayapatty-namakkal'});
 });
 it('fails closed when the website rejects or is unreachable',async()=>{
  expect(await notifyWebsiteMenuUpdated({POS_MENU_SYNC_TOKEN:token},async()=>({ok:false}))).toBe('unavailable');
  expect(await notifyWebsiteMenuUpdated({POS_MENU_SYNC_TOKEN:token},async()=>{throw Error('network');})).toBe('unavailable');
 });
 it('does not send without configuration',async()=>{
  const send=vi.fn();
  expect(await notifyWebsiteMenuUpdated({},send)).toBe('not_configured');
  expect(send).not.toHaveBeenCalled();
 });
});
