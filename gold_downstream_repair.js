;(function(global){
  'use strict';
  const PREFIX='gold:incident-theft-redistribution:v1:';
  const REASON='gold_incident_theft_redistribution';
  const REVERSAL='gold_incident_historical_champion_reversal';
  const stamp='2026-11-05T11:46:23.479Z';
  const fail=m=>{throw Error(m);};
  const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{' + Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
  const equal=(a,b)=>canonical(a)===canonical(b);
  const units=x=>{if(typeof x!=='number'||!Number.isFinite(x)||Math.abs(x*10-Math.round(x*10))>1e-5)fail('Invalid Gold amount.');return Math.round(x*10);};
  const get=(m,k)=>m.get(k)||0;
  const add=(m,k,v)=>{if(!k)fail('Missing wallet identity.');const next=get(m,k)+v;if(next<0)fail('Replay would create a negative wallet.');m.set(k,next);};
  function plan(state){
    const ledger=state?.goldLedger, economy=state?.goldEconomy;
    if(economy?.launchedAtISO!==stamp||economy.launchDateKey!=='2026-11-05'||!Array.isArray(ledger))fail('Complete the original Gold incident repair first.');
    if(ledger.some(r=>String(r.id).startsWith(PREFIX)||r.meta?.reason===REASON))fail('A downstream correction already exists. Do not apply it again.');
    const reversals=ledger.filter(r=>r.meta?.reason===REVERSAL);
    if(reversals.length!==3||reversals.map(r=>units(r.amount)).sort((a,b)=>a-b).join(',')!=='-300,-250,-250')fail('Three verified championship reversals are required.');
    const byId=new Map(); for(const r of ledger){if(!r.id||byId.has(r.id))fail('Missing or duplicate transaction identity.');byId.set(r.id,r);}
    const reversalIds=new Set(), originals=new Set();
    for(const row of reversals){
      const orig=byId.get(row.meta.reversalOf);
      if(!orig||originals.has(orig.id)||orig.type!=='champion_bonus'||row.type!=='manual_adjustment'||row.id!=='gold:incident-champion-reversal:'+orig.id||row.playerId!==orig.playerId||row.seasonId!==orig.seasonId||row.meta.originalDateKey!==orig.dateKey||orig.dateKey>=economy.launchDateKey||!economy.ignoredChampionKeys?.includes(orig.seasonId)||units(orig.amount)!==-units(row.amount))fail('Championship reversal does not match original award.');
      originals.add(orig.id);reversalIds.add(row.id);
    }
    const boundary=ledger.findIndex(r=>originals.has(r.id)), recoveryBoundary=ledger.findIndex(r=>reversalIds.has(r.id));
    if(boundary<1||recoveryBoundary<=boundary||!ledger.slice(boundary,boundary+3).every(r=>originals.has(r.id))||!ledger.slice(recoveryBoundary,recoveryBoundary+3).every(r=>reversalIds.has(r.id)))fail('Incident ledger boundaries are unexpected.');
    if(ledger.slice(boundary).some(r=>r.type==='opening_balance'))fail('Unexpected later opening balance.');
    const outcomes=new Map();
    const ingest=(rows,history=false)=>{for(const r of rows||[]){const o=r.goldOutcome;if(o?.settled!==true)continue;const id=history?(r.matchupId||r.id):(r.id||r.matchupId);if(!id)continue;
      const relevant={winnerId:o.winnerId,loserId:o.loserId,theftRate:o.theftRate,loserPregameGold:o.loserPregameGold,marginGoldAwarded:o.marginGoldAwarded,theftGoldStolen:o.theftGoldStolen,tie:o.tie};
      if(!outcomes.has(id))outcomes.set(id,{relevant,conflict:false,stamp:o.settledAtISO});
      else if(!equal(outcomes.get(id).relevant,relevant))outcomes.get(id).conflict=true;
    }};
    ingest(state.matchups);ingest(state.gameHistory,true);ingest(state.currentSeason?.tournamentMatchupResults);
    for(const s of state.seasonHistory||[])ingest(s.tournamentMatchupResults);
    for(const slate of state.schedule||[])ingest(slate.matchups);
    const actual=new Map(), clean=new Map(), seen=new Set(), allMatchups=new Set();
    const applyActual=r=>{add(actual,r.playerId,units(r.amount));if(get(actual,r.playerId)!==units(r.balanceAfter))fail('Stored running balance does not reconcile.');};
    for(const r of ledger.slice(0,boundary)){applyActual(r);add(clean,r.playerId,units(r.amount));if(r.matchupId)allMatchups.add(r.matchupId);}
    let reviewed=0, changed=0, gross=0;
    for(let i=boundary;i<ledger.length;){
      const r=ledger[i];
      if(originals.has(r.id)||reversalIds.has(r.id)){applyActual(r);i++;continue;}
      if(!['matchup_margin','matchup_theft'].includes(r.type)||!r.matchupId)fail('Unsupported later Gold activity; manual review required.');
      const id=r.matchupId, group=[];
      while(i<ledger.length&&ledger[i].matchupId===id&&['matchup_margin','matchup_theft'].includes(ledger[i].type))group.push(ledger[i++]);
      if(seen.has(id)||allMatchups.has(id))fail('Duplicate matchup settlement; manual review required.');
      seen.add(id);allMatchups.add(id);
      const found=outcomes.get(id), o=found?.relevant;
      if(!o||found.conflict||o.tie||!o.winnerId||!o.loserId||o.winnerId===o.loserId)fail('Missing or conflicting saved matchup outcome.');
      const margins=group.filter(x=>x.type==='matchup_margin'),losses=group.filter(x=>x.type==='matchup_theft'&&x.amount<0),gains=group.filter(x=>x.type==='matchup_theft'&&x.amount>0);
      if(margins.length>1||losses.length!==gains.length||losses.length>1||margins.length+losses.length+gains.length!==group.length)fail('Invalid matchup ledger group.');
      const loss=losses[0],gain=gains[0],margin=margins[0],orig=loss?-units(loss.amount):0;
      if(loss&&(!gain.transferId||loss.transferId!==gain.transferId||gain.playerId!==o.winnerId||loss.playerId!==o.loserId||gain.opponentId!==o.loserId||loss.opponentId!==o.winnerId||units(gain.amount)!==orig||loss.meta?.theftRate!==o.theftRate||gain.meta?.theftRate!==o.theftRate||units(loss.meta?.pregameGold)!==get(actual,o.loserId)||units(gain.meta?.opponentPregameGold)!==get(actual,o.loserId)))fail('Recorded theft pair failed verification.');
      if(margin&&(margin.playerId!==o.winnerId||margin.opponentId!==o.loserId||units(margin.amount)<=0))fail('Invalid margin award.');
      const rate=o.theftRate, a=get(actual,o.loserId), c=get(clean,o.loserId);
      if(typeof rate!=='number'||!Number.isFinite(rate)||rate<0||rate>0.1||units(o.loserPregameGold)!==a||units(o.theftGoldStolen)!==orig||units(o.marginGoldAwarded)!==(margin?units(margin.amount):0))fail('Recorded matchup input mismatch.');
      const calc=b=>Math.min(b,Math.round(((b/10)*rate+Number.EPSILON)*10));
      if(calc(a)!==orig)fail('Recorded theft differs from original calculation.');
      const correct=calc(c);
      if(correct!==orig){changed++;gross+=Math.abs(correct-orig);}
      for(const row of group)applyActual(row);
      if(margin)add(clean,o.winnerId,units(margin.amount));
      add(clean,o.loserId,-correct);add(clean,o.winnerId,correct);reviewed++;
    }
    // A zero-row non-tie could require a new transfer under replay. Fail closed
    // rather than guessing its position; actual ties have no Gold effect.
    for(const [id,{relevant:o,stamp:when}] of outcomes)if(!allMatchups.has(id)&&!o.tie&&typeof when==='string'&&when>='2026-12-12T00:00:00'&&o.marginGoldAwarded===0&&o.theftGoldStolen===0)fail('A zero-transaction matchup requires manual review.');
    const names=new Map((state.players||[]).map(p=>[p.id,p.name]));names.set('YOU',state.youName||'You');
    const wallets=[...new Set([...actual.keys(),...clean.keys()])].sort().map(id=>({id,name:names.get(id)||id,current:get(actual,id)/10,delta:(get(clean,id)-get(actual,id))/10,proposed:get(clean,id)/10})).filter(x=>x.delta!==0);
    if(wallets.reduce((sum,w)=>sum+units(w.delta),0)!==0)fail('Redistribution must net to zero.');
    return {boundary,recoveryBoundary,currentRows:ledger.length,reviewed,changed,gross:gross/10,redistributed:wallets.reduce((sum,w)=>sum+Math.max(0,units(w.delta)),0)/10,wallets};
  }
  function verifyBaseline(state,recovery,preview){
    const prior=recovery?.state, ledger=prior?.goldLedger;
    const reversal=state.goldLedger[preview.recoveryBoundary], backupTime=Date.parse(recovery?.timestamp), reversalTime=Date.parse(reversal?.createdAtISO);
    if(prior?.goldEconomy?.launchedAtISO!=='2026-12-13T02:17:53.484Z'||prior.goldEconomy.launchDateKey!=='2026-12-12'||!Array.isArray(ledger)||ledger.length!==preview.recoveryBoundary||!Number.isFinite(backupTime)||!Number.isFinite(reversalTime)||backupTime>reversalTime||backupTime<Date.parse('2026-12-13T02:17:53.484Z')||ledger.some((r,i)=>!equal(r,state.goldLedger[i])))fail('Independent pre-incident-repair recovery snapshot does not verify. No changes saved.');
  }
  function buildCandidate(state,recovery,approved,nowISO){
    const fresh=plan(state);if(!equal(fresh,approved))fail('Preview changed. Run a fresh preview.');
    verifyBaseline(state,recovery,fresh);
    if(!fresh.wallets.length)fail('No downstream corrections are needed.');
    const now=new Date(nowISO);if(!Number.isFinite(now.getTime()))fail('Invalid correction timestamp.');
    const dateKey=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
    const adjustments=fresh.wallets.map(w=>({id:PREFIX+w.id,type:'manual_adjustment',playerId:w.id,opponentId:'',matchupId:'',seasonId:'',dateKey,createdAtISO:now.toISOString(),amount:w.delta,balanceAfter:w.proposed,meta:{reason:REASON,note:'Net correction of downstream theft amounts from December incident',reviewedMatchups:fresh.reviewed,changedThefts:fresh.changed}}));
    return {candidate:{...state,goldLedger:[...state.goldLedger,...adjustments]},adjustments,preview:fresh};
  }
  const api={plan,verifyBaseline,buildCandidate};global.TaskPointsGoldDownstreamRepair=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
