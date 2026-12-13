import { describe, expect, it, vi } from 'vitest';
import { deliverLegacyTelemetry } from './legacyTelemetryDelivery';

const request = { endpointUrl: 'https://intelligence.example.test', configured: true, headers: { 'Content-Type': 'application/json' }, body: '{}' };
const transport = (response: () => Promise<Response>) => vi.fn(response);
describe('legacy telemetry delivery evidence', () => {
  it('does not send to missing or non-HTTPS destinations', async () => {
    const send = transport(async () => new Response('{}'));
    for (const invalid of [{...request, configured:false}, {...request,endpointUrl:''}, {...request,endpointUrl:'http://example.test'}, {...request,endpointUrl:'https://example.test/unexpected'}]) {
      expect(await deliverLegacyTelemetry(invalid, send as typeof fetch)).toMatchObject({ok:false,statusCode:503,deliveryStatus:'unconfigured'});
    }
    expect(send).not.toHaveBeenCalled();
  });
  it('requires a successful explicit acknowledgement', async () => {
    const send = transport(async () => new Response(JSON.stringify({ok:true}),{status:200}));
    expect(await deliverLegacyTelemetry(request, send as typeof fetch)).toEqual({ok:true,statusCode:200,deliveryStatus:'acknowledged'});
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(new URL('/api/hub/telemetry',request.endpointUrl), expect.objectContaining({method:'POST',redirect:'error',body:'{}'}));
  });
  it.each([401,403,500,502,503])('reports upstream HTTP %s as rejected without retry', async status => {
    const send = transport(async()=>new Response('{}',{status}));
    expect(await deliverLegacyTelemetry(request,send as typeof fetch)).toMatchObject({ok:false,statusCode:502,deliveryStatus:'rejected'});
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each(['{}','{"ok":false}','not-json'])('rejects an ambiguous successful HTTP response: %s',async body=>{
    const send=transport(async()=>new Response(body,{status:200}));
    expect(await deliverLegacyTelemetry(request,send as typeof fetch)).toMatchObject({ok:false,statusCode:502,deliveryStatus:'unconfirmed'});
  });
  it('does not retry an ambiguous network failure',async()=>{
    const send=transport(async()=>{throw new Error('synthetic connection error')});
    expect(await deliverLegacyTelemetry(request,send as typeof fetch)).toMatchObject({ok:false,statusCode:503,deliveryStatus:'unconfirmed'});
    expect(send).toHaveBeenCalledTimes(1);
  });
});
