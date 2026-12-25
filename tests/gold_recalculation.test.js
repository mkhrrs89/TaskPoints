const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const gold=fs.readFileSync(path.join(__dirname,'..','greed_gold_economy.js'),'utf8');
const source=fs.readFileSync(path.join(__dirname,'..','gold_recalculation.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'..','gold_ledger.html'),'utf8');
const clone=x=>JSON.parse(JSON.stringify(x));

function state() {
  const start='2026-11-05';
  return {
    youName:'Tester',
    players:[{id:'A',name:'Alpha',greed:100},{id:'B',name:'Beta',greed:100}],
    goldEconomy:{version:1,launchDateKey:start,launchedAtISO:start+'T12:00:00Z',
      ignoredSameDayMatchupKeys:[],settledMatchupKeys:['id:g1','id:g2'],
      ignoredChampionKeys:[],settledChampionKeys:[]},
    goldLedger:[
      {id:'open-you',type:'opening_balance',playerId:'YOU',amount:100,balanceAfter:100,dateKey:start},
      {id:'open-A',type:'opening_balance',playerId:'A',amount:50,balanceAfter:50,dateKey:start},
      {id:'open-B',type:'opening_balance',playerId:'B',amount:20,balanceAfter:20,dateKey:start},
      {id:'margin-A',type:'matchup_margin',matchupId:'g1',playerId:'A',opponentId:'YOU',dateKey:'2026-11-15',amount:2,balanceAfter:52},
      {id:'loss-you',type:'matchup_theft',matchupId:'g1',transferId:'t1',playerId:'YOU',opponentId:'A',dateKey:'2026-11-15',amount:-10,balanceAfter:90},
      {id:'gain-A',type:'matchup_theft',matchupId:'g1',transferId:'t1',playerId:'A',opponentId:'YOU',dateKey:'2026-11-15',amount:10,balanceAfter:62},
      {id:'margin-B',type:'matchup_margin',matchupId:'g2',playerId:'B',opponentId:'A',dateKey:'2026-11-16',amount:1,balanceAfter:21},
      {id:'loss-A',type:'matchup_theft',matchupId:'g2',transferId:'t2',playerId:'A',opponentId:'B',dateKey:'2026-11-16',amount:-6.2,balanceAfter:55.8},
      {id:'gain-B',type:'matchup_theft',matchupId:'g2',transferId:'t2',playerId:'B',opponentId:'A',dateKey:'2026-11-16',amount:6.2,balanceAfter:27.2}
    ],
    matchups:[
      {id:'g1',dateKey:'2026-11-15',playerAId:'YOU',playerBId:'A',
        scoreA:60,scoreB:40,result:'you-win',
        goldOutcome:{settled:true,winnerId:'A',loserId:'YOU',marginGoldAwarded:2,theftGoldStolen:10}},
      {id:'g2',dateKey:'2026-11-16',playerAId:'B',playerBId:'A',
        scoreA:40,scoreB:30,playerAEffects:{greedRating:100},
        goldOutcome:{settled:true,winnerId:'B',loserId:'A',marginGoldAwarded:1,theftGoldStolen:6.2}}
    ],
    gameHistory:[],schedule:[],seasonHistory:[]
  };
}

function install(candidate=state(),overrides={}) {
  let clock='2026-11-17T15:00:00-05:00';
  const RealDate=Date;
  class Clock extends RealDate {
    constructor(...args){super(...(args.length?args:[clock]));}
    static now(){return new RealDate(clock).getTime();}
  }
  let saved=clone(candidate),saveCalls=0;
  const storage=new Map([['taskpoints_v1',JSON.stringify(saved)]]);
  const localStorage={
    getItem:key=>storage.get(key)||null,
    setItem:(key,value)=>storage.set(key,String(value))
  };
  const core={
    STORAGE_KEY:'taskpoints_v1',
    readVerifiedGoldRecalculationBackup(){},
    async verifySecondaryCheckpoint(raw){return raw===localStorage.getItem('taskpoints_v1');},
    parseTaskPointsStorageJson(raw,fallback){try{return JSON.parse(raw);}catch{return fallback;}},
    saveValidatedSnapshot(candidate,options){
      saveCalls++;
      if(overrides.blockSave)return {blocked:true};
      saved=clone(candidate);localStorage.setItem('taskpoints_v1',JSON.stringify(saved));
      return {state:candidate};
    },
    ...overrides.core
  };
  const context=vm.createContext({
    TaskPointsCore:core,localStorage,console:{warn(){},error(){},log(){}},
    document:{readyState:'loading',addEventListener(){},querySelectorAll:()=>[]},
    window:null,Date:Clock,JSON,Number,String,Math,Array,Object,Set,Map,RegExp,
    encodeURIComponent,setTimeout(){},clearTimeout(){},crypto:{randomUUID:()=> 'test-run-001'}
  });
  context.window=context;context.globalThis=context;
  vm.runInContext(gold,context,{filename:'greed_gold_economy.js'});
  vm.runInContext(source,context,{filename:'gold_recalculation.js'});
  return {api:context.TaskPointsGoldRecalculation,core,localStorage,
    getSaved:()=>JSON.parse(localStorage.getItem('taskpoints_v1')),
    getWrites:()=>saveCalls,
    setClock:iso=>{clock=iso;},
    context};
}

test('read-only replay corrects reversed YOU win and downstream opponent theft rates',()=>{
  const h=install(),before=JSON.stringify(h.getSaved());
  const r=h.api.preview();
  assert.equal(r.launch,'2026-11-05');
  assert.equal(r.until,'2026-11-16');
  assert.equal(r.stats.games,2);
  assert.equal(r.stats.incorrectResults,1);
  assert.equal(r.stats.affected,3);
  assert.deepEqual(clone(r.changes.map(x=>[x.playerId,x.before,x.after,x.delta])),
    [['YOU',90,104.5,14.5],['A',55.8,42.7,-13.1],['B',27.2,25.8,-1.4]]);
  assert.equal(h.getWrites(),0);
  assert.equal(JSON.stringify(h.getSaved()),before);
});

test('protected correction appends wallet adjustments, retains every saved row byte-for-byte, and is idempotent',()=>{
  const h=install(),initial=h.getSaved(),r=h.api.preview();
  assert.equal(r.changes.length,3);
  const result=h.api.commit();
  assert.equal(h.getWrites(),1);
  const after=h.getSaved();
  assert.equal(after.goldLedger.length,initial.goldLedger.length+3);
  assert.deepEqual(after.goldLedger.slice(0,initial.goldLedger.length),initial.goldLedger);
  assert.equal(result.adjustments.every(x=>x.type==='gold_recalculation_adjustment'),true);
  assert.equal(result.adjustments.every(x=>x.meta.throughDateKey==='2026-11-16'),true);
  assert.equal(result.adjustments[0].balanceAfter,104.5);
  assert.equal(h.api.preview().changes.length,0);
  assert.throws(()=>h.api.commit(),/no Gold corrections/i);
  assert.equal(h.getWrites(),1);
});

test('same-day provisional Gold transactions remain as-is until the day is finished',()=>{
  const s=state();
  s.goldLedger.push(
    {id:'today-loss',type:'matchup_theft',matchupId:'g3',playerId:'YOU',
      opponentId:'A',amount:-9,balanceAfter:81,dateKey:'2026-11-17'},
    {id:'today-gain',type:'matchup_theft',matchupId:'g3',playerId:'A',
      opponentId:'YOU',amount:9,balanceAfter:64.8,dateKey:'2026-11-17'});
  s.matchups.push({id:'g3',dateKey:'2026-11-17',playerAId:'YOU',playerBId:'A',
    scoreA:60,scoreB:30,goldOutcome:{settled:true,winnerId:'A',loserId:'YOU',theftGoldStolen:9}});
  const h=install(s),r=h.api.preview();
  assert.equal(r.stats.games,2);
  assert.equal(r.stats.frozenTransactions,2);
  assert.equal(r.changes.find(x=>x.playerId==='YOU').delta,14.5);
  assert.equal(h.getWrites(),0);
});

test('preview invalidates if any saved state changes before confirmation',()=>{
  const h=install(),preview=h.api.preview();
  const modified=h.getSaved();modified.tasks=[{id:'new-task'}];
  h.localStorage.setItem('taskpoints_v1',JSON.stringify(modified));
  assert.throws(()=>h.api.commit(),/changed.*fresh preview/i);
  assert.equal(h.getWrites(),0);
  assert.equal(preview.changes.length,3);
});

test('ledger inconsistencies, unknown historical games, and recovery holds block without writing',()=>{
  const inconsistent=state();inconsistent.goldLedger[4].balanceAfter=999;
  const h1=install(inconsistent);
  assert.throws(()=>h1.api.preview(),/running balance/i);assert.equal(h1.getWrites(),0);
  const unknown=state();unknown.goldLedger[3].matchupId='missing-game';
  const h2=install(unknown);
  assert.throws(()=>h2.api.preview(),/lacks a final recorded game/i);assert.equal(h2.getWrites(),0);
  const h3=install();h3.localStorage.setItem('taskpoints_emergency_recovery_hold_v1',JSON.stringify({active:true}));
  assert.throws(()=>h3.api.preview(),/Recovery hold/i);assert.equal(h3.getWrites(),0);
});

test('a blocked protected save never claims a correction',()=>{
  const h=install(state(),{blockSave:true});
  h.api.preview();
  assert.throws(()=>h.api.commit(),/protected save did not accept/i);
  assert.equal(h.getWrites(),1);
  assert.equal(h.getSaved().goldLedger.length,9);
});

test('Gold Ledger exposes both stages, preserves manual adjustment and labels repair transactions',()=>{
  for(const part of ['id="goldRecalcSection"','id="goldRecalcPreviewButton"','id="goldRecalcApplyButton"',
    'gold_recalculation.js','gold_recalculation_adjustment','id="goldManualForm"'])
    assert.ok(html.includes(part),'Missing '+part);
  assert.match(source,/saveValidatedSnapshot\(candidate/);
  assert.doesNotMatch(source,/loadAppState\(/);
});

function replacedSlate(){
  const s=state(), when='2026-11-16';
  for(const id of ['C','D','E','F']){
    s.players.push({id,name:id,greed:100});
    s.goldLedger.push({id:'open-'+id,type:'opening_balance',playerId:id,amount:100,balanceAfter:100,dateKey:s.goldEconomy.launchDateKey});
  }
  function settled(id,winner,loser,winBefore,loseBefore){
    s.goldEconomy.settledMatchupKeys.push('id:'+id);
    s.goldLedger.push(
      {id:id+'-m',type:'matchup_margin',matchupId:id,playerId:winner,opponentId:loser,dateKey:when,amount:1,balanceAfter:winBefore+1},
      {id:id+'-l',type:'matchup_theft',matchupId:id,transferId:id+'-t',playerId:loser,opponentId:winner,dateKey:when,amount:-10,balanceAfter:loseBefore-10},
      {id:id+'-g',type:'matchup_theft',matchupId:id,transferId:id+'-t',playerId:winner,opponentId:loser,dateKey:when,amount:10,balanceAfter:winBefore+11});
  }
  settled('old1','C','D',100,100);settled('old2','E','F',100,100);
  settled('new1','C','E',111,111);settled('new2','D','F',90,90);
  for(const [id,a,b] of [['new1','C','E'],['new2','D','F']])
    s.matchups.push({id,dateKey:when,playerAId:a,playerBId:b,scoreA:40,scoreB:30,playerAEffects:{greedRating:100}});
  return s;
}
test('complete replacement slate replays only surviving games, preserves original rows and is repeat-safe',()=>{
  const h=install(replacedSlate()),initial=h.getSaved(),p=h.api.preview();
  assert.equal(p.stats.orphanGames,2);assert.equal(p.stats.orphanTransactions,6);
  assert.deepEqual(clone(p.stats.replacedDays),[{dateKey:'2026-11-16',games:2,transactions:6}]);
  assert.equal(p.changes.find(x=>x.playerId==='C').after,111);
  assert.equal(p.changes.find(x=>x.playerId==='D').after,111);
  assert.equal(p.changes.find(x=>x.playerId==='E').after,90);
  assert.equal(p.changes.find(x=>x.playerId==='F').after,90);
  assert.equal(h.getWrites(),0);
  h.api.commit();
  assert.deepEqual(h.getSaved().goldLedger.slice(0,initial.goldLedger.length),initial.goldLedger);
  assert.equal(h.api.preview().changes.length,0);
});
test('incomplete replacement evidence and surviving partial IDs block without writing',()=>{
  const s=replacedSlate();s.matchups=s.matchups.filter(x=>x.id!=='new2');
  const h=install(s);assert.throws(()=>h.api.preview(),/Replacement evidence is incomplete/);assert.equal(h.getWrites(),0);
  const t=replacedSlate();t.schedule=[{matchups:[{id:'old1'}]}];
  const h2=install(t);assert.throws(()=>h2.api.preview(),/Replacement evidence is incomplete/);assert.equal(h2.getWrites(),0);
  const u=replacedSlate();u.goldEconomy.settledMatchupKeys=u.goldEconomy.settledMatchupKeys.filter(x=>x!=='id:old1');
  const h3=install(u);assert.throws(()=>h3.api.preview(),/Replacement evidence is incomplete/);assert.equal(h3.getWrites(),0);
});
test('Gold correction requires a verified pre-write recovery snapshot',()=>{
  const h=install(replacedSlate(),{core:{saveValidatedSnapshot(candidate,options){
    assert.equal(options.requireVerifiedRollingBackup,true);
    return {blocked:true,reason:'Verified recovery snapshot could not be created.'};
  }}});
  h.api.preview();assert.throws(()=>h.api.commit(),/Verified recovery snapshot/);
});

function crossedSlate(){
  const s=replacedSlate(), when='2026-11-16';
  s.players.push({id:'X',name:'X',greed:100});
  // Preserve a fully paired old NPC slate; now its participants are
  // redistributed between NPC matchups and the surviving YOU matchup.
  s.goldLedger=s.goldLedger.filter(e=>!['new1','new2'].includes(e.matchupId));
  s.goldLedger.push({id:'open-X',type:'opening_balance',playerId:'X',amount:100,balanceAfter:100,dateKey:s.goldEconomy.launchDateKey});
  s.matchups=s.matchups.filter(m=>!['new1','new2'].includes(m.id));
  s.goldEconomy.settledMatchupKeys.push('id:new3');
  function row(id,a,b,sa,sb,balance){
    s.matchups.push({id,dateKey:when,playerAId:a,playerBId:b,scoreA:sa,scoreB:sb});
    if(sa!==sb)s.goldLedger.push({id:id+'-m',type:'matchup_margin',matchupId:id,playerId:a,opponentId:b,
      dateKey:when,amount:1,balanceAfter:balance+1});
  }
  row('new1','C','YOU',40,30,111);
  row('new2','D','F',40,30,90);
  row('new3','E','X',40,40,111);
  return s;
}
test('replacement slate can cross the retained YOU matchup boundary with a settled tie',()=>{
  const h=install(crossedSlate()),initial=h.getSaved();
  const p=h.api.preview();
  assert.equal(p.stats.orphanGames,2);assert.equal(p.stats.orphanTransactions,6);
  assert.equal(h.getWrites(),0);
  h.api.commit();
  assert.deepEqual(h.getSaved().goldLedger.slice(0,initial.goldLedger.length),initial.goldLedger);
  assert.equal(h.api.preview().changes.length,0);
});
test('crossed slate rejects missing participants, arbitrary outsiders, and wrong current ledger pairs',()=>{
  const a=crossedSlate();a.matchups=a.matchups.filter(x=>x.id!=='new3');
  assert.throws(()=>install(a).api.preview(),/Replacement evidence is incomplete/);
  const b=crossedSlate();b.matchups.find(x=>x.id==='new1').playerBId='Y';b.goldLedger.find(x=>x.id==='new1-m').opponentId='Y';
  assert.throws(()=>install(b).api.preview(),/Replacement evidence is incomplete/);
  const c=crossedSlate();c.goldLedger.find(x=>x.id==='new1-m').opponentId='wrong';
  assert.throws(()=>install(c).api.preview(),/Replacement evidence is incomplete/);
});

test('UI recovery path waits for verified snapshot before protected save and passes its token',async()=>{
  const token={},calls=[];
  const h=install(crossedSlate(),{core:{
    async verifySecondaryCheckpoint(raw){calls.push('verify');assert.equal(raw,h.localStorage.getItem('taskpoints_v1'));return true;},
    async createVerifiedGoldRepairBackup(raw){calls.push('backup');assert.equal(raw,h.localStorage.getItem('taskpoints_v1'));return token;},
    saveValidatedSnapshot(candidate,options){calls.push('save');assert.equal(options.goldRepairBackupToken,token);assert.equal(options.requireVerifiedRollingBackup,true);h.localStorage.setItem('taskpoints_v1',JSON.stringify(candidate));return {state:candidate};}
  }});
  h.api.preview();await h.api.commitWithRecovery();
  assert.deepEqual(calls,['backup','save','verify']);assert.equal(h.api.preview().changes.length,0);
});
test('UI recovery path blocks on failed snapshot or changed saved state',async()=>{
  const h=install(crossedSlate(),{core:{async createVerifiedGoldRepairBackup(){throw Error('quota');}}});
  h.api.preview();await assert.rejects(()=>h.api.commitWithRecovery(),/quota/);assert.equal(h.getWrites(),0);
  const t=install(crossedSlate(),{core:{async createVerifiedGoldRepairBackup(){const s=t.getSaved();s.notes='changed';t.localStorage.setItem('taskpoints_v1',JSON.stringify(s));return {};}}});
  t.api.preview();await assert.rejects(()=>t.api.commitWithRecovery(),/changed.*fresh preview/i);assert.equal(t.getWrites(),0);
});

function documentedDecemberRepair(){
  const s=state(),from='2026-12-01',through='2026-12-02';
  s.players=[{id:'A',greed:100},{id:'B',greed:100},{id:'C',greed:100}];
  s.currentSeason={startDateKey:from,endDateKey:'2026-12-31',playerPool:['YOU','A','B','C'].map(id=>({id}))};
  s.matchups=[];s.goldEconomy.settledMatchupKeys=[];s.goldLedger=[];
  const bal=new Map();
  function row(e){const after=Math.round(((bal.get(e.playerId)||0)+e.amount)*10)/10;bal.set(e.playerId,after);s.goldLedger.push({...e,balanceAfter:after});}
  for(const p of ['YOU','A','B','C'])row({id:'open-'+p,type:'opening_balance',dateKey:s.goldEconomy.launchDateKey,playerId:p,amount:100});
  function award(id,day,w,l,margin){
    s.goldEconomy.settledMatchupKeys.push('id:'+id);
    if(margin)row({id:id+'-m',type:'matchup_margin',dateKey:day,matchupId:id,playerId:w,opponentId:l,amount:margin});
    for(const [suffix,p,o,amount] of [['g',w,l,1],['l',l,w,-1]])row({id:id+'-'+suffix,type:'matchup_theft',dateKey:day,matchupId:id,transferId:id+'-t',playerId:p,opponentId:o,amount});
  }
  award('old1',from,'YOU','A',1);award('old2',from,'B','C',0);
  award('old3',through,'A','B',2);
  const obsolete=s.goldLedger.filter(e=>e.matchupId);
  for(const who of ['YOU','A','B','C']){
    const rows=obsolete.filter(e=>e.playerId===who),net=rows.reduce((n,e)=>n+e.amount,0);
    row({id:'offset-'+who,type:'gold_recalculation_adjustment',dateKey:through,playerId:who,amount:-net,
      meta:{reason:'december_replacement_slate_offset',fromDateKey:from,throughDateKey:through,obsoleteTransactionIds:rows.map(e=>e.id),oldDecemberNet:net}});
  }
  award('new1',from,'A','YOU',1);award('new2',from,'B','C',1);award('new3',through,'B','C',1);
  for(const [id,day,a,b] of [['new1',from,'A','YOU'],['new2',from,'B','C'],['new3',through,'B','C'],['new4',through,'YOU','A']])
    s.matchups.push({id,dateKey:day,playerAId:a,playerBId:b,scoreA:40,scoreB:30});
  return s;
}
test('explicit December offsets verify theft-only, obsolete YOU, and blocked final YOU games; replay is idempotent',()=>{
  const h=install(documentedDecemberRepair());h.setClock('2026-12-08T15:00:00-05:00');
  const before=h.getSaved(),p=h.api.preview();
  assert.equal(p.stats.orphanGames,3);assert.equal(p.stats.orphanTransactions,8);assert.equal(p.stats.games,4);assert.equal(h.getWrites(),0);
  h.api.commit();
  assert.deepEqual(h.getSaved().goldLedger.slice(0,before.goldLedger.length),before.goldLedger);
  assert.deepEqual(h.getSaved().matchups,before.matchups);
  assert.equal(h.api.preview().changes.length,0);
});
test('December offsets do not bypass missing games, unbalanced evidence or duplicate references',()=>{
  for(const corrupt of [
    s=>s.matchups.pop(),
    s=>s.goldLedger.find(e=>e.id==='offset-A').meta.oldDecemberNet++,
    s=>s.goldLedger.find(e=>e.id==='offset-A').meta.obsoleteTransactionIds.push('old1-l'),
    s=>s.matchups.find(e=>e.id==='new4').playerBId='C',
    s=>s.goldEconomy.settledMatchupKeys=s.goldEconomy.settledMatchupKeys.filter(k=>k!=='id:old1'),
    s=>s.goldLedger.find(e=>e.id==='offset-A').meta.reason='unknown'
  ]){
    const s=documentedDecemberRepair();corrupt(s);const h=install(s);h.setClock('2026-12-08T15:00:00-05:00');
    assert.throws(()=>h.api.preview(),/Replacement evidence is incomplete/);assert.equal(h.getWrites(),0);
  }
});

function historyCopy(s,day='2026-11-16',score=40){
  // ID-less reciprocal per-player rows, like legacy season materialization.
  s.gameHistory.push(
    {dateKey:day,playerId:'A',opponentId:'B',score:30,winnerId:'B',loserId:'A'},
    {dateKey:day,playerId:'B',opponentId:'A',score,winnerId:'B',loserId:'A'});
}
test('ID-less duplicate game history is not replayed twice; authoritative telemetry and ledger are preserved',()=>{
  const baseline=install(state()).api.preview(),s=state();historyCopy(s);
  const h=install(s),initial=h.getSaved(),p=h.api.preview();
  assert.equal(p.stats.games,baseline.stats.games);
  assert.equal(p.stats.duplicateHistoryCopies,1);
  assert.deepEqual(clone(p.changes),clone(baseline.changes));
  assert.equal(h.getWrites(),0);
  h.api.commit();
  assert.deepEqual(h.getSaved().goldLedger.slice(0,initial.goldLedger.length),initial.goldLedger);
  assert.deepEqual(h.getSaved().gameHistory,initial.gameHistory);
  assert.deepEqual(h.getSaved().matchups,initial.matchups);
  assert.equal(h.api.preview().changes.length,0);
});
test('genuine history-only games still replay; conflicting scores or ambiguous explicit games fail closed',()=>{
  const only=state();historyCopy(only,'2026-11-14');
  const p=install(only).api.preview();
  assert.equal(p.stats.games,3);assert.equal(p.stats.duplicateHistoryCopies,0);
  const conflict=state();historyCopy(conflict,'2026-11-16',41);
  const h=install(conflict);assert.throws(()=>h.api.preview(),/Ambiguous duplicate matchup/);assert.equal(h.getWrites(),0);
  const ambiguous=state();historyCopy(ambiguous);ambiguous.matchups.push({...ambiguous.matchups[1],id:'another-explicit-game'});
  const h2=install(ambiguous);assert.throws(()=>h2.api.preview(),/Ambiguous duplicate matchup/);assert.equal(h2.getWrites(),0);
});
test('delegated ranking collector history source marker deduplicates reversed player order too',()=>{
  const h=install(state()),baseline=h.api.preview(),api=h.context.TaskPointsGreedGoldEconomy;
  const original=api.collectCompleteMatchups;
  // Emulate the delegated ranking collector's alternative source marker.
  h.context.TaskPointsGreedGoldEconomy={...api,collectCompleteMatchups(s){
    return [...original(s),{dateKey:'2026-11-16',playerAId:'A',playerBId:'B',scoreA:30,scoreB:40,__taskPointsHistorySource:'gameHistory'}];
  }};
  const p=h.api.preview();
  assert.equal(p.stats.duplicateHistoryCopies,1);
  assert.deepEqual(clone(p.changes),clone(baseline.changes));
});

test('missing checkpoint support stops before taking a backup or writing',async()=>{
  let calls=0;
  const h=install(crossedSlate(),{core:{verifySecondaryCheckpoint:null,async createVerifiedGoldRepairBackup(){calls++;}}});
  h.api.preview();
  await assert.rejects(h.api.commitWithRecovery(),/Update TaskPoints/);
  assert.equal(calls,0);
  assert.equal(h.getWrites(),0);
});

test('failed recovery verification after a write reports a partial save and never repeats the corrections',async()=>{
  for(const failure of [async()=>false,async()=>{throw Error('quota');}]){
    const h=install(crossedSlate(),{core:{async createVerifiedGoldRepairBackup(){return {};},verifySecondaryCheckpoint:failure}});
    h.api.preview();
    await assert.rejects(h.api.commitWithRecovery(),/Gold was written.*Do not apply again/);
    await assert.rejects(h.api.commitWithRecovery(),/Preview/);
    assert.equal(h.getWrites(),1);
    assert.equal(h.api.preview().changes.length,0);
  }
});

test('confirmed replay writes exactly once, with no quota fallback, trimming or unrelated changes',()=>{
  const core=fs.readFileSync(path.join(__dirname,'..','scoring_core.js'),'utf8');
  const functions=core.slice(core.indexOf('  function consumeVerifiedGoldRepairBackup('),
    core.indexOf('  function commitGoldIncidentRepair('))+
    core.slice(core.indexOf('  function saveGoldRecalculation('),core.indexOf('  function getRecoveryCandidate('));
  const original=state(),raw=JSON.stringify(original);
  const candidate={...original,goldLedger:[...original.goldLedger,{id:'correction',type:'gold_recalculation_adjustment',amount:1}]};
  function setup(mode){
    let primary=raw, attempts=0;
    const token={},api=new Function('token','raw','read','write','mode',`
      const STORAGE_KEY='taskpoints_v1',global={TaskPointsCore:{}};
      const localStorage={getItem:k=>k===STORAGE_KEY?read():null};
      let verifiedGoldRepairBackup={token,raw,purpose:'gold-recalculation'};
      const validateSnapshotShape=()=>({ok:true}),detectSuspiciousDrop=()=>({suspicious:false});
      const readPendingHabitDeltas=()=>[],readPendingPlayerEdits=()=>[];
      const readStoredStateRaw=()=>JSON.parse(read()),parseTaskPointsStorageJson=JSON.parse;
      const buildOptimizedTaskPointsStorageRaw=s=>({chosenRaw:JSON.stringify(mode==='lossy'?{...s,players:[]}:s)});
      const cancelPendingInteractiveRecompress=()=>{},safeReplaceTaskPointsStorage=(_,v)=>write(v);
      ${functions}
      return saveValidatedSnapshot;
    `)(token,raw,()=>primary,v=>{attempts++;if(mode==='quota')throw Error('QuotaExceededError');primary=v;},mode);
    return {apply:s=>api(s,{source:'gold-recalculation',savePath:'gold-recalculation',goldRepairBackupToken:token}),
      primary:()=>primary,attempts:()=>attempts};
  }
  const success=setup();
  success.apply(candidate);
  assert.deepEqual(JSON.parse(success.primary()),candidate);
  assert.throws(()=>success.apply(candidate),/stale/);
  assert.equal(success.attempts(),1);
  const quota=setup('quota');
  assert.throws(()=>quota.apply(candidate),/QuotaExceeded/);
  assert.equal(quota.primary(),raw);
  assert.equal(quota.attempts(),1);
  const tamper=setup();
  assert.throws(()=>tamper.apply({...candidate,notes:'changed'}),/preserve/);
  const altered=clone(candidate);altered.goldLedger[0].amount=0;
  assert.throws(()=>tamper.apply(altered),/preserve/);
  assert.equal(tamper.attempts(),0);
  const lossy=setup('lossy');
  assert.throws(()=>lossy.apply(candidate),/encoding/);
  assert.equal(lossy.attempts(),0);
});
