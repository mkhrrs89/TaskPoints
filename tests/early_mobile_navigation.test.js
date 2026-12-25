const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const navCode = read('mobile_nav.js');
const home = read('index.html');

test('every shared toolbar page starts navigation outside the scoring/boot gate', () => {
  let count = 0;
  for (const page of fs.readdirSync(root).filter(name => name.endsWith('.html'))) {
    const html = read(page);
    if (!html.includes('src="toolbar.js"')) {
      assert.ok(!html.includes('src="mobile_nav.js"'), page);
      continue;
    }
    count++;
    const mount = html.indexOf('id="bottomToolbarMount"');
    const start = html.indexOf('<script async src="mobile_nav.js"');
    const core = html.search(/<script src="\/?scoring_core\.js/);
    assert.ok(mount > html.indexOf('<body') && start > mount && (core < 0 || core > start), page);
    assert.equal(html.split('id="bottomToolbarMount"').length, 2, page);
    assert.equal(html.split('src="mobile_nav.js"').length, 2, page);
    assert.ok(html.includes('rel="preload" href="mobile_nav.js"'), page);
    assert.ok(html.includes('class="tp-nav-spacer"') || page === 'gold_ledger.html', page);
  }
  assert.ok(count >= 29);
  assert.doesNotMatch(navCode, /localStorage|indexedDB|TaskPointsCore|sessionStorage/);
});

function node() {
  const events = new Map(), classes = new Set();
  return {
    dataset: {}, style: { setProperty() {}, removeProperty() {} },
    classList: {
      contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c),
      toggle(c, on = !classes.has(c)) { if (on) classes.add(c); else classes.delete(c); }
    },
    addEventListener(k, fn) { if (!events.has(k)) events.set(k, new Set()); events.get(k).add(fn); },
    removeEventListener(k, fn) { events.get(k)?.delete(fn); },
    fire(k, event = {}) { events.get(k)?.forEach(fn => fn(event)); },
    querySelectorAll: () => [], querySelector: () => null
  };
}

test('Game opens and drag expands before DOM ready, including after a hidden start', () => {
  const document = node(), body = node(), mount = node(), nav = node();
  const dropdown = node(), toggle = node(), window = node();
  const frames = [], marks = [];
  let draws = 0, height = 0;
  window.performance = { mark: name => marks.push(name) };
  window.setTimeout = fn => fn();
  document.body = body;
  document.documentElement = node();
  document.readyState = 'loading';
  document.querySelectorAll = s => s === '#bottomToolbarMount' ? [mount] :
    s === '.dropdown.open' ? [dropdown] : [];
  mount.parentElement = body;
  Object.defineProperty(mount, 'innerHTML', { set(value) {
    draws++;
    for (const link of ['index','inbox','streaks','settings','gold_ledger','daily_sources','log','week']) {
      assert.ok(value.includes('href="' + link + '.html"'), link);
    }
  }});
  mount.querySelector = () => draws ? nav : null;
  nav.getBoundingClientRect = () => ({ height });
  nav.querySelectorAll = s => s === '.dropdown' ? [dropdown] : [];
  dropdown.closest = () => nav;
  dropdown.querySelector = s => s === '[data-dropdown-toggle]' ? toggle : null;
  toggle.setAttribute = (k,v) => { toggle[k] = v; };
  const ctx = vm.createContext({ window, document, requestAnimationFrame: fn => frames.push(fn) });
  vm.runInContext(navCode, ctx);
  assert.deepEqual(marks, ['tp-mobile-nav-ready']);
  toggle.fire('click', { preventDefault() {}, stopPropagation() {} });
  assert.equal(toggle['aria-expanded'], 'true');
  document.fire('keyup', { key: 'Escape' });
  assert.equal(toggle['aria-expanded'], 'false');
  height = 80;
  const e = { button: 0, clientY: 770, pointerId: 1, target: {closest: () => null}, preventDefault() {} };
  nav.fire('pointerdown', e);
  nav.fire('pointermove', {...e, clientY: 650});
  while (frames.length) frames.shift()();
  nav.fire('pointerup', e);
  assert.equal(nav.style.height, '240px');
  document.fire('DOMContentLoaded');
  window.TaskPointsMobileNav.render();
  vm.runInContext(navCode, ctx);
  assert.equal(draws, 1);
  assert.equal(nav.style.height, '240px');
});

test('icons fit high-density mobile screens within the shared navigation budget', () => {
  const icons = new Set([...navCode.matchAll(/<img src="([^"]+)"/g)].map(m => m[1]));
  assert.equal(icons.size, 9);
  const bytes = [...icons].reduce((total,f) => total + fs.statSync(path.join(root,f)).size, 0);
  assert.ok(bytes < 32000);
});

function lists(active, mobile = true) {
  const frames = [], idle = [], painted = [], panels = ['habits','vices','flex'].map(key => ({
    dataset:{homePanel:key}, classList:{contains: () => key === active}
  }));
  const document = {
    querySelector: selector => panels.find(p => selector.includes('"' + p.dataset.homePanel + '"')),
    querySelectorAll: () => panels
  };
  const pendingHomeLists = new Map();
  const render = key => () => { pendingHomeLists.delete(key); painted.push(key); };
  const ctx = vm.createContext({
    document, pendingHomeLists, homeTabsAreMobile: () => mobile,
    renderHabits: render('habits'), renderVices: render('vices'), renderFlexActions: render('flex'),
    scheduleHomeStreaksAtRiskRender(){}, requestAnimationFrame: fn => frames.push(fn),
    window: { requestIdleCallback: fn => idle.push(fn) }
  });
  vm.runInContext(home.slice(home.indexOf('function renderVisibleHomeLists()'),
    home.indexOf('function setHomeTab(')), ctx);
  ctx.syncHomeTabPanelVisibility();
  ctx.startHomeLists();
  return { frames, idle, painted, show(key) { active = key; ctx.syncHomeTabPanelVisibility(); },
    desktop() { mobile = false; ctx.syncHomeTabPanelVisibility(); }};
}

test('Tasks gets the first mobile paint, immediate Flex tap wins over idle work', () => {
  const h = lists('tasks');
  assert.deepEqual(h.painted, []);
  h.frames.shift()();
  assert.equal(h.idle.length, 0);
  h.frames.shift()();
  h.show('flex');
  assert.deepEqual(h.painted, ['flex']);
  h.idle.shift()();
  assert.deepEqual(h.painted, ['flex', 'habits']);
  h.desktop();
  while (h.idle.length) h.idle.shift()();
  assert.deepEqual(h.painted, ['flex', 'habits', 'vices']);
});

test('deep links and desktop immediately render every visible list', () => {
  assert.deepEqual(lists('habits').painted, ['habits']);
  assert.deepEqual(lists('vices').painted, ['vices']);
  assert.deepEqual(lists('tasks', false).painted, ['habits', 'vices', 'flex']);
});

test('Inbox reads only messages when supported and retains the older reader fallback', () => {
  const inbox = read('inbox.html');
  const TaskPointsCore = { readTaskPointsStoredUiFields: fields => Array.from(fields),
    readTaskPointsStoredState: () => 'full' };
  const ctx = { TaskPointsCore, window:{TaskPointsCore}, performance, perfLog(){}, STORAGE_KEY:'test' };
  const run = () => vm.runInNewContext(inbox.slice(inbox.indexOf('function loadInboxState()'),
    inbox.indexOf('function activeInboxMessages(')) + '\nloadInboxState()',ctx);
  assert.deepEqual(run(),['inboxMessages']);
  delete TaskPointsCore.readTaskPointsStoredUiFields;
  assert.equal(run(),'full');
});

test('Home with no matchup renders the score and leaves yesterday to its own renderer', () => {
  const snippet = home.slice(home.indexOf('function renderTodaysMatchup('),home.indexOf('function getMatchupDateKeyForStats('));
  const elements = Object.fromEntries(['matchupOpponent','matchupOpponentScore','matchupYourScore',
    'matchupDiffValue','matchupOpponentRecord','matchupYourRecord','todayScoreIslandValue',
    'yesterdayResultsPanel'].map(k => [k, node()]));
  elements.yesterdayResultsPanel.classList.add('yesterday-win');
  const graphs = [];
  const ctx = { window:{}, state:{ matchups:[] }, $: id => elements[id],
    getPlayerById: () => null, setPlayerColorSwatches(){}, setHomeScoreboardGradientColors(){},
    chooseHomeUserMatchupForDate: () => null, setHomeSeriesRecordLabel(){}, setHomeMatchupTypeLabel(){},
    getYourRecordText: () => '1–0', drawLiveDiffGraph: data => graphs.push(data) };
  vm.runInNewContext(snippet + "\nrenderTodaysMatchup('2026-12-24', 13.6)", ctx);
  assert.equal(elements.matchupYourScore.textContent, '13.6');
  assert.equal(elements.todayScoreIslandValue.textContent, '13.6');
  assert.equal(elements.matchupOpponentScore.textContent, '—');
  assert.ok(elements.yesterdayResultsPanel.classList.contains('yesterday-win'));
  assert.deepEqual(graphs, [null]);
});
