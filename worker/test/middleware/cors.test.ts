import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../src/types';

type CorsModule = typeof import('../../src/middleware/cors');

// Fresh module per test so the warn-once flag does not leak between cases.
async function loadCors(): Promise<CorsModule> {
  vi.resetModules();
  return import('../../src/middleware/cors');
}

function env(allowedOrigins?: string): Env {
  return { ALLOWED_ORIGINS: allowedOrigins } as unknown as Env;
}

function request(origin: string | null, method = 'GET'): Request {
  const headers = new Headers();
  if (origin) headers.set('Origin', origin);
  if (method === 'OPTIONS') headers.set('Access-Control-Request-Method', 'POST');
  return new Request('https://api.example.test/api/v1/health', { method, headers });
}

describe('CORS middleware (issue #1)', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  describe('getAllowedOrigins', () => {
    it('returns an empty list when ALLOWED_ORIGINS is unset', async () => {
      const { getAllowedOrigins } = await loadCors();
      expect(getAllowedOrigins(env(undefined))).toEqual([]);
    });

    it('returns an empty list for empty or whitespace-only values', async () => {
      const { getAllowedOrigins } = await loadCors();
      expect(getAllowedOrigins(env(''))).toEqual([]);
      expect(getAllowedOrigins(env('  , ,'))).toEqual([]);
    });

    it('trims entries and drops blanks', async () => {
      const { getAllowedOrigins } = await loadCors();
      expect(getAllowedOrigins(env(' https://a.test , ,https://b.test,'))).toEqual(['https://a.test', 'https://b.test']);
    });
  });

  describe('unset ALLOWED_ORIGINS', () => {
    it('does not throw, omits Allow-Origin, keeps Vary, and warns once', async () => {
      const { withCors, handlePreflight } = await loadCors();
      const e = env(undefined);

      const res = withCors(new Response('ok'), request('https://a2pcheck.com'), e);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('ok');
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(res.headers.get('Vary')).toBe('Origin');

      const pre = handlePreflight(request('https://a2pcheck.com', 'OPTIONS'), e);
      expect(pre.status).toBe(204);
      expect(pre.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(pre.headers.get('Vary')).toBe('Origin');

      withCors(new Response('ok'), request(null), e);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('ALLOWED_ORIGINS is unset or empty');
    });
  });

  describe('empty ALLOWED_ORIGINS', () => {
    it('fails closed without throwing', async () => {
      const { withCors } = await loadCors();
      const res = withCors(new Response('ok'), request('https://a2pcheck.com'), env(''));
      expect(res.status).toBe(200);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(res.headers.get('Vary')).toBe('Origin');
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('single origin', () => {
    it('echoes the allowed origin and does not warn', async () => {
      const { withCors } = await loadCors();
      const res = withCors(new Response('ok'), request('https://a2pcheck.com'), env('https://a2pcheck.com'));
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://a2pcheck.com');
      expect(res.headers.get('Vary')).toBe('Origin');
      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('multiple origins', () => {
    it('echoes whichever listed origin made the request', async () => {
      const { corsHeaders } = await loadCors();
      const e = env('http://localhost:3000, https://a2pcheck.com,https://www.a2pcheck.com');
      expect(corsHeaders('http://localhost:3000', e)['Access-Control-Allow-Origin']).toBe('http://localhost:3000');
      expect(corsHeaders('https://a2pcheck.com', e)['Access-Control-Allow-Origin']).toBe('https://a2pcheck.com');
      expect(corsHeaders('https://www.a2pcheck.com', e)['Access-Control-Allow-Origin']).toBe('https://www.a2pcheck.com');
    });

    it('echoes any origin when * is listed', async () => {
      const { corsHeaders } = await loadCors();
      expect(corsHeaders('https://anything.test', env('*'))['Access-Control-Allow-Origin']).toBe('https://anything.test');
    });
  });

  describe('disallowed origin', () => {
    it('omits Allow-Origin but still sends Vary: Origin', async () => {
      const { withCors } = await loadCors();
      const res = withCors(new Response('ok'), request('https://evil.test'), env('https://a2pcheck.com'));
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(res.headers.get('Vary')).toBe('Origin');
    });

    it('does not match on prefix or substring', async () => {
      const { corsHeaders } = await loadCors();
      const e = env('https://a2pcheck.com');
      expect(corsHeaders('https://a2pcheck.com.evil.test', e)['Access-Control-Allow-Origin']).toBeUndefined();
      expect(corsHeaders('http://a2pcheck.com', e)['Access-Control-Allow-Origin']).toBeUndefined();
    });

    it('omits Allow-Origin when the request has no Origin header', async () => {
      const { corsHeaders } = await loadCors();
      expect(corsHeaders(null, env('*'))['Access-Control-Allow-Origin']).toBeUndefined();
    });
  });

  describe('preflight', () => {
    it('returns 204 with allow headers for an allowed origin', async () => {
      const { handlePreflight } = await loadCors();
      const res = handlePreflight(request('https://a2pcheck.com', 'OPTIONS'), env('https://a2pcheck.com'));
      expect(res.status).toBe(204);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://a2pcheck.com');
      expect(res.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST, OPTIONS');
      expect(res.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type, Authorization, X-AI-Tier');
      expect(res.headers.get('Access-Control-Max-Age')).toBe('86400');
      expect(res.headers.get('Vary')).toBe('Origin');
    });

    it('returns 204 without Allow-Origin for a disallowed origin', async () => {
      const { handlePreflight } = await loadCors();
      const res = handlePreflight(request('https://evil.test', 'OPTIONS'), env('https://a2pcheck.com'));
      expect(res.status).toBe(204);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(res.headers.get('Vary')).toBe('Origin');
    });
  });

  describe('Vary header', () => {
    it('keeps an existing Vary value and appends Origin', async () => {
      const { withCors } = await loadCors();
      const upstream = new Response('ok', { headers: { Vary: 'Accept-Encoding' } });
      const res = withCors(upstream, request('https://a2pcheck.com'), env('https://a2pcheck.com'));
      expect(res.headers.get('Vary')).toBe('Accept-Encoding, Origin');
    });

    it('does not duplicate Origin or override Vary: *', async () => {
      const { mergeVary } = await loadCors();
      expect(mergeVary(null, 'Origin')).toBe('Origin');
      expect(mergeVary('origin', 'Origin')).toBe('origin');
      expect(mergeVary('Accept, Origin', 'Origin')).toBe('Accept, Origin');
      expect(mergeVary('*', 'Origin')).toBe('*');
    });

    it('drops a handler-set Allow-Origin when the policy denies the origin', async () => {
      const { withCors } = await loadCors();
      const upstream = () => new Response('ok', { headers: { 'Access-Control-Allow-Origin': '*' } });
      expect(withCors(upstream(), request('https://evil.test'), env('https://a2pcheck.com')).headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(withCors(upstream(), request('https://evil.test'), env(undefined)).headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(withCors(upstream(), request(null), env('*')).headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(withCors(upstream(), request('https://a2pcheck.com'), env('https://a2pcheck.com')).headers.get('Access-Control-Allow-Origin')).toBe('https://a2pcheck.com');
    });

    it('preserves status and other upstream headers', async () => {
      const { withCors } = await loadCors();
      const upstream = new Response('{}', { status: 429, headers: { 'Retry-After': '30', 'Content-Type': 'application/json' } });
      const res = withCors(upstream, request('https://a2pcheck.com'), env('https://a2pcheck.com'));
      expect(res.status).toBe(429);
      expect(res.headers.get('Retry-After')).toBe('30');
      expect(res.headers.get('Content-Type')).toBe('application/json');
    });
  });
});
