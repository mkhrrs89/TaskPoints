'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {extract}=require('./home-source.cjs');
const source=fs.readFileSync(path.join(__dirname,'../../gold_ledger.html'),'utf8');
const refreshStart=source.indexOf('    async function refreshOwnedLedger()');
const refreshEnd=source.indexOf('    function warnOwnedLedger(',refreshStart);
assert.ok(refreshStart>=0&&refreshEnd>refreshStart);
function harness(){
  const elements=new Map();
  function el(id){
    if(!elements.has(id)) elements.set(id,{
      textContent:'old '+id,innerHTML:'old '+id,children:['old'],
      value:'',classList:{hidden:false,add(){this.hidden=true;},remove(){this.hidden=false;},toggle(){}},
      replaceChildren(){this.children=[];this.textContent='';this.innerHTML='';}
    });
    return elements.get(id);
  }
  const ledger=[{id:'original',playerId:'A',amount:10,balanceAfter:10}];
  const original={goldLedger:ledger,goldEconomy:{version:1},players:[{id:'A',name:'A'}]};
  const pending=[];
  const renderCalls=[];
  const ctx=vm.createContext({
    document:{getElementById:el},ownedGold:true,ownedLedgerAvailable:true,
    state:original,players:new Map(),historicalCheck:{old:true},ledgerRead:0,
    core:{readTaskPointsStoredState:()=>({players:original.players,notes:'keep'})},
    TaskPointsStateRuntimeV2:{readIsolatedGold:()=>new Promise((resolve,reject)=>pending.push({resolve,reject}))},
    window:{TaskPointsGoldLedgerIntegrity:{analyzeGoldLedger:s=>({ids:s.goldLedger.map(r=>r.id)})}},
    renderState:()=>renderCalls.push('rendered'),
    // A blocked filter must return before reaching any rendering dependencies.
    playerName:()=>{throw Error('Unverified rows would be rendered');}
  });
  vm.runInContext([extract(source,'renderLedger'),extract(source,'display'),
    source.slice(refreshStart,refreshEnd),extract(source,'warnOwnedLedger')].join('\n'),ctx);
  return {ctx,el,pending,renderCalls,original};
}
const response=amount=>({payload:{goldLedger:[{id:'original',playerId:'A',amount,balanceAfter:amount}],goldEconomy:{version:1}}});
test('owned Gold refusal invalidates cached transactions and totals; filters cannot revive them',async()=>{
  const h=harness();
  const result=h.ctx.refreshOwnedLedger();
  h.pending[0].reject(Error('recovery_evidence_blocks_task_write'));
  assert.equal(await result,false);
  assert.equal(h.ctx.ownedLedgerAvailable,false);
  assert.equal(h.el('goldCirculationTotal').textContent,'—');
  assert.equal(h.el('transactionCount').textContent,'Gold transactions unavailable');
  assert.equal(h.el('ledgerEmpty').classList.hidden,true);
  assert.equal(h.el('goldLedgerHistoryCheck').classList.hidden,true);
  h.el('playerFilter').value='A';
  h.el('typeFilter').value='opening_balance';
  assert.doesNotThrow(()=>h.ctx.renderLedger());
  assert.equal(h.el('ledgerRows').innerHTML,'');
  assert.equal(h.original.goldLedger[0].amount,10,'source data is not mutated');
  const retry=h.ctx.refreshOwnedLedger();
  h.pending[1].resolve(response(10));
  assert.equal(await retry,true);
  assert.equal(h.ctx.ownedLedgerAvailable,true);
  assert.equal(h.ctx.state.goldLedger[0].amount,10);
  assert.equal(h.ctx.state.notes,'keep');
  assert.equal(h.el('playerFilter').value,'A');
  assert.deepEqual(h.renderCalls,['rendered']);
});
test('a superseded rejected read cannot clear a newer verified Gold display',async()=>{
  const h=harness();
  const older=h.ctx.refreshOwnedLedger(),newer=h.ctx.refreshOwnedLedger();
  h.pending[1].resolve(response(12));
  assert.equal(await newer,true);
  h.pending[0].reject(Error('stale failure'));
  assert.equal(await older,true);
  assert.equal(h.ctx.ownedLedgerAvailable,true);
  assert.equal(h.ctx.state.goldLedger[0].amount,12);
  assert.deepEqual(h.renderCalls,['rendered']);
});
test('a malformed verified-read response is not displayed as an empty zero wallet',async()=>{
  const h=harness();
  const result=h.ctx.refreshOwnedLedger();
  h.pending[0].resolve({payload:{}});
  assert.equal(await result,false);
  assert.equal(h.ctx.ownedLedgerAvailable,false);
  assert.equal(h.el('goldCirculationTotal').textContent,'—');
  assert.equal(h.el('transactionCount').textContent,'Gold transactions unavailable');
  assert.equal(h.renderCalls.length,0);
});
