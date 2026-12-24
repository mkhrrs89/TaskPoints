const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function openLedger(state, options = {}, file = path.join(__dirname, '../gold_ledger.html')) {
  const html = fs.readFileSync(file, 'utf8');
  const script = html.split('<script>').find(s => s.includes('function renderLedger()')).split('</script>')[0];
  const elements = new Map();
  function element() {
    return {
      dataset: {}, value: '', options: [], classList: { toggle() {}, add() {}, remove() {} },
      addEventListener(name, handler) { this[name] = handler; },
      appendChild(item) { this.options.push(item); },
      replaceChildren(...items) { this.options = items; },
      scrollIntoView() {}
    };
  }
  function get(id) {
    assert.ok(html.includes('id="' + id + '"'), id);
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  }
  const calls = { loads: 0, reconciles: 0 };
  const document = { readyState: 'loading', getElementById: get, createElement: element,
    addEventListener(name, handler) { this[name] = handler; } };
  function loadAppState() { calls.loads++; return { state }; }
  loadAppState.__taskPointsGreedAware = options.aware;
  const window = {
    document,
    localStorage: { getItem(key) {
      if (key === 'taskpoints_v1') return 'stored';
      return options.hold ? '{"active":true}' : null;
    } },
    TaskPointsCore: { loadAppState, reconcileGoldEconomy() { calls.reconciles++; },
      saveValidatedSnapshot() { assert.fail('unexpected save'); }, parseTaskPointsStorageJson() {} },
    TaskPointsGoldLedgerIntegrity: require('../gold_ledger_integrity.js'),
    TaskPointsGoldCirculation: require('../gold_circulation_total.js'),
    addEventListener(name, handler) { this[name] = handler; }
  };
  function Option(text, value) { return { text, value }; }
  const context = vm.createContext({ window, document, Option });
  assert.ok(html.indexOf('src="gold_manual_adjustment.js') < html.indexOf('function renderLedger()'));
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../gold_manual_adjustment.js'), 'utf8'), context);
  vm.runInContext(script, context);
  document.DOMContentLoaded();
  return { get, window, calls };
}

test('large ledger bounds rendering and refreshes pages after filters and adjustments', () => {
  const goldLedger = Array.from({ length: 8362 }, (_, i) => ({
    id: String(i).padStart(6, '0'), playerId: i % 2 ? 'A' : 'B',
    type: i % 2 ? 'manual_adjustment' : 'matchup_margin', dateKey: '2026-12-24',
    amount: 1, balanceAfter: i + 1
  }));
  const { get, window } = openLedger({ goldLedger });
  const rows = () => get('ledgerRows').innerHTML.match(/<tr>/g)?.length || 0;
  assert.equal(rows(), 50);
  assert.equal(get('ledgerPage').options.length, 168);
  assert.equal(get('ledgerPrev').disabled, true);
  get('ledgerBottomNext').click();
  assert.equal(get('ledgerPage').value, '1');
  get('ledgerPage').value = '167';
  get('ledgerPage').change();
  assert.equal(rows(), 12);
  assert.equal(get('ledgerNext').disabled, true);
  get('playerFilter').value = 'A';
  get('playerFilter').change();
  assert.equal(get('ledgerPage').value, '0');
  assert.match(get('transactionCount').textContent, /4181 of 8362/);
  get('typeFilter').value = 'matchup_margin';
  get('typeFilter').change();
  assert.equal(rows(), 0);
  assert.equal(get('ledgerPages').hidden, true);
  window['taskpoints:gold-manual-adjusted']({ detail: { state: {
    goldLedger: [...goldLedger, { ...goldLedger[0], id: 'new', playerId: 'A' }]
  } } });
  assert.equal(rows(), 1);
  assert.equal(goldLedger[0].id, '000000');
});

test('reuse the initial roster without skipping recovery checks or fresh preview reads', () => {
  const state = { players: [{ id: 'A', name: 'Alpha' }], goldLedger: [] };
  const { get, calls } = openLedger(state, { aware: true });
  assert.deepEqual(calls, { loads: 1, reconciles: 0 });
  assert.equal(get('goldManualPlayer').options.length, 2);
  assert.equal(get('goldManualSubmit').disabled, false);
  get('goldManualPlayer').value = 'A';
  get('goldManualAmount').value = '2';
  get('goldManualMode').value = 'add';
  get('goldManualAmount').input();
  assert.equal(calls.loads, 2);
  const locked = openLedger(state, { hold: true });
  assert.equal(locked.calls.reconciles, 1);
  assert.equal(locked.get('goldManualSubmit').disabled, true);
  assert.match(locked.get('goldManualStatus').textContent, /Emergency Recovery/);
});
