const test = require('node:test');
const assert = require('node:assert/strict');
global.window = global;
const storage = new Map();
global.localStorage = {getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k),key:i=>[...storage.keys()][i]??null,get length(){return storage.size;}};
require('../scoring_core.js');
require('../season_bracket_builder_core.js');
require('../season_bracket_builder_fixes.js');
require('../season3_tournament_rollover.js');
const rollover = require('../season4_tournament_rollover.js');
const core = global.TaskPointsCore, builder = global.TaskPointsBracketBuilder;
const make = (count=80) => core.normalizeState({players:Array.from({length:count-1},(_,i)=>({id:'P'+i,name:'Player '+i,active:true})),matchups:[],gameHistory:[],completions:[],seasonHistory:[]});
const opts={effectiveDateKey:'2026-12-01',nowISO:'2026-12-01T14:00:00Z',materialize:false};
const run = state => rollover.ensureSeasonFourTournamentRollover(state,opts);
test('December uses identical October bracket topology and day windows with independent season IDs',()=>{
 const dec=run(make()); assert.equal(dec.ok,true); assert.equal(dec.changed,true);
 assert.equal(dec.season.id,'season_4_december_2026'); assert.equal(dec.season.seeds.length,60);
 const oct=global.TaskPointsSeasonThreeTournamentRollover.ensureSeasonThreeTournamentRollover(make(),{...opts,effectiveDateKey:'2026-10-01'});
 assert.equal(oct.ok,true);
 const topology=s=>Object.values(s.series).map(r=>[r.roundId,r.bestOf,r.playerASeed,r.playerBSeed,r.seriesIndex,r.nextSlot,r.nextSeriesId?.replace(s.id,'')]);
 assert.deepEqual(topology(dec.season),topology(oct.season));
 assert.deepEqual(dec.season.dateWindows.map(r=>[r.id,r.bestOf,r.startDate,r.endDate]),oct.season.dateWindows.map(r=>[r.id,r.bestOf,r.startDate.replace('2026-10','2026-12'),r.endDate.replace('2026-10','2026-12')]));
 assert.equal(dec.season.meta.seasonMatchupControlEnabled,true);
 assert.equal(dec.season.seedRankingScope,'season4');
 assert.equal(run(dec.state).changed,false);
});
test('November qualification excludes October and December records',()=>{
 const state=make(); state.matchups=[
 {id:'oct',dateKey:'2026-10-31',playerAId:'P0',playerBId:'P1',scoreA:999,scoreB:1},
 {id:'nov',dateKey:'2026-11-15',playerAId:'P1',playerBId:'P0',scoreA:60,scoreB:20},
 {id:'dec',dateKey:'2026-12-01',playerAId:'P0',playerBId:'P1',scoreA:999,scoreB:1}];
 const r=run(state); assert.equal(r.ok,true); assert.equal(r.season.seeds[0].playerId,'P1');
});
test('Archive prior champion, reject incomplete or unrelated seasons and insufficient field, preserve prior data',()=>{
 const s=make(); s.currentSeason=core.createEmptySeasonDraft({id:'season_3_october_2026',name:'Season 3',monthKey:'2026-10',startDate:'2026-10-01',endDate:'2026-10-31',status:'champion_crowned',championSummary:{championId:'P0',championName:'Player 0',runnerUpId:'P1'}});

 // Champion status without a completed Finals is not sufficient archive evidence.
 assert.equal(run(s).reason,'prior_finals_not_verified');
 const finalsId=s.currentSeason.id+'_finals_1';
 s.currentSeason.series={[finalsId]:{id:finalsId,seasonId:s.currentSeason.id,roundId:'finals',roundName:'Finals',bestOf:7,winsNeeded:4,
   playerAId:'P0',playerAName:'Player 0',playerASeed:1,playerBId:'P1',playerBName:'Player 1',playerBSeed:2,
   status:'complete',winnerId:'P0',loserId:'P1',winsA:4,winsB:0,
   gameResults:Array.from({length:4},(_,i)=>({dateKey:'2026-10-'+(25+i),gameNumber:i+1,matchupId:'final-'+i,winnerId:'P0',loserId:'P1',playerAScore:60,playerBScore:50}))}};
 const r=run(s); assert.equal(r.ok,true); const archived=r.state.seasonHistory.find(x=>x.id===s.currentSeason.id);
 assert.equal(archived.championSummary.championId,'P0');
 assert.equal(archived.series[finalsId].gameResults.length,4);
 assert.equal(archived.series[finalsId].winsA,4);
 assert.equal(run({...s,currentSeason:{...s.currentSeason,status:'active'}}).changed,false);
 assert.equal(run(make(59)).ok,false);
 assert.equal(rollover.ensureSeasonFourTournamentRollover(s,{...opts,effectiveDateKey:'2026-11-30'}).changed,false);
 assert.equal(rollover.ensureSeasonFourTournamentRollover(s,{...opts,effectiveDateKey:'2027-01-01'}).changed,false);
});
test('December first-day materialization is safe with existing scored regular games',()=>{
 const s=make(); const first=run(s);
 const p=Object.values(first.season.series).find(x=>x.roundId==='play_in');
 const row={id:'existing',dateKey:'2026-12-01',date:'2026-12-01',playerAId:p.playerAId,playerBId:p.playerBId,scoreA:40,scoreB:30};
 const existing=core.normalizeState({...s,matchups:[row]});
 const r=rollover.ensureSeasonFourTournamentRollover(existing,{...opts,materialize:true});
 assert.equal(r.ok,true);
 const saved=r.state.matchups.find(x=>x.id==='existing'); assert.ok(saved); assert.equal(saved.scoreA,40); assert.equal(saved.scoreB,30);
 for(const id of [row.playerAId,row.playerBId]) assert.equal(r.state.matchups.filter(x=>x.dateKey===row.dateKey && [x.playerAId,x.playerBId].includes(id)).length,1);
});


test('Calendar tournament keeps the 60-player topology and fits each future month',()=>{
  for(const [day,number,end] of [['2027-02-01',5,'2027-02-28'],['2027-04-01',6,'2027-04-30'],['2027-08-01',8,'2027-08-31'],['2028-02-01',11,'2028-02-29']]){
    const window=core.getSeasonCalendarForDate(day);
    assert.equal(window.number,number);
    assert.equal(window.end,end);
    const state=make();
    const originalLedger=[{id:'historic',playerId:'YOU',amount:98.1}];
    state.goldLedger=originalLedger;
    const result=rollover.ensureCalendarTournamentRollover(state,{...opts,effectiveDateKey:day});
    assert.equal(result.ok,true,result.reason);
    assert.equal(result.changed,true);
    assert.equal(result.season.name,'Season '+number);
    assert.equal(result.season.seeds.length,60);
    assert.equal(result.season.seedRankingScope,'season'+number);
    assert.equal(Object.keys(result.season.series).length,59);
    const rounds=result.season.dateWindows;
    assert.deepEqual(rounds.map(r=>r.id),['play_in','opening_round','round_of_32','round_of_16','quarterfinals','semifinals','finals']);
    assert.equal(rounds[0].startDate,day);
    assert.equal(rounds.at(-1).endDate,end);
    assert.equal(rounds.at(-1).bestOf,7);
    for(let i=0;i<rounds.length;i++){
      assert.ok(builder.daysInclusive(rounds[i].startDate,rounds[i].endDate)>=rounds[i].bestOf);
      if(i) assert.ok(rounds[i-1].endDate<rounds[i].startDate);
    }
    assert.deepEqual(result.state.goldLedger,state.goldLedger);
    assert.deepEqual(result.state.matchups,state.matchups);
    assert.deepEqual(result.state.gameHistory,state.gameHistory);
    assert.equal(rollover.ensureCalendarTournamentRollover(result.state,{...opts,effectiveDateKey:day}).changed,false);
  }
});
test('Regular season does not mutate state; incomplete prior tournament and missed first day cannot overwrite history',()=>{
  const state=make();
  assert.equal(rollover.ensureCalendarTournamentRollover(state,{effectiveDateKey:'2027-01-01'}).state,state);
  const missed=rollover.ensureCalendarTournamentRollover(state,{effectiveDateKey:'2027-02-02'});
  assert.equal(missed.reason,'tournament_start_missed');
  const prior=run(state).state;
  const blocked=rollover.ensureCalendarTournamentRollover(prior,{effectiveDateKey:'2027-02-01'});
  assert.equal(blocked.changed,false);
  assert.equal(blocked.state,prior);
  assert.equal(blocked.reason,'prior_finals_not_verified');
});
test('Season calendar handles years and leap February; qualification excludes tournament month',()=>{
  assert.equal(core.getSeasonCalendarForDate('2027-01-01').number,5);
  assert.equal(core.getSeasonCalendarForDate('2027-03-01').number,6);
  assert.equal(core.getSeasonCalendarForDate('2028-02-29').number,11);
  assert.equal(core.seasonScopeAllowsDate('season5','2027-01-31',true),true);
  assert.equal(core.seasonScopeAllowsDate('season5','2027-02-01',true),false);
  assert.equal(core.seasonScopeAllowsDate('season4','2027-01-01'),false);
  assert.equal(core.getStreakySeasonStart('2027-02-28'),'2027-01-01');
  assert.equal(core.getStreakySeasonStart('2027-03-01'),'2027-03-01');
});

test('Calendar transition archives a verified prior champion and ranks ONLY January qualification results',()=>{
  const state=make();
  const previous=run(state).season;
  const finals=Object.values(previous.series).find(r=>r.roundId==='finals');
  Object.assign(finals,{playerAId:'P0',playerAName:'Player 0',playerBId:'P1',playerBName:'Player 1',
    status:'complete',winnerId:'P0',loserId:'P1',winsA:4,winsB:0,
    gameResults:Array.from({length:4},(_,i)=>({dateKey:'2026-12-'+(25+i),gameNumber:i+1,matchupId:'dec-final-'+i,winnerId:'P0',loserId:'P1',playerAScore:60,playerBScore:50}))});
  previous.status='champion_crowned';
  state.currentSeason=previous;
  state.matchups=[
    {id:'dec',dateKey:'2026-12-31',playerAId:'P0',playerBId:'P1',scoreA:90,scoreB:20},
    {id:'jan',dateKey:'2027-01-15',playerAId:'P1',playerBId:'P0',scoreA:60,scoreB:20},
    {id:'feb',dateKey:'2027-02-01',playerAId:'P0',playerBId:'P1',scoreA:999,scoreB:1}];
  const RealDate=global.Date;
  let result;
  try {
    global.Date=class extends RealDate {constructor(...args){super(...(args.length?args:['2027-02-01T12:00:00']));}};
    result=rollover.ensureCalendarTournamentRollover(state,{effectiveDateKey:'2027-02-01',nowISO:'2027-02-01T14:00:00Z'});
  } finally {global.Date=RealDate;}
  assert.equal(result.ok,true,result.reason);
  assert.equal(result.season.seeds[0].playerId,'P1');
  const archive=result.state.seasonHistory.find(entry=>entry.id===previous.id);
  assert.equal(archive.championSummary.championId,'P0');
  assert.equal(archive.series[finals.id].gameResults.length,4);
  assert.deepEqual(result.state.matchups.map(m=>m.id),['dec','jan','feb']);
});
