const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sources = Object.fromEntries(['streaks_nav_link.js','toolbar.js','streaks.html'].map(name => [name,fs.readFileSync(path.join(__dirname,'..',name),'utf8')]));

function between(source,start,end) {
  const i=source.indexOf(start),j=source.indexOf(end,i);
  assert.ok(i>=0&&j>i,'missing source anchors');
  return source.slice(i,j);
}
test('navigation observer skips ordinary page renders but handles toolbar inserts, removal and inner changes',()=>{
 const code=between(sources['streaks_nav_link.js'],'  function mutationTouchesNavigation','  function install()');
 let callbacks=0,observerCallback,timer;
 const navNode={nodeType:1,matches:s=>s==='#mobileBottomNav'};
 const wrapper={nodeType:1,matches:()=>false,querySelector:s=>s==='#mobileBottomNav'?navNode:null};
 const unrelated={nodeType:1,matches:()=>false,querySelector:()=>null};
 const outside={closest:()=>null},inside={closest:()=>navNode};
 const global={document:{documentElement:{}},MutationObserver:class {
   constructor(cb){observerCallback=cb;} observe(){} disconnect(){}
 },setTimeout(fn){timer=fn;return 1;}};
 const watch=new Function('global','ensureLink','let observer=null,stopTimer=null;'+code+'return watchForToolbar;')(global,()=>{callbacks++;return true;});
 watch();assert.equal(callbacks,1);
 observerCallback([{target:outside,addedNodes:[unrelated,{nodeType:3}]}]);assert.equal(callbacks,1);
 observerCallback([{target:outside,addedNodes:[wrapper]}]);assert.equal(callbacks,2);
 observerCallback([{target:inside,removedNodes:[unrelated]}]);assert.equal(callbacks,3);
 observerCallback([{target:outside,removedNodes:[navNode]}]);assert.equal(callbacks,4);
 timer();assert.equal(callbacks,5);
});
test('scroll events coalesce and read latest scroll position; next frame still updates',()=>{
 const code=between(sources['toolbar.js'],'    let todayIslandScrollQueued','    window.addEventListener(\'load\', updateTodayIslandVisibility);');
 let scrollY=0;const handlers={},frames=[],updates=[];
 new Function('window','requestAnimationFrame','updateTodayIslandVisibility',code)({addEventListener:(key,fn)=>handlers[key]=fn},fn=>frames.push(fn),()=>updates.push(scrollY));
 for(let i=0;i<20;i++){scrollY=i;handlers.scroll();}
 assert.equal(frames.length,1);assert.equal(updates.length,0);scrollY=80;frames.shift()();assert.deepEqual(updates,[80]);
 scrollY=0;handlers.scroll();frames.shift()();assert.deepEqual(updates,[80,0]);
 assert.ok(sources['toolbar.js'].includes("window.addEventListener('load', updateTodayIslandVisibility);"));
 assert.ok(sources['toolbar.js'].includes("window.addEventListener('pageshow', () => requestAnimationFrame(() => requestAnimationFrame(updateCritIslandStacking)))"));
});
test('Streaks keeps immediate first load and coalesces lifecycle events with timer fallback',()=>{
 const code=between(sources['streaks.html'],'      let rowsRefreshQueued','    })();');
 for(const hasFrame of [true,false]){
  const windowHandlers={},documentHandlers={},frames=[];let loads=0;
  const window={addEventListener:(key,fn)=>windowHandlers[key]=fn,setTimeout:fn=>frames.push(fn)};
  if(hasFrame)window.requestAnimationFrame=fn=>frames.push(fn);
  const document={hidden:false,addEventListener:(key,fn)=>documentHandlers[key]=fn};
  new Function('window','document','loadRows',code)(window,document,()=>loads++);
  assert.equal(loads,1);
  windowHandlers.pageshow();windowHandlers['taskpoints:state-revision']();documentHandlers.visibilitychange();
  assert.equal(frames.length,1);assert.equal(loads,1);frames.shift()();assert.equal(loads,2);
  document.hidden=true;documentHandlers.visibilitychange();assert.equal(frames.length,0);
  document.hidden=false;documentHandlers.visibilitychange();frames.shift()();assert.equal(loads,3);
 }
});
