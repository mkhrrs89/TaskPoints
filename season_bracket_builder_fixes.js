(function (global) {
  'use strict';

  const api = global.TaskPointsBracketBuilder;
  if (!api || api.__reviewFixesApplied) return;

  const originalNormalize = api.normalizeConfig.bind(api);
  const originalValidate = api.validateConfig.bind(api);
  const originalBuild = api.buildConfiguredTournament.bind(api);
  const originalLock = api.lockConfiguredSeasonBracket.bind(api);

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function requestedEntrantCount(config, availableSeeds) {
    const requested = Math.max(2, Math.floor(Number(config?.entrantCount) || 2));
    const available = Array.isArray(availableSeeds) && availableSeeds.length
      ? availableSeeds.length
      : requested;
    return Math.min(requested, Math.max(2, available));
  }

  function normalizeConfig(config, availableSeeds = []) {
    const incoming = clone(config || {});
    if (incoming.presetId === api.CALENDAR_PRESET_ID) return originalNormalize(incoming, availableSeeds);
    const entrantCount = requestedEntrantCount(incoming, availableSeeds);
    const useSeasonTwoPreset = incoming.presetId === api.SEASON_TWO_PRESET_ID && entrantCount >= 60;
    const useSeasonThreePreset = incoming.presetId === api.SEASON_THREE_PRESET_ID && entrantCount >= 60;
    const useSeasonFourPreset = incoming.presetId === api.SEASON_FOUR_PRESET_ID && entrantCount >= 60;
    const generated = useSeasonFourPreset
      ? api.createSeasonFourPreset()
      : useSeasonThreePreset
      ? api.createSeasonThreePreset(incoming)
      : (useSeasonTwoPreset
        ? api.createSeasonTwoPreset(incoming)
        : api.createGenericConfig({ ...incoming, entrantCount }));

    const merged = {
      ...incoming,
      ...generated,
      entrantCount: generated.entrantCount
    };

    if (Array.isArray(incoming.rounds) && incoming.rounds.length === generated.rounds.length) {
      merged.rounds = incoming.rounds;
    }

    return originalNormalize(merged, availableSeeds);
  }

  function validateConfig(config, availableSeeds = []) {
    const normalized = normalizeConfig(config, availableSeeds);
    const result = originalValidate(normalized, availableSeeds);
    const errors = Array.isArray(result.errors) ? result.errors.slice() : [];

    if (
      normalized.presetId === api.SEASON_TWO_PRESET_ID
      && (normalized.startDate !== '2026-08-01' || normalized.endDate !== '2026-08-31')
    ) {
      const message = 'The Season 2 preset is only available for the August 1–31, 2026 championship.';
      if (!errors.includes(message)) errors.push(message);
    }

    if (
      normalized.presetId === api.SEASON_THREE_PRESET_ID
      && (normalized.startDate !== '2026-10-01' || normalized.endDate !== '2026-10-31')
    ) {
      const message = 'The Season 3 preset is only available for the October 1–31, 2026 championship.';
      if (!errors.includes(message)) errors.push(message);
    }

    if (normalized.presetId === api.SEASON_FOUR_PRESET_ID) {
      const expected = api.createSeasonFourPreset();
      if (normalized.startDate !== expected.startDate || normalized.endDate !== expected.endDate
          || normalized.rounds.length !== expected.rounds.length
          || normalized.rounds.some((round, index) => Object.keys(expected.rounds[index]).some(key => round[key] !== expected.rounds[index][key]))) {
        errors.push('Season 4 must use the December 1–31, 2026 championship schedule.');
      }
    }

    return {
      ...result,
      ok: errors.length === 0,
      config: normalized,
      errors
    };
  }

  function isSeasonThreeSeason(season) {
    const id = String(season?.id || '').toLowerCase();
    const label = String(season?.label || '').toLowerCase();
    return season?.monthKey === '2026-10'
      || /(?:^|_)season_3(?:_|$)/.test(id)
      || id.includes('2026-10')
      || id.includes('october_2026')
      || label.includes('october 2026');
  }

  function enableLockedSeasonMatchupControl(result) {
    if (!result?.ok || !result.season) return result;
    const season = {
      ...result.season,
      meta: {
        ...(result.season.meta || {}),
        seasonMatchupControlEnabled: true
      }
    };
    const state = result.state && typeof result.state === 'object'
      ? { ...result.state, currentSeason: season }
      : result.state;
    return { ...result, season, state };
  }

  api.normalizeConfig = normalizeConfig;
  api.validateConfig = validateConfig;

  api.buildConfiguredTournament = function buildConfiguredTournament(seeds, config, options = {}) {
    const validation = validateConfig(config, seeds);
    if (!validation.ok) {
      return {
        ok: false,
        config: validation.config,
        errors: validation.errors,
        warnings: validation.warnings || [],
        bracket: null,
        series: {}
      };
    }
    return originalBuild(seeds, validation.config, options);
  };

  api.lockConfiguredSeasonBracket = function lockConfiguredSeasonBracket(state, config, options = {}) {
    const season = state?.currentSeason || null;
    const seeds = season?.seeds || [];
    const validation = validateConfig(config, seeds);
    if ((season?.id === 'season_4_december_2026' || season?.monthKey === '2026-12')
        && validation.config?.presetId !== api.SEASON_FOUR_PRESET_ID) {
      return { ok: false, error: 'invalid_config', state, config: validation.config,
        errors: ['Season 4 requires the December 60-player preset.'], warnings: validation.warnings || [] };
    }
    if (isSeasonThreeSeason(season) && validation.config?.presetId !== api.SEASON_THREE_PRESET_ID) {
      return {
        ok: false,
        error: 'invalid_config',
        state,
        config: validation.config,
        errors: ['Season 3 is fixed to the top 60 ranked seeds and must use the Season 3 60-player preset.'],
        warnings: validation.warnings || []
      };
    }
    if (!validation.ok) {
      return {
        ok: false,
        error: 'invalid_config',
        state,
        config: validation.config,
        errors: validation.errors,
        warnings: validation.warnings || []
      };
    }
    return enableLockedSeasonMatchupControl(originalLock(state, validation.config, options));
  };

  api.__reviewFixesApplied = true;
  global.TaskPointsBracketBuilderFixes = {
    normalizeConfig,
    validateConfig,
    isSeasonThreeSeason,
    enableLockedSeasonMatchupControl
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.TaskPointsBracketBuilderFixes;
  }
})(typeof window !== 'undefined' ? window : globalThis);
