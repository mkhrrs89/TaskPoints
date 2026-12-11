const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const css=read('styles.css'),home=read('index.html'),week=read('week.html'),archive=read('archive.html');
test('zero freeze balance uses gray number and outline while positive balance stays white',()=>{
  const rule=css.match(/\.habitRow \.habitLeft \.tag\.habit-silver-weeks\s*\{([^}]+)\}/)[1];
  assert.match(rule,/color: #fff !important/);
  assert.match(rule,/border: 1px solid rgba\(255, 255, 255, 0\.95\) !important/);
  const zero=css.match(/\.habitRow \.habitLeft \.tag\.habit-silver-weeks\[data-silver-weeks="0"\]\s*\{([^}]+)\}/)[1];
  assert.match(zero,/color:#808995 !important/);
  assert.match(zero,/border-color:#808995 !important/);
  const badges=Array.from(home.matchAll(/<span class="tag habit-silver-weeks"[^>]*>/g),m=>m[0]);
  assert.equal(badges.length,2);
  for(const badge of badges){
    assert.match(badge,/data-silver-weeks="\$\{silverWeeks\}"/);
    assert.doesNotMatch(badge,/(?:;|")\s*(?:color|border|border-color)\s*:/);
  }
});
test('Urgent uses light gradient and bold orange checkmark, including Week',()=>{
  const rule=css.match(/\.urgent-card \.btn-check,\s*\.urgent-card \.btn-check:hover\s*\{([^}]+)\}/)[1];
  assert.match(rule,/#ffffff,\s*#9ca3af/);
  assert.match(rule,/color:#c56b0b !important/);
  assert.match(rule,/font-weight:900 !important/);
  assert.match(rule,/-webkit-text-stroke:1\.6px currentColor/);
  assert.match(week,/importance === 'Urgent' \? ' btn-check' : ''/);
  assert.match(css,/\.urgent-card\s*\{[^}]*#a65308,[^}]*#773b08/);
});
test('Low titles and point values are light gray in Home, Week and Archive only',()=>{
  assert.match(css,/\.task-priority-low \.task-title,\s*\.task-priority-low \.taskPointsNumber,\s*\.task-priority-low \.task-point-value\s*\{\s*color:#b4bbc5 !important/);
  for(const page of [home,week,archive]){
    assert.match(page,/importance === 'Low'\) [a-zA-Z]+\.push\('task-priority-low'\)/);
    assert.match(page,/styles\.css\?v=20261211-priority-freeze-polish-1/);
  }
  assert.match(week,/class="tag task-point-value /);
});
