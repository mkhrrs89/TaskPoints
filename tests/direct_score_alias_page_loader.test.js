const fs = require('fs');
const assert = require('assert');

const worker = fs.readFileSync('_worker.js', 'utf8');
const routes = JSON.parse(fs.readFileSync('_routes.json', 'utf8'));

const vm = require('node:vm');
const routeSource = worker.match(/function directAliasPageKind\(pathname\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(routeSource, 'direct alias route classifier must exist');
const classify = vm.runInNewContext(routeSource + '\n;directAliasPageKind;');
for (const pathname of ['/audit.html', '/audit', '/audit/']) {
  assert.equal(classify(pathname), 'audit', 'worker must target Audit directly');
  assert.ok(routes.include.includes(pathname), 'Audit alias must reach the worker');
}
for (const pathname of ['/matchups.html', '/matchups', '/matchups/']) {
  assert.equal(classify(pathname), 'matchups', 'worker must target Matchups directly');
  assert.ok(routes.include.includes(pathname), 'Matchups alias must reach the worker');
}
assert.equal(classify('/settings.html'), '');
assert.equal(classify('/other.html'), '', 'unrelated pages must not receive the direct alias loader');
assert.match(worker, /if \(request\.method === 'GET' && response\.ok && directPageKind\)/);
assert.match(worker, /const headers = noCacheHeaders\(response\.headers\)/);
assert.match(worker, /score_alias_consistency\.js\?v=20260731-5/, 'direct page injection must cache-bust the repair module');
assert.match(worker, /new HTMLRewriter\(\)/, 'direct page loading must be injected into the HTML response');
assert.match(worker, /no-cache, no-store, must-revalidate/, 'rewritten HTML must not be served with stale caching headers');
assert.match(worker, /data-taskpoints-score-alias-direct/, 'direct script injection should be identifiable');
assert.ok(routes.include.includes('/audit.html'), 'Audit must be routed through the worker');
assert.ok(routes.include.includes('/matchups.html'), 'Matchups must be routed through the worker');

console.log('direct score-alias page loader contract passed');
