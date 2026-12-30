const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const home = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function source(name,next) {
  const start=home.indexOf('function '+name+'(');
  const end=home.indexOf('function '+next+'(',start+1);
  assert.ok(start>=0 && end>start);
  return home.slice(start,end);
}
const rows = new Function(source('getLiveDiffDisplayRows','drawLiveDiffGraph')+';return getLiveDiffDisplayRows;')();
test('Current scoreboard lead replaces stale graph slot without modifying saved history',()=>{
  const saved=[{slot:'20:20',diff:-3},{slot:'23:40',diff:-2}];
  const scores={dayKey:'2026-12-04',youScore:67.8,opponentScore:60.7};
  const display=rows(saved,'2026-12-04','23:40',scores);
  assert.deepEqual(display,[{slot:'20:20',diff:-3},{slot:'23:40',diff:7.1}]);
  assert.equal(saved[1].diff,-2);
  assert.equal(rows(saved,'2026-12-03','23:40',scores),saved);
  assert.equal(rows(saved,'2026-12-04',null,scores),saved);
  assert.deepEqual(rows([],'2026-12-04','23:40',scores),[{slot:'23:40',diff:7.1}]);
});
test('Capture chooses the scoreboard matchup and derives the current user score',()=>{
  const state={matchups:[{playerAId:'YOU',playerBId:'exhibition',scoreA:44,scoreB:80},{playerAId:'marcia',playerBId:'YOU',scoreA:60.7,scoreB:50}]};
  const core={chooseUserMatchupForDate:(s,key,id)=>s.matchups[1]};
  const getScores=new Function('state','window','TaskPointsCore','getGameDayKey','deriveTodayWithInertia','getDerived','visibleOpponentScoreForMatchup',source('getTodayVisibleMatchupScores','cleanupLiveDiffHistory')+';return getTodayVisibleMatchupScores;')(state,{TaskPointsCore:core},core,()=> '2026-12-04',()=>({todayPoints:67.8}),()=>({agg:{dailyTotals:{}}}),(key,id,total)=>total);
  assert.equal(getScores().youScore,67.8);
  assert.equal(getScores().opponentScore,60.7);
  assert.equal(getScores().opponentId,'marcia');
});
test('Scoreboard refresh sends actual scores to the graph and keeps the background write guard',()=>{
  const scoreboard=source('renderTodaysMatchup','getMatchupDateKeyForStats');
  assert.match(scoreboard,/drawLiveDiffGraph\(\{ dayKey: todayKeyStr, youScore: safeYourScore,\s*opponentScore: visibleOppScore, opponentId: oppId \}\)/);
  assert.match(source('captureLiveDiffPoint','scheduleInitialHomeLiveDiffCapture'),/storedRevision !== loadedStateRevision/);
  assert.doesNotMatch(source('getLiveDiffDisplayRows','drawLiveDiffGraph'),/\bsave\s*\(|localStorage/);
});

test('Live Diff clears the previous day at midnight, retains saved history and waits until 5am',()=>{
  const state={liveDiffSnapshots:{'2026-12-05':{'15:00':{slot:'15:00',diff:-12}}}, liveDiffHistory:{}};
  const original=JSON.stringify(state);
  let hour=0, minute=30, clears=0, strokes=0, dots=0, reads=0;
  const ctx={setTransform(){},clearRect(){clears++},setLineDash(){},beginPath(){},moveTo(){},lineTo(){},closePath(){},fill(){},stroke(){strokes++},arc(){dots++}};
  const canvas={clientWidth:320,clientHeight:80,style:{},getContext:()=>ctx};
  const hint={textContent:'',hidden:true,classList:{remove(){hint.hidden=false},add(){hint.hidden=true}}};
  class FixedDate extends Date { constructor(...args){super(...(args.length?args:[2026,11,6,hour,minute]));} }
  const key=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const slotFn=new Function('Date',source('getLiveDiffSlotForNow','liveDiffSlotToIndex')+';return getLiveDiffSlotForNow;')(FixedDate);
  const indexFn=new Function(source('liveDiffSlotToIndex','getTodayVisibleMatchupScores')+';return liveDiffSlotToIndex;')();
  const scores={dayKey:'2026-12-06',youScore:10,opponentScore:2,opponentId:'opponent'};
  const draw=new Function('state','$','window','Date','getGameDayKey','getLiveDiffSlotForNow','liveDiffSlotToIndex','getTodayVisibleMatchupScores','normalizeHexColor','getTodayOpponentPrimaryColor','hexToRgba',source('getLiveDiffDisplayRows','updateHomeGraphDots')+';return drawLiveDiffGraph;')(state,id=>id==='liveDiffGraphCanvas'?canvas:hint,{},FixedDate,d=>key(d),slotFn,indexFn,()=>{reads++;return scores},()=>null,()=> '#f97316',()=> '#000');
  draw();
  assert.equal(hint.textContent,'Live Diff starts at 5 AM');assert.equal(strokes,0);assert.equal(reads,0);assert.equal(hint.hidden,false);
  hour=4;minute=59;draw();assert.equal(strokes,0);
  hour=5;minute=0;draw(null);assert.equal(hint.textContent,'No matchup yet today');assert.equal(strokes,0);
  draw({...scores,dayKey:'2026-12-05'});assert.equal(strokes,0);
  draw();assert.equal(hint.hidden,true);assert.equal(dots,1);assert.equal(strokes,1);
  assert.equal(clears,5);assert.equal(JSON.stringify(state),original);
});
test('Capture across midnight uses the same game date and does not write when outside plotting hours',()=>{
  const state={liveDiffSnapshots:{},liveDiffHistory:{},completions:[]};
  let hour=0,minute=30,saves=0,draws=0;
  class FixedDate extends Date { constructor(...args){super(...(args.length?args:[2026,11,6,hour,minute]));} }
  const slotFn=new Function('Date',source('getLiveDiffSlotForNow','liveDiffSlotToIndex')+';return getLiveDiffSlotForNow;')(FixedDate);
  const context={state,Date:FixedDate,getGameDayKey:()=> '2026-12-06',getLiveDiffSlotForNow:slotFn,drawLiveDiffGraph:()=>draws++,readHomeStateRevision:()=> 'rev',loadedStateRevision:'rev',getTodayVisibleMatchupScores:()=>({dayKey:'2026-12-06',youScore:9.5,opponentScore:0}),liveDiffSlotToIndex:()=>0,cleanupLiveDiffHistory:s=>s,window:{},save:()=>saves++};
  const capture=new Function('ctx','with(ctx){'+source('captureLiveDiffPoint','scheduleInitialHomeLiveDiffCapture')+';return captureLiveDiffPoint;}')(context);
  capture();assert.equal(saves,0);assert.equal(draws,1);
  hour=5;minute=10;capture();assert.equal(saves,1);assert.equal(context.state.liveDiffSnapshots['2026-12-06']['05:10'].diff,9.5);
  assert.equal(context.state.liveDiffSnapshots['2026-12-05'],undefined);
});
test('Graph rollover leaves the separate 5am habit freeze day in place',()=>{
  assert.match(source('getCurrentTaskPointsDayKey','dateKey'),/getHours\(\) < 5/);
  assert.match(source('cleanupLiveDiffHistory','backfillLiveDiffSlots'),/const currentDayKey = getGameDayKey\(\)/);
  assert.match(source('renderTodaysMatchup','getMatchupDateKeyForStats'),/drawLiveDiffGraph\(null\)/);
});


test('top-center rivalry label is compact, red, and does not add to the scoreboard grid size', () => {
  assert.match(home, /<div class="matchup-scoreboard">\s*<div id="homeRivalryMatchLabel" class="home-rivalry-match-label" hidden>RIVALRY MATCH<\/div>/);
  const css = home.match(/\.home-scoreboard-card \.home-rivalry-match-label \{([^}]+)\}/)[1];
  assert.match(css,/position: absolute/);
  assert.match(css,/left: 50%/);
  assert.match(css,/top: 0\.12rem/);
  assert.match(css,/color: #ff5050/);
  assert.match(css,/white-space: nowrap/);
  assert.match(css,/pointer-events: none/);
  const scoreboard=source('renderTodaysMatchup','getMatchupDateKeyForStats');
  assert.match(scoreboard,/rivalryLabel.hidden = !matchup \|\| !window.TaskPointsCore\?\.isPlayerRivalry/);
  assert.match(scoreboard,/setHomeMatchupTypeLabel\(getHomeMatchupTypeLabel/);
});

test('rivalry marker follows either player naming the other as rival and clears for other matches or days off', () => {
  global.window=global;
  require('../scoring_core.js');
  const core=global.TaskPointsCore;
  const label={hidden:true};
  const scoreboard=source('renderTodaysMatchup','getMatchupDateKeyForStats');
  const start=scoreboard.indexOf('  const rivalryLabel =');
  const end=scoreboard.indexOf('  if (!matchup) {',start);
  const paint=new Function('state','matchup','$','window',scoreboard.slice(start,end));
  const setLabel=(state,matchup)=>paint(state,matchup,id=>id==='homeRivalryMatchLabel'?label:null,{TaskPointsCore:core});
  const state={players:[{id:'YOU',rivalId:'rival'},{id:'rival'},{id:'other',rivalId:'YOU'},{id:'neutral'}]};
  const original=JSON.stringify(state);
  setLabel(state,{playerAId:'YOU',playerBId:'rival'});assert.equal(label.hidden,false);
  setLabel(state,{playerAId:'other',playerBId:'YOU'});assert.equal(label.hidden,false);
  setLabel(state,{playerAId:'YOU',playerBId:'neutral'});assert.equal(label.hidden,true);
  setLabel(state,{playerAId:'rival',playerBId:'YOU'});assert.equal(label.hidden,false);
  setLabel(state,null);assert.equal(label.hidden,true);
  assert.equal(JSON.stringify(state),original);
});
