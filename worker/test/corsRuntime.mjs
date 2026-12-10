import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Log, LogLevel, Miniflare } from 'miniflare';

// Real workerd / HTTP composition for the CORS middleware (issue #1).
// Synthetic bindings only. No secrets, no upstream traffic.
const bundle = await build({ entryPoints: ['src/index.ts'], bundle: true, format: 'esm', platform: 'browser', target: 'es2022', loader: { '.yaml': 'text' }, write: false });
const script = bundle.outputFiles[0].text;
const baseBindings = { RULES_VERSION: 'synthetic', AI_GATEWAY_URL: 'https://gateway.synthetic.test', CF_AIG_TOKEN: 'synthetic-token', FIRECRAWL_API_KEY: 'synthetic-crawl-token' };

function startWorker(extraBindings, logs) {
  class CapturedLog extends Log {
    logWithLevel(_level, message) { logs.push(message); }
  }
  const env = {
    RATE_LIMIT: { type: 'kv', id: 'RATE_LIMIT' },
    ...Object.fromEntries(
      Object.entries({ ...baseBindings, ...extraBindings }).map(([key, value]) => [key, { type: 'text', value }]),
    ),
  };
  return new Miniflare({
    log: new CapturedLog(LogLevel.DEBUG),
    handleStructuredLogs: ({ message }) => logs.push(message),
    workers: [{
      config: {
        name: 'a2p-check-api',
        compatibilityDate: '2024-12-01',
        manifest: {
          mainModule: 'index.mjs',
          modulesRoot: process.cwd(),
          modules: { 'index.mjs': { type: 'esm', contents: script } },
        },
        env,
      },
    }],
  });
}

const preflight = (origin) => ({ method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });

// 1. ALLOWED_ORIGINS unset: used to throw on every request (500). Must now fail closed.
{
  const logs = [];
  const worker = startWorker({}, logs);
  try {
    const health = await worker.dispatchFetch('https://worker.test/api/v1/health', { headers: { Origin: 'https://www.a2pcheck.com' } });
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok' });
    assert.equal(health.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(health.headers.get('Vary'), 'Origin');

    const noOrigin = await worker.dispatchFetch('https://worker.test/api/v1/health');
    assert.equal(noOrigin.status, 200);
    assert.equal(noOrigin.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(noOrigin.headers.get('Vary'), 'Origin');
    await noOrigin.arrayBuffer();

    const pre = await worker.dispatchFetch('https://worker.test/api/v1/scan', preflight('https://www.a2pcheck.com'));
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(pre.headers.get('Vary'), 'Origin');
    await pre.arrayBuffer();

    const missing = await worker.dispatchFetch('https://worker.test/nope', { headers: { Origin: 'https://www.a2pcheck.com' } });
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(missing.headers.get('Vary'), 'Origin');
    await missing.arrayBuffer();

    const joined = logs.join('\n');
    assert(joined.includes('ALLOWED_ORIGINS is unset or empty'), 'expected a configuration warning');
    assert(!joined.includes('Cannot read properties of undefined'));
  } finally {
    await worker.dispose();
  }
}

// 2. ALLOWED_ORIGINS empty string: same fail-closed behaviour.
{
  const logs = [];
  const worker = startWorker({ ALLOWED_ORIGINS: '' }, logs);
  try {
    const health = await worker.dispatchFetch('https://worker.test/api/v1/health', { headers: { Origin: 'https://www.a2pcheck.com' } });
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(health.headers.get('Vary'), 'Origin');
    await health.arrayBuffer();
  } finally {
    await worker.dispose();
  }
}

// 3. Configured list: allowed origins are echoed, others are not, Vary always present.
{
  const logs = [];
  const worker = startWorker({ ALLOWED_ORIGINS: 'http://localhost:3000, https://a2pcheck.com,https://www.a2pcheck.com' }, logs);
  try {
    for (const origin of ['http://localhost:3000', 'https://a2pcheck.com', 'https://www.a2pcheck.com']) {
      const res = await worker.dispatchFetch('https://worker.test/api/v1/health', { headers: { Origin: origin } });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
      assert.equal(res.headers.get('Vary'), 'Origin');
      await res.arrayBuffer();
    }

    const denied = await worker.dispatchFetch('https://worker.test/api/v1/health', { headers: { Origin: 'https://evil.test' } });
    assert.equal(denied.status, 200);
    assert.equal(denied.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(denied.headers.get('Vary'), 'Origin');
    await denied.arrayBuffer();

    const pre = await worker.dispatchFetch('https://worker.test/api/v1/scan', preflight('https://www.a2pcheck.com'));
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('Access-Control-Allow-Origin'), 'https://www.a2pcheck.com');
    assert.equal(pre.headers.get('Access-Control-Allow-Methods'), 'GET, POST, OPTIONS');
    assert.equal(pre.headers.get('Vary'), 'Origin');
    await pre.arrayBuffer();

    const preDenied = await worker.dispatchFetch('https://worker.test/api/v1/scan', preflight('https://evil.test'));
    assert.equal(preDenied.status, 204);
    assert.equal(preDenied.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(preDenied.headers.get('Vary'), 'Origin');
    await preDenied.arrayBuffer();

    // Error path: CORS headers survive a 404 for an allowed origin.
    const missing = await worker.dispatchFetch('https://worker.test/nope', { headers: { Origin: 'https://www.a2pcheck.com' } });
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('Access-Control-Allow-Origin'), 'https://www.a2pcheck.com');
    assert.equal(missing.headers.get('Vary'), 'Origin');
    await missing.arrayBuffer();

    assert(!logs.join('\n').includes('ALLOWED_ORIGINS is unset or empty'));
  } finally {
    await worker.dispose();
  }
}

console.log('PASS workerd CORS: unset/empty ALLOWED_ORIGINS fail closed (200, no Allow-Origin, warning), configured list echoes allowed origins only, preflight 204, Vary: Origin always.');
