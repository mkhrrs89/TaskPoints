(function installTaskPointsStateHotCache(global) {
  'use strict';

  const core = global.TaskPointsCore;
  const storage = global.localStorage;
  if (!core || !storage || core.__stateHotCacheInstalled || typeof core.loadAppState !== 'function') return;
  core.__stateHotCacheInstalled = true;

  const STORAGE_KEY = core.STORAGE_KEY || 'taskpoints_v1';
  const JOURNAL_KEY = core.PENDING_HABIT_DELTAS_KEY || 'taskpoints_pending_habit_deltas_v1';
  const REVISION_KEY = 'taskpoints_state_revision_v1';
  const TRACKED_KEYS = new Set([STORAGE_KEY, JOURNAL_KEY, 'taskpoints_pending_player_edits_v1',
    'taskpoints_pending_flex_completions_v1', 'taskpoints_pending_flex_order_v1',
    'taskpoints_pending_task_mutations_v1', 'taskpoints_pending_inbox_state_v1']);
  const originalLoad = core.loadAppState;
  const originalReadStoredState = core.readTaskPointsStoredState;
  let generation = 0;
  const cachedByMode = new Map();
  let authoritativeReadCache = null;
  let uiProjectionCache = null;
  let storedFieldColdReads = 0;
  let hits = 0;
  let misses = 0;
  let invalidations = 0;
  let defaultHits = 0;
  let readOnlyHits = 0;
  let storedStateHits = 0;
  let storedStateMisses = 0;
  let storedStateCloneFailures = 0;
  let storedFieldHits = 0;
  let storedFieldFallbacks = 0;
  let storedFieldTracedHits = 0;
  const UI_FIELDS = new Set(['tasks', 'inboxMessages', 'notes', 'hourlyWage', 'takeHomeTaxPercent']);

  const clone = (value) => {
    if (typeof global.structuredClone === 'function') return global.structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  };

  function readSmall(key) {
    try { return storage.getItem(key) || ''; }
    catch (_) { return ''; }
  }

  function authoritativeStoragePresent() {
    try { return storage.getItem(STORAGE_KEY) !== null; }
    catch (_) { return false; }
  }

  // A projected read must not trust a revision notification that has not
  // arrived yet (e.g. another tab changed a journal or cleared storage).
  function readTrackedInputs() {
    try { return Array.from(TRACKED_KEYS, key => storage.getItem(key)); }
    catch (_) { return null; }
  }

  function sameTrackedInputs(a, b) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((value, index) => value === b[index]);
  }

  function revisionToken() {
    return `${generation}|${readSmall(REVISION_KEY)}`;
  }

  function invalidate() {
    generation += 1;
    cachedByMode.clear();
    authoritativeReadCache = null;
    uiProjectionCache = null;
    invalidations += 1;
  }

  function cacheMode(args) {
    if (args.length === 0) return 'default';
    if (args.length !== 1) return '';
    const options = args[0];
    if (!options || typeof options !== 'object' || Array.isArray(options)) return '';
    const keys = Object.keys(options);
    if (keys.some((key) => key !== 'syncDerived' && key !== 'persistSync')) return '';
    return options.syncDerived === false && options.persistSync === false ? 'read-only' : '';
  }

  function cloneResult(result) {
    if (!result || typeof result !== 'object') return result;
    try { return clone(result); }
    catch (_) { return null; }
  }

  if (typeof originalReadStoredState === 'function') {
    const cachedRead = function taskPointsHotCachedReadTaskPointsStoredState(...args) {
      const requestedKey = args.length === 0 || args[0] == null || args[0] === ''
        ? STORAGE_KEY
        : String(args[0]);
      if (requestedKey !== STORAGE_KEY) return originalReadStoredState.apply(core, args);

      const token = revisionToken();
      const inputs = readTrackedInputs();
      if (authoritativeReadCache && (authoritativeReadCache.token !== token
        || !sameTrackedInputs(authoritativeReadCache.inputs, inputs))) invalidate();
      if (authoritativeReadCache && inputs?.[0] != null) {
        const copy = cloneResult(authoritativeReadCache.result);
        if (copy !== null) {
          storedStateHits += 1;
          return copy;
        }
        authoritativeReadCache = null;
        storedStateCloneFailures += 1;
      }

      storedStateMisses += 1;
      const result = originalReadStoredState.apply(core, args);
      const explicitFallback = args.length > 1 ? args[1] : undefined;
      const returnedExplicitFallback = args.length > 1 && result === explicitFallback;
      const snapshot = returnedExplicitFallback || !authoritativeStoragePresent() ? null : cloneResult(result);
      if (snapshot !== null && sameTrackedInputs(inputs, readTrackedInputs())) {
        authoritativeReadCache = {
          token: revisionToken(),
          inputs,
          result: snapshot
        };
      }
      return result;
    };
    core.readTaskPointsStoredState = cachedRead;

    // Narrow UI-only copy. Never expose cached state or nested references, and
    // never bypass a newer public reader wrapper (journal/guard extensions).
    core.readTaskPointsStoredUiFields = function readTaskPointsStoredUiFields(fields) {
      if (!Array.isArray(fields) || fields.some(key => !UI_FIELDS.has(key))) {
        throw new TypeError('Unsupported stored UI field');
      }
      const project = state => Object.fromEntries(fields
        .filter(key => Object.prototype.hasOwnProperty.call(state || {}, key))
        .map(key => [key, state[key]]));
      const reader = core.readTaskPointsStoredState;
      // Production installs the task journal before this cache. Its replay is
      // already included in cachedRead's source. Perf tracing can wrap that
      // cached reader later, but an unknown or transforming wrapper must still run.
      let tracedReader = false;
      try {
        tracedReader = global.TaskPointsPerf?.isTransparentStoredStateReader?.(reader, cachedRead) === true;
      } catch (_) {}
      const cached = authoritativeReadCache || uiProjectionCache;
      if (cached) {
        const current = readTrackedInputs();
        const valid = cached.token === revisionToken()
          && current?.[0] != null && sameTrackedInputs(cached.inputs, current);
        if (!valid) {
          // Even fallback through an unknown wrapper must not see stale bytes.
          invalidate();
        } else if (reader === cachedRead || tracedReader) {
          const copy = cloneResult(project(cached.result));
          if (copy !== null) {
            storedFieldHits += 1;
            if (tracedReader) storedFieldTracedHits += 1;
            return copy;
          }
          invalidate();
        }
      }
      // A cold chrome read needs only a few small fields. Avoid filling the
      // full-state cache with an expensive clone of thousands of history rows.
      // The original reader still runs all installed journal replay wrappers.
      // Unknown later wrappers retain their ordinary public-reader contract.
      if (reader === cachedRead || tracedReader) {
        const inputs = readTrackedInputs();
        const token = revisionToken();
        const fallback = {};
        const state = originalReadStoredState.call(core, STORAGE_KEY, fallback);
        storedFieldColdReads += 1;
        const narrow = cloneResult(Object.fromEntries([...UI_FIELDS]
          .filter(key => Object.prototype.hasOwnProperty.call(state || {}, key))
          .map(key => [key, state[key]])));
        if (narrow !== null && state !== fallback && inputs?.[0] != null
          && token === revisionToken() && sameTrackedInputs(inputs, readTrackedInputs())) {
          uiProjectionCache = { token, inputs, result: narrow };
          return clone(project(narrow));
        }
        return clone(project(state));
      }
      storedFieldFallbacks += 1;
      const state = core.readTaskPointsStoredState(STORAGE_KEY, {});
      return clone(project(state));
    };
  }

  core.loadAppState = function taskPointsHotCachedLoadAppState(...args) {
    const mode = cacheMode(args);
    if (!mode) return originalLoad.apply(core, args);

    const token = revisionToken();
    const inputs = readTrackedInputs();
    const cached = cachedByMode.get(mode) || null;
    if (cached && cached.token === token && inputs?.[0] != null
      && sameTrackedInputs(cached.inputs, inputs)) {
      const copy = cloneResult(cached.result);
      if (copy !== null) {
        hits += 1;
        if (mode === 'default') defaultHits += 1;
        if (mode === 'read-only') readOnlyHits += 1;
        return copy;
      }
      cachedByMode.delete(mode);
    }

    misses += 1;
    const result = originalLoad.apply(core, args);
    const postToken = revisionToken();
    const snapshot = cloneResult(result);
    // A load can repair storage itself. Only memoize when the same input
    // bytes were present throughout; otherwise the next load must revalidate.
    if (snapshot !== null && inputs?.[0] != null
      && sameTrackedInputs(inputs, readTrackedInputs())) cachedByMode.set(mode, { token: postToken, inputs, result: snapshot });
    else cachedByMode.delete(mode);
    return result;
  };

  function installStorageInvalidation() {
    // Phase 2 may already have instance-level Storage wrappers. Wrap whatever
    // methods are active now so a successful authoritative write invalidates
    // this cache regardless of whether the browser uses instance or prototype
    // dispatch for Storage methods.
    try {
      if (!storage.__taskPointsStateHotCacheInstanceHooks) {
        const priorSet = storage.setItem.bind(storage);
        const priorRemove = storage.removeItem.bind(storage);
        const guardedSet = function taskPointsHotCacheInstanceSetItem(key, value) {
          const tracked = TRACKED_KEYS.has(String(key));
          const result = priorSet(key, value);
          if (tracked) invalidate();
          return result;
        };
        const guardedRemove = function taskPointsHotCacheInstanceRemoveItem(key) {
          const tracked = TRACKED_KEYS.has(String(key));
          const result = priorRemove(key);
          if (tracked) invalidate();
          return result;
        };
        storage.setItem = guardedSet;
        storage.removeItem = guardedRemove;
        if (storage.setItem === guardedSet && storage.removeItem === guardedRemove) {
          Object.defineProperty(storage, '__taskPointsStateHotCacheInstanceHooks', { value: true, configurable: true });
          return;
        }
      } else return;
    } catch (_) {}

    const prototype = global.Storage?.prototype;
    if (!prototype || prototype.__taskPointsStateHotCacheHooks) return;
    try {
      Object.defineProperty(prototype, '__taskPointsStateHotCacheHooks', { value: true, configurable: true });
    } catch (_) { return; }

    if (typeof prototype.setItem === 'function') {
      const priorSet = prototype.setItem;
      prototype.setItem = function taskPointsHotCacheSetItem(key, value) {
        const tracked = this === storage && TRACKED_KEYS.has(String(key));
        const result = priorSet.apply(this, arguments);
        if (tracked) invalidate();
        return result;
      };
    }

    if (typeof prototype.removeItem === 'function') {
      const priorRemove = prototype.removeItem;
      prototype.removeItem = function taskPointsHotCacheRemoveItem(key) {
        const tracked = this === storage && TRACKED_KEYS.has(String(key));
        const result = priorRemove.apply(this, arguments);
        if (tracked) invalidate();
        return result;
      };
    }
  }

  installStorageInvalidation();
  global.addEventListener?.('storage', (event) => {
    if (event?.storageArea && event.storageArea !== storage) return;
    if (event?.key === null || TRACKED_KEYS.has(String(event?.key || ''))) invalidate();
  });
  global.addEventListener?.('taskpoints:state-revision', invalidate);

  core.clearStateHotCache = invalidate;
  core.getStateHotCacheStatus = () => ({
    installed: true,
    cacheReady: cachedByMode.size > 0 || authoritativeReadCache !== null || uiProjectionCache !== null,
    cachedModes: Array.from(cachedByMode.keys()),
    authoritativeReadCached: authoritativeReadCache !== null,
    generation,
    hits,
    defaultHits,
    readOnlyHits,
    misses,
    storedStateHits,
    storedStateMisses,
    storedStateCloneFailures,
    storedFieldHits,
    storedFieldFallbacks,
    storedFieldTracedHits,
    storedFieldColdReads,
    invalidations
  });
})(typeof window !== 'undefined' ? window : globalThis);

;(function installTournamentFirstPaintGuard(global) {
  'use strict';

  const pathname = String(global.location?.pathname || '').replace(/\/+$/, '');
  if (!(pathname === '/tournament' || pathname.endsWith('/tournament.html'))) return;

  const document = global.document;
  if (!document?.createElement || document.getElementById('tpTournamentFirstPaintGuard')) return;

  const style = document.createElement('style');
  style.id = 'tpTournamentFirstPaintGuard';
  style.textContent = `
    @keyframes tpTournamentScaffoldFallbackReveal {
      to { visibility: visible; }
    }
    #tournamentBracket[data-bracket-format="official_34_player_championship"] {
      visibility: hidden;
      animation: tpTournamentScaffoldFallbackReveal 0s linear 3s forwards;
    }
  `;
  (document.head || document.documentElement)?.appendChild(style);
})(typeof window !== 'undefined' ? window : globalThis);

;(function installTournamentCompactVisual(global) {
  'use strict';

  const pathname = String(global.location?.pathname || '').replace(/\/+$/, '');
  if (!(pathname === '/tournament' || pathname.endsWith('/tournament.html'))) return;

  const document = global.document;
  if (!document?.createElement || document.getElementById('tpTournamentCompactVisual')) return;

  const style = document.createElement('style');
  style.id = 'tpTournamentCompactVisual';
  style.textContent = `
    body.tp-tournament-bracket-refresh section.glass:has(#tournamentBracket) {
      padding: 10px 8px 8px !important;
    }

    body.tp-tournament-bracket-refresh .tournament-bracket-scroll {
      margin: 0 !important;
      padding: 4px 0 8px !important;
      background: #071016 !important;
      background-image: none !important;
    }

    body #tournamentBracket[data-bracket-format="dynamic_current_season"] {
      --tp-classic-column-gap: 62px !important;
      padding: .15rem .15rem .65rem !important;
      background: rgba(3, 13, 19, .9) !important;
      background-image: none !important;
      background-size: auto !important;
    }

    @media (max-width: 767px) {
      body #tournamentBracket[data-bracket-format="dynamic_current_season"] {
        --tp-classic-column-gap: 58px !important;
        padding-left: .1rem !important;
        padding-right: .1rem !important;
      }

      body.tp-tournament-bracket-refresh .tournament-bracket-scroll {
        padding-bottom: 5px !important;
      }
    }
  `;
  (document.head || document.documentElement)?.appendChild(style);

  const BASELINE_Y = 84;
  const VERTICAL_SCALE = 0.79;
  let observedBracket = null;
  let observer = null;
  let lastFirstSeries = null;

  function compact(bracket) {
    if (!bracket || bracket.getAttribute('data-bracket-format') !== 'dynamic_current_season') return;
    const series = Array.from(bracket.querySelectorAll('.tp-classic-series'));
    const firstSeries = series[0] || null;
    if (!firstSeries || firstSeries === lastFirstSeries) return;
    lastFirstSeries = firstSeries;

    let maxTop = BASELINE_Y;
    series.forEach((node) => {
      const currentTop = Number.parseFloat(node.style.top || '');
      if (!Number.isFinite(currentTop)) return;
      const compactTop = BASELINE_Y + ((currentTop - BASELINE_Y) * VERTICAL_SCALE);
      node.style.top = `${compactTop.toFixed(2)}px`;
      maxTop = Math.max(maxTop, compactTop);
    });

    const stageHeight = Math.ceil(maxTop + 160);
    bracket.querySelectorAll('.tp-classic-round-stage').forEach((stage) => {
      stage.style.height = `${stageHeight}px`;
    });
  }

  function observeBracket() {
    const bracket = document.getElementById('tournamentBracket');
    if (!bracket) return false;
    if (bracket !== observedBracket) {
      observer?.disconnect?.();
      observedBracket = bracket;
      observer = new MutationObserver(() => compact(bracket));
      observer.observe(bracket, { childList: true });
    }
    compact(bracket);
    return true;
  }

  if (!observeBracket()) {
    document.addEventListener('DOMContentLoaded', observeBracket, { once: true });
  }
})(typeof window !== 'undefined' ? window : globalThis);
