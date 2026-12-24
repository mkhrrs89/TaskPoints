const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function openLedger(state, file = path.join(__dirname, '../gold_ledger.html')) {
  const html = fs.readFileSync(file, 'utf8');
  const script = html.split('<script>').find(s => s.includes('function renderLedger()')).split('</script>')[0];
  const elements = new Map();
  function element() {
    return {
      value: '', options: [], classList: { toggle() {}, add() {}, remove() {} },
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
  const window = {
    TaskPointsCore: { loadAppState: () => ({ state }) },
    TaskPointsGoldLedgerIntegrity: require('../gold_ledger_integrity.js'),
    TaskPointsGoldCirculation: require('../gold_circulation_total.js'),
    addEventListener(name, handler) { this[name] = handler; }
  };
  function Option(text, value) { return { text, value }; }
  vm.runInNewContext(script, { window, document: { getElementById: get, createElement: element }, Option });
  return { get, window };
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
