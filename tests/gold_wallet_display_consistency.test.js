const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const greed = read('greed_gold_economy.js'), bonus = read('season_champion_gold_bonus.js');
const rankings = read('rankings.html'), standings = read('standings.html'), ledger = read('gold_ledger.html');
const clone = value => JSON.parse(JSON.stringify(value));
function fn(source,name){
  const start=source.indexOf('function '+name+'('), open=source.indexOf('{',start);
  assert.ok(start>=0);
  let depth=0;
  for(let i=open;i<source.length;i++){
    if(source[i]==='{')depth++;
    if(source[i]==='}'&&--depth===0)return source.slice(start,i+1);
  }
  throw Error('Unclosed '+name);
}
// Functions with object defaults need a boundary rather than a naive brace search.
const rankSource=rankings.slice(rankings.indexOf('function computePowerRankedRows('),rankings.indexOf('    function getYouName('));
const priorSource=rankings.slice(rankings.indexOf('    function computePriorRankMap('),rankings.indexOf('    function renderRankDelta('));
function setup(){
  const core={computeCanonicalRankings:()=>[{playerId:'A',winPct:.8},{playerId:'B',winPct:.8},{playerId:'YOU',winPct:.8}]};
  const context=vm.createContext({TaskPointsCore:core,console,Date,Map,Set,Math,Number,String,Array,Object,JSON,
    document:{readyState:'loading',addEventListener(){}},location:{pathname:'/rankings.html'},
    computeRankingExtrasForPlayer:()=>({gold:999,mov:1,baseDelta:2}),
    getScopedRankingsState:s=>s,
    toDateKey:value=>new Date(value).toISOString().slice(0,10),matchupDateKey:m=>m.dateKey});
  context.window=context;context.globalThis=context;
  vm.runInContext(greed,context);
  vm.runInContext(bonus,context);
  vm.runInContext(rankSource,context);
  vm.runInContext(priorSource,context);
  return {context,core,api:context.TaskPointsGreedGoldEconomy,history:context.TaskPointsSeasonChampionGoldBonus};
}
function fixture(){
  return {players:[{id:'A',active:true},{id:'B',active:true},{id:'R',active:false}],goldEconomy:{version:1},
    goldLedger:[{playerId:'A',amount:100,dateKey:'2026-11-05'},{playerId:'A',amount:-95,dateKey:'2026-11-06'},
      {playerId:'A',amount:25,dateKey:'2026-11-07'},{playerId:'B',amount:30,dateKey:'2026-11-05'},
      {playerId:'B',amount:5,dateKey:'2026-12-14',createdAtISO:'2026-12-14T16:00:00Z'},
      {playerId:'R',amount:1000,dateKey:'2026-11-05'}],
    matchups:[{id:'m',dateKey:'2026-11-06',playerAId:'A',playerBId:'B',scoreA:1000,scoreB:0}],
    seasonHistory:[{id:'s',endDateKey:'2026-10-31',championId:'A'}]};
}
test('official wallets never take historical margin floor or add champion bonus again',()=>{
  const {context,core,history}=setup(),state=fixture(),original=clone(state);
  const map=core.buildGoldBalanceIndex(state);
  assert.equal(map.get('A'),30);assert.equal(map.get('B'),35);assert.equal(map.get('R'),1000);
  for(const id of ['A','B','R','YOU'])assert.equal(map.get(id)||0,core.getGoldBalance(state,id));
  assert.deepEqual([...history.buildPowerRankingTotalGoldMap(state,{...state,matchups:[]})],[...map]);
  const ranked=context.computePowerRankedRows(state);
  assert.deepEqual(Array.from(ranked,row=>row.playerId),['B','A','YOU']);
  assert.equal(ranked[0].powerGold,35);assert.equal(ranked[1].rankingsExtras.gold,30);
  assert.equal(ranked[0].powerScore,.75*.8+.25);
  assert.deepEqual(state,original);
});
test('new transactions rebuild current wallet values while season scope does not alter them',()=>{
  const {core}=setup(),state=fixture();
  const before=core.buildGoldBalanceIndex(state);
  state.goldLedger.push({playerId:'A',amount:-4.2});
  const after=core.buildGoldBalanceIndex({...state,matchups:[]});
  assert.equal(before.get('A'),30);assert.equal(after.get('A'),25.8);
  assert.equal(core.buildGoldBalanceIndex({matchups:[]}),null);
});
test('prior rankings exclude later wallet postings, including backdated adjustments',()=>{
  const {context}=setup(),state=fixture();
  state.goldLedger.push({playerId:'A',amount:80,dateKey:'2026-06-30',createdAtISO:'2026-12-14T16:00:00Z'});
  let captured;
  const real=context.computePowerRankedRows;
  context.computePowerRankedRows=(snapshot,...args)=>{captured=snapshot;return real(snapshot,...args)};
  context.computePriorRankMap(state,new Date('2026-12-14T18:00:00'),new Map());
  assert.equal(captured.goldLedger.length,4+1); // 3 A, 1 B, 1 retired; no Dec 14 postings
  assert.ok(!captured.goldLedger.some(row=>row.createdAtISO==='2026-12-14T16:00:00Z'));
  assert.equal(state.goldLedger.length,7);
});
test('Standings and Gold Ledger use shared wallet index and retain sortable scoped margin statistic',()=>{
  assert.match(standings,/buildGoldBalanceIndex\?\.\(latestState\)/);
  assert.match(standings,/data-sort="marginGold"/);
  assert.match(standings,/case "marginGold": return getGoldCount\(p, marginGoldIndex\)/);
  assert.match(ledger,/const walletIndex = core\.buildGoldBalanceIndex\?\.\(state\)/);
  assert.match(read('index.html'),/TaskPointsCore\.buildGoldBalanceIndex\?\.\(snapshot\)/);
});
