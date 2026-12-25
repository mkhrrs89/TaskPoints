;(function installGoldReplayTool(global) {
  'use strict';
  const KEY='taskpoints_v1', HOLD='taskpoints_emergency_recovery_hold_v1';
  const TYPE='gold_recalculation_adjustment';
  const baseTypes=new Set(['manual_adjustment','season_interest','champion_bonus']);
  const money=n=>Math.round(n)/10, str=x=>String(x==null?'':x).trim();
  const dateKey=x=>str(x?.dateKey||x?.date||x?.completedAtISO||x?.finalizedAtISO||x?.createdAtISO).slice(0,10);
  const dayOK=x=>/^\d{4}-\d{2}-\d{2}$/.test(x);
  const add=(m,k,v)=>m.set(k,(m.get(k)||0)+v);
  let pending=null, saving=false;
  function tenth(n) {
    if(n==null||n===''||!Number.isFinite(Number(n))||Math.abs(Number(n)*10-Math.round(Number(n)*10))>1e-5)
      throw Error('Invalid Gold amount in saved history. No changes made.');
    return Math.round(Number(n)*10);
  }
  function localDay(d) {
    if(!(d instanceof Date)||!Number.isFinite(d.getTime()))throw Error('Invalid date.');
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  }
  function throughDay(d) {
    const now=d instanceof Date?d:new Date(d);
    if(!Number.isFinite(now.getTime()))throw Error('Invalid current date.');
    return localDay(new Date(now.getFullYear(),now.getMonth(),now.getDate()-1));
  }
  function read() {
    const core=global.TaskPointsCore,storage=global.localStorage;
    if(!core||typeof core.parseTaskPointsStorageJson!=='function'
      ||typeof core.saveValidatedSnapshot!=='function'||!storage)throw Error('Protected storage is unavailable.');
    const hold=storage.getItem(HOLD);
    if(hold){try{if(JSON.parse(hold)?.active===true)throw Error('Recovery hold is active.');}
      catch(e){throw Error('Recovery hold is active or unreadable. No Gold changed.');}}
    const raw=storage.getItem(KEY);
    if(!raw)throw Error('Saved TaskPoints data is unavailable.');
    // Reading raw bytes avoids loadAppState's automatic Gold reconciliation.
    const state=core.parseTaskPointsStorageJson(raw,null);
    if(!state||typeof state!=='object')throw Error('Saved data could not be decoded.');
    return {core,storage,raw,state};
  }
  function checkLedger(s) {
    const economy=s.goldEconomy,ledger=s.goldLedger;
    if(Number(economy?.version)!==1||!dayOK(str(economy?.launchDateKey))||!Array.isArray(ledger))
      throw Error('Gold economy is not initialized.');
    const actual=new Map(),opening=new Map(),ids=new Set();
    let starts=0;
    ledger.forEach((e,i)=>{
      const who=str(e?.playerId),eid=str(e?.id);
      if(!who||!eid||ids.has(eid))throw Error('Invalid or duplicate Gold ledger ID at row '+(i+1)+'.');
      ids.add(eid);
      const n=tenth(e.amount);
      add(actual,who,n);
      if(actual.get(who)<0)throw Error('Existing Gold wallet becomes negative at row '+(i+1)+'.');
      if(e.balanceAfter==null||Math.abs(tenth(e.balanceAfter)-actual.get(who))>1)
        throw Error('Gold ledger running balance does not match at row '+(i+1)+'.');
      if(e.type==='opening_balance'){
        if(dateKey(e)!==economy.launchDateKey)throw Error('Opening balance dates differ from Gold launch.');
        add(opening,who,n);starts++;
      }else if(e.type==='matchup_margin'||e.type==='matchup_theft'||e.type===TYPE||baseTypes.has(e.type)){
        // Game rows will be replayed, other rows preserved.
      }else if(e.type==='matchup_adjustment'&&e?.meta?.reason==='retroactive_score_edit'){
        // Already reflected in the final recorded scores; exclude from replay.
      }else throw Error('Unsupported Gold transaction type '+str(e.type)+'. No changes made.');
    });
    if(!starts)throw Error('Original opening balances are missing.');
    return {actual,opening,ids};
  }
  // A missing ID alone is NOT evidence of a replaced game. Require the original
  // settled, balanced award group and a complete one-to-one replacement slate.
  // The December 1–2 recovery export explicitly offset obsolete awards.
  // Recognize only this documented repair, and verify every referenced row
  // and the complete saved replacement slate before trusting the offsets.
  function verifyDecemberRepair(s,matches,missing,rawIds,settled,fail) {
    const from='2026-12-01',through='2026-12-02';
    const offsets=s.goldLedger.filter(e=>e.type===TYPE&&e?.meta?.reason==='december_replacement_slate_offset');
    const candidates=missing.filter(e=>dateKey(e)>=from&&dateKey(e)<=through);
    if(!offsets.length||!candidates.length)return new Set();
    const ids=new Map(candidates.map(e=>[str(e.id),e])),covered=new Set(),wallets=new Set();
    for(const offset of offsets){
      const meta=offset.meta,who=str(offset.playerId),refs=meta.obsoleteTransactionIds;
      if(meta.fromDateKey!==from||meta.throughDateKey!==through||dateKey(offset)!==through||
        !who||wallets.has(who)||!Array.isArray(refs)||!refs.length)fail(from);
      wallets.add(who);
      let net=0;
      for(const ref of refs){
        const e=ids.get(str(ref));
        if(!e||covered.has(str(ref))||str(e.playerId)!==who||rawIds.has(str(e.matchupId))||
          !settled.has('id:'+str(e.matchupId)))fail(from);
        covered.add(str(ref));net+=tenth(e.amount);
      }
      if(net!==tenth(meta.oldDecemberNet)||net!==-tenth(offset.amount))fail(from);
    }
    if(covered.size!==ids.size)fail(from);
    const season=[s.currentSeason,...(Array.isArray(s.seasonHistory)?s.seasonHistory:[])]
      .find(x=>str(x?.startDateKey||x?.startDate)<=from&&str(x?.endDateKey||x?.endDate)>=through&&Array.isArray(x?.playerPool));
    const roster=new Set((season?.playerPool||[]).map(p=>str(p?.id||p?.playerId||p)).filter(Boolean));
    if(roster.size<4||!roster.has('YOU'))fail(from);
    const ledgerByGame=new Map();
    for(const e of s.goldLedger){
      if(e.type!=='matchup_margin'&&e.type!=='matchup_theft')continue;
      const id=str(e.matchupId);
      if(!ledgerByGame.has(id))ledgerByGame.set(id,[]);
      ledgerByGame.get(id).push(e);
    }
    for(const when of [from,through]){
      const old=candidates.filter(e=>dateKey(e)===when);
      const oldPlayers=new Set(old.flatMap(e=>[str(e.playerId),str(e.opponentId)]));
      const daily=matches.filter(m=>m.when===when),seen=new Set();
      if(!old.length||daily.length*2!==roster.size)fail(when);
      for(const m of daily){
        if(!m.gameId||!roster.has(m.a)||!roster.has(m.b)||seen.has(m.a)||seen.has(m.b))fail(when);
        seen.add(m.a);seen.add(m.b);
        const rows=ledgerByGame.get(m.gameId)||[];
        if(rows.some(e=>dateKey(e)!==when||
          !((str(e.playerId)===m.a&&str(e.opponentId)===m.b)||(str(e.playerId)===m.b&&str(e.opponentId)===m.a))))fail(when);
        if(!settled.has('id:'+m.gameId)){
          // A completed YOU game may have been blocked by the daily settlement
          // guard because its NPC opponent already had an obsolete award.
          const opponent=m.a==='YOU'?m.b:m.b==='YOU'?m.a:'';
          if(!opponent||!oldPlayers.has(opponent)||rows.length||m.m.goldOutcome?.settled===true)fail(when);
        }else if(!rows.length&&m.sa!==m.sb)fail(when);
      }
      if([...oldPlayers].some(p=>!seen.has(p)))fail(when);
    }
    return new Set([from,through]);
  }
  function verifyReplacedGames(s, matches, missing, launch) {
    const fail=(when)=>{throw Error('Historical Gold transaction lacks a final recorded game ('+when+'). Replacement evidence is incomplete; no changes made.');};
    const rawIds=new Set(), settled=new Set(s.goldEconomy.settledMatchupKeys||[]);
    const visit=(rows,history=false)=>(Array.isArray(rows)?rows:[]).forEach(r=>{
      const id=str(history?r?.matchupId:(r?.id||r?.matchupId));
      if(id)rawIds.add(id);
    });
    visit(s.matchups);visit(s.gameHistory,true);
    for(const season of [s.currentSeason,...(Array.isArray(s.seasonHistory)?s.seasonHistory:[])])visit(season?.tournamentMatchupResults);
    for(const slate of (Array.isArray(s.schedule)?s.schedule:[]))visit(slate?.matchups);
    const groups=new Map(), days=new Map();
    for(const e of missing){
      const id=str(e.matchupId), when=dateKey(e);
      if(!id||when<=launch||rawIds.has(id)||!settled.has('id:'+id))fail(when);
      if(!groups.has(id))groups.set(id,[]);
      groups.get(id).push(e);
    }
    const documentedDays=verifyDecemberRepair(s,matches,missing,rawIds,settled,fail);
    for(const [id,rows] of groups){
      const when=dateKey(rows[0]), margins=rows.filter(e=>e.type==='matchup_margin');
      const theft=rows.filter(e=>e.type==='matchup_theft');
      const documented=documentedDays.has(when);
      const m=margins[0], gainRow=theft.find(e=>tenth(e.amount)>0);
      const winner=str((m||gainRow)?.playerId), loser=str((m||gainRow)?.opponentId);
      if(rows.some(e=>dateKey(e)!==when)||margins.length>1||(!documented&&margins.length!==1)||
        !winner||!loser||winner===loser||(!documented&&(winner==='YOU'||loser==='YOU'))||
        (m&&tenth(m.amount)<=0)||(!m&&!theft.length))fail(when);
      // Zero theft legitimately has no transfer rows. Otherwise require a full,
      // reciprocal transfer with matching transfer ID and exact signed amounts.
      if(theft.length){
        const gain=theft.find(e=>tenth(e.amount)>0),loss=theft.find(e=>tenth(e.amount)<0);
        if(theft.length!==2||!gain||!loss||!str(gain.transferId)||gain.transferId!==loss.transferId||
          str(gain.playerId)!==winner||str(gain.opponentId)!==loser||
          str(loss.playerId)!==loser||str(loss.opponentId)!==winner||
          tenth(gain.amount)+tenth(loss.amount)!==0)fail(when);
      }
      if(!days.has(when))days.set(when,{players:new Set(),games:0,transactions:0});
      const d=days.get(when);
      if(d.players.has(winner)||d.players.has(loser))fail(when);
      d.players.add(winner);d.players.add(loser);d.games++;d.transactions+=rows.length;
    }
    const currentLedger=new Map();
    for(const e of s.goldLedger){
      if(e.type!=='matchup_margin'&&e.type!=='matchup_theft')continue;
      const id=str(e.matchupId);
      if(!currentLedger.has(id))currentLedger.set(id,[]);
      currentLedger.get(id).push(e);
    }
    for(const [when,d] of days){
      if(documentedDays.has(when))continue; // Stronger explicit offset and full-roster verification above.
      // Require a complete replacement slate, not an isolated missing game.
      if(d.games<2)fail(when);
      const surviving=new Set(), outsiders=new Set();
      const daily=matches.filter(m=>m.when===when);
      for(const m of daily){
        const a=d.players.has(m.a),b=d.players.has(m.b);
        if(!a&&!b)continue;
        if(surviving.has(m.a)||surviving.has(m.b)||!m.gameId||
          !settled.has('id:'+m.gameId))fail(when);
        const rows=currentLedger.get(m.gameId)||[];
        // The saved transactions may have an old winner after a score edit,
        // but must refer to the same participants and date as the surviving game.
        if(rows.some(e=>dateKey(e)!==when||
          !((str(e.playerId)===m.a&&str(e.opponentId)===m.b)||
            (str(e.playerId)===m.b&&str(e.opponentId)===m.a))))fail(when);
        if(!rows.length&&m.sa!==m.sb)fail(when);
        surviving.add(m.a);surviving.add(m.b);
        if(!a)outsiders.add(m.a);
        if(!b)outsiders.add(m.b);
      }
      if([...d.players].some(p=>!surviving.has(p)))fail(when);
      if(outsiders.size){
        // A daily NPC re-pairing can move the old YOU opponent into the NPC
        // pool and a former NPC opponent into the retained YOU matchup. Permit
        // exactly this two-player boundary exchange, never an arbitrary gap.
        if(outsiders.size!==2||!outsiders.has('YOU'))fail(when);
        const all=new Set();
        for(const m of daily){
          if(all.has(m.a)||all.has(m.b)||!m.gameId||!settled.has('id:'+m.gameId))fail(when);
          all.add(m.a);all.add(m.b);
        }
      }
    }
    return Array.from(days,([dateKey,d])=>({dateKey,games:d.games,transactions:d.transactions}))
      .sort((a,b)=>a.dateKey.localeCompare(b.dateKey));
  }
  // Legacy per-player history can reconstruct an ID-less copy of an
  // explicitly identified game. Keep the authoritative game (and captured
  // greed telemetry). Never silently drop a conflicting or ambiguous record.
  function deduplicateHistoryCopies(matches) {
    const explicit=new Map();
    const pairKey=m=>JSON.stringify([m.when,...[m.a,m.b].sort()]);
    for(const m of matches){
      if(!m.gameId)continue;
      const key=pairKey(m);
      if(!explicit.has(key))explicit.set(key,[]);
      explicit.get(key).push(m);
    }
    let duplicates=0;
    const unique=matches.filter(m=>{
      if(m.gameId||!(m.m.__goldSource==='gameHistory'||m.m.__taskPointsHistorySource==='gameHistory'))return true;
      const candidates=explicit.get(pairKey(m))||[];
      if(!candidates.length)return true; // Real history-only game.
      const x=candidates[0],sameOrder=x.a===m.a;
      if(candidates.length!==1||
        Math.abs(m.sa-(sameOrder?x.sa:x.sb))>=0.0001||
        Math.abs(m.sb-(sameOrder?x.sb:x.sa))>=0.0001)
        throw Error('Ambiguous duplicate matchup in Gold history ('+m.when+'). No changes made.');
      duplicates++;
      return false;
    });
    return {unique,duplicates};
  }
  // Incident reversals repair an award that should never have entered the
  // economy. Replay must omit BOTH rows, not inject a prelaunch bonus and
  // subtract it only on the later correction day. Keep the audit rows intact.
  function incidentReversedChampionRows(s) {
    const ids=new Map(s.goldLedger.map(row=>[str(row.id),row]));
    const excluded=new Set(s.goldEconomy?.ignoredChampionKeys||[]);
    const omit=new Set();
    for(const row of s.goldLedger){
      if(row?.meta?.reason!=='gold_incident_historical_champion_reversal')continue;
      const original=ids.get(str(row.meta.reversalOf));
      if(!original||original.type!=='champion_bonus'||row.type!=='manual_adjustment'
        ||row.id!=='gold:incident-champion-reversal:'+original.id
        ||row.playerId!==original.playerId||row.seasonId!==original.seasonId
        ||!excluded.has(str(original.seasonId))||dateKey(original)>=s.goldEconomy.launchDateKey
        ||!dayOK(dateKey(original))||row.meta.originalDateKey!==dateKey(original)
        ||tenth(original.amount)<=0||tenth(row.amount)!==-tenth(original.amount)
        ||omit.has(original.id)||omit.has(row.id))
        throw Error('A historical champion reversal is ambiguous. Review the ledger before replay.');
      omit.add(original.id);omit.add(row.id);
    }
    return omit;
  }

  // The December repair already paid the net theft differences. They belong
  // in actual balances but replay computes them from the games themselves.
  function verifiedRedistributionRows(s) {
    const reason='gold_incident_theft_redistribution', prefix='gold:incident-theft-redistribution:v1:';
    const marked=e=>e.meta?.reason===reason||str(e.id).startsWith(prefix);
    const rows=s.goldLedger, start=rows.findIndex(marked);
    const omit=new Set();
    if(start<0)return omit;
    const repair=global.TaskPointsGoldDownstreamRepair;
    if(!repair?.plan)throw Error('December theft verification unavailable. Reload Gold Ledger.');
    const expected=repair.plan({...s,goldLedger:rows.slice(0,start)});
    const first=rows[start];
    const fail=()=>{throw Error('December theft corrections could not be verified. No changes made.');};
    if(!expected.wallets.length||!dayOK(first.dateKey)||!Number.isFinite(Date.parse(first.createdAtISO)))fail();
    expected.wallets.forEach((w,i)=>{
      const row=rows[start+i];
      if(!row||row.type!=='manual_adjustment'||row.id!==prefix+w.id||row.playerId!==w.id
        ||row.meta?.reason!==reason||row.meta.reviewedMatchups!==expected.reviewed
        ||row.meta.changedThefts!==expected.changed||row.amount!==w.delta||row.balanceAfter!==w.proposed
        ||row.dateKey!==first.dateKey||row.createdAtISO!==first.createdAtISO)fail();
      omit.add(row.id);
    });
    if(rows.slice(start+expected.wallets.length).some(marked))fail();
    return omit;
  }
  function plan(s,options={}) {
    const until=throughDay(options.now||new Date()),launch=str(s?.goldEconomy?.launchDateKey);
    const inspected=checkLedger(s);
    if(until<launch)throw Error('No fully completed Gold-economy day exists yet.');
    const api=global.TaskPointsGreedGoldEconomy;
    if(typeof api?.collectCompleteMatchups!=='function'||typeof api?.matchupIdentity!=='function'
      ||typeof api?.effectiveTheftGreed!=='function')throw Error('Gold rules are not loaded. Refresh the page.');
    const ignored=new Set(s.goldEconomy.ignoredSameDayMatchupKeys||[]);
    let matches=[];
    const byId=new Map();
    let conflicting=0;
    for(const m of api.collectCompleteMatchups(s)){
      const when=dateKey(m),key=api.matchupIdentity(m),gameId=str(m?.id||m?.matchupId);
      if(!key||!dayOK(when))continue;
      if(gameId&&byId.has(gameId))throw Error('Duplicate matchup ID in Gold history.');
      if(gameId)byId.set(gameId,m);
      if(when<launch||when>until||(when===launch&&ignored.has(key)))continue;
      const a=str(m.playerAId),b=str(m.playerBId);
      const va=m.scoreA==null?m.playerAScore:m.scoreA;
      const vb=m.scoreB==null?m.playerBScore:m.scoreB;
      const sa=Number(va),sb=Number(vb);
      if(!a||!b||a===b||va==null||vb==null||!Number.isFinite(sa)||!Number.isFinite(sb))
        throw Error('A completed matchup has incomplete final scores ('+when+').');
      const winner=sa===sb?'':sa>sb?a:b;
      if(m.goldOutcome?.settled&&str(m.goldOutcome.winnerId)!==winner)conflicting++;
      const stamp=str(m.completedAtISO||m.finalizedAtISO||m.recordedAtISO||m.createdAtISO
        ||(when+'T12:00:00.000Z'));
      matches.push({m,key,gameId,when,stamp,a,b,sa,sb,winner});
    }
    const deduplicated=deduplicateHistoryCopies(matches);
    matches=deduplicated.unique;
    matches.sort((x,y)=>x.when.localeCompare(y.when)||x.stamp.localeCompare(y.stamp)||x.key.localeCompare(y.key));
    const validIds=new Set(matches.map(m=>m.gameId).filter(Boolean));
    const reversedChampionRows=incidentReversedChampionRows(s);
    const redistribution=verifiedRedistributionRows(s);
    const events=[],frozen=[],missing=[];
    let external=0;
    s.goldLedger.forEach((e,i)=>{
      if(redistribution.has(e.id)||reversedChampionRows.has(e.id)||e.type==='opening_balance'||e.type===TYPE
        ||(e.type==='matchup_adjustment'&&e?.meta?.reason==='retroactive_score_edit'))return;
      const when=dateKey(e);
      if(!dayOK(when))throw Error('Gold transaction has an invalid date.');
      if(e.type==='matchup_margin'||e.type==='matchup_theft'){
        if(when<=until){
          if(when<launch)throw Error('Historical Gold transaction predates the Gold launch ('+when+').');
          if(!validIds.has(str(e.matchupId)))missing.push(e);
        }else frozen.push(e);
      }else{
        external++;
        events.push({when,stamp:str(e.createdAtISO)||when+'T12:00:00.000Z',
          key:'0:'+String(i).padStart(8,'0'),entry:e});
      }
    });
    const replacedDays=verifyReplacedGames(s,matches,missing,launch);
    for(const m of matches)events.push({when:m.when,stamp:m.stamp,key:'1:'+m.key,game:m});
    events.sort((a,b)=>a.when.localeCompare(b.when)||a.stamp.localeCompare(b.stamp)||a.key.localeCompare(b.key));
    const projected=new Map(inspected.opening);
    for(const ev of events){
      if(ev.entry){add(projected,str(ev.entry.playerId),tenth(ev.entry.amount));continue;}
      const m=ev.game;if(!m.winner)continue;
      const loser=m.winner===m.a?m.b:m.a;
      const margin=Math.round(Math.abs(m.sa-m.sb)+Number.EPSILON);
      const loserGold=Math.max(0,projected.get(loser)||0);
      const greed=Math.min(100,Math.max(0,Number(api.effectiveTheftGreed(s,m.winner,m.m))||0));
      const stolen=Math.min(loserGold,Math.round(loserGold*greed/100*0.10+Number.EPSILON));
      add(projected,m.winner,margin+stolen);
      add(projected,loser,-stolen);
    }
    // Preserve (rather than resettle) today's provisional transaction rows.
    for(const e of frozen)add(projected,str(e.playerId),tenth(e.amount));
    const names=new Map((Array.isArray(s.players)?s.players:[])
      .map(p=>[str(p?.id||p?.playerId),str(p?.name)]));
    const changes=[];
    for(const who of new Set([...projected.keys(),...inspected.actual.keys()])){
      const before=inspected.actual.get(who)||0,after=projected.get(who)||0;
      if(after<0||after>10000000)throw Error('Unsafe projected wallet for '+(names.get(who)||who)+'.');
      if(before!==after)changes.push({playerId:who,name:who==='YOU'?(str(s.youName)||'You'):(names.get(who)||who),
        before:money(before),after:money(after),delta:money(after-before)});
    }
    changes.sort((a,b)=>a.playerId==='YOU'?-1:b.playerId==='YOU'?1:
      Math.abs(b.delta)-Math.abs(a.delta)||a.name.localeCompare(b.name));
    return {launch,until,changes,stats:{verifiedRedistributions:redistribution.size,games:matches.length,duplicateHistoryCopies:deduplicated.duplicates,incorrectResults:conflicting,
      affected:changes.length,frozenTransactions:frozen.length,externalTransactions:external,
      replacedDays,orphanTransactions:missing.length,orphanGames:replacedDays.reduce((n,d)=>n+d.games,0),
      totalChange:money(changes.reduce((n,r)=>n+tenth(r.delta),0))}};
  }
  function preview(options={}) {
    const current=read(),result=plan(current.state,options);
    pending={raw:current.raw,result};return result;
  }
  function commit(approved=pending,goldRepairBackupToken=null){
    if(saving)throw Error('A recalculation is already saving.');
    if(!approved?.raw||!approved?.result)throw Error('Preview before confirming.');
    if(!approved.result.changes.length)throw Error('No Gold corrections are needed.');
    saving=true;
    try{
      const latest=read();
      if(latest.raw!==approved.raw)throw Error('Your saved data changed. Run a fresh preview.');
      const verified=plan(latest.state);
      if(JSON.stringify(verified)!==JSON.stringify(approved.result))
        throw Error('The projected correction changed. Run a fresh preview.');
      const runId=typeof global.crypto?.randomUUID==='function'
        ?global.crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
      const timestamp=new Date().toISOString(),today=localDay(new Date());
      const balances=new Map();
      latest.state.goldLedger.forEach(e=>add(balances,str(e.playerId),tenth(e.amount)));
      const existing=new Set(latest.state.goldLedger.map(e=>str(e.id)));
      const adjustments=verified.changes.map(row=>{
        const key='gold:recalculation:'+runId+':'+encodeURIComponent(row.playerId);
        if(existing.has(key))throw Error('A correction ID collided with saved history.');
        add(balances,row.playerId,tenth(row.delta));
        return {id:key,type:TYPE,playerId:row.playerId,opponentId:'',matchupId:'',seasonId:'',
          dateKey:today,createdAtISO:timestamp,amount:row.delta,balanceAfter:money(balances.get(row.playerId)),
          meta:{reason:'historical_gold_replay',runId,launchDateKey:verified.launch,
            throughDateKey:verified.until,oldBalance:row.before,correctedBalance:row.after,
            gamesReplayed:verified.stats.games,replacedDays:verified.stats.replacedDays,
            orphanTransactions:verified.stats.orphanTransactions}};
      });
      const candidate={...latest.state,goldLedger:[...latest.state.goldLedger,...adjustments]};
      if(latest.storage.getItem(KEY)!==latest.raw)throw Error('Saved data changed. Preview again.');
      const answer=latest.core.saveValidatedSnapshot(candidate,{storageKey:KEY,immediateWrite:true,
        savePath:'gold-recalculation',source:'gold-recalculation',
        requireVerifiedRollingBackup:true,...(goldRepairBackupToken?{goldRepairBackupToken}:{})});
      if(!answer||answer.blocked||answer.skipped||answer.blockedByQuotaCircuit||answer.ok===false)
        throw Error('The protected save did not accept this correction. '+str(answer?.reason));
      const raw=latest.storage.getItem(KEY);
      const saved=raw&&latest.core.parseTaskPointsStorageJson(raw,null);
      if(!saved||!Array.isArray(saved.goldLedger)
        ||saved.goldLedger.length!==candidate.goldLedger.length)
        throw Error('The correction could not be verified. Inspect saved Gold before retrying.');
      const rows=new Map(saved.goldLedger.map(e=>[str(e.id),e]));
      if(!latest.state.goldLedger.every(e=>JSON.stringify(rows.get(str(e.id)))===JSON.stringify(e))
        ||!adjustments.every(e=>rows.has(e.id)&&tenth(rows.get(e.id).amount)===tenth(e.amount)
          &&tenth(rows.get(e.id).balanceAfter)===tenth(e.balanceAfter)))
        throw Error('Gold verification failed. Inspect saved history before retrying.');
      pending=null;
      return {state:saved,adjustments,stats:verified.stats,raw};
    }finally{saving=false;}
  }
  let preparing=false;
  async function commitWithRecovery(approved=pending){
    if(preparing||saving)throw Error('A recalculation is already saving.');
    if(!approved?.raw||!approved?.result?.changes?.length)throw Error('Preview a needed correction first.');
    preparing=true;
    try{
      const latest=read();
      if(latest.raw!==approved.raw)throw Error('Your saved data changed. Run a fresh preview.');
      if(typeof latest.core.createVerifiedGoldRepairBackup!=='function')
        throw Error('Verified recovery storage is unavailable. Refresh the app before applying.');
      if(typeof latest.core.verifySecondaryCheckpoint!=='function'||typeof latest.core.readVerifiedGoldRecalculationBackup!=='function')
        throw Error('Update TaskPoints before saving corrections. No Gold changed.');
      const token=await latest.core.createVerifiedGoldRepairBackup(approved.raw);
      if(!token)throw Error('Verified recovery snapshot could not be created. No Gold changed.');
      const saved=commit(approved,token);
      const message='Gold was written but the recovery copy could not be verified. Do not apply again. Check Storage Health.';
      try{
        if(await latest.core.verifySecondaryCheckpoint(saved.raw)!==true)throw Error(message);
      }catch(_){throw Error(message);}
      return saved;
    }finally{preparing=false;}
  }
  function escape(text){return str(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  function install(){
    const doc=global.document;
    const previewBtn=doc?.getElementById?.('goldRecalcPreviewButton');
    const saveBtn=doc?.getElementById?.('goldRecalcApplyButton');
    const results=doc?.getElementById?.('goldRecalcResults');
    const status=doc?.getElementById?.('goldRecalcStatus');
    if(!previewBtn||!saveBtn||!results||!status)return;
    let shown=null;
    const notice=(text,error=false)=>{status.textContent=text;status.classList.toggle('gold-manual-error',error);};
    previewBtn.addEventListener('click',()=>{
      shown=null;saveBtn.disabled=true;results.replaceChildren();
      try{
        const r=preview(),t=r.stats;
        shown=pending;
        const you=r.changes.find(x=>x.playerId==='YOU');
        results.innerHTML='<p><strong>Games replayed:</strong> '+t.games+
          ' · <strong>Results corrected:</strong> '+t.incorrectResults+
          ' · <strong>Wallets changed:</strong> '+t.affected+
          ' · <strong>Net Gold change:</strong> '+(t.totalChange>0?'+':'')+t.totalChange.toFixed(1)+'</p>'+
          '<p><strong>Your Gold:</strong> '+(you?(you.before.toFixed(1)+' → '+you.after.toFixed(1)):'No change')+'</p>'+
          (t.verifiedRedistributions?'<p>December theft repair verified. '+t.verifiedRedistributions+' wallet corrections are already included in current balances and will not be added again.</p>':'')+
          (t.duplicateHistoryCopies?'<p><strong>Duplicate history copies ignored:</strong> '+t.duplicateHistoryCopies+' (original game records retained).</p>':'')+
          (t.orphanTransactions?'<p><strong>Replaced games:</strong> '+t.orphanGames+
            ' · <strong>Unmatched historical transactions:</strong> '+t.orphanTransactions+
            ' (original rows retained). '+t.replacedDays.map(d=>escape(d.dateKey)+': '+d.games+' games / '+d.transactions+' transactions').join('; ')+'</p>':'')+
          (t.frozenTransactions?'<p><strong>Unfinished-day caution:</strong> '+t.frozenTransactions+
            ' Gold entries from today or later are preserved unchanged; run another preview after the day ends.</p>':'')+
          (r.changes.length?'<div class="gold-table-wrap"><table class="gold-table"><thead><tr><th>Player</th><th>Current</th><th>Recalculated</th><th>Change</th></tr></thead><tbody>'+
            r.changes.map(x=>'<tr><td>'+escape(x.name)+'</td><td>'+x.before.toFixed(1)+
              '</td><td>'+x.after.toFixed(1)+'</td><td class="gold-amount '+(x.delta<0?'negative':'positive')+'">'+
              (x.delta>0?'+':'')+x.delta.toFixed(1)+'</td></tr>').join('')+'</tbody></table></div>':
            '<p>No correction is needed.</p>');
        saveBtn.disabled=!r.changes.length;
        notice('Read-only preview. Nothing has been changed.');
      }catch(e){notice(e?.message||String(e),true);}
    });
    saveBtn.addEventListener('click',async()=>{
      if(!shown||saveBtn.disabled||saving||preparing)return;
      const r=shown.result, you=r.changes.find(x=>x.playerId==='YOU');
      const question='Apply '+r.changes.length+' Gold wallet correction(s) through '+r.until+'?\n'+
        (you?'Your Gold: '+you.before.toFixed(1)+' → '+you.after.toFixed(1)+'\n':'')+
        'Original transactions will be kept. A verified recovery snapshot is required before saving. Have you exported a current backup?';
      if(!global.confirm?.(question))return;
      saveBtn.disabled=true;previewBtn.disabled=true;
      notice('Keep this page open while TaskPoints verifies the backup, saves corrections and checks the recovery copy…');
      try{
        const saved=await commitWithRecovery(shown);shown=null;
        notice('Verified: '+saved.adjustments.length+' corrections saved. Recovery copy verified. Original transactions preserved.');
        global.dispatchEvent?.(new CustomEvent('taskpoints:gold-manual-adjusted',
          {detail:{state:saved.state,source:'gold-recalculation'}}));
      }catch(e){shown=null;results.replaceChildren();notice(e?.message||String(e),true);}
      finally{previewBtn.disabled=false;}
    });
  }
  const api={plan,preview,commit,commitWithRecovery,readLatest:read,throughDay,incidentReversedChampionRows,verifiedRedistributionRows};
  global.TaskPointsGoldRecalculation=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(global.document?.readyState==='loading')
    global.document.addEventListener('DOMContentLoaded',install,{once:true});
  else install();
})(typeof window !== 'undefined' ? window : globalThis);
