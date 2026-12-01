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
