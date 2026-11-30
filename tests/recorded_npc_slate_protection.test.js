const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const coreSource = fs.readFileSync(path.join(__dirname,'..','scoring_core.js'),'utf8');
const goldSource = fs.readFileSync(path.join(__dirname,'..','greed_gold_economy.js'),'utf8');
const home = fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const day = '2026-11-27';
function game(id,a,b,scoreA=50,scoreB=40,dateKey=day) {
  return {id,dateKey,playerAId:a,playerBId:b,scoreA,scoreB,goldOutcome:{settled:true}};
}
function extract(s,name) {
  const start=s.indexOf('function '+name+'(');
  assert.ok(start>=0,name);
  let open=s.indexOf('{',start),depth=0;
  // Helpers with a default object parameter need the function body, not the default.
  if(s.slice(open,open+2)==='{}')open=s.indexOf('{',open+2);
  for(let i=open;i<s.length;i++){
    if(s[i]==='{')depth++;
    if(s[i]==='}'&&--depth===0)return s.slice(start,i+1);
  }
  throw Error('unclosed '+name);
}
const ctx={Set,Map,console, dateKey:x=>String(x).slice(0,10)};
vm.createContext(ctx);
const historicalConstants = coreSource.match(/const JUNE_2026_LIFETIME_REPAIR_MARKER = [^;]+;[\s\S]*?const JUNE_9_SYNTHETIC_LIFETIME_MATCHUP_IDS = [^;]+;/)?.[0];
assert.ok(historicalConstants, 'confirmed historical repair constants must exist');
vm.runInContext(historicalConstants + '\n' + ['getStoredMatchupDateKey','finiteNumberValue','isSeasonTournamentMatchup',
  'recordedNpcGame','protectedNpcSlateGame','matchupStableIdentity','confirmedJune9LifetimeRemovalAllowed','assertRecordedNpcHistoryPreserved']
  .map(name=>extract(coreSource,name)).join('\n')+
  '\nthis.check=assertRecordedNpcHistoryPreserved;',ctx);
test('stale full save cannot replace or delete a recorded NPC game',()=>{
  const original=game('original','A','B');
  const saved={matchups:[original]};
  assert.throws(()=>ctx.check(saved,{matchups:[game('replacement','A','C')]}),/protection blocked/);
  assert.throws(()=>ctx.check(saved,{matchups:[{...original,playerBId:'C'}]}),/protection blocked/);
  assert.throws(()=>ctx.check(saved,{matchups:[{...original,scoreA:99}]}),/protection blocked/);
  assert.throws(()=>ctx.check(saved,{matchups:[original,game('replacement','A','C')]}),/replacement game/);
});

const repairOptions = { savePath: 'june-2026-lifetime-history-repair' };
const confirmedSynthetic = {
  id: 'season_1_june_2026_season_1_june_2026_sweet_16_3_admin_catchup_2026_06_09',
  dateKey: '2026-06-09', source: 'admin_catch_up',
  playerAId: 'f66a165a-72e5-49c2-b9a0-26e4bab86413',
  playerBId: 'fb53fef8-ec83-471c-aef1-4c6c64b4b5ce',
  scoreA: 55, scoreB: 45
};
test('only the dedicated confirmed historical repair may remove an exact synthetic lifetime row', () => {
  const saved = { matchups: [confirmedSynthetic] };
  assert.doesNotThrow(() => ctx.check(saved, { matchups: [] }, repairOptions));
  assert.throws(() => ctx.check(saved, { matchups: [] }), /protection blocked/);
  assert.throws(() => ctx.check(saved, { matchups: [{ ...confirmedSynthetic, scoreA: 99 }] }, repairOptions), /protection blocked/);
  assert.throws(() => ctx.check(saved, { matchups: [game('replacement', confirmedSynthetic.playerAId, 'C', 55, 45, '2026-06-09')] }, repairOptions), /replacement game/);
  const unrelated = game('real-game', 'C', 'D');
  assert.throws(() => ctx.check({ matchups: [confirmedSynthetic, unrelated] }, { matchups: [] }, repairOptions), /protection blocked/);
});
test('historical repair fails closed on conflicting synthetic row signatures', () => {
  for (const row of [
    { ...confirmedSynthetic, source: 'normal_game' },
    { ...confirmedSynthetic, dateKey: '2026-06-10' },
    { ...confirmedSynthetic, playerBId: 'different' },
    { ...confirmedSynthetic, scoreB: 46 },
    { ...confirmedSynthetic, playerAScore: 99 }
  ]) {
    assert.throws(() => ctx.check({ matchups: [row] }, { matchups: [] }, repairOptions), /Confirmed June history repair blocked/);
  }
  assert.throws(() => ctx.check({ matchups: [confirmedSynthetic], historicalRepairMarkers: { june2026LifetimeMatchupsV1: true } }, { matchups: [] }, repairOptions), /Confirmed June history repair blocked/);
});
test('historical repair cannot remove a Gold-settled synthetic row, even before the launch date', () => {
  const economy = { launchDateKey: '2026-11-05' };
  const ledgerEntry = { type: 'matchup_margin', matchupId: confirmedSynthetic.id, playerId: confirmedSynthetic.playerAId, amount: 1 };
  for (const saved of [
    { matchups: [{ ...confirmedSynthetic, goldOutcome: { settled: true } }], goldEconomy: economy },
    { matchups: [confirmedSynthetic], goldEconomy: { ...economy, settledMatchupKeys: ['id:' + confirmedSynthetic.id] } },
    { matchups: [confirmedSynthetic], goldEconomy: { ...economy, settledMatchupKeys: [confirmedSynthetic.id] } },
    { matchups: [confirmedSynthetic], goldEconomy: economy, goldLedger: [ledgerEntry] }
  ]) {
    assert.throws(() => ctx.check(saved, { matchups: [], goldEconomy: economy }, repairOptions), /Confirmed June history repair blocked/);
  }
  assert.throws(() => ctx.check({ matchups: [confirmedSynthetic] }, { matchups: [], goldLedger: [ledgerEntry] }, repairOptions), /Confirmed June history repair blocked/);
});

test('legitimate additional games, future dates, score edits and explicit restores still work',()=>{
  const original=game('original','A','B'),saved={matchups:[original]};
  ctx.check(saved,{matchups:[original,game('missing','C','D'),game('tomorrow','A','B',55,40,'2026-11-28')]});
  ctx.check(saved,{matchups:[{...original,scoreA:60}]},{savePath:'matchups-edit-result'});
  ctx.check(saved,{matchups:[]},{allowDestructiveOverwrite:true});
});
test('historical duplicates already present do not block unrelated saves',()=>{
  const saved={matchups:[game('original','A','B'),game('already-existing','A','C')]};
  ctx.check(saved,JSON.parse(JSON.stringify(saved)));
});
test('Gold slot guard blocks a replacement even when the original game is absent',()=>{
  const gc={Set,Map,console};
  vm.createContext(gc);
  vm.runInContext(['rowDateKey','matchupContext','matchupIdentity','goldDailySettlementSlots','goldDailySlotConflict']
    .map(name=>extract(goldSource,name)).join('\n')+
    '\nthis.index=goldDailySettlementSlots;this.conflict=goldDailySlotConflict;',gc);
  const old={goldLedger:[{type:'matchup_margin',dateKey:day,matchupId:'lost',playerId:'A',opponentId:'B'}],matchups:[]};
  const index=gc.index(old);
  assert.equal(gc.conflict(index,game('new','A','C')),true);
  assert.equal(gc.conflict(index,game('new','C','B')),true);
  assert.equal(gc.conflict(index,game('lost','A','B')),false);
  assert.equal(gc.conflict(index,game('new','C','D')),false);
  assert.equal(gc.conflict(index,game('new','A','B',50,40,'2026-11-28')),false);
});
test('recorded ties reserve a daily settlement slot without Gold transactions',()=>{
  const gc={Set,Map,console};
  vm.createContext(gc);
  vm.runInContext(['rowDateKey','matchupContext','matchupIdentity','goldDailySettlementSlots','goldDailySlotConflict']
    .map(name=>extract(goldSource,name)).join('\n')+
    '\nthis.index=goldDailySettlementSlots;this.conflict=goldDailySlotConflict;',gc);
  const index=gc.index({matchups:[game('tie','A','B',50,50)],goldLedger:[]});
  assert.equal(gc.conflict(index,game('replacement','B','C')),true);
});
test('Home refreshes saved games before morning readiness; core and settlement guards are wired',()=>{
  assert.ok(home.indexOf('const refreshed = refreshRecordedGamesBeforeDailySimulation(todayKey);')>=0);
  assert.match(coreSource,/assertRecordedNpcHistoryPreserved\(latest, next, options\)/);
  assert.match(coreSource,/frozenExhibitions\.concat\(generatedExhibitions\)/);
  assert.match(goldSource,/goldDailySlotConflict\(dailySlots, matchup\)/);
});

test('persisted orphan ledger entries protect both players even with no saved matchup rows',()=>{
  const saved={matchups:[],goldLedger:[
    {type:'matchup_margin',matchupId:'lost',playerId:'A',opponentId:'B',dateKey:day}
  ]};
  assert.throws(()=>ctx.check(saved,{matchups:[game('replacement','A','C')]}),/replacement game/);
  assert.throws(()=>ctx.check(saved,{matchups:[game('replacement','C','B')]}),/replacement game/);
  ctx.check(saved,{matchups:[game('legitimate','C','D')]});
});

test('archive duplicates do not override the current authoritative matchup row',()=>{
  const original=game('original','A','B'),saved={matchups:[original]};
  ctx.check(saved,{matchups:[original],seasonHistory:[
    {tournamentMatchupResults:[{...original,scoreA:1}]}
  ]});
});

test('Home readiness checks every known scheduled pair without rerolling completed games',()=>{
  const original=game('original','A','B');
  const missing={id:'missing',playerAId:'C',playerBId:'D'};
  const h={state:{matchups:[original],schedule:[{date:day,matchups:[original,missing]}]},
    getMatchupDateKeyLocal:row=>row.dateKey,hasRecordedMatchupScore:row=>Number.isFinite(row.scoreA)&&Number.isFinite(row.scoreB)};
  vm.createContext(h);
  vm.runInContext(extract(home,'homeDailyMatchupsReady')+'\nthis.ready=homeDailyMatchupsReady;',h);
  assert.equal(h.ready(day),false);
  h.state.matchups.push(game('missing','C','D'));
  assert.equal(h.ready(day),true);
  h.state.schedule=[];
  assert.equal(h.ready(day),true,'unknown remaining schedule must not trigger a replacement slate');
  assert.match(home,/const recorded = recordedNpcScores\.get\(id\)/);
});

test('actual Gold settlement refuses replacement games and preserves the ledger',()=>{
  const state={players:[{id:'A',greed:50},{id:'B',greed:50},{id:'C',greed:50},{id:'D',greed:50}],
    matchups:[],gameHistory:[],seasonHistory:[],
    goldEconomy:{version:1,launchDateKey:'2026-11-05',settledMatchupKeys:[],
      ignoredSameDayMatchupKeys:[],settledChampionKeys:[],ignoredChampionKeys:[]},
    goldLedger:[]};
  const runtime={TaskPointsCore:{STORAGE_KEY:'taskpoints_v1'},document:{readyState:'loading',addEventListener(){}},
    localStorage:{getItem(){return null}},console:{warn(){},error(){},log(){}},
    setTimeout(){},clearTimeout(){},Date,Math,JSON,Set,Map,Object,Array,String,Number,encodeURIComponent};
  runtime.window=runtime;
  vm.createContext(runtime);
  vm.runInContext(goldSource,runtime);
  const api=runtime.TaskPointsGreedGoldEconomy;
  const original={...game('original','A','B'),goldOutcome:undefined};
  state.matchups.push(original);
  assert.equal(api.settleOneMatchup(state,original),true);
  const saved=JSON.stringify(state.goldLedger);
  const replacement={...game('replacement','A','C'),goldOutcome:undefined};
  state.matchups=[replacement]; // reproduce an orphaned original
  assert.equal(api.settleOneMatchup(state,replacement),false);
  assert.equal(JSON.stringify(state.goldLedger),saved);
  const legal={...game('legal','C','D'),goldOutcome:undefined};
  state.matchups.push(legal);
  assert.equal(api.settleOneMatchup(state,legal),true);
  assert.equal(api.settleOneMatchup(state,legal),false);
});


test('unsettled legacy tournament placeholders remain repairable but settled ones cannot vanish',()=>{
  const stale={...game(day+'_season_1_sweet_16_7_g5','A','B'),goldOutcome:undefined};
  ctx.check({matchups:[stale]},{matchups:[]});
  const settled={...stale,goldOutcome:{settled:true}};
  assert.throws(()=>ctx.check({matchups:[settled]},{matchups:[]}),/protection blocked/);
});
