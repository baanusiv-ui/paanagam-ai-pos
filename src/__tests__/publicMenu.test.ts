import http from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../server';

describe('Public Menu Endpoint (/api/v1/public-menu)', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('1. returns allowlisted public menu items for valayapatty-namakkal with zero forbidden fields', async () => {
    const res = await fetch(`${baseUrl}/api/v1/public-menu?outletId=valayapatty-namakkal`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { status: string; outletId: string; menu: Record<string, unknown>[] };
    expect(data.status).toBe('ok');
    expect(data.outletId).toBe('valayapatty-namakkal');
    expect(data.menu.length).toBeGreaterThan(0);

    const first = data.menu[0];
    expect(first).toHaveProperty('id');
    expect(first).toHaveProperty('name');
    expect(first).toHaveProperty('tamilName');
    expect(first).toHaveProperty('category');
    expect(first).toHaveProperty('available');
    expect(first).not.toHaveProperty('pricePaise');
    expect(first).not.toHaveProperty('cogsPaise');
    expect(first).not.toHaveProperty('gstPercent');
    expect(first).not.toHaveProperty('costPaise');
  });

  it('2. rejects invalid outletId with 400', async () => {
    const res = await fetch(`${baseUrl}/api/v1/public-menu?outletId=invalid_outlet`);
    expect(res.status).toBe(400);
  });
});
