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
