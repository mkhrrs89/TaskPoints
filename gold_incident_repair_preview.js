;(function installGoldIncidentRepairPreview(global) {
  'use strict';
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);
  const str = value => String(value ?? '').trim();
  const day = value => /^\d{4}-\d{2}-\d{2}$/.test(str(value));
  const canonical = value => Array.isArray(value)
    ? '[' + value.map(canonical).join(',') + ']'
    : value && typeof value === 'object'
      ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
      : JSON.stringify(value);
  const same = (a,b) => canonical(a) === canonical(b);
  const fail = message => { throw new Error(message); };
  const list = (value, field) => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some(x => typeof x !== 'string' || !str(x)))
      fail('Invalid Gold decision list: ' + field);
    return value;
  };
  const union = (...values) => [...new Set(values.flat())];
  const tenth = value => {
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value * 10 - Math.round(value * 10)) > 1e-5)
      fail('Invalid Gold amount. Preview stopped.');
    return Math.round(value * 10);
  };
  function checkLedger(rows) {
    if (!Array.isArray(rows) || !rows.length) fail('A populated Gold Ledger is required.');
    const ids = new Set(), balances = new Map();
    for (const row of rows) {
      const id = str(row?.id), who = str(row?.playerId);
      if (!id || !who || ids.has(id)) fail('Missing or duplicate ledger identity.');
      ids.add(id);
      const next = (balances.get(who) || 0) + tenth(row.amount);
      if (next < 0 || tenth(row.balanceAfter) !== next) fail('A running Gold balance does not reconcile.');
      balances.set(who, next);
    }
    return { ids, balances };
  }
  function checkEconomy(value, label) {
    if (Number(value?.version) !== 1 || !day(value?.launchDateKey) || !Number.isFinite(Date.parse(value?.launchedAtISO)))
      fail(label + ' has invalid launch metadata.');
    for (const key of ['ignoredSameDayMatchupKeys','settledMatchupKeys','ignoredChampionKeys','settledChampionKeys'])
      list(value[key], key);
  }
  const matchKey = id => str(id).startsWith('fallback:') ? str(id) : 'id:' + str(id);
  function plan(state, evidence) {
    if (evidence?.format !== 'taskpoints-gold-incident-evidence-v1') fail('Select the Gold incident evidence JSON, not a full backup.');
    const old = evidence.beforeEconomy, incident = evidence.incidentEconomy, current = state?.goldEconomy;
    checkEconomy(old, 'Pre-incident backup');
    checkEconomy(incident, 'Incident backup');
    checkEconomy(current, 'Current save');
    const reference = evidence.referenceLedger, live = state.goldLedger, n = evidence.beforeLedgerCount;
    if (!Number.isInteger(n) || n < 1 || !Array.isArray(reference) || n > reference.length)
      fail('Invalid reference ledger boundary.');
    checkLedger(reference);
    const {ids, balances} = checkLedger(live);
    if (live.length < reference.length) fail('Current ledger is shorter than the reference. Stop and inspect recovery copies.');
    for (let i=0; i<reference.length; i++) if (!same(reference[i], live[i]))
      fail('Current ledger differs from the reference at row ' + (i+1) + '. No repair proposed.');
    const sameLaunch = (a,b) => a.launchDateKey === b.launchDateKey && a.launchedAtISO === b.launchedAtISO;
    if (!sameLaunch(current, incident) && !sameLaunch(current, old)) fail('Current launch does not match either known backup.');
    if (old.launchDateKey >= incident.launchDateKey) fail('Reference launch dates do not establish the expected incident.');
    const opening = reference.slice(0,n).filter(row => row.type === 'opening_balance');
    if (!opening.length || opening.some(row => row.dateKey !== old.launchDateKey || row.createdAtISO !== old.launchedAtISO)
      || reference.slice(n).some(row => row.type === 'opening_balance')
      || live.slice(reference.length).some(row => row.type === 'opening_balance'))
      fail('Opening balances do not establish the original launch.');
    const oldExcluded = new Set(list(old.ignoredChampionKeys, 'ignoredChampionKeys'));
    const proposed = { ...current, launchedAtISO: old.launchedAtISO, launchDateKey: old.launchDateKey };
    // Restore known pre-incident decisions, preserving later valid decisions.
    proposed.ignoredSameDayMatchupKeys = union(list(old.ignoredSameDayMatchupKeys,'ignoredSameDayMatchupKeys'),
      sameLaunch(current,old) ? list(current.ignoredSameDayMatchupKeys,'ignoredSameDayMatchupKeys') : []);
    proposed.settledMatchupKeys = union(list(old.settledMatchupKeys,'settledMatchupKeys'),
      list(incident.settledMatchupKeys,'settledMatchupKeys'),list(current.settledMatchupKeys,'settledMatchupKeys'));
    const paid = new Set(proposed.settledMatchupKeys);
    for (const row of live) if (['matchup_margin','matchup_theft'].includes(row.type)) {
      if (!str(row.matchupId)) fail('A matchup transaction lacks its identity.');
      const key = matchKey(row.matchupId);
      if (!paid.has(key)) { proposed.settledMatchupKeys.push(key); paid.add(key); }
    }
    proposed.ignoredChampionKeys = union(list(old.ignoredChampionKeys,'ignoredChampionKeys'),
      list(current.ignoredChampionKeys,'ignoredChampionKeys'));
    // Keep evidence of later settlement, even where exclusions now prevent replay.
    proposed.settledChampionKeys = union(list(old.settledChampionKeys,'settledChampionKeys'),
      list(incident.settledChampionKeys,'settledChampionKeys'), list(current.settledChampionKeys,'settledChampionKeys'));
    if (!own(current,'interestRatePercent') && own(old,'interestRatePercent'))
      proposed.interestRatePercent = old.interestRatePercent;
    if (own(old,'interestRatePercent') && (!Number.isFinite(old.interestRatePercent) || old.interestRatePercent < 0))
      fail('Original interest rate is invalid.');
    const decisions = new Map();
    for (const economy of [old,incident,current]) {
      if (!own(economy,'seasonInterestDecisions')) continue;
      if (!Array.isArray(economy.seasonInterestDecisions)) fail('Invalid seasonal interest decisions.');
      for (const decision of economy.seasonInterestDecisions) {
        const key = str(decision?.seasonStartDateKey);
        if (!day(key) || (decisions.has(key) && !same(decisions.get(key),decision)))
          fail('Conflicting seasonal interest decision; review manually.');
        decisions.set(key,decision);
      }
    }
    if (decisions.size) proposed.seasonInterestDecisions = [...decisions.values()];
    const known = new Map(), existingReversals = new Map();
    for (const row of reference.slice(n)) {
      if (row.type === 'champion_bonus' && oldExcluded.has(str(row.seasonId)) && row.dateKey < old.launchDateKey) {
        if (tenth(row.amount) <= 0 || known.has(row.seasonId)) fail('Ambiguous duplicate historical champion bonus.');
        known.set(row.seasonId,row);
      }
    }
    for (const row of live) {
      const reversalOf = str(row?.meta?.reversalOf);
      if (reversalOf) {
        if (existingReversals.has(reversalOf)) fail('Multiple corrections for the same original transaction.');
        existingReversals.set(reversalOf,row);
      }
    }
    const names = new Map((state.players || []).map(p => [str(p.id), str(p.name)]));
    const corrections = [];
    for (const row of known.values()) {
      const reversal = existingReversals.get(row.id);
      const correctionId = 'gold:incident-champion-reversal:' + row.id;
      if (reversal) {
        if (reversal.id !== correctionId || reversal.type !== 'manual_adjustment'
          || reversal.playerId !== row.playerId || reversal.seasonId !== row.seasonId
          || reversal.meta?.reason !== 'gold_incident_historical_champion_reversal'
          || reversal.meta?.originalDateKey !== row.dateKey || tenth(reversal.amount) !== -tenth(row.amount))
          fail('A prior correction conflicts with the proposed reversal.');
        continue;
      }
      if (ids.has(correctionId)) fail('A proposed correction ID already exists.');
      const before = balances.get(row.playerId) || 0;
      const after = before - tenth(row.amount);
      if (after < 0) fail('A direct reversal would create a negative wallet; review manually.');
      balances.set(row.playerId,after);
      corrections.push({id:correctionId, originalId:row.id, playerId:row.playerId,
        name:row.playerId==='YOU'?(str(state.youName)||'You'):(names.get(row.playerId)||row.playerId),
        seasonId:row.seasonId, effectiveOriginalDate:row.dateKey,
        before:before/10,delta:-tenth(row.amount)/10,after:after/10});
    }
    const knownIds = new Set([...known.values()].map(row => row.id));
    const unreviewed = live.slice(reference.length).filter(row => row.type==='champion_bonus'
      && oldExcluded.has(str(row.seasonId)) && !knownIds.has(row.id));
    if (unreviewed.length) fail('Additional historical champion bonuses need review.');
    return {proposedEconomy:proposed, metadataChanged:!same(current,proposed),
      launchBefore:current.launchedAtISO, launchAfter:proposed.launchedAtISO,
      settledBefore:list(current.settledMatchupKeys,'settledMatchupKeys').length,
      settledAfter:proposed.settledMatchupKeys.length,
      excludedBefore:list(current.ignoredChampionKeys,'ignoredChampionKeys').length,
      excludedAfter:proposed.ignoredChampionKeys.length,
      interestBefore:current.interestRatePercent ?? null, interestAfter:proposed.interestRatePercent ?? null,
      referenceRows:reference.length, originalRows:n, currentRows:live.length,
      newerRows:live.length-reference.length, corrections, directGoldDelta:corrections.reduce((v,r)=>v+tenth(r.delta),0)/10,
      playerCount:Array.isArray(state.players)?state.players.length:0};
  }

  // Build an append-only candidate from the exact current save, never from
  // the old export. Caller must independently verify the preview and backup.
  function buildCandidate(state, evidence, approved, nowISO) {
    const fresh = plan(state,evidence);
    if (!approved || !same(approved,fresh)) fail('The repair preview changed. Preview again.');
    if (!fresh.metadataChanged && !fresh.corrections.length) fail('No incident repair is needed.');
    if (!Number.isFinite(Date.parse(nowISO))) fail('Invalid correction timestamp.');
    const now = new Date(nowISO);
    const dateKey = [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
    const adjustments = fresh.corrections.map(c => ({
      id:c.id, type:'manual_adjustment', playerId:c.playerId, opponentId:'', matchupId:'',
      seasonId:c.seasonId, dateKey, createdAtISO:now.toISOString(), amount:c.delta, balanceAfter:c.after,
      meta:{reason:'gold_incident_historical_champion_reversal', reversalOf:c.originalId,
        originalDateKey:c.effectiveOriginalDate, note:'Reverse prelaunch champion award duplicated after storage incident'}
    }));
    const candidate = {...state, goldEconomy:fresh.proposedEconomy, goldLedger:[...state.goldLedger,...adjustments]};
    checkLedger(candidate.goldLedger);
    return {candidate, adjustments, preview:fresh};
  }

  const api = {plan,buildCandidate};
  global.TaskPointsGoldIncidentRepairPreview = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
