import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFirecrawlCrawler, FIRECRAWL_SCRAPE_URL, type FirecrawlFetch } from '../../src/services/firecrawl';

interface RecordedRequest {
  readonly input: string;
  readonly init: RequestInit;
}

function harness(respond: (request: RecordedRequest) => Promise<Response> | Response) {
  const requests: RecordedRequest[] = [];
  const fetchImpl: FirecrawlFetch = async (input, init) => {
    const request = { input, init };
    requests.push(request);
    return respond(request);
  };
  return { requests, crawler: createFirecrawlCrawler('synthetic-crawl-token', fetchImpl) };
}

function stalled({ init }: RecordedRequest): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const signal = init.signal!;
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const live = () => new AbortController().signal;

afterEach(() => vi.useRealTimers());

describe('Firecrawl v2 page crawler', () => {
  it('POSTs the markdown scrape request to the v2 endpoint with bearer auth', async () => {
    const { requests, crawler } = harness(() => json({ success: true, data: { markdown: '# Privacy', metadata: { statusCode: 200 } } }));

    const result = await crawler.scrape('https://brightmarket.example/privacy', { signal: live() });

    expect(FIRECRAWL_SCRAPE_URL).toBe('https://api.firecrawl.dev/v2/scrape');
    expect(requests).toHaveLength(1);
    const [{ input, init }] = requests;
    expect(input).toBe('https://api.firecrawl.dev/v2/scrape');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer synthetic-crawl-token' });
    expect(JSON.parse(init.body as string)).toEqual({ url: 'https://brightmarket.example/privacy', formats: ['markdown'] });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(result).toEqual({ success: true, content: '# Privacy', statusCode: 200 });
  });

  it('caps retrieved markdown at 50,000 characters', async () => {
    const { crawler } = harness(() => json({ success: true, data: { markdown: 'a'.repeat(60000) } }));

    const result = await crawler.scrape('https://brightmarket.example/terms', { signal: live() });

    expect(result.success).toBe(true);
    expect(result.content).toHaveLength(50000);
  });

  it.each([
    ['an unsuccessful envelope', { success: false, error: 'Scrape failed' }],
    ['a body without the success flag', { data: { markdown: 'Unexpected shape' } }],
    ['non-string markdown', { success: true, data: { markdown: 42 } }],
  ])('maps %s to the invalid-response result', async (_name, body) => {
    const { crawler } = harness(() => json(body));

    await expect(crawler.scrape('https://brightmarket.example/privacy', { signal: live() })).resolves.toEqual({
      success: false, content: '', statusCode: 200, error: 'Page retrieval returned an invalid or unsuccessful response',
    });
  });

  it.each([
    ['no page data', {}],
    ['no markdown', { data: { metadata: { statusCode: 200 } } }],
    ['blank markdown', { data: { markdown: ' \n\t' } }],
  ])('maps a successful envelope with %s to an unread page', async (_name, body) => {
    const { crawler } = harness(() => json({ success: true, ...body }));

    await expect(crawler.scrape('https://brightmarket.example/privacy', { signal: live() })).resolves.toEqual({
      success: false, content: '', statusCode: 200, error: 'Page retrieval returned no readable content',
    });
  });

  it.each([403, 404, 410, 429, 500, 503])('maps a page that itself returned HTTP %i to an unsuccessful result', async (statusCode) => {
    for (const markdown of ['# Access denied', '']) {
      const { crawler } = harness(() => json({ success: true, data: { markdown, metadata: { statusCode } } }));

      await expect(crawler.scrape('https://brightmarket.example/privacy', { signal: live() })).resolves.toEqual({
        success: false, content: '', statusCode, error: `Page returned HTTP ${statusCode}`,
      });
    }
  });

  it.each([
    ['no metadata', {}],
    ['metadata without a status', { metadata: { title: 'Privacy' } }],
    ['an unusable status', { metadata: { statusCode: 'unknown' } }],
    ['a fractional status', { metadata: { statusCode: 404.5 } }],
    ['null metadata', { metadata: null }],
    ['a redirect status', { metadata: { statusCode: 301 } }],
  ])('still reads a page that came with %s', async (_name, extra) => {
    const { crawler } = harness(() => json({ success: true, data: { markdown: '# Privacy', ...extra } }));

    await expect(crawler.scrape('https://brightmarket.example/privacy', { signal: live() })).resolves.toEqual({
      success: true, content: '# Privacy', statusCode: 200,
    });
  });

  it('maps a non-JSON body to a generic retrieval failure', async () => {
    const { crawler } = harness(() => new Response('<html>not json</html>', { status: 200 }));

    await expect(crawler.scrape('https://brightmarket.example/privacy', { signal: live() })).resolves.toEqual({
      success: false, content: '', statusCode: 0, error: 'Page retrieval failed',
    });
  });

  it.each([404, 410, 429, 500])('maps HTTP %i to an unsuccessful result carrying the status', async (status) => {
    const { crawler } = harness(() => json({ success: false, error: 'synthetic' }, status));

    await expect(crawler.scrape('https://brightmarket.example/privacy', { signal: live() })).resolves.toEqual({
      success: false, content: '', statusCode: status, error: `Page retrieval failed (HTTP ${status})`,
    });
  });

  it('maps a network failure to a generic retrieval failure', async () => {
    const { crawler } = harness(() => { throw new TypeError('synthetic network failure'); });

    await expect(crawler.scrape('https://brightmarket.example/privacy', { signal: live() })).resolves.toEqual({
      success: false, content: '', statusCode: 0, error: 'Page retrieval failed',
    });
  });

  it('does not call Firecrawl when the caller has already cancelled', async () => {
    const { requests, crawler } = harness(() => json({ success: true, data: { markdown: 'unused' } }));
    const caller = new AbortController();
    caller.abort();

    const result = await crawler.scrape('https://brightmarket.example/privacy', { signal: caller.signal });

    expect(requests).toHaveLength(0);
    expect(result).toEqual({ success: false, content: '', statusCode: 0, error: 'Page retrieval cancelled or timed out' });
  });

  it('propagates caller cancellation to an in-flight request', async () => {
    const { requests, crawler } = harness(stalled);
    const caller = new AbortController();

    const pending = crawler.scrape('https://brightmarket.example/privacy', { signal: caller.signal });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    caller.abort();

    await expect(pending).resolves.toEqual({ success: false, content: '', statusCode: 0, error: 'Page retrieval cancelled or timed out' });
    expect(requests[0].init.signal!.aborted).toBe(true);
  });

  it('times out a stalled request after 15 seconds', async () => {
    vi.useFakeTimers();
    const { requests, crawler } = harness(stalled);
    let settled = false;

    const pending = crawler.scrape('https://brightmarket.example/privacy', { signal: live() }).finally(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(14999);
    expect(requests).toHaveLength(1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expect(pending).resolves.toEqual({ success: false, content: '', statusCode: 0, error: 'Page retrieval cancelled or timed out' });
  });

  it.each([
    'http://localhost/privacy',
    'http://127.0.0.1/privacy',
    'http://10.0.0.5/privacy',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/privacy',
    'file:///etc/passwd',
    'not a url',
  ])('rejects non-public URL %s without calling Firecrawl', async (url) => {
    const { requests, crawler } = harness(() => json({ success: true, data: { markdown: 'unused' } }));

    await expect(crawler.scrape(url, { signal: live() })).resolves.toEqual({
      success: false, content: '', statusCode: 400, error: 'URL is not a publicly routable http(s) address',
    });
    expect(requests).toHaveLength(0);
  });
});
