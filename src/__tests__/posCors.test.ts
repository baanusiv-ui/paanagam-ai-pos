import { describe, expect, it } from 'vitest';
import {
  APPROVED_POS_CORS_ORIGINS,
  applyPosCors,
  isApprovedPosCorsOrigin,
} from '../../supabase-runtime/cors.mjs';
import { ownerOrigins } from '../../supabase-runtime/google-owner-http.mjs';

const AI_STUDIO_DEV = 'https://ais-dev-pdjbx44yuet7q2ha7drzd6-628429809448.asia-east1.run.app';
const AI_STUDIO_PRE = 'https://ais-pre-pdjbx44yuet7q2ha7drzd6-628429809448.asia-east1.run.app';
const PROD_POS = 'https://pos.96degree.co.in';
const PROD_RENDER = 'https://paanagam-pos-supabase-candidate.onrender.com';

function invokeCors(method: string, origin?: string) {
  const headers: Record<string, string> = {};
  let status: number | undefined;
  let ended = false;
  let nextCalled = false;
  const req = { method, headers: origin === undefined ? {} : { origin } };
  const res = {
    set(keyOrMap: string | Record<string, string>, value?: string) {
      if (typeof keyOrMap === 'string') headers[keyOrMap] = value ?? '';
      else Object.assign(headers, keyOrMap);
      return res;
    },
    status(code: number) {
      status = code;
      return res;
    },
    end() {
      ended = true;
      return res;
    },
  };
  applyPosCors(req, res, () => {
    nextCalled = true;
  });
  return { headers, status, ended, nextCalled };
}

describe('POS backend strict CORS configuration', () => {
  it('allows only the exact approved production and AI Studio origins (never wildcard)', () => {
    expect(APPROVED_POS_CORS_ORIGINS).toEqual([
      PROD_POS,
      PROD_RENDER,
      AI_STUDIO_DEV,
      AI_STUDIO_PRE,
    ]);
    for (const origin of APPROVED_POS_CORS_ORIGINS) {
      expect(origin).not.toContain('*');
      expect(isApprovedPosCorsOrigin(origin)).toBe(true);
    }
    for (const bad of [
      '*',
      'https://evil.example',
      'http://ais-dev-pdjbx44yuet7q2ha7drzd6-628429809448.asia-east1.run.app',
      'https://ais-dev-pdjbx44yuet7q2ha7drzd6-628429809448.asia-east1.run.app.evil.example',
      'https://other.asia-east1.run.app',
      'https://pos.96degree.co.in/',
    ]) {
      expect(isApprovedPosCorsOrigin(bad)).toBe(false);
    }
  });

  it('responds 204 with credentials and allowed headers on OPTIONS preflight for approved origins', () => {
    for (const origin of APPROVED_POS_CORS_ORIGINS) {
      const r = invokeCors('OPTIONS', origin);
      expect(r.status).toBe(204);
      expect(r.ended).toBe(true);
      expect(r.nextCalled).toBe(false);
      expect(r.headers['Vary']).toBe('Origin');
      expect(r.headers['Access-Control-Allow-Origin']).toBe(origin);
      expect(r.headers['Access-Control-Allow-Credentials']).toBe('true');
      expect(r.headers['Access-Control-Allow-Methods']).toBe('GET, POST, OPTIONS');
      expect(r.headers['Access-Control-Allow-Headers']).toContain('Authorization');
      expect(r.headers['Access-Control-Allow-Headers']).toContain('Content-Type');
    }
  });

  it('fails closed on OPTIONS preflight and strips CORS headers for unapproved origins', () => {
    const preflight = invokeCors('OPTIONS', 'https://unapproved.example');
    expect(preflight.status).toBe(403);
    expect(preflight.ended).toBe(true);
    expect(preflight.nextCalled).toBe(false);
    expect(preflight.headers['Vary']).toBe('Origin');
    expect(preflight.headers['Access-Control-Allow-Origin']).toBeUndefined();
    expect(preflight.headers['Access-Control-Allow-Credentials']).toBeUndefined();

    const post = invokeCors('POST', 'https://unapproved.example');
    expect(post.nextCalled).toBe(true);
    expect(post.headers['Vary']).toBe('Origin');
    expect(post.headers['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('passes through requests without an Origin header and keeps ownerOrigins production-only', () => {
    const r = invokeCors('GET');
    expect(r.nextCalled).toBe(true);
    expect(r.headers['Access-Control-Allow-Origin']).toBeUndefined();

    expect(ownerOrigins).toEqual([PROD_RENDER, PROD_POS]);
    expect(ownerOrigins).not.toContain(AI_STUDIO_DEV);
    expect(ownerOrigins).not.toContain(AI_STUDIO_PRE);
  });
});
