import { describe, expect, it, vi } from 'vitest';
import { handleStaffClaim } from '../../supabase-runtime/staff-claim.js';

const VALID_CODE = 'a'.repeat(64);

describe('staff-claim CORS and one-time invitation security', () => {
  it.each([
    'https://pos.96degree.co.in',
    'https://paanagam-pos-supabase-candidate.onrender.com',
  ])('allows OPTIONS preflight and POST for approved origin %s with Vary: Origin', async (origin) => {
    const preflight = await handleStaffClaim(
      new Request('https://example.supabase.co/functions/v1/staff-claim', {
        method: 'OPTIONS',
        headers: { origin },
      }),
      'test-key',
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(origin);
    expect(preflight.headers.get('vary')).toBe('Origin');

    const mockFetch = vi.fn(async (url: string) => {
      if (url.endsWith('/rest/v1/rpc/pos_claim_staff_invite_v1')) {
        return Response.json({ existing: false, email: 'cashier@example.com' });
      }
      return Response.json({ hashed_token: 'tok_123', verification_type: 'invite' });
    });

    const post = await handleStaffClaim(
      new Request('https://example.supabase.co/functions/v1/staff-claim', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ code: VALID_CODE }),
      }),
      'test-key',
      mockFetch as unknown as typeof fetch,
    );
    expect(post.status).toBe(200);
    expect(post.headers.get('access-control-allow-origin')).toBe(origin);
    expect(post.headers.get('vary')).toBe('Origin');
    expect(await post.json()).toEqual({ hash: 'tok_123' });
  });

  it('rejects unapproved origins on both OPTIONS and POST without wildcard CORS', async () => {
    for (const method of ['OPTIONS', 'POST']) {
      const res = await handleStaffClaim(
        new Request('https://example.supabase.co/functions/v1/staff-claim', {
          method,
          headers: { origin: 'https://evil.example.com', 'content-type': 'application/json' },
          ...(method === 'POST' ? { body: JSON.stringify({ code: VALID_CODE }) } : {}),
        }),
        'test-key',
      );
      expect(res.status).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      expect(res.headers.get('vary')).toBe('Origin');
    }
  });

  it('rejects expired or reused invitations with 403', async () => {
    const mockFetch = vi.fn(async () => new Response(null, { status: 400 }));
    const res = await handleStaffClaim(
      new Request('https://example.supabase.co/functions/v1/staff-claim', {
        method: 'POST',
        headers: { origin: 'https://pos.96degree.co.in', 'content-type': 'application/json' },
        body: JSON.stringify({ code: VALID_CODE }),
      }),
      'test-key',
      mockFetch as unknown as typeof fetch,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Invitation unavailable' });
  });
});
