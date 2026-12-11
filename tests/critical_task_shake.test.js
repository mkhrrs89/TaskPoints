const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const css=read('styles.css'),home=read('index.html'),week=read('week.html'),toolbar=read('toolbar.js');
const rule=css.match(/@media \(prefers-reduced-motion: no-preference\) \{\s*(#taskList \.task-priority-card\.critical-card[^}]+)\}/)?.[1] || '';
test('only active Critical task cards on Home and Week receive the repeating shake',()=>{
  assert.match(rule,/#taskList \.task-priority-card\.critical-card/);
  assert.match(rule,/#weekGrid \.task\.critical-card/);
  assert.match(rule,/animation: tpCriticalTaskShake 3\.8s ease-in-out infinite/);
  assert.doesNotMatch(rule,/urgent-card|high-card|criticalTasksIsland/);
  assert.match(css,/@keyframes tpCriticalTaskShake \{[\s\S]*?0%, 16%, 100% \{ transform: translateX\(0\); \}/);
  assert.match(css,/translateX\(-2px\)/);
  assert.match(css,/translateX\(2px\)/);
});
test('shake respects reduced motion and does not fight swipes, notes, editing, completion or island navigation',()=>{
  for(const name of ['task-card-expanded','task-card-editing','task-swipe-delete-active','task-swipe-reschedule-active','task-completion-animating','task-dusting','tp-task-critical-pulse','task-reminder-jump-target']){
    assert.ok(rule.includes(':not(.'+name+')'),name);
  }
  assert.match(rule,/:not\(:active\):not\(:focus-within\)/);
  assert.match(home,/if \(editingTaskId === t.id\) cardClasses.push\('task-card-editing'\)/);
  assert.match(css,/\.tp-task-critical-pulse\{\s*animation: tpCriticalPulse 1s ease-in-out 2;/);
  assert.match(css,/transform: translate3d\(var\(--task-swipe-delete-offset, 0px\), 0, 0\)/);
  assert.match(css,/transform: translate3d\(var\(--task-swipe-reschedule-offset, 0px\), 0, 0\)/);
});
test('Home and Week request updated CSS and the island stays Critical-only',()=>{
  for(const page of [home,week])assert.match(page,/styles\.css\?v=20261211-priority-freeze-polish-1/);
  assert.match(toolbar,/if \(t.importance !== 'Critical'\) continue;/);
});
