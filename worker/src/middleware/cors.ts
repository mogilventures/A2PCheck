import { Env } from '../types';

const DEFAULT_HEADERS = {
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-AI-Tier',
  'Access-Control-Max-Age': '86400',
};

let warnedMissingAllowedOrigins = false;

/**
 * Parses `ALLOWED_ORIGINS` (comma-separated). An unset, empty, or
 * whitespace-only value yields an empty list, which fails closed: no
 * browser origin gets `Access-Control-Allow-Origin`. Same-origin and
 * server-to-server callers (no CORS) are unaffected. See issue #1.
 */
export function getAllowedOrigins(env: Pick<Env, 'ALLOWED_ORIGINS'>): string[] {
  const raw = env.ALLOWED_ORIGINS;
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
}

function warnOnceMissingAllowedOrigins(): void {
  if (warnedMissingAllowedOrigins) return;
  warnedMissingAllowedOrigins = true;
  console.warn(
    'ALLOWED_ORIGINS is unset or empty; CORS is disabled, so browsers on other origins cannot read API responses. Set ALLOWED_ORIGINS in wrangler.toml [vars].'
  );
}

export function corsHeaders(origin: string | null, env: Pick<Env, 'ALLOWED_ORIGINS'>): Record<string, string> {
  const allowed = getAllowedOrigins(env);
  if (allowed.length === 0) warnOnceMissingAllowedOrigins();

  // The Allow-Origin value depends on the request Origin, so any shared
  // cache must key on it. Always sent, even when the origin is not allowed.
  const headers: Record<string, string> = { ...DEFAULT_HEADERS, Vary: 'Origin' };

  if (origin && (allowed.includes('*') || allowed.includes(origin))) {
    headers['Access-Control-Allow-Origin'] = origin;
  }

  return headers;
}

/** Adds `Origin` to an existing `Vary` value without dropping other tokens. */
export function mergeVary(existing: string | null, token: string): string {
  if (!existing || existing.trim() === '') return token;
  const tokens = existing.split(',').map((t) => t.trim().toLowerCase());
  if (tokens.includes('*') || tokens.includes(token.toLowerCase())) return existing;
  return `${existing}, ${token}`;
}

function applyCorsHeaders(target: Headers, cors: Record<string, string>): void {
  for (const [key, value] of Object.entries(cors)) {
    if (key === 'Vary') {
      target.set('Vary', mergeVary(target.get('Vary'), value));
    } else {
      target.set(key, value);
    }
  }
}

export function handlePreflight(request: Request, env: Env): Response {
  const origin = request.headers.get('Origin');
  return new Response(null, {
    status: 204,
    headers: corsHeaders(origin, env),
  });
}

export function withCors(response: Response, request: Request, env: Env): Response {
  const origin = request.headers.get('Origin');
  const newResponse = new Response(response.body, response);
  // The middleware owns the CORS policy: never let a handler's own
  // Allow-Origin survive for an origin the policy did not allow.
  newResponse.headers.delete('Access-Control-Allow-Origin');
  applyCorsHeaders(newResponse.headers, corsHeaders(origin, env));
  return newResponse;
}
