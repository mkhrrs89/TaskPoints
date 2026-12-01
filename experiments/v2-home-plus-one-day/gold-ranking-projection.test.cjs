'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../../rankings.html'),'utf8');
const start=source.indexOf('    async function readVerifiedRankingState()');
const end=source.indexOf('    async function renderRankings()',start);
assert.ok(start>=0&&end>start);
function harness(){
  const values=new Map([['taskpoints_v1','original']]);
  const compatibility={goldLedger:[{id:'stale',amount:99}],goldEconomy:{version:1},players:[{id:'A'}],matchups:[{id:'game'}]};
  const owned={goldLedger:[{id:'verified',amount:10}],goldEconomy:{version:1,extra:true}};
  let resolve;
  const ctx=vm.createContext({
    STORAGE_KEY:'taskpoints_v1',
    localStorage:{getItem:k=>values.get(k)??null},
    readState:()=>compatibility,
    TaskPointsStateRuntimeV2:{readIsolatedGold:()=>new Promise(r=>{resolve=r;})}
  });
  vm.runInContext(source.slice(start,end),ctx);
  return {values,compatibility,owned,read:()=>ctx.readVerifiedRankingState(),finish:proof=>resolve(proof)};
}
test('ranking projection uses verified wallet, not a stale compatibility wallet',async()=>{
  const h=harness(),result=h.read();
  h.finish({present:true,payload:h.owned});
  const state=await result;
  assert.deepEqual(state.goldLedger,h.owned.goldLedger);
  assert.deepEqual(state.goldEconomy,h.owned.goldEconomy);
  assert.deepEqual(state.matchups,h.compatibility.matchups);
  assert.equal(h.compatibility.goldLedger[0].id,'stale');
});
test('ranking projection refuses missing proof, changed source, and recovery lock',async()=>{
  let h=harness(),result=h.read();
  h.finish({present:false,payload:{}});
  await assert.rejects(result,/Verified Gold Ledger/);
  h=harness();result=h.read();
  h.values.set('taskpoints_v1','changed');
  h.finish({present:true,payload:h.owned});
  await assert.rejects(result,/verification is pending/);
  h=harness();h.values.set('taskpoints_recovery_write_lock_v1','locked');
  await assert.rejects(h.read(),/verification is pending/);
});
