;(function installTaskPointsSeasonFourTournamentRollover(global) {
  'use strict';
  if (global.TaskPointsSeasonFourTournamentRollover?.installed) return;
  const core = global.TaskPointsCore;
  const builder = global.TaskPointsBracketBuilder;
  const october = global.TaskPointsSeasonThreeTournamentRollover;
  if (!core || !builder || !october) return;

  const SEASON_ID = 'season_4_december_2026';
  const START = '2026-12-01';
  const END = '2026-12-31';
  const QUALIFICATION_START = '2026-11-01';
  const isSeasonFour = season => season?.id === SEASON_ID || season?.monthKey === '2026-12';

  function ensureSeasonFourTournamentRollover(input, options = {}) {
    const original = core.normalizeState(input || {});
    const day = String(options.effectiveDateKey || core.todayKey()).slice(0, 10);
    const nowISO = options.nowISO || new Date().toISOString();
    const stop = (reason, ok = true, extra = {}) => ({ ok, changed: false, reason, state: original, ...extra });
    if (day < START || day > END) return stop('outside_december_window');
    if ((original.seasonHistory || []).some(isSeasonFour)) return stop('season4_already_archived');
    let state = original;
    let prior = state.currentSeason;
    if (isSeasonFour(prior) && prior.status !== 'preview') return stop('season4_already_official');
    // Never replace an unfinished or unrelated tournament.
    if (prior && !isSeasonFour(prior) && (!october.isSeasonThree(prior)
        || !['champion_crowned','finalized'].includes(prior.status))) return stop('prior_season_not_ready');
    const preview = isSeasonFour(prior) ? prior : null;
    const qualification = october.finalQualificationSeeds(state, preview, QUALIFICATION_START, START);
    if (qualification.seeds.length < 60) return stop('insufficient_qualifiers', false,
      { required: 60, available: qualification.seeds.length });
    let archive = null;
    if (prior && !preview) {
      const champion = core.getSeasonChampionFromFinals(prior);
      if (!champion?.playerId || !core.canFinalizeSeason(prior, state, day)) return stop('prior_finals_not_verified', false);
      const finalized = core.finalizeCurrentSeason(state, { dateKey: day });
      if (!finalized?.ok || !finalized.archiveEntry || !finalized.state
          || finalized.archiveEntry.championSummary?.championId !== champion.playerId) {
        return stop('prior_archive_failed', false);
      }
      archive = finalized.archiveEntry;
      state = finalized.state;
    }
    const draft = core.createEmptySeasonDraft({
      id: SEASON_ID, name: 'Season 4', label: 'December 2026 TaskPoints Championship',
      monthKey: '2026-12', month: '2026-12', startDate: START, endDate: END,
      startDateKey: START, endDateKey: END, status: 'preview', seedMode: 'auto',
      seedRankingScope: 'season4', playerPool: qualification.playerPool, seeds: qualification.seeds,
      warnings: qualification.warnings, createdAtISO: preview?.createdAtISO || nowISO, updatedAtISO: nowISO,
      meta: { previewOnly: true, qualificationFieldSize: 60, qualificationRule: 'top_60_season4_rankings',
        qualificationWindowStart: QUALIFICATION_START, qualificationWindowEnd: '2026-11-30' }
    });
    const locked = builder.lockConfiguredSeasonBracket(
      { ...state, currentSeason: draft, latestSeasonId: SEASON_ID },
      builder.createSeasonFourPreset(), { nowISO });
    if (!locked?.ok || !locked.state || !locked.season) return stop('season4_lock_failed', false);
    const season = { ...locked.season, seedMode: 'auto', seedRankingScope: 'season4',
      meta: { ...locked.season.meta, seasonMatchupControlEnabled: true, seedsLocked: true,
        season4AutoRollover: true, season4AutoRolloverDateKey: day } };
    let next = core.normalizeState({ ...locked.state, currentSeason: season, latestSeasonId: SEASON_ID });
    let materializedCount = 0;
    let warnings = [];
    if (options.materialize !== false && typeof core.materializeSeasonSlateMatchupsForDate === 'function') {
      // Existing slate protection keeps recorded games and ledger settlements intact.
      const result = core.materializeSeasonSlateMatchupsForDate(next, day, { ...options, nowISO, todayDateKey: day });
      if (result?.state) next = result.state;
      materializedCount = Number(result?.materializedCount) || 0;
      warnings = result?.warnings || [];
    }
    return { ok: true, changed: true, reason: 'season4_started', state: next, season: next.currentSeason,
      archivedPriorSeason: archive, tournamentSeedCount: next.currentSeason?.seeds?.length, materializedCount, warnings };
  }

  function persistAutomaticRollover(options = {}) {
    const day = String(options.effectiveDateKey || core.todayKey()).slice(0,10);
    if (day < START || day > END) return { ok: true, changed: false, reason: 'outside_december_window' };
    // No authoritative data, no write. A new/empty or recovering device must not create a tournament.
    if (!global.localStorage?.getItem(core.STORAGE_KEY || 'taskpoints_v1')) return { ok:false, changed:false, reason:'no_saved_state' };
    const loaded = core.loadAppState({ syncDerived: false, persistSync: false });
    const result = ensureSeasonFourTournamentRollover(loaded?.state || loaded, options);
    if (!result.changed) return result;
    const saved = core.saveStateSnapshot(result.state, {
      storageKey: core.STORAGE_KEY || 'taskpoints_v1', immediateWrite: true,
      savePath: 'season4-december-auto-rollover'
    });
    if (!saved?.state || saved.skipped || saved.blockedByQuotaCircuit
        || saved.state.currentSeason?.id !== SEASON_ID) return { ...result, ok:false, persisted:false, reason:'save_not_verified' };
    return { ...result, state:saved.state, season:saved.state.currentSeason, persisted:true };
  }

  const api = { installed:true, SEASON_ID, START, END, QUALIFICATION_START,
    isSeasonFour, ensureSeasonFourTournamentRollover, persistAutomaticRollover };
  global.TaskPointsSeasonFourTournamentRollover = api;
  core.ensureSeasonFourTournamentRollover = ensureSeasonFourTournamentRollover;
  if (global.document) {
    try {
      // The Inbox badge has already decoded the primary on Home. Avoid a
      // second full load and normalization for an already official season.
      // Home still runs its ordinary guarded load and Gold reconciliation.
      const gate = global.__tpMobileBootCoordinator;
      const alreadyOfficial = gate && !gate.isRevealed?.() && core.isOfficialStartupSeason?.(
        global.localStorage?.getItem(core.STORAGE_KEY || 'taskpoints_v1'), SEASON_ID
      );
      if (!alreadyOfficial) persistAutomaticRollover();
    }
    catch (error) { console.error('Season 4 automatic December rollover failed', error); }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
