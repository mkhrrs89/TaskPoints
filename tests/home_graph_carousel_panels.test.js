const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const home = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('Home carousel has four graph panels and four dots, with no Calories slide', () => {
  const widget = home.slice(home.indexOf('<div id="homeGraphWidget"'), home.indexOf('<!-- TOP ROW (END) -->'));
  assert.deepEqual([...widget.matchAll(/data-graph-panel="(\d+)"/g)].map(m => m[1]), ['0','1','2','3']);
  assert.deepEqual([...widget.matchAll(/class="homeGraphTitle">([^<]+)</g)].map(m => m[1]), ['Live Diff','Score Trend','Weight','VO2 Max']);
  assert.equal([...widget.matchAll(/class="homeGraphDot(?: is-active)?"/g)].length, 4);
  assert.doesNotMatch(widget, /caloriesGraphPanel|caloriesTrend/);
});

test('Calories history remains available without doing redundant carousel rendering', () => {
  assert.match(home, /function renderCaloriesHistory\(/);
  assert.match(home, /function drawCaloriesTrend\(/);
  assert.doesNotMatch(home, /'renderStats: drawCaloriesTrend'/);
  assert.match(home, /tpPerfTime\('renderCaloriesHistory'/);
  assert.match(home, /nextIndex === 0 && homeGraphPanelIndex !== 0/);
});


test('Live Diff is the default active panel and captures once on swipe back', () => {
  assert.match(home, /let homeGraphPanelIndex = 0;/);
  assert.match(home, /id="liveDiffGraphSlide"\s+class="homeGraphPanel text-left"\s+data-graph-panel="0"/);
  assert.match(home, /id="homeGraphDots"[^>]*>\s*<span class="homeGraphDot is-active"/);
  const start = home.indexOf('const enteredLiveDiffPanel =');
  const end = home.indexOf('\n    });', start);
  const callback = home.slice(start,end);
  let index=0, captures=0;
  const enter=new Function('nextIndex','homeGraphPanelIndex','updateHomeGraphDots','captureLiveDiffPoint',callback);
  for(const next of [0,0,1,2,3,0,0,1,0]) enter(next,index,n=>{index=n},()=>{captures++});
  assert.equal(captures,2);
  assert.match(home, /scheduleInitialHomeLiveDiffCapture\(\);/);
});
