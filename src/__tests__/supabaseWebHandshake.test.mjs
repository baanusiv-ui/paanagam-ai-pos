import { describe, expect, it } from 'vitest';
import { mountPublicIntegrations } from '../../supabase-runtime/public-integrations.mjs';

function register(env) {
  const routes = new Map();
  mountPublicIntegrations({ get: (path, handler) => routes.set(path, handler) }, {}, {}, env);
  return routes;
}

describe('Supabase POS website handshake', () => {
  it('returns the expected public identity when menu integration is enabled', () => {
    const routes = register({ POS_PUBLIC_MENU_ENABLED: '1' });
    let payload;
    const response = { set: (key, value) => {
      expect(key).toBe('Cache-Control');
      expect(value).toBe('no-store');
      return response;
    }, json: (body) => { payload = body; } };
    routes.get('/api/v1/web-handshake')({ get: () => undefined }, response);
    expect(payload).toEqual({
      status: 'ok', service: 'paanagam-ai-pos', webDomain: '96degree.co.in',
      posDomain: 'pos.96degree.co.in', outletId: 'valayapatty-namakkal',
      currency: 'INR', timezone: 'Asia/Kolkata', timestamp: expect.any(String)
    });
    expect(routes.has('/api/v1/public-menu')).toBe(true);
  });
  it('allows the website origin and denies an unapproved origin', () => {
    const handler = register({ POS_PUBLIC_MENU_ENABLED: '1' }).get('/api/v1/web-handshake');
    const headers = {};
    let status, varied, payload;
    const response = {
      vary: (name) => { varied = name; return response; },
      set: (key, value) => { headers[key] = value; return response; },
      sendStatus: (code) => { status = code; return response; },
      json: (body) => { payload = body; return response; }
    };
    handler({ get: () => 'https://96degree.co.in' }, response);
    expect(varied).toBe('Origin');
    expect(headers['Access-Control-Allow-Origin']).toBe('https://96degree.co.in');
    expect(payload.status).toBe('ok');
    handler({ get: () => 'https://www.96degree.co.in' }, response);
    expect(headers['Access-Control-Allow-Origin']).toBe('https://www.96degree.co.in');
    payload = undefined;
    delete headers['Access-Control-Allow-Origin'];
    handler({ get: () => 'https://unapproved.example' }, response);
    expect(status).toBe(403);
    expect(payload).toBeUndefined();
    expect(headers['Access-Control-Allow-Origin']).toBeUndefined();
  });
  it('does not expose either route when public menu integration is disabled', () => {
    const routes = register({});
    expect(routes.has('/api/v1/web-handshake')).toBe(false);
    expect(routes.has('/api/v1/public-menu')).toBe(false);
  });
});
