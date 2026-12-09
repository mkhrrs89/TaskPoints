const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
const start = html.indexOf('/* HOME_PERSONAL_GOLD_LEDGER_BEGIN */');
const end = html.indexOf('/* HOME_PERSONAL_GOLD_LEDGER_END */', start);
assert.ok(start > 0 && end > start, 'read-only Home Gold ledger module exists');
const source = html.slice(start, end);

function setup(candidateState) {
  const context = vm.createContext({
    state: candidateState,
    window: { innerWidth: 390, innerHeight: 800 },
    document: { getElementById: () => null, documentElement: {}, addEventListener() {} },
    getPlayerNameById: id => ({ X: 'Alex', OTHER: 'Other' }[id] || id),
    formatRecentMatchupDate: key => String(key).slice(0, 10),
    escapeHtml: text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;'),
    getGameDayKey: () => '2026-11-17',
    Map, String, Number, Math, Array, Date
  });
  vm.runInContext(source, context);
  return context;
}
function transactions() {
  const out = [];
  for (let i = 0; i < 17; i++) {
    out.push({
      id: 'tx-' + i, playerId: 'YOU', opponentId: 'X',
      dateKey: '2026-11-' + String(17 - i).padStart(2, '0'),
      createdAtISO: '2026-11-' + String(17 - i).padStart(2, '0') + 'T12:00:00.000Z',
      type: i % 2 ? 'matchup_theft' : 'matchup_margin',
      amount: i % 2 ? -1.2 : 2.3, balanceAfter: 25 - i
    });
  }
  out.push({id:'another-wallet',playerId:'OTHER',amount:1000,createdAtISO:'2026-12-12T23:59:59Z'});
  out.push({id:'missing-player',amount:10});
  return out.reverse();
}

test('filters personal transactions and sorts newest-first without changing Gold', () => {
  const input = transactions();
  const unchanged = JSON.stringify(input);
  const context = setup({ goldLedger: input });
  const rows = context.buildHomePersonalGoldLedgerRows(context.state);
  assert.equal(rows.length, 17);
  assert.equal(rows[0].id, 'tx-0');
  assert.equal(rows[16].id, 'tx-16');
  assert.ok(rows.every(row => row.playerId === 'YOU'));
  assert.equal(JSON.stringify(input), unchanged, 'read-only list');
});

test('same-day transactions use time and ID ordering of full Gold Ledger', () => {
  const context = setup({goldLedger:[
    {id:'b',playerId:'YOU',createdAtISO:'2026-11-17T12:00:00Z'},
    {id:'a',playerId:'YOU',createdAtISO:'2026-11-17T12:00:00Z'},
    {id:'old',playerId:'YOU',createdAtISO:'2026-11-16T20:00:00Z'},
    {id:'other',playerId:'X',createdAtISO:'2026-11-19T20:00:00Z'}
  ]});
  assert.deepEqual(Array.from(context.buildHomePersonalGoldLedgerRows(context.state),row => row.id),['b','a','old']);
});

test('initial five transactions plus See more, then 10, 15 and all 17', () => {
  const context = setup({goldLedger: transactions()});
  const rows = context.buildHomePersonalGoldLedgerRows(context.state);
  const render = count => context.buildHomePersonalGoldLedgerHtml(rows, count);
  for (const count of [5, 10, 15, 20]) {
    assert.equal((render(count).match(/role="listitem"/g)||[]).length, Math.min(count,17));
  }
  assert.match(render(5), /data-home-gold-see-more/);
  assert.match(render(10), /data-home-gold-see-more/);
  assert.match(render(15), /data-home-gold-see-more/);
  assert.doesNotMatch(render(20), /data-home-gold-see-more/);
  assert.match(source, /homePersonalGoldLedgerShown \+ HOME_GOLD_LEDGER_PAGE_SIZE/);
  assert.match(source, /homePersonalGoldLedgerShown = HOME_GOLD_LEDGER_PAGE_SIZE/);
});

test('transaction types and signed amounts are readable; notes are escaped', () => {
  const context = setup({goldLedger:[
    {type:'season_interest',playerId:'YOU',amount:1.8,dateKey:'2026-11-13'},
    {type:'champion_bonus',playerId:'YOU',amount:30,dateKey:'2026-11-14'},
    {type:'manual_adjustment',playerId:'YOU',amount:-4,meta:{mode:'subtract',note:'<script>alert(1)</script>'}},
    {type:'matchup_theft',playerId:'YOU',opponentId:'X',amount:-1.2},
    {type:'opening_balance',playerId:'YOU',amount:20}
  ]});
  const markup = context.buildHomePersonalGoldLedgerHtml(
    context.buildHomePersonalGoldLedgerRows(context.state), 5);
  assert.match(markup, /Season interest/);
  assert.match(markup, /Championship bonus/);
  assert.match(markup, /Gold removed/);
  assert.match(markup, /Stolen by Alex/);
  assert.match(markup, /Opening balance/);
  assert.match(markup, /is-debit/);
  assert.match(markup, /is-credit/);
  assert.doesNotMatch(markup, /<script>/);
  assert.match(markup, /&lt;script&gt;/);
  assert.match(context.buildHomePersonalGoldLedgerHtml([]), /No Gold transactions/);
});

test('tap, keyboard and see-more preserve Yesterday’s Results and Gold storage', () => {
  assert.match(html, /id="homeYourGoldLedgerTrigger"[\s\S]*role="button"[\s\S]*tabindex="0"[\s\S]*aria-controls="homeYourGoldLedgerDropdown"/);
  assert.match(source, /event\.key !== 'Enter' && event\.key !== ' '/);
  assert.match(source, /closeYesterdayRecentResultsDropdown\(\)/);
  assert.match(html, /function openYesterdayRecentResultsDropdown\(\) \{[\s\S]*closeHomePersonalGoldLedgerDropdown\(\)/);
  assert.match(source, /event\.target\.closest\('\[data-home-gold-see-more\]'\)/);
  assert.match(source, /event\.key !== 'Escape'/);
  assert.match(source, /window\.addEventListener\('scroll', scheduleHomePersonalGoldLedgerPosition/);
  assert.match(html, /bindHomePersonalGoldLedgerDropdown\(\)/);
  assert.doesNotMatch(source, /localStorage|saveStateSnapshot|mergeAndSaveState|reconcileGoldEconomy/);
});

test('same pop-down animation as Yesterday, anchored below scoreboard and above bottom bar', () => {
  assert.match(source, /'yesterday-recent-results-dropdown home-gold-ledger-dropdown'/);
  assert.match(css, /\.home-gold-ledger-row/);
  assert.match(css, /\.yesterday-recent-results-dropdown \{[\s\S]*?transform-origin: top center/);
  assert.match(css, /\.yesterday-recent-results-dropdown\.is-open/);
  assert.match(source, /window\.innerHeight - cardRect\.bottom - toolbarHeight/);
  assert.match(source, /dropdown\.style\.top = Math\.round\(cardRect\.bottom\)/);
});

test('popup reads authoritative Gold view even if Home boot state lacks transactions', () => {
  const ctx = setup({goldLedger:[],matchups:[]});
  ctx.window.TaskPointsGreedGoldEconomy = {getGoldLedgerViewState:()=>({
    goldEconomy:{version:1},goldLedger:[
      {id:'actual',playerId:'YOU',type:'season_interest',amount:2.5,dateKey:'2026-11-16'}
    ]
  })};
  const rows = ctx.buildHomePersonalGoldLedgerRows(ctx.getHomePersonalGoldLedgerSource());
  assert.deepEqual(Array.from(rows,r=>r.id), ['actual']);
  assert.equal(rows[0].amount,2.5);
  assert.doesNotMatch(ctx.buildHomePersonalGoldLedgerHtml(rows),/Historical winning margins/);
});

test('historical win margins are visible but not misrepresented as ledger entries', () => {
  const ctx=setup({goldEconomy:{version:1,launchDateKey:'2026-11-15'},goldLedger:[],matchups:[
    {id:'old-win',dateKey:'2026-11-14',playerAId:'YOU',playerBId:'X',scoreA:51,scoreB:28},
    {id:'loss',dateKey:'2026-11-13',playerAId:'YOU',playerBId:'X',scoreA:11,scoreB:28},
    {id:'invalid',dateKey:'2026-11-12',playerAId:'YOU',playerBId:'X',scoreA:null,scoreB:22},
    {id:'after-launch',dateKey:'2026-11-16',playerAId:'YOU',playerBId:'X',scoreA:61,scoreB:30},
    {id:'before-start',dateKey:'2026-06-30',playerAId:'YOU',playerBId:'X',scoreA:61,scoreB:30}
  ]});
  const before=JSON.stringify(ctx.state);
  const rows=ctx.buildHomePersonalGoldLedgerRows(ctx.state);
  assert.deepEqual(Array.from(rows,r=>r.id), ['historical:old-win']);
  assert.equal(rows[0].amount,2.3);
  assert.equal(rows[0].balanceAfter,undefined);
  const markup=ctx.buildHomePersonalGoldLedgerHtml(rows);
  assert.match(markup,/Historical win vs Alex/);
  assert.match(markup,/not separate transactions or extra Gold/);
  assert.doesNotMatch(markup,/Balance:/);
  assert.equal(JSON.stringify(ctx.state),before);
});

test('official Gold remains authoritative and historical wins appear as read-only context', () => {
  const ctx=setup({goldEconomy:{version:1,launchDateKey:'2026-11-15'},
    goldLedger:[{id:'official',playerId:'YOU',amount:5,type:'manual_adjustment'}],
    matchups:[{id:'older',dateKey:'2026-11-10',playerAId:'YOU',playerBId:'X',scoreA:65,scoreB:20}]});
  const rows=ctx.buildHomePersonalGoldLedgerRows(ctx.state);
  assert.deepEqual(Array.from(rows,r=>r.id), ['historical:older','official']);
  assert.equal(rows.find(row=>row.id==='official').amount,5);
  const view=ctx.buildHomePersonalGoldLedgerHtml(rows);
  assert.match(view,/Historical wins were already included in your opening balance/);
  assert.match(view,/Manual adjustment/i);
});

test('authoritative Greed accessor does not reconcile or write storage', () => {
  const src=fs.readFileSync(path.join(__dirname,'..','greed_gold_economy.js'),'utf8');
  const start=src.indexOf('function getGoldLedgerViewState()');
  const end=src.indexOf('function patchGoldDisplays()',start);
  assert.ok(start>0&&end>start);
  const getter=src.slice(start,end);
  assert.match(getter,/readStoredState\(\)/);
  assert.match(getter,/displayStateCache/);
  assert.doesNotMatch(getter,/reconcileGoldEconomy|saveStateSnapshot|mergeAndSaveState|loadCurrentState/);
  assert.match(src,/    getGoldLedgerViewState,/);
});

test('a saved Gold debit that disagrees with a recorded win is flagged without changing balance', () => {
  const match={id:'winning-game',dateKey:'2026-11-15',
    playerAId:'YOU',playerBId:'X',scoreA:67,scoreB:41};
  const debit={id:'debit',playerId:'YOU',opponentId:'X',
    matchupId:'winning-game',type:'matchup_theft',amount:-2.1,dateKey:'2026-11-15'};
  const state={goldLedger:[debit],matchups:[match]};
  const untouched=JSON.stringify(state);
  const context=setup(state);
  const rows=context.buildHomePersonalGoldLedgerRows(context.state);
  assert.equal(rows.length,1);
  assert.equal(rows[0].__homeGoldResultConflict,true);
  assert.equal(rows[0].amount,-2.1);
  const html=context.buildHomePersonalGoldLedgerHtml(rows);
  assert.match(html,/Review Gold debit: recorded win vs Alex/);
  assert.match(html,/saved debit conflicts with the recorded win/);
  assert.doesNotMatch(html,/Stolen by Alex/);
  assert.equal(JSON.stringify(state),untouched);
});

test('a genuine recorded loss retains the ordinary theft description', () => {
  const context=setup({goldLedger:[
    {id:'real-debit',type:'matchup_theft',playerId:'YOU',opponentId:'X',
      matchupId:'losing-game',dateKey:'2026-11-15',amount:-1.2}
  ],matchups:[{id:'losing-game',dateKey:'2026-11-15',
    playerAId:'YOU',playerBId:'X',scoreA:20,scoreB:41}]});
  const rows=context.buildHomePersonalGoldLedgerRows(context.state);
  assert.equal(Boolean(rows[0].__homeGoldResultConflict),false);
  assert.match(context.buildHomePersonalGoldLedgerHtml(rows),/Stolen by Alex/);
});

test('official winner-margin Gold credits are still displayed with historical wins', () => {
  const context=setup({goldEconomy:{version:1,launchDateKey:'2026-11-14'},
    goldLedger:[{id:'win-credit',playerId:'YOU',opponentId:'X',type:'matchup_margin',
      matchupId:'win-11-16',dateKey:'2026-11-16',amount:3.4,balanceAfter:63.4},
      {id:'loss-debit',playerId:'YOU',opponentId:'X',type:'matchup_theft',
        matchupId:'loss-11-15',dateKey:'2026-11-15',amount:-0.8,balanceAfter:60}],
    matchups:[{id:'historic-win',dateKey:'2026-11-13',
      playerAId:'YOU',playerBId:'X',scoreA:62,scoreB:49}]
  });
  const rows=context.buildHomePersonalGoldLedgerRows(context.state);
  assert.equal(rows.length,3);
  const markup=context.buildHomePersonalGoldLedgerHtml(rows);
  assert.match(markup,/Win margin vs Alex/);
  assert.match(markup,/\+3\.4/);
  assert.match(markup,/Historical win vs Alex/);
  assert.match(markup,/Stolen by Alex/);
});

test('Gold popup reports recorded wins without corresponding wallet credits, without adding Gold', () => {
  const state={goldEconomy:{version:1,launchDateKey:'2026-11-10'},
    goldLedger:[{id:'loss',type:'matchup_theft',playerId:'YOU',amount:-1.1}],
    matchups:[
      {id:'uncredited-win',dateKey:'2026-11-14',playerAId:'YOU',playerBId:'X',scoreA:72,scoreB:51},
      {id:'credited-win',dateKey:'2026-11-15',playerAId:'YOU',playerBId:'X',scoreA:45,scoreB:22},
      {id:'loss',dateKey:'2026-11-16',playerAId:'YOU',playerBId:'X',scoreA:12,scoreB:52},
      {id:'launch-day',dateKey:'2026-11-10',playerAId:'YOU',playerBId:'X',scoreA:50,scoreB:12}
    ]};
  state.goldLedger.push({id:'margin',type:'matchup_margin',playerId:'YOU',
    matchupId:'credited-win',amount:2.3});
  const before=JSON.stringify(state);
  const ctx=setup(state);
  const note=ctx.getHomePersonalMissingGoldCreditNotice(ctx.state);
  assert.match(note,/1 recorded win without a matching Gold margin-credit entry/);
  assert.match(ctx.buildHomePersonalGoldLedgerHtml(
    ctx.buildHomePersonalGoldLedgerRows(ctx.state),5,ctx.getPlayerNameById,note),
    /read-only warning/);
  assert.equal(JSON.stringify(state),before);
});

test('late Gold runtime repaints wallet text without causing saves', () => {
  const greed=fs.readFileSync(path.join(__dirname,'..','greed_gold_economy.js'),'utf8');
  const begin=greed.indexOf('function patchWhenReady()');
  const section=greed.slice(begin,greed.indexOf('const api = {',begin));
  assert.match(section,/const installed = patchGoldDisplays\(\)/);
  assert.match(section,/yourGold\.textContent = global\.formatHomepageGold\('YOU'\)/);
  assert.doesNotMatch(section,/saveStateSnapshot|mergeAndSaveState|reconcileGoldEconomy/);
});

test('saved net recalculation explains original debits and individual missing credits without mutating history', () => {
  const snapshot={goldEconomy:{version:1,launchDateKey:'2026-11-10'},goldLedger:[
    {id:'old-debit',playerId:'YOU',opponentId:'X',matchupId:'win',type:'matchup_theft',amount:-0.8,dateKey:'2026-11-14',balanceAfter:132.7},
    {id:'repair',playerId:'YOU',type:'gold_recalculation_adjustment',amount:12.1,balanceAfter:144.8,dateKey:'2026-11-16',meta:{reason:'historical_gold_replay',runId:'verified-run',launchDateKey:'2026-11-10',throughDateKey:'2026-11-15'}},
    {id:'later-debit',playerId:'YOU',opponentId:'X',matchupId:'later-win',type:'matchup_theft',amount:-1,dateKey:'2026-11-16'}
  ],matchups:[
    {id:'win',dateKey:'2026-11-14',playerAId:'YOU',playerBId:'X',scoreA:61,scoreB:60},
    {id:'later-win',dateKey:'2026-11-16',playerAId:'YOU',playerBId:'X',scoreA:63,scoreB:60}
  ]};
  const before=JSON.stringify(snapshot),ctx=setup(snapshot);
  const rows=ctx.buildHomePersonalGoldLedgerRows(snapshot);
  assert.equal(rows.find(r=>r.id==='old-debit').__homeGoldReplayThrough,'2026-11-15');
  assert.equal(rows.find(r=>r.id==='later-debit').__homeGoldReplayThrough,undefined);
  const notice=ctx.getHomePersonalMissingGoldCreditNotice(snapshot);
  const markup=ctx.buildHomePersonalGoldLedgerHtml(rows,5,ctx.getPlayerNameById,notice);
  assert.match(markup,/Original debit: recorded win vs Alex/);
  assert.match(markup,/Original incorrect debit retained/);
  assert.match(markup,/Gold recalculation adjustment/);
  assert.match(markup,/Review Gold debit: recorded win vs Alex/);
  assert.match(notice,/1 recorded win without a matching Gold margin-credit entry/);
  assert.match(notice,/1 recorded win lacks an individual margin-credit entry/);
  assert.match(notice,/Preview again if scores were edited afterward/);
  assert.equal(JSON.stringify(snapshot),before);
  snapshot.goldLedger[1].meta.reason='december_replacement_slate_offset';
  assert.equal(ctx.getHomeGoldReplayCoverage(snapshot),'');
});
