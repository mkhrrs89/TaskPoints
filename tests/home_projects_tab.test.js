const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const home = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const extract = (start, end) => home.slice(home.indexOf(start), home.indexOf(end));

test('Projects tab and its matching panel sit between Vices and Flex', () => {
  const tabs = [...home.matchAll(/<button[^>]+data-home-tab="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(tabs, ['tasks', 'scwm', 'habits', 'vices', 'projects', 'flex', 'records']);
  assert.match(home, /id="homeTabProjects"[^>]*aria-controls="homePanelProjects">Projects/);
  assert.match(home, /id="homePanelProjects"[^>]*data-home-panel="projects"[^>]*aria-labelledby="homeTabProjects"/);
  assert.ok(home.indexOf('id="homePanelVices"') < home.indexOf('id="homePanelProjects"'));
  assert.ok(home.indexOf('id="homePanelProjects"') < home.indexOf('id="homePanelFlex"'));
  assert.match(home, /href="projects\.html" class="btn btn-primary btn-compact">Manage projects/);
  assert.match(home, /projectsAnchor: 'projects'/);
});

test('Projects reads the existing project store and only renders when visible', () => {
  let active = 'vices', mobile = true, reads = 0;
  const list = { innerHTML: '' };
  const panels = ['vices', 'projects', 'flex'].map(key => ({
    dataset: {homePanel:key}, classList: {contains: () => active === key}
  }));
  const ctx = vm.createContext({
    document: {getElementById: () => list, querySelectorAll: () => panels},
    homeTabsAreMobile: () => mobile,
    renderVisibleHomeLists() {},
    loadProjectsFromStorage() { reads++; return [{name:'<test>', category:'Work & Home', done:42}, {name:'Done', done:150}, null]; },
    escapeHtml: s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  });
  vm.runInContext(extract('function renderHomeProjects(){', 'function setHomeTab('),ctx);
  ctx.syncHomeTabPanelVisibility();
  assert.equal(reads,0);
  active='projects';ctx.syncHomeTabPanelVisibility();
  assert.equal(reads,1);
  assert.equal(panels[1].hidden,false);
  assert.match(list.innerHTML,/&lt;test&gt;/);
  assert.match(list.innerHTML,/Work &amp; Home/);
  assert.match(list.innerHTML,/42%/);
  assert.match(list.innerHTML,/100%/);
  active='flex';ctx.syncHomeTabPanelVisibility();
  assert.equal(reads,1);
  assert.equal(panels[1].hidden,true);
  mobile=false;ctx.syncHomeTabPanelVisibility();
  assert.equal(reads,2);
  assert.equal(panels[1].hidden,false);
});
