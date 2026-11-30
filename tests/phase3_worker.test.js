const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadProductionWorker } = require('./worker_vm_loader.cjs');

function loadWorker() {
  class MockHTMLRewriter {
    constructor() {
      this.handlers = [];
    }

    on(selector, handler) {
      this.handlers.push({ selector, handler });
      return this;
    }

    async transform(response) {
      let output = await response.text();
      for (const { selector, handler } of this.handlers) {
        let marker = null;
        let closingTag = null;
        if (selector === 'section[aria-labelledby="shadowMigrationTitle"]') {
          marker = '<section aria-labelledby="shadowMigrationTitle"';
          closingTag = '</section>';
        } else if (selector === 'details#storageHealthSection') {
          marker = '<details id="storageHealthSection"';
          closingTag = '</details>';
        }
        const start = marker ? output.indexOf(marker) : -1;
        if (start < 0) continue;
        const close = output.indexOf(closingTag, start);
        if (close < 0) continue;
        let appended = '';
        handler.element({ append(html) { appended += html; } });
        output = `${output.slice(0, close)}${appended}${output.slice(close)}`;
      }
      return new Response(output, {
        status: response.status,
        headers: response.headers
      });
    }
  }
  const worker = loadProductionWorker(MockHTMLRewriter);
  return worker;
}

function unreadableResponse() {
  return {
    ok: true,
    async text() { throw new Error('asset body unreadable'); }
  };
}

function createEnv(options = {}) {
  const calls = [];
  const bodies = {
    '/scoring_core.js': 'CORE_SOURCE',
    '/phase2_dual_write.js': 'PHASE2_DUAL',
    '/phase2_reset_hook.js': 'PHASE2_RESET',
    '/phase3_read_path.js': 'PHASE3_READ',
    '/phase3_session_codec.js': 'CODEC',
    '/phase3_navigation_cache.js': 'NAV',
    '/phase3_status_cache_guard.js': 'GUARD',
    '/phase4_storage_coordinator.js': 'P4WRITE',
    '/phase4_primary_read_path.js': 'P4READ',
    '/indexeddb_requalification_guard.js': 'P4REQUAL',
    '/phase4_cache_guard.js': 'P4CACHE',
    '/phase4_diagnostics.js': 'P4DIAG',
    '/settings.html': '<html><section aria-labelledby="shadowMigrationTitle">SETTINGS</section><details id="storageHealthSection">HEALTH</details></html>',
    '/other.js': 'OTHER'
  };
  return {
    calls,
    env: {
      ASSETS: {
        async fetch(request) {
          const url = new URL(request.url);
          calls.push({ path: url.pathname, method: request.method, headers: new Headers(request.headers) });
          if (options.rejectPhase3 && url.pathname === '/phase3_read_path.js') throw new Error('phase3 asset rejected');
          if (options.rejectPhase2 && url.pathname === '/phase2_dual_write.js') throw new Error('phase2 asset rejected');
          if (options.unreadablePhase3 && url.pathname === '/phase3_read_path.js') return unreadableResponse();
          if (options.unreadablePhase2 && url.pathname === '/phase2_dual_write.js') return unreadableResponse();
          if (options.failPhase3 && url.pathname === '/phase3_read_path.js') return new Response('missing', { status: 404 });
          if (options.failPhase2 && url.pathname === '/phase2_dual_write.js') return new Response('missing', { status: 404 });
          if (!Object.hasOwn(bodies, url.pathname)) return new Response('missing', { status: 404 });
          return new Response(request.method === 'HEAD' ? null : bodies[url.pathname], {
            status: 200,
            headers: { etag: 'cached-etag', 'last-modified': 'yesterday', 'content-length': '10' }
          });
        }
      }
    }
  };
}

test('scoring core appends Phase 3 after both Phase 2 modules and strips validators', async () => {
  const worker = loadWorker();
  const { env, calls } = createEnv();
  const request = new Request('https://example.test/scoring_core.js', {
    headers: { 'if-none-match': 'old', 'if-modified-since': 'old', range: 'bytes=0-5' }
  });
  const response = await worker.fetch(request, env);
  const body = await response.text();
  assert.ok(body.indexOf('CORE_SOURCE') < body.indexOf('PHASE2_DUAL'));
  assert.ok(body.indexOf('PHASE2_DUAL') < body.indexOf('PHASE2_RESET'));
  assert.ok(body.indexOf('PHASE2_RESET') < body.indexOf('PHASE3_READ'));
  assert.equal(response.headers.get('x-taskpoints-phase'), '4-indexeddb-primary-capable');
  assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  const version = response.headers.get('x-taskpoints-core-bundle-version');
  assert.match(version, /^tp-[0-9a-f]{8}$/);
  assert.equal(response.headers.get('etag'), '"' + version + '"');
  assert.equal(response.headers.get('last-modified'), null);
  const coreCall = calls.find((call) => call.path === '/scoring_core.js' && call.method === 'GET');
  assert.equal(coreCall.headers.get('if-none-match'), null);
  assert.equal(coreCall.headers.get('if-modified-since'), null);
  assert.equal(coreCall.headers.get('range'), null);
});

test('a missing Phase 3 module preserves the complete Phase 2 augmentation', async () => {
  const worker = loadWorker();
  const { env } = createEnv({ failPhase3: true });
  const response = await worker.fetch(new Request('https://example.test/scoring_core.js'), env);
  const body = await response.text();
  assert.match(body, /CORE_SOURCE/);
  assert.match(body, /PHASE2_DUAL/);
  assert.match(body, /PHASE2_RESET/);
  assert.doesNotMatch(body, /PHASE3_READ/);
  assert.equal(response.headers.get('x-taskpoints-phase'), '2-dual-write');
});

test('a rejected Phase 3 fetch preserves the complete Phase 2 augmentation', async () => {
  const worker = loadWorker();
  const { env } = createEnv({ rejectPhase3: true });
  const response = await worker.fetch(new Request('https://example.test/scoring_core.js'), env);
  const body = await response.text();
  assert.match(body, /CORE_SOURCE/);
  assert.match(body, /PHASE2_DUAL/);
  assert.match(body, /PHASE2_RESET/);
  assert.doesNotMatch(body, /PHASE3_READ/);
  assert.equal(response.headers.get('x-taskpoints-phase'), '2-dual-write');
});

test('an unreadable Phase 3 body preserves the complete Phase 2 augmentation', async () => {
  const worker = loadWorker();
  const { env } = createEnv({ unreadablePhase3: true });
  const response = await worker.fetch(new Request('https://example.test/scoring_core.js'), env);
  const body = await response.text();
  assert.match(body, /CORE_SOURCE/);
  assert.match(body, /PHASE2_DUAL/);
  assert.match(body, /PHASE2_RESET/);
  assert.doesNotMatch(body, /PHASE3_READ/);
  assert.equal(response.headers.get('x-taskpoints-phase'), '2-dual-write');
});

test('a missing required Phase 2 module returns the untouched core asset', async () => {
  const worker = loadWorker();
  const { env } = createEnv({ failPhase2: true });
  const response = await worker.fetch(new Request('https://example.test/scoring_core.js'), env);
  assert.equal(await response.text(), 'CORE_SOURCE\n');
  assert.equal(response.headers.get('x-taskpoints-phase'), null);
});

test('a rejected required Phase 2 fetch returns the untouched core asset', async () => {
  const worker = loadWorker();
  const { env } = createEnv({ rejectPhase2: true });
  const response = await worker.fetch(new Request('https://example.test/scoring_core.js'), env);
  assert.equal(await response.text(), 'CORE_SOURCE\n');
  assert.equal(response.headers.get('x-taskpoints-phase'), null);
});

test('an unreadable required Phase 2 body returns the untouched core asset', async () => {
  const worker = loadWorker();
  const { env } = createEnv({ unreadablePhase2: true });
  const response = await worker.fetch(new Request('https://example.test/scoring_core.js'), env);
  assert.equal(await response.text(), 'CORE_SOURCE\n');
  assert.equal(response.headers.get('x-taskpoints-phase'), null);
});

test('Settings receives diagnostics links and the Faster Storage Setup button through a fresh rewritten 200 response', async () => {
  const worker = loadWorker();
  const { env, calls } = createEnv();
  const response = await worker.fetch(new Request('https://example.test/settings.html', {
    headers: { 'if-none-match': 'old', 'if-modified-since': 'old', range: 'bytes=0-5' }
  }), env);
  const body = await response.text();
  assert.match(body, /dual_write_status\.html/);
  assert.match(body, /phase3_read_status\.html/);
  assert.match(body, /indexeddb_requalification\.html/);
  assert.match(body, /Faster Storage Setup/);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');
  assert.equal(response.headers.get('etag'), null);
  const call = calls.find((entry) => entry.path === '/settings.html');
  assert.equal(call.headers.get('if-none-match'), null);
  assert.equal(call.headers.get('if-modified-since'), null);
  assert.equal(call.headers.get('range'), null);
});

test('Phase 3 status page exposes a guarded in-place verified read test', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'phase3_read_status.html'), 'utf8');
  assert.match(source, /id="testVerifiedReadBtn"/);
  assert.match(source, /core\.testPhase3VerifiedRead\(\)/);
  assert.doesNotMatch(source, /core\.loadAppState\(\{ persistSync: false \}\)/);
  assert.match(source, /indexedDbReadsTotal/);
});

test('Phase 3 test readiness checks live storage state and fails closed after errors', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'phase3_read_status.html'), 'utf8');
  assert.match(source, /readPendingHabitDeltas/);
  assert.match(source, /pendingHabitJournalCount\(\) === 0/);
  assert.match(source, /function clearReadiness\(\)/);
  assert.match(source, /latestStatus = null/);
  assert.match(source, /window\.addEventListener\('storage'/);
  assert.match(source, /event\.key === null/);
});

test('unrelated routes bypass the worker augmentation', async () => {
  const worker = loadWorker();
  const { env, calls } = createEnv();
  const response = await worker.fetch(new Request('https://example.test/other.js', { headers: { 'if-none-match': 'keep' } }), env);
  assert.equal(await response.text(), 'OTHER');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.get('if-none-match'), 'keep');
});
