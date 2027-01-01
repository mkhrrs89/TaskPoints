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
  const list = { innerHTML: '', dataset: {}, addEventListener() {} };
  const panels = ['vices', 'projects', 'flex'].map(key => ({
    dataset: {homePanel:key}, classList: {contains: () => active === key}
  }));
  const ctx = vm.createContext({
    document: {getElementById: () => list, querySelectorAll: () => panels},
    window: {addEventListener() {}},
    homeTabsAreMobile: () => mobile,
    renderVisibleHomeLists() {},
    loadProjectsFromStorage() { reads++; return [{name:'<test>', category:'Work & Home', done:42}, {name:'Done', done:150}, null]; },
    escapeHtml: s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  });
  vm.runInContext(extract('function deleteHomeProject(id){', 'function setHomeTab('),ctx);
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

test('swipe-left requires intentional movement and confirmation before deleting only the selected record', () => {
  const original = [{id:'one',name:'One',subtasks:[{text:'Keep until confirmed'}]}, {id:'two',name:'Two',done:30}];
  let raw = JSON.stringify(original), writes = 0, prompts = 0, answer = false, changeDuringConfirm = false;
  const events = {}, card = {style:{}}, cue = {hidden:true};
  const row = {dataset:{homeProjectId:'one'},isConnected:true,querySelector:s=>s.includes('cue')?cue:card};
  const list = {dataset:{},contains:()=>true,addEventListener:(name,fn)=>events[name]=fn};
  const ctx = vm.createContext({
    localStorage:{getItem:key=>{assert.equal(key,'tp_projects_v1');return raw;},setItem(key,value){assert.equal(key,'tp_projects_v1');raw=value;writes++;}},
    PROJECTS_STORAGE_KEY:'tp_projects_v1', console,
    window:{confirm(message){assert.match(message,/One/);prompts++;if(changeDuringConfirm)raw=JSON.stringify([...original,{id:'three'}]);return answer;},alert(){},addEventListener(){}},
    renderHomeProjects(){}
  });
  vm.runInContext(extract('function deleteHomeProject(id){','function renderHomeProjects(){'),ctx);
  ctx.installHomeProjectSwipe(list);
  const pointer=(name,x,y,extra={})=>events[name]({pointerId:1,pointerType:'touch',isPrimary:true,clientX:x,clientY:y,target:{closest:()=>row},...extra});
  const swipe=(x,y)=>{pointer('pointerdown',200,100);pointer('pointermove',x,y);pointer('pointerup',x,y);};
  swipe(110,220); // vertical scroll
  swipe(245,100); // right
  swipe(170,100); // too short
  pointer('pointerdown',200,100);pointer('pointermove',110,100);pointer('pointercancel',110,100);
  assert.equal(prompts,0);assert.equal(writes,0);assert.equal(cue.hidden,true);
  swipe(100,101);assert.equal(prompts,1);assert.equal(writes,0);
  answer=true;changeDuringConfirm=true;swipe(100,101);assert.equal(prompts,2);assert.equal(writes,0);
  changeDuringConfirm=false;swipe(100,101);assert.equal(prompts,3);assert.equal(writes,1);
  assert.deepEqual(JSON.parse(raw),[original[1],{id:'three'}]);
  assert.equal(cue.hidden,true);assert.equal(card.style.transform,'');
});

test('Home Projects + opens the existing new-project form exactly once', () => {
  assert.match(home, /id="homeAddProjectBtn" href="projects\.html#add-project"[^>]*aria-label="Add project">\+<\/a>/);
  const projectPage = fs.readFileSync(path.join(__dirname,'..','projects.html'),'utf8');
  const init = projectPage.slice(projectPage.indexOf('/* Initial paint */'), projectPage.indexOf('</script>',projectPage.indexOf('/* Initial paint */')));
  const opened=[], replacements=[];
  const location={hash:'#add-project',pathname:'/projects.html',search:''};
  const ctx=vm.createContext({$(){return {};},state:{ui:{sort:'updated_desc'}},renderList(){},openModal:(...args)=>opened.push(args),
    window:{location,history:{state:null,replaceState(state,title,url){replacements.push(url);location.hash='';}}}});
  vm.runInContext(init,ctx);
  vm.runInContext(init,ctx);
  assert.deepEqual(opened,[['add',null,true]]);
  assert.deepEqual(replacements,['/projects.html']);
});


test('saving a project opened from Home persists the project before returning to the Projects tab', () => {
  const page = fs.readFileSync(path.join(__dirname,'..','projects.html'),'utf8');
  const source = page.slice(page.indexOf('function openModal('),page.indexOf('/* -----------------------------\n   Subtasks + notes inline'));
  const fields = new Map();
  const state = {projects:[],ui:{editingId:null,returnToHomeProjects:false}};
  const destinations = [];
  let persisted = '[]', renders = 0, alerts = 0, writeFails = false, id = 0;
  const ctx = vm.createContext({
    state, $:name=>{if(!fields.has(name)) fields.set(name,{value:'',classList:{add(){},remove(){},toggle(){}},setAttribute(){}});return fields.get(name);},
    setTimeout(){}, clamp:n=>Number(n), titleCaseLoose:s=>s.trim(), normCat:s=>s.trim(),
    makeId:()=>String(++id), alert(){alerts++;}, saveProjects(){if(writeFails)throw Error('write failed');persisted=JSON.stringify(state.projects);},
    renderList(){renders++;},
    window:{location:{replace(url){assert.equal(persisted,JSON.stringify(state.projects));destinations.push(url);}}}
  });
  vm.runInContext(source,ctx);
  ctx.openModal('add',null,true);
  ctx.upsertFromModal();
  assert.equal(alerts,1);
  assert.deepEqual(destinations,[]);
  fields.get('projName').value='Kitchen';
  fields.get('projNotes').value='Notes';
  fields.get('projSubtasks').value='One\nTwo';
  ctx.upsertFromModal();
  assert.deepEqual(destinations,['index.html#projectsAnchor']);
  assert.equal(JSON.parse(persisted)[0].name,'Kitchen');
  assert.equal(JSON.parse(persisted)[0].notes,'Notes');
  assert.equal(JSON.parse(persisted)[0].subtasks.length,2);
  assert.equal(renders,0);
  assert.equal(state.ui.returnToHomeProjects,false);
  ctx.openModal('add',null,true);
  ctx.closeModal();
  ctx.openModal('add');
  fields.get('projName').value='Standalone';
  ctx.upsertFromModal();
  assert.equal(renders,1);
  assert.equal(destinations.length,1);
  ctx.openModal('edit',state.projects[0].id);
  fields.get('projName').value='Edited';
  ctx.upsertFromModal();
  assert.equal(renders,2);
  assert.equal(destinations.length,1);
  ctx.openModal('add',null,true);
  fields.get('projName').value='Not persisted';
  writeFails=true;
  assert.throws(()=>ctx.upsertFromModal(),/write failed/);
  assert.equal(destinations.length,1);
});

test('Home startup selects Projects from the return anchor on mobile', () => {
  const selected=[], scrolled=[];
  const ctx=vm.createContext({
    document:{querySelectorAll:()=>[{addEventListener(){}}],getElementById:id=>({scrollIntoView(){scrolled.push(id);}})},
    window:{location:{hash:'#projectsAnchor'},addEventListener(){}},
    setHomeTab:key=>selected.push(key),syncHomeTabPanelVisibility(){},homeTabsAreMobile:()=>true,
    requestAnimationFrame:fn=>fn()
  });
  vm.runInContext(extract('const HOME_TAB_HASH_TO_PANEL = {','function homeTabsAreMobile(')+'\n'+extract('function initHomeTabs(){','window.setHomeTab ='),ctx);
  ctx.initHomeTabs();
  assert.deepEqual(selected,['projects']);
  assert.deepEqual(scrolled,['projectsAnchor']);
});

test('Project editor uses shared controls and a safe scrollable, opaque modal', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'projects.html'), 'utf8');
  const modal = source.slice(source.indexOf('<!-- Project editor (Add / Edit) -->'), source.indexOf('<script>', source.indexOf('<!-- Project editor (Add / Edit) -->')));
  assert.match(modal, /aria-labelledby="modalTitle"/);
  for (const id of ['projName', 'projCategory', 'projProgress', 'projNotes', 'projSubtasks']) {
    assert.match(modal, new RegExp('for="' + id + '"'));
    assert.match(modal, new RegExp('id="' + id + '" class="input"'));
  }
  assert.match(modal, /id="projProgress"[^>]+min="0" max="100" value="0"/);
  assert.match(modal, /id="projCategory"[^>]+list="categoryList"/);
  assert.match(modal, /id="saveBtn" class="btn btn-primary"/);
  assert.match(modal, /id="deleteBtn" class="btn btn-deny hidden"/);
  assert.match(source, /#modal\s*\{[^}]+z-index: calc\(var\(--tp-z-toolbar-popup-layer, 10001\) \+ 1\)/);
  assert.match(source, /#modal\s*\{[^}]+padding: calc\(var\(--tp-safe-top, 0px\) \+ 12px\)/);
  assert.match(source, /#modal \.modalPanel\s*\{[^}]+max-height: 100%;[^}]+overflow-y: auto;[^}]+background: var\(--panel\)/);
  assert.match(source, /#modal \.projectEditorActions\s*\{[^}]+flex-wrap: wrap;/);
});
