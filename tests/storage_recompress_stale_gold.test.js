const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'scoring_core.js'), 'utf8');
function makePage(storage) {
  const localStorage = {
    getItem: k => storage.has(k) ? storage.get(k) : null,
    setItem: (k,v) => storage.set(k,String(v)),
    removeItem: k => storage.delete(k),
    key: i => Array.from(storage.keys())[i] || null,
    get length() { return storage.size; }
  };
  const page = {localStorage,console:{warn(){},log(){},error(){}},setTimeout:()=>1,clearTimeout(){}};
  page.window = page; page.globalThis = page;
  vm.runInNewContext(source,page);
  return page.TaskPointsCore;
}
function fixture(core) {
  return core.normalizeState({
    tasks: Array.from({length:20},(_,i)=>({id:'task-'+i,title:'Repeated title '.repeat(100)})),
    goldEconomy:{version:1,launchDateKey:'2026-11-05',settledMatchupKeys:[]},
    goldLedger:[{id:'opening',playerId:'YOU',type:'opening_balance',amount:132.7,balanceAfter:132.7,dateKey:'2026-11-05'}]
  });
}
const fast = {interactive:true,deferCompression:true,immediateWrite:true};
test('a stale page cannot recompress over a verified Gold correction saved by another page',()=>{
  const storage=new Map(),home=makePage(storage),ledger=makePage(storage);
  const first=home.saveStateSnapshot(fixture(home),fast);
  assert.equal(first.deferredCompression,true);
  const latest=ledger.parseTaskPointsStorageJson(storage.get(ledger.STORAGE_KEY),{});
  latest.goldLedger.push({id:'repair',playerId:'YOU',type:'gold_recalculation_adjustment',amount:12.1,balanceAfter:144.8,dateKey:'2026-12-09'});
  const saved=ledger.saveValidatedSnapshot(latest,{immediateWrite:true,source:'gold-recalculation',savePath:'gold-recalculation'});
  assert.ok(!saved.blocked&&!saved.skipped);
  const authoritative=storage.get(ledger.STORAGE_KEY);
  assert.equal(ledger.parseTaskPointsStorageJson(authoritative,{}).goldLedger.length,2);
  home.flushPendingInteractiveRecompresses();
  assert.equal(storage.get(ledger.STORAGE_KEY),authoritative);
  assert.equal(makePage(storage).parseTaskPointsStorageJson(authoritative,{}).goldLedger[1].balanceAfter,144.8);
});
test('normal deferred compression preserves exact serialized content, not unsaved live mutations',()=>{
  const storage=new Map(),core=makePage(storage);
  const result=core.saveStateSnapshot(fixture(core),fast);
  assert.equal(result.deferredCompression,true);
  const before=core.parseTaskPointsStorageJson(storage.get(core.STORAGE_KEY),{});
  result.state.tasks[0].title='unsaved mutation';
  core.flushPendingInteractiveRecompresses();
  const after=core.parseTaskPointsStorageJson(storage.get(core.STORAGE_KEY),{});
  assert.equal(JSON.stringify(after),JSON.stringify(before));
  assert.equal(core.getPendingInteractiveRecompressCount(),0);
});
test('latest interactive write still coalesces and recompresses',()=>{
  const storage=new Map(),core=makePage(storage);
  core.saveStateSnapshot(fixture(core),fast);
  const next=fixture(core);next.tasks[0].title='new title';
  core.saveStateSnapshot(next,fast);
  assert.equal(core.getPendingInteractiveRecompressCount(),1);
  core.flushPendingInteractiveRecompresses();
  assert.equal(core.parseTaskPointsStorageJson(storage.get(core.STORAGE_KEY),{}).tasks[0].title,'new title');
  assert.equal(core.getPendingInteractiveRecompressCount(),0);
});
