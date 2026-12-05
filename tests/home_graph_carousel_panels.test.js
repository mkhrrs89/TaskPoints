const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const home = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('Home carousel has four graph panels and four dots, with no Calories slide', () => {
  const widget = home.slice(home.indexOf('<div id="homeGraphWidget"'), home.indexOf('<!-- TOP ROW (END) -->'));
  assert.deepEqual([...widget.matchAll(/data-graph-panel="(\d+)"/g)].map(m => m[1]), ['0','1','2','3']);
  assert.deepEqual([...widget.matchAll(/class="homeGraphTitle">([^<]+)</g)].map(m => m[1]), ['Score Trend','Weight','VO2 Max','Live Diff']);
  assert.equal([...widget.matchAll(/class="homeGraphDot(?: is-active)?"/g)].length, 4);
  assert.doesNotMatch(widget, /caloriesGraphPanel|caloriesTrend/);
});

test('Calories history remains available without doing redundant carousel rendering', () => {
  assert.match(home, /function renderCaloriesHistory\(/);
  assert.match(home, /function drawCaloriesTrend\(/);
  assert.doesNotMatch(home, /'renderStats: drawCaloriesTrend'/);
  assert.match(home, /tpPerfTime\('renderCaloriesHistory'/);
  assert.match(home, /nextIndex === 3 && homeGraphPanelIndex !== 3/);
});
