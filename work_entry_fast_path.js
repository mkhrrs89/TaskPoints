;(function installTaskPointsWorkEntryFastPath(global) {
  'use strict';

  if (global.TaskPointsWorkEntryFastPath?.installed) return;

  const VERSION = 5;
  const MAX_INSTALL_ATTEMPTS = 240;
  const INSTALL_RETRY_MS = 50;
  const POST_COMMIT_QUIET_MS = 3200;
  const QUIET_PULSE_MS = 450;
  const RECONCILE_RECHECK_MS = 650;
  const RECONCILE_IDLE_TIMEOUT_MS = 12000;
  const core = global.TaskPointsCore;

  if (!core) return;

  const originals = {};
  const wrapped = new Set();
  const counters = {
    installs: 0,
    fastCommits: 0,
    suppressedFullSaves: 0,
    journaledCompletionUpserts: 0,
    unchangedCommits: 0,
    fallbacks: 0,
    fallbackFullSaves: 0,
    maintenanceQuietPulses: 0,
    targetedRenders: 0,
    renderFallbacks: 0,
    canonicalReconciles: 0,
    canonicalReconcileDeferrals: 0
  };

  let installed = false;
  let installAttempts = 0;
  let installTimer = null;
  let quietTimer = null;
  let quietUntil = 0;
  let reconcileTimer = null;
  let reconcileIdleId = null;
  let reconcileIdleUsesTimeout = false;
  let canonicalReconcilePending = false;

  function now() {
    return Number(global.performance?.now?.()) || Date.now();
  }

  function perfMark(name, detail = {}) {
    try { global.TaskPointsPerf?.mark?.(name, detail); } catch (_) {}
  }

  function homeState() {
    // Prefer Home's explicit live-state getter. A top-level `let state` is
    // not guaranteed to be exposed by window or indirect eval.
    const live = global.TaskPointsWorkEntryAccess?.getState?.();
    if (live && typeof live === 'object') return live;
    if (global.__tpWorkEntryStateForTest && typeof global.__tpWorkEntryStateForTest === 'object') {
      return global.__tpWorkEntryStateForTest;
    }
    if (global.state && typeof global.state === 'object') return global.state;
    try {
      return typeof global.eval === 'function'
        ? global.eval('typeof state !== "undefined" ? state : null')
        : null;
    } catch (_) {
      return null;
    }
  }

  function clone(value) {
    if (value == null) return value;
    if (typeof global.structuredClone === 'function') {
      try { return global.structuredClone(value); } catch (_) {}
    }
    return JSON.parse(JSON.stringify(value));
  }

  function isScwmCompletion(entry) {
    if (!entry || typeof entry !== 'object') return false;
    const title = String(entry.title || '');
    return entry.source === 'work'
      || title.startsWith('Work Score')
      || title.startsWith('Sleep Score')
      || title.startsWith('Calories')
      || title.startsWith('Mood Score');
  }

  function fingerprint(entry) {
    try { return JSON.stringify(entry); }
    catch (_) { return null; }
  }

  function snapshotScwmRows() {
    const state = homeState();
    if (!state || !Array.isArray(state.completions)) return null;
    const rows = new Map();
    for (const entry of state.completions) {
      if (!isScwmCompletion(entry) || entry.id == null) continue;
      rows.set(String(entry.id), fingerprint(entry));
    }
    return rows;
  }

  function changedScwmRows(before) {
    const state = homeState();
    if (!before || !state || !Array.isArray(state.completions)) return [];
    const changed = [];
    for (const entry of state.completions) {
      if (!isScwmCompletion(entry) || entry.id == null) continue;
      const id = String(entry.id);
      if (!before.has(id) || before.get(id) !== fingerprint(entry)) changed.push(entry);
    }
    return changed;
  }

  function noteInteraction() {
    try { core.noteStorageUserInteraction?.(); } catch (_) {}
    try { global.TaskPointsHomeIdleQueue?.noteInteraction?.(); } catch (_) {}
    counters.maintenanceQuietPulses += 1;
  }

  function stopQuietGuard() {
    if (quietTimer != null) global.clearTimeout?.(quietTimer);
    quietTimer = null;
    quietUntil = 0;
  }

  function holdMaintenanceQuiet() {
    stopQuietGuard();
    quietUntil = now() + POST_COMMIT_QUIET_MS;
    const pulse = () => {
      quietTimer = null;
      noteInteraction();
      const remaining = quietUntil - now();
      if (remaining <= 0) {
        quietUntil = 0;
        return;
      }
      quietTimer = global.setTimeout?.(pulse, Math.min(QUIET_PULSE_MS, Math.max(40, remaining))) || null;
    };
    pulse();
  }

  function workEditorVisible() {
    const modal = global.document?.getElementById?.('workEditModal');
    if (!modal) return false;
    if (modal.hidden === true || modal.classList?.contains?.('hidden')) return false;
    return modal.getAttribute?.('aria-hidden') !== 'true';
  }

  function maintenanceQuiet() {
    if (workEditorVisible()) return false;
    try {
      return typeof core.isStorageMaintenanceQuiet !== 'function'
        || core.isStorageMaintenanceQuiet() === true;
    } catch (_) {
      return false;
    }
  }

  function cancelCanonicalReconcile() {
    if (reconcileTimer != null) global.clearTimeout?.(reconcileTimer);
    reconcileTimer = null;
    if (reconcileIdleId != null) {
      if (reconcileIdleUsesTimeout) global.clearTimeout?.(reconcileIdleId);
      else global.cancelIdleCallback?.(reconcileIdleId);
    }
    reconcileIdleId = null;
    reconcileIdleUsesTimeout = false;
  }

  function runCanonicalReconcile() {
    reconcileIdleId = null;
    reconcileIdleUsesTimeout = false;
    if (!canonicalReconcilePending || global.document?.hidden) return false;
    if (!maintenanceQuiet()) {
      counters.canonicalReconcileDeferrals += 1;
      reconcileTimer = global.setTimeout?.(attemptCanonicalReconcile, RECONCILE_RECHECK_MS) || null;
      return false;
    }

    canonicalReconcilePending = false;
    const control = global.TaskPointsHomeTargetedRenderControl;
    if (typeof control?.reconcileNow !== 'function') return false;
    try {
      control.reconcileNow();
      counters.canonicalReconciles += 1;
      perfMark('workEntry.canonicalStatsReconciled', {});
      return true;
    } catch (error) {
      canonicalReconcilePending = true;
      counters.canonicalReconcileDeferrals += 1;
      reconcileTimer = global.setTimeout?.(attemptCanonicalReconcile, RECONCILE_RECHECK_MS) || null;
      return false;
    }
  }

  function attemptCanonicalReconcile() {
    reconcileTimer = null;
    if (!canonicalReconcilePending || global.document?.hidden) return false;
    if (!maintenanceQuiet()) {
      counters.canonicalReconcileDeferrals += 1;
      reconcileTimer = global.setTimeout?.(attemptCanonicalReconcile, RECONCILE_RECHECK_MS) || null;
      return false;
    }

    if (typeof global.requestIdleCallback === 'function') {
      reconcileIdleUsesTimeout = false;
      reconcileIdleId = global.requestIdleCallback(runCanonicalReconcile, { timeout: RECONCILE_IDLE_TIMEOUT_MS });
    } else {
      reconcileIdleUsesTimeout = true;
      reconcileIdleId = global.setTimeout?.(runCanonicalReconcile, 0) || null;
    }
    return true;
  }

  function scheduleCanonicalReconcile() {
    canonicalReconcilePending = true;
    cancelCanonicalReconcile();
    reconcileTimer = global.setTimeout?.(attemptCanonicalReconcile, POST_COMMIT_QUIET_MS) || null;
  }

  function refreshWorkUi() {
    try {
      if (typeof global.refreshScoreV2UI === 'function') {
        global.refreshScoreV2UI();
      } else {
        if (typeof global.renderScoreDashboardV2_Skeleton !== 'function' || typeof global.renderScoreV2RecentGrid !== 'function') {
          throw new Error('SCWM renderers unavailable');
        }
        global.renderScoreDashboardV2_Skeleton();
        global.renderScoreV2RecentGrid();
      }

      const control = global.TaskPointsHomeTargetedRenderControl;
      if (typeof control?.refreshLiveScorePanels !== 'function') throw new Error('targeted Home score refresh unavailable');
      if (control.refreshLiveScorePanels({ includeYesterday: true }) === false) {
        throw new Error('targeted Home score refresh failed');
      }

      scheduleCanonicalReconcile();
      counters.targetedRenders += 1;
      perfMark('workEntry.targetedRender', {});
      return true;
    } catch (error) {
      counters.renderFallbacks += 1;
      perfMark('workEntry.targetedRenderFallback', { message: String(error?.message || error) });
      return false;
    }
  }

  function fastPathReady() {
    if (typeof global.save !== 'function') return false;
    if (typeof core.journalTaskMutation !== 'function') return false;
    if (typeof core.assertTaskMutationJournalWritable !== 'function') return false;
    // Checking eligibility must not serialize every Work/Sleep/Calories/Mood
    // completion. runFastCommit() already captures and fingerprints that
    // exact before-image after the journal-writable preflight, so running
    // snapshotScwmRows() here doubled expensive JSON work on each save.
    // Keep the same unavailable-state fallback without a second full scan.
    return Array.isArray(homeState()?.completions);
  }

  function saveFallback(originalSave, reason, requireConfirmedSave = false) {
    counters.fallbacks += 1;
    perfMark('workEntry.fastPathFallback', { reason });
    if (typeof originalSave !== 'function') return false;
    try {
      const outcome = originalSave.call(global, 'work-entry-fast-path-fallback', {
        userInitiated: true,
        immediateWrite: true,
        workEntryFastPathFallbackReason: reason
      });
      // SCWM's UI layer may postpone its ordinary full save until after paint.
      // That is unsafe as the *only* fallback if the durable journal failed.
      // Flush only that pending SCWM save; all successful journal paths stay fast.
      const scwm = global.TaskPointsScwmInteractionFastPath;
      const pending = scwm?.getStatus?.().pendingSave === true;
      if (pending && scwm.flush?.() !== true) {
        throw new Error('TaskPoints SCWM fallback save could not be flushed');
      }
      // Work's editor now requires a real persistence acknowledgment, not an
      // optimistic no-op. Older SCWM callers retain their existing behavior.
      if (requireConfirmedSave && !pending && outcome !== true) {
        throw new Error('TaskPoints Work fallback save did not confirm durable persistence');
      }
      counters.fallbackFullSaves += 1;
      return true;
    } catch (error) {
      console.error('TaskPoints Work entry fallback save failed', error);
      return false;
    }
  }

  function journalRows(rows) {
    // Prefer a single synchronous localStorage journal write per logical
    // Work/SCWM action. A failed batch must go straight to the existing
    // confirmed full-save fallback, never a partial per-row retry.
    if (typeof core.journalTaskCompletionBatch === 'function') {
      const completeRows = rows.map((entry) => clone(entry));
      core.journalTaskCompletionBatch(completeRows);
      counters.journaledCompletionUpserts += completeRows.length;
      return;
    }
    // Preserve older hosts and integrations that do not have the new V2
    // branch batch journal API; no existing feature is removed.
    for (const entry of rows) {
      core.journalTaskMutation({ completionUpsert: clone(entry) });
      counters.journaledCompletionUpserts += 1;
    }
  }

  function runFastCommit(name, original, thisArg, args) {
    let before;
    try {
      core.assertTaskMutationJournalWritable();
      before = snapshotScwmRows();
    } catch (_) {
      return original.apply(thisArg, args);
    }
    if (!before) return original.apply(thisArg, args);

    const priorSave = global.save;
    const priorRenderAll = global.renderAll;
    if (typeof priorSave !== 'function') return original.apply(thisArg, args);

    let saveCalls = 0;
    let commitResolved = false;
    let fastCommitSucceeded = false;
    let directRenderRequested = false;
    const isWorkCommit = name === 'submitWorkEditModal' || name === 'saveWorkScore';
    let workSaveHandled = false;
    let workSaveConfirmed = false;

    const suppressedSave = function suppressedWorkEntryFullSave() {
      saveCalls += 1;
      counters.suppressedFullSaves += 1;
      if (!isWorkCommit) return undefined;

      // The Work editor checks save() synchronously. Journal the final row
      // *before* returning true; the old deferred journal caused false failure
      // alerts and left the editor open even after a successful write.
      if (workSaveHandled) return workSaveConfirmed;
      workSaveHandled = true;
      let changed = changedScwmRows(before);
      if (!changed.length) {
        // An unchanged Work edit is still a real Save action. Re-journal its
        // known current row as an explicit durable acknowledgment, rather
        // than compressing the entire app merely because the values match.
        // The Home getter guarantees the row belongs to the live state.
        const currentWorkRow = global.TaskPointsWorkEntryAccess?.getEditedRow?.(name);
        const currentState = homeState();
        if (currentWorkRow?.id && Array.isArray(currentState?.completions)
          && currentState.completions.some(row => row === currentWorkRow)
          && isScwmCompletion(currentWorkRow)) {
          changed = [currentWorkRow];
          counters.unchangedCommits += 1;
          perfMark('workEntry.unchangedRowRejournal', { name, id: String(currentWorkRow.id) });
        } else {
          // Without a validated current Work row, preserve the original
          // fully confirmed save fallback, never report an unverified success.
          workSaveConfirmed = saveFallback(priorSave, 'work-no-change', true);
          return workSaveConfirmed;
        }
      }
      try {
        journalRows(changed);
        workSaveConfirmed = true;
        fastCommitSucceeded = true;
        counters.fastCommits += 1;
        perfMark('workEntry.fastCommitJournaled', {
          name,
          changedRows: changed.length,
          suppressedSaveCalls: saveCalls
        });
      } catch (error) {
        console.warn('TaskPoints could not journal the Work entry; falling back to a confirmed full save.', error);
        workSaveConfirmed = saveFallback(priorSave, 'journal-write-failed', true);
      }
      return workSaveConfirmed;
    };

    const targetedRender = function targetedWorkEntryRender() {
      if (!commitResolved) {
        directRenderRequested = true;
        return undefined;
      }
      if (fastCommitSucceeded && refreshWorkUi()) return true;
      return typeof priorRenderAll === 'function' ? priorRenderAll.apply(this, arguments) : undefined;
    };

    perfMark('workEntry.fastCommitStart', { name });
    noteInteraction();
    global.save = suppressedSave;
    if (typeof priorRenderAll === 'function') global.renderAll = targetedRender;

    let result;
    try {
      result = original.apply(thisArg, args);
    } catch (error) {
      if (global.save === suppressedSave) global.save = priorSave;
      if (global.renderAll === targetedRender) global.renderAll = priorRenderAll;
      throw error;
    } finally {
      if (global.save === suppressedSave) global.save = priorSave;
      if (global.renderAll === targetedRender) global.renderAll = priorRenderAll;
    }

    // Validation exits do not call save(). Leave them completely unchanged.
    if (!saveCalls) {
      commitResolved = true;
      if (directRenderRequested && typeof priorRenderAll === 'function') priorRenderAll.call(global);
      return result;
    }

    if (isWorkCommit && workSaveHandled) {
      commitResolved = true;
      if (fastCommitSucceeded) holdMaintenanceQuiet();
      if (directRenderRequested) targetedRender.call(global);
      return result;
    }

    const changed = changedScwmRows(before);
    if (!changed.length) {
      counters.unchangedCommits += 1;
      counters.fastCommits += 1;
      fastCommitSucceeded = true;
      commitResolved = true;
      holdMaintenanceQuiet();
      perfMark('workEntry.fastCommitNoop', { name, suppressedSaveCalls: saveCalls });
      if (directRenderRequested) targetedRender.call(global);
      return result;
    }

    try {
      journalRows(changed);
      counters.fastCommits += 1;
      fastCommitSucceeded = true;
      holdMaintenanceQuiet();
      perfMark('workEntry.fastCommitJournaled', {
        name,
        changedRows: changed.length,
        suppressedSaveCalls: saveCalls
      });
    } catch (error) {
      console.warn('TaskPoints could not journal the Work entry; falling back to the normal full save.', error);
      saveFallback(priorSave, 'journal-write-failed');
    }

    commitResolved = true;
    if (directRenderRequested) targetedRender.call(global);
    return result;
  }

  function wrapCommit(name) {
    if (wrapped.has(name)) return true;
    const fn = global[name];
    if (typeof fn !== 'function') return false;
    if (fn.__taskPointsWorkEntryFastPath) {
      wrapped.add(name);
      return true;
    }

    originals[name] = fn;
    const wrappedCommit = function taskPointsWorkEntryFastCommit() {
      // The Home editor admits synthetic metric writes before any legacy
      // state changes. It re-enters this journal path inside that admission.
      if (core.usesIsolatedStandaloneMetrics?.() || global.TaskPointsStateRuntimeV2?.usesIsolatedDetachedTaskEvidence?.())
        return fn.apply(this, arguments);
      if (!fastPathReady()) return fn.apply(this, arguments);
      return runFastCommit(name, fn, this, Array.from(arguments));
    };
    wrappedCommit.__taskPointsWorkEntryFastPath = true;
    wrappedCommit.__taskPointsOriginal = fn;
    global[name] = wrappedCommit;
    wrapped.add(name);
    return true;
  }

  function install() {
    const ready = typeof global.save === 'function'
      && typeof core.journalTaskMutation === 'function'
      && typeof core.assertTaskMutationJournalWritable === 'function';

    const editWrapped = ready && wrapCommit('submitWorkEditModal');
    const addWrapped = ready && wrapCommit('saveWorkScore');
    // Preserve existing metric forms and scoring; journal the final completion
    // before feedback instead of serializing all history on the Save button.
    // Do not intercept async editTodayCalories: its modal crosses an await.
    const sleepAddWrapped = ready && wrapCommit('saveSleepScore');
    const sleepEditWrapped = ready && wrapCommit('submitSleepEditModal');
    const caloriesAddWrapped = ready && wrapCommit('saveCalories');
    const moodEditWrapped = ready && wrapCommit('submitMoodEditModal');

    if (editWrapped || addWrapped || sleepAddWrapped || sleepEditWrapped || caloriesAddWrapped || moodEditWrapped) {
      if (!installed) {
        installed = true;
        counters.installs += 1;
        perfMark('workEntry.fastPathInstalled', { version: VERSION });
      }
    }

    if ((!editWrapped || !addWrapped || !sleepAddWrapped || !sleepEditWrapped || !caloriesAddWrapped || !moodEditWrapped)
      && ++installAttempts < MAX_INSTALL_ATTEMPTS && installTimer == null) {
      installTimer = global.setTimeout?.(() => {
        installTimer = null;
        install();
      }, INSTALL_RETRY_MS) || null;
    }

    return installed;
  }

  function stopDeferredWork() {
    stopQuietGuard();
    cancelCanonicalReconcile();
  }

  global.addEventListener?.('pagehide', stopDeferredWork, { capture: true });
  global.document?.addEventListener?.('visibilitychange', () => {
    if (global.document?.visibilityState === 'hidden') stopDeferredWork();
    else if (canonicalReconcilePending && reconcileTimer == null && reconcileIdleId == null) {
      reconcileTimer = global.setTimeout?.(attemptCanonicalReconcile, RECONCILE_RECHECK_MS) || null;
    }
  });

  global.TaskPointsWorkEntryFastPath = {
    installed: true,
    version: VERSION,
    install,
    runAdmittedMetricCommit(name, commit) {
      return fastPathReady() ? runFastCommit(name,commit,global,[]) : commit();
    },
    getStatus() {
      return {
        active: installed,
        wrapped: Array.from(wrapped),
        quietGuardActive: quietUntil > now(),
        canonicalReconcilePending,
        counters: { ...counters }
      };
    }
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.TaskPointsWorkEntryFastPath;
  }

  if (global.document?.readyState === 'loading') {
    global.document.addEventListener?.('DOMContentLoaded', install, { once: true });
  } else {
    global.setTimeout?.(install, 0);
  }
})(typeof window !== 'undefined' ? window : globalThis);
