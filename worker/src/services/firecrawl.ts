import * as z from 'zod';

export interface PageCrawler {
  scrape(url: string, options: { readonly signal: AbortSignal }): Promise<FirecrawlResult>;
}

export const FIRECRAWL_SCRAPE_URL = 'https://api.firecrawl.dev/v2/scrape';

export type FirecrawlFetch = (input: string, init: RequestInit) => Promise<Response>;

const globalFetch: FirecrawlFetch = (input, init) => fetch(input, init);

export function createFirecrawlCrawler(apiKey: string, fetchImpl: FirecrawlFetch = globalFetch): PageCrawler {
  return { scrape: (url, options) => scrapeUrl(url, apiKey, options, fetchImpl) };
}

export interface FirecrawlResult {
  success: boolean;
  content: string;
  statusCode: number;
  error?: string;
}

const TIMEOUT_MS = 15000;
const MAX_CONTENT_LENGTH = 50000;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  '0.0.0.0',
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.com',
]);

function isPubliclyRoutableUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

  const host = parsed.hostname.toLowerCase();
  if (!host) return false;
  if (BLOCKED_HOSTNAMES.has(host)) return false;
  if (host.endsWith('.localhost') || host.endsWith('.internal')) return false;

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const octets = ipv4.slice(1).map((n) => parseInt(n, 10));
    if (octets.some((o) => o < 0 || o > 255)) return false;
    const [a, b] = octets;
    if (a === 10) return false;
    if (a === 127) return false;
    if (a === 0) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 169 && b === 254) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a >= 224) return false;
  }

  if (host.startsWith('[') && host.endsWith(']')) {
    const v6 = host.slice(1, -1).toLowerCase();
    if (v6 === '::1' || v6 === '::') return false;
    if (v6.startsWith('fc') || v6.startsWith('fd')) return false;
    if (v6.startsWith('fe80:') || v6.startsWith('fe8') || v6.startsWith('fe9') || v6.startsWith('fea') || v6.startsWith('feb')) return false;
    if (v6.startsWith('::ffff:')) return false;
  }

  return true;
}

async function scrapeUrl(
  url: string,
  apiKey: string,
  options: { readonly signal: AbortSignal },
  fetchImpl: FirecrawlFetch,
): Promise<FirecrawlResult> {
  if (!isPubliclyRoutableUrl(url)) {
    return {
      success: false,
      content: '',
      statusCode: 400,
      error: 'URL is not a publicly routable http(s) address',
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const signal = AbortSignal.any([options.signal, controller.signal]);

  try {
    signal.throwIfAborted();
    const response = await fetchImpl(FIRECRAWL_SCRAPE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        url,
        formats: ['markdown'],
      }),
      signal,
    });

    if (!response.ok) {
      const status = response.status;
      return {
        success: false,
        content: '',
        statusCode: status,
        error: `Page retrieval failed (HTTP ${status})`,
      };
    }

    const parsed = z.object({
      success: z.boolean(),
      data: z.object({
        markdown: z.string().optional(),
        metadata: z.object({ statusCode: z.number().optional() }).optional().catch(undefined),
      }).optional(),
    }).safeParse(await response.json());

    if (!parsed.success || !parsed.data.success) {
      return {
        success: false,
        content: '',
        statusCode: 200,
        error: 'Page retrieval returned an invalid or unsuccessful response',
      };
    }

    const pageStatus = parsed.data.data?.metadata?.statusCode;
    if (pageStatus !== undefined && pageStatus >= 400) {
      return {
        success: false,
        content: '',
        statusCode: pageStatus,
        error: `Page returned HTTP ${pageStatus}`,
      };
    }

    const content = (parsed.data.data?.markdown ?? '').slice(0, MAX_CONTENT_LENGTH);
    if (!content.trim()) {
      return {
        success: false,
        content: '',
        statusCode: 200,
        error: 'Page retrieval returned no readable content',
      };
    }

    return {
      success: true,
      content,
      statusCode: 200,
    };
  } catch {
    if (signal.aborted) {
      return {
        success: false,
        content: '',
        statusCode: 0,
        error: 'Page retrieval cancelled or timed out',
      };
    }

    return {
      success: false,
      content: '',
      statusCode: 0,
      error: 'Page retrieval failed',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
