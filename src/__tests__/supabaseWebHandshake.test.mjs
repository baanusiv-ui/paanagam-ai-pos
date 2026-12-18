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
    routes.get('/api/v1/web-handshake')({}, response);
    expect(payload).toEqual({
      status: 'ok', service: 'paanagam-ai-pos', webDomain: '96degree.co.in',
      posDomain: 'pos.96degree.co.in', outletId: 'valayapatty-namakkal',
      currency: 'INR', timezone: 'Asia/Kolkata', timestamp: expect.any(String)
    });
    expect(routes.has('/api/v1/public-menu')).toBe(true);
  });
  it('does not expose either route when public menu integration is disabled', () => {
    const routes = register({});
    expect(routes.has('/api/v1/web-handshake')).toBe(false);
    expect(routes.has('/api/v1/public-menu')).toBe(false);
  });
});
