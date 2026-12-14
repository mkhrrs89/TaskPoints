const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const page = fs.readFileSync(path.join(__dirname, '..', 'rankings.html'), 'utf8');
const addon = fs.readFileSync(path.join(__dirname, '..', 'rankings_tournament_trophies.js'), 'utf8');

function functionSource(name) {
  const start = page.indexOf('function ' + name + '(');
  assert.ok(start >= 0, 'missing ' + name);
  const opening = page.indexOf('{', start);
  let depth = 0;
  for (let i = opening; i < page.length; i++) {
    if (page[i] === '{') depth++;
    if (page[i] === '}') {
      depth--;
      if (depth === 0) return page.slice(start, i + 1);
    }
  }
  throw new Error('unclosed function ' + name);
}
function setup(baseRows, gold) {
  const calls = { gold: 0 };
  const context = vm.createContext({
    Math, Number, Map,
    TaskPointsCore: { computeCanonicalRankings: () => baseRows.map(row => ({ ...row })) },
    computeRankingExtrasForPlayer(_player, row) {
      calls.gold++;
      return { gold: gold.get(row.playerId) || 0, mov: 4, baseDelta: 2 };
    }
  });
  context.window = context;
  vm.runInContext(functionSource('computePowerRankedRows'), context);
  return { context, calls };
}
function ids(rows) { return Array.from(rows, row => row.playerId); }

test('the 75/25 Power Ranking score normalizes displayed Gold to its leader', () => {
  const canonical = [
    { playerId: 'WINNER', winPct: 0.9 },
    { playerId: 'BALANCED', winPct: 0.8 },
    { playerId: 'GOLD', winPct: 0.7 }
  ];
  const { context, calls } = setup(canonical, new Map([['WINNER', 0], ['BALANCED', 50], ['GOLD', 100]]));
  const ranked = context.computePowerRankedRows({});
  assert.deepEqual(ids(ranked), ['GOLD', 'BALANCED', 'WINNER']);
  assert.ok(Math.abs(ranked[0].powerScore - 0.775) < 1e-12);
  assert.ok(Math.abs(ranked[1].powerScore - 0.725) < 1e-12);
  assert.ok(Math.abs(ranked[2].powerScore - 0.675) < 1e-12);
  assert.deepEqual(Array.from(ranked, r => r.rank), [1, 2, 3]);
  assert.equal(calls.gold, 3, 'visible total Gold computed once per player');
  assert.equal(ranked[0].rankingsExtras.gold, 100, 'the card and formula share total Gold');
});

test('scaling all Gold totals does not change rank; inactive entries cannot change leader', () => {
  const canonical = [{playerId:'A',winPct:0.9},{playerId:'B',winPct:0.8}];
  for (const scale of [1,10,1000]) {
    const { context } = setup(canonical, new Map([['A',scale],['B',10*scale],['INACTIVE',100000*scale]]));
    const ranked = context.computePowerRankedRows({});
    assert.deepEqual(ids(ranked), ['B','A']);
    assert.ok(Math.abs(ranked[0].powerScore - 0.85) < 1e-12);
  }
});

test('zero Gold preserves the previous canonical Win% and PPD tie-break order', () => {
  const canonical = [
    {playerId:'TIE_PPD_BETTER',winPct:0.8},
    {playerId:'TIE_PPD_LOWER',winPct:0.8},
    {playerId:'NO_GAMES',winPct:0}
  ];
  const { context } = setup(canonical, new Map());
  assert.deepEqual(ids(context.computePowerRankedRows({})), ids(canonical));
});

test('rank movement is recomputed using the composite rather than old Win% ranking', () => {
  const render = functionSource('renderRankings');
  const prior = functionSource('computePriorRankMap');
  assert.match(render, /computePowerRankedRows\(scopedState, playerById\)/);
  assert.match(render, /rankingStatsHtml\(player, row, scopedState, row\.rankingsExtras\)/);
  assert.match(render, /computePriorRankMap\(scopedState, new Date\(\), playerById\)/);
  assert.match(prior, /computePowerRankedRows\(yesterdayState, playerById\)/);
  assert.match(prior, /yesterdayState\[completeKey\] = state\[completeKey\]\.filter/);
  assert.match(page, /75% Win% · 25% Total Gold/);
  assert.ok(page.includes('data-player-id="${escapeHtml(player.playerId || player.id || \'\')}"'));
});

test('existing trophy and Retro Winner badge lookup prefers stable player ID', () => {
  assert.match(addon, /row\?\.getAttribute\?\.\('data-player-id'\)/);
  assert.match(addon, /playerIdForName\(cleanName, state\)/);
  assert.match(addon, /ids\[index\]/);
});


test('wallet ranking matchup index preserves extras and visits only each player’s own games', () => {
  const canonical = ['A','B','C','YOU','NONE'].map(playerId => ({playerId, winPct: .5, ppd: 12}));
  const wallet = new Map([['A',3],['B',7],['YOU',2]]);
  const { context } = setup(canonical, wallet);
  context.TaskPointsCore.buildGoldBalanceIndex = () => wallet;
  context.getRankingsMetricState = s => s;
  context.safeNumber = value => Number.isFinite(Number(value)) ? Number(value) : null;
  context.matchupDateKey = m => m.dateKey;
  context.RANKINGS_GOLD_START_DATE = '2026-07-01';
  let visits = 0;
  context.isRankingMatchupCounted = m => { visits++; return m.dateKey < '2026-12-14'; };
  vm.runInContext(functionSource('computeRankingExtrasForPlayer'), context);
  const state = {matchups:[
    {playerAId:'A',playerBId:'B',scoreA:10,scoreB:1,dateKey:'2026-12-01'},
    {playerAId:'A',playerBId:'A',scoreA:3,scoreB:2,dateKey:'2026-12-02'},
    {playerAId:'YOU',playerBId:'C',scoreA:3,scoreB:7,dateKey:'2026-12-03'},
    {playerAId:'C',playerBId:'B',scoreA:'bad',scoreB:4,dateKey:'2026-12-03'},
    {playerAId:'A',playerBId:'C',scoreA:100,scoreB:0,dateKey:'2026-12-14'},
    null
  ]};
  const players = new Map(canonical.map(row => [row.playerId,{id:row.playerId,baseline:10}]));
  const expected = new Map(canonical.map(row => [row.playerId,
    context.computeRankingExtrasForPlayer(players.get(row.playerId),row,state,wallet)]));
  const before = visits;
  visits = 0;
  const ranked = context.computePowerRankedRows(state,players);
  for(const row of ranked) assert.deepEqual(row.rankingsExtras,expected.get(row.playerId));
  assert.equal(before,25);
  assert.equal(visits,9);
  state.matchups.push({playerAId:'A',playerBId:'B',scoreA:40,scoreB:0,dateKey:'2026-12-04'});
  const fresh = context.computePowerRankedRows(state,players).find(row=>row.playerId==='A');
  assert.equal(fresh.rankingsExtras.mov, (9+1+40)/3);
});
