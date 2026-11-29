(function installTaskPointsTaskMutationJournal(global) {
  'use strict';

  const core = global.TaskPointsCore;
  const storage = global.localStorage;
  if (!core || !storage || core.__taskMutationJournalInstalled) return;
  core.__taskMutationJournalInstalled = true;

  const STORAGE_KEY = core.STORAGE_KEY || 'taskpoints_v1';
  const JOURNAL_KEY = 'taskpoints_pending_task_mutations_v1';
  const SAVE_PATH = 'task-mutation-journal-compaction';
  const RETRY_BASE_DELAY_MS = 1500;
  const RETRY_MAX_DELAY_MS = 15000;
  const MAX_RETRIES = 5;
  // The shared storage gate considers 1.4 s of inactivity quiet enough for
  // ordinary maintenance. Full-state LZ compression can still block the main
  // thread for ~0.6-1.0 s on large histories, so task-journal compaction gets
  // a minimum sustained-idle interval before it may start.
  const COMPACTION_MIN_IDLE_MS = 7000;

  const originalReadStored = typeof core.readTaskPointsStoredState === 'function'
    ? core.readTaskPointsStoredState.bind(core)
    : null;
  const originalLoadAppState = typeof core.loadAppState === 'function'
    ? core.loadAppState.bind(core)
    : null;
  const originalSaveStateSnapshot = typeof core.saveStateSnapshot === 'function'
    ? core.saveStateSnapshot.bind(core)
    : null;

  let compactionScheduled = false;
  let compactionRunning = false;
  let retryTimer = 0;
  let retryCount = 0;
  let preflightDeferrals = 0;
  let compactionsStarted = 0;
  let compactionsCompleted = 0;
  // Advances on every new user journal mutation. A pending preflight captures
  // this generation so a newer mutation can invalidate an older countdown.
  let mutationGeneration = 0;
  let journalWritesVerified = 0;
  let journalWritesUnverified = 0;
  let journalSourceConflicts = 0;
  let snapshotSourceConflicts = 0;
  let fullSaveSourceRefusals = 0;
  // Preview-only stale-tab admission: bind this Task journal instance to
  // the V2 generation it was opened under. No IndexedDB wait or V1 schema
  // change; deployed/production hosts never enter this check.
  const PREVIEW_GENERATION_KEY = 'taskpoints_state_v2_generation_v1';
  const PREVIEW_DARK_KEY = 'taskpoints_state_v2_dark_mode_v1';
  const previewHost = (() => {
    const host = String(global.location?.hostname || '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1'
      || (host.endsWith('.taskpoints.pages.dev')
        && host !== 'taskpoints.pages.dev'
        && host !== 'www.taskpoints.pages.dev');
  })();
  let previewGenerationAtOpen = null;
  let previewFullSaveGeneration = null;
  // A verified reset in this same page may finish its scheduled journal
  // cleanup after the generation rotated. Keep a one-use, exact-byte witness;
  // never use it to authorize ordinary Task edits, compaction or full saves.
  let previewLocalResetClear = null;
  let previewGenerationEnforced = false;
  let previewGenerationBlocks = 0;
  if (previewHost) {
    try {
      if (storage.getItem(PREVIEW_DARK_KEY) === '1') {
        previewGenerationEnforced = true;
        const token = storage.getItem(PREVIEW_GENERATION_KEY);
        previewGenerationAtOpen = typeof token === 'string' && token ? token : null;
        previewFullSaveGeneration = previewGenerationAtOpen;
      }
    } catch (_) {
      // A denied read during preview bootstrap is not permission for an
      // unbound preview tab to write across a potentially rotated reset.
      previewGenerationEnforced = true;
    }
  }


  // The real Task journal remains bound to its startup epoch across every
  // reset/import: queued pre-reset Task callbacks must not gain new authority.
  // A completed SAME-PAGE import/restore can nevertheless require a *fresh*
  // Habit V1 checkpoint before the user reloads. Permit that narrow
  // continuation only after an exact locally verified replacement rotation.
  // External tab changes and plain reset-all rotations never rebind.
  if (previewGenerationEnforced) {
    try {
      global.TaskPointsStateRuntimeV2Generation?.subscribe?.((event) => {
        // The Phase 2 shadow-reset hook runs in a microtask. The V2 bridge
        // may already have rotated the reset epoch within that same page.
        // Capture the exact pending bytes only for a locally verified reset
        // whose V1 snapshot is already absent. A peer storage event, an
        // import, or a stale tab cannot manufacture this authorization.
        if (event?.source === 'local' && event.reason === 'reset-all'
          && event.previousGeneration === previewFullSaveGeneration
          && typeof event.generation === 'string' && event.generation
          && event.generation !== previewGenerationAtOpen) {
          try {
            if (storage.getItem(PREVIEW_DARK_KEY) === '1'
              && storage.getItem(PREVIEW_GENERATION_KEY) === event.generation
              && storage.getItem(STORAGE_KEY) === null) {
              const pendingRaw = storage.getItem(JOURNAL_KEY);
              if (pendingRaw === null || typeof pendingRaw === 'string')
                previewLocalResetClear = { generation: event.generation, pendingRaw };
            }
          } catch (_) {
            // A denied witness read never grants destructive cleanup.
          }
        }
        if (event?.source !== 'local' || !previewFullSaveGeneration
          || event.previousGeneration !== previewFullSaveGeneration
          || typeof event.generation !== 'string' || !event.generation
          || event.generation === previewFullSaveGeneration
          || !/(^|[-_])(import|restore|recovery)([-_]|$)/i.test(String(event.reason || ''))) return;
        try {
          if (storage.getItem(PREVIEW_DARK_KEY) !== '1'
            || storage.getItem(PREVIEW_GENERATION_KEY) !== event.generation) return;
          previewFullSaveGeneration = event.generation;
        } catch (_) {
          // Unreadable or unverified rotations remain blocked.
        }
      });
    } catch (_) {
      // Subscription failure never authorizes a stale or ambiguous write.
    }
  }

  function assertPreviewTaskGeneration(expectedGeneration = previewGenerationAtOpen) {
    if (!previewGenerationEnforced) return;
    let live = null, enabled = null, readable = true;
    try {
      enabled = storage.getItem(PREVIEW_DARK_KEY);
      live = storage.getItem(PREVIEW_GENERATION_KEY);
    } catch (_) { readable = false; }
    // Explicitly turning off the preview returns to unchanged V1 behavior.
    // Denied reads must not masquerade as a deliberate dark-mode disable.
    if (readable && (enabled === '0' || enabled === null)) return;
    if (!expectedGeneration || typeof live !== 'string'
      || !live || live !== expectedGeneration) {
      previewGenerationBlocks += 1;
      const error = new Error('TaskPoints preview tab has an outdated reset/restore generation. Reload before editing Tasks.');
      error.code = 'TASKPOINTS_TASK_PREVIEW_GENERATION_CHANGED';
      throw error;
    }
  }

  function allowedSamePageReplacementCheckpoint(options = {}) {
    if (options.savePath === 'habit-journal-compaction') return true;
    const source = String(options.source || '');
    return options.allowDestructiveOverwrite === true
      && /(^|[-_])(import|restore|recovery)([-_]|$)/i.test(source);
  }

  function emptyRecord() {
    return { schemaVersion: 1, tasks: [], completionUpserts: [], completionDeletes: [], updatedAtISO: null };
  }

  function clone(value) {
    if (value == null) return value;
    if (typeof global.structuredClone === 'function') {
      try { return global.structuredClone(value); } catch (_) {}
    }
    return JSON.parse(JSON.stringify(value));
  }

  function normalizeRecord(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    if (value.schemaVersion !== 1) return null;
    const tasks = Array.isArray(value.tasks)
      ? value.tasks.filter((task) => task && typeof task === 'object' && !Array.isArray(task) && task.id).map(clone)
      : [];
    const completionUpserts = Array.isArray(value.completionUpserts)
      ? value.completionUpserts.filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry) && entry.id).map(clone)
      : [];
    const completionDeletes = Array.isArray(value.completionDeletes)
      ? [...new Set(value.completionDeletes.map((id) => String(id || '')).filter(Boolean))]
      : [];
    return {
      schemaVersion: 1,
      tasks,
      completionUpserts,
      completionDeletes,
      updatedAtISO: typeof value.updatedAtISO === 'string' ? value.updatedAtISO : null
    };
  }

  // The V1 Task journal is an authoritative pending-write record. On a
  // reload, parsing must be lossless: normalizeRecord used to drop malformed
  // rows, unexpected fields and missing arrays, and the next edit could then
  // overwrite the original bytes with a silently reduced journal.
  // Preserve, quarantine and report unsupported shapes instead.
  function validStoredTaskJournal(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || value.schemaVersion !== 1
      || !Array.isArray(value.tasks)
      || !Array.isArray(value.completionUpserts)
      || !Array.isArray(value.completionDeletes)) return false;
    const known = new Set([
      'schemaVersion','tasks','completionUpserts',
      'completionDeletes','updatedAtISO'
    ]);
    if (core.allowsIsolatedDetachedEvidence?.()) known.add('detachedEvidence');
    if (Object.keys(value).some((key) => !known.has(key))) return false;
    if (Object.hasOwn(value,'detachedEvidence')) {
      const {checkpoint,events}=value.detachedEvidence || {};
      if (typeof checkpoint!=='string' || !Array.isArray(events) || !events.length
        || events.some(event=>!event || typeof event.taskId!=='string' || typeof event.operation!=='string')) return false;
    }
    if (value.updatedAtISO !== undefined && value.updatedAtISO !== null
      && typeof value.updatedAtISO !== 'string') return false;
    const validRow = row => row && typeof row === 'object'
      && !Array.isArray(row) && row.id != null
      && Boolean(row.id) && String(row.id).trim() !== '';
    if (!value.tasks.every(validRow)
      || !value.completionUpserts.every(validRow)) return false;
    if (value.completionDeletes.some(id =>
      typeof id !== 'string' || !id.trim())) return false;
    return true;
  }

  function readRecord(raw = storage.getItem(JOURNAL_KEY)) {
    // Only a genuinely absent key is an empty journal. A present but empty
    // string (or a nonstandard storage shim returning undefined) is
    // unreadable evidence: treating it as absent would let the next Task tap
    // overwrite potentially interrupted/corrupt pending work.
    if (raw === null) return { raw, malformed: false, record: emptyRecord() };
    let parsed;
    try { parsed = JSON.parse(raw); }
    catch (_) { return { raw, malformed: true, record: emptyRecord() }; }
    if (!validStoredTaskJournal(parsed))
      return { raw, malformed: true, record: emptyRecord() };
    // JSON.parse already gave this read private arrays and nested objects.
    // Retain the two normalizations needed for older valid journal records.
    const record = {
      schemaVersion: 1, tasks: parsed.tasks, completionUpserts: parsed.completionUpserts,
      completionDeletes: [...new Set(parsed.completionDeletes)], updatedAtISO: parsed.updatedAtISO ?? null,
      ...(parsed.detachedEvidence ? {detachedEvidence:parsed.detachedEvidence} : {})
    };
    return { raw, malformed: false, record };
  }

  function isEmpty(record) {
    return !record.detachedEvidence && !record.tasks.length && !record.completionUpserts.length && !record.completionDeletes.length;
  }

  function recoveryWriteAllowed() {
    const recoveryGuard = global.TaskPointsRecoveryJournalWriteLockGuard;
    const recoveryLock = recoveryGuard?.readLock?.() || null;
    if (recoveryLock && recoveryGuard?.pageMayWrite?.(recoveryLock) !== true) return false;
    const recoveryAttempt = global.TaskPointsRecoveryAttemptWriteLockGuard?.readAttemptLock?.() || null;
    return !recoveryAttempt;
  }

  function invalidateReadCaches() {
    try { core.clearStateHotCache?.(); } catch (_) {}
  }

  function assertJournalWritable() {
    assertPreviewTaskGeneration();
    if (!recoveryWriteAllowed()) {
      const error = new Error('TaskPoints paused task changes while recovery protection is active.');
      error.code = 'TASKPOINTS_TASK_MUTATION_JOURNAL_WRITE_LOCKED';
      throw error;
    }
    const current = readRecord();
    if (current.malformed) {
      const error = new Error('Pending task mutation journal is malformed and was preserved.');
      error.code = 'TASKPOINTS_TASK_MUTATION_JOURNAL_MALFORMED';
      throw error;
    }
    return current;
  }

  function writeRecord(record, alreadyNormalized = false, expectedPriorRaw = undefined, expectedSnapshotRaw = undefined) {
    // Both internal callers receive a fresh, fully normalized copy from
    // readRecord(). Re-normalizing here cloned every pending Task and
    // completion a second time on EACH foreground Work/Task interaction.
    // Keep the original validation path for any future untrusted caller.
    const normalized = alreadyNormalized ? record : (normalizeRecord(record) || emptyRecord());
    if ((core.filterIsolatedRollbackTaskJournal?.(normalized) ?? normalized) !== normalized)
      throw new Error('Detached rollback forbids changing a permanently deleted Task or its earned history.');
    const expectedRaw = isEmpty(normalized) ? null : JSON.stringify(normalized);
    assertPreviewTaskGeneration();
    if (!recoveryWriteAllowed()) {
      const error = new Error('TaskPoints paused task changes while recovery protection is active.');
      error.code = 'TASKPOINTS_TASK_MUTATION_JOURNAL_WRITE_LOCKED';
      throw error;
    }
    // Source-byte admission is checked synchronously immediately before the
    // write. This refuses a known peer edit between readRecord() and writeRecord()
    // without waiting on an asynchronous lock (foreground Tasks remain pre-paint).
    // localStorage is NOT compare-and-swap: a different tab can still race
    // after this observation, so this cannot certify global V2 writer fencing.
    if (expectedSnapshotRaw !== undefined && storage.getItem(STORAGE_KEY) !== expectedSnapshotRaw) {
      snapshotSourceConflicts++;
      throw new Error('Another tab changed the saved tasks. Refresh and try again.');
    }
    if (expectedPriorRaw !== undefined) {
      let sourceRaw;
      try { sourceRaw = storage.getItem(JOURNAL_KEY); }
      catch (error) {
        journalSourceConflicts += 1;
        const refused = new Error('Task mutation source cannot be rechecked before write.');
        refused.code = 'TASKPOINTS_TASK_MUTATION_JOURNAL_SOURCE_UNREADABLE';
        throw refused;
      }
      if (sourceRaw !== expectedPriorRaw) {
        journalSourceConflicts += 1;
        const refused = new Error('Another tab changed pending Task data before this edit could be saved.');
        refused.code = 'TASKPOINTS_TASK_MUTATION_JOURNAL_SOURCE_CHANGED';
        throw refused;
      }
    }
    if (expectedRaw === null) storage.removeItem(JOURNAL_KEY);
    else storage.setItem(JOURNAL_KEY, expectedRaw);

    // Browsers normally throw on denied storage writes, but some shims,
    // injected storage implementations and interrupted recovery paths can
    // acknowledge setItem/removeItem while silently retaining old bytes.
    // Task completions must not appear durable until the exact synchronous
    // V1 Task journal key has been read back successfully, before UI paint.
    let actualRaw;
    try { actualRaw = storage.getItem(JOURNAL_KEY); }
    catch (_) { actualRaw = undefined; }
    if (actualRaw !== expectedRaw) {
      journalWritesUnverified += 1;
      const error = new Error('Task mutation journal write could not be verified; the edit was not acknowledged.');
      error.code = 'TASKPOINTS_TASK_MUTATION_JOURNAL_UNVERIFIED_WRITE';
      throw error;
    }
    journalWritesVerified += 1;
    invalidateReadCaches();
    return normalized;
  }

  function mergeById(rows, row) {
    const id = String(row?.id || '');
    if (!id) return rows;
    const next = rows.filter((item) => String(item?.id || '') !== id);
    next.push(clone(row));
    return next;
  }

  function journalMutation(mutation = {}) {
    return journalMutationWithEvidence(mutation);
  }

  function journalMutationWithEvidence(mutation, detached) {
    const current = assertJournalWritable();
    core.assertIsolatedCollectionJournalWrite?.(mutation, current.record);
    let record = current.record;
    if (!detached && global.TaskPointsStateRuntimeV2?.usesIsolatedDetachedTaskEvidence?.()) {
      const upserts=[mutation.completionUpsert,...(Array.isArray(mutation.completionUpserts) ? mutation.completionUpserts : [])];
      const removed=mutation.completionDeleteId && applyRecord(persistedState(),record).completions
        ?.find(row=>row.id===mutation.completionDeleteId);
      if ([...upserts,removed].some(row=>core.isIsolatedCollectionTaskLink?.(row)))
        throw new Error('This Task reward requires detached mutation evidence.');
    }
    const retired=record.detachedEvidence?.events.filter(event=>event.operation==='delete-forever').map(event=>event.taskId) || [];
    if (retired.includes(mutation.task?.id) || retired.includes(mutation.completionUpsert?.taskId)
      || mutation.completionUpserts?.some(row=>retired.includes(row?.taskId)))
      throw new Error('Detached recovery forbids writing a permanently deleted Task.');
    if (detached) {
      if (!core.allowsIsolatedDetachedEvidence?.() || detached.journalRaw!==current.raw
        || (record.detachedEvidence && record.detachedEvidence.checkpoint!==detached.checkpoint))
        throw new Error('Detached Task evidence changed before save.');
      const events=[...(record.detachedEvidence?.events || []),clone(detached.event)];
      record.detachedEvidence={checkpoint:detached.checkpoint,events};
      if (detached.event.operation==='delete-forever') record.tasks=record.tasks.filter(row=>row.id!==detached.event.taskId);
    }
    if (mutation.task?.id && typeof mutation.task === 'object'
      && !Array.isArray(mutation.task)) {
      record.tasks = mergeById(record.tasks, mutation.task);
    }
    if (mutation.completionUpsert?.id && typeof mutation.completionUpsert === 'object'
      && !Array.isArray(mutation.completionUpsert)) {
      const id = String(mutation.completionUpsert.id);
      record.completionUpserts = mergeById(record.completionUpserts, mutation.completionUpsert);
      record.completionDeletes = record.completionDeletes.filter((entryId) => entryId !== id);
    }
    // One foreground Work/SCWM action can affect several completion rows.
    // Prepare and validate the WHOLE action before the single synchronous
    // journal setItem: a kill or quota error cannot leave only the first row
    // of this logical action acknowledged as durable.
    if (Object.prototype.hasOwnProperty.call(mutation, 'completionUpserts')) {
      const rows = mutation.completionUpserts;
      const seen = new Set();
      if (!Array.isArray(rows) || !rows.length || rows.length > 64
        || rows.some((row) => {
          const id = String(row?.id || '');
          if (!row || typeof row !== 'object' || Array.isArray(row) || !id
            || seen.has(id)) return true;
          seen.add(id);
          return false;
        })) {
        const error = new Error('Invalid atomic Task completion batch; no rows were saved.');
        error.code = 'TASKPOINTS_TASK_COMPLETION_BATCH_INVALID';
        throw error;
      }
      // Replace every batch ID in one pass instead of scanning the entire
      // pending journal once per changed row (up to 64 times per action).
      // Removing ALL old matches matches mergeById's duplicate cleanup, and
      // appending the validated rows retains its previous final ordering.
      record.completionUpserts = record.completionUpserts.filter(
        (entry) => !seen.has(String(entry?.id || ''))
      );
      for (const row of rows) record.completionUpserts.push(clone(row));
      record.completionDeletes = record.completionDeletes.filter(
        (entryId) => !seen.has(entryId)
      );
    }
    if (mutation.completionDeleteId) {
      const id = String(mutation.completionDeleteId);
      record.completionUpserts = record.completionUpserts.filter((entry) => String(entry?.id || '') !== id);
      if (!record.completionDeletes.includes(id)) record.completionDeletes.push(id);
    }
    record.updatedAtISO = new Date().toISOString();
    const saved = detached ? writeRecord(record, true, current.raw, detached.snapshotRaw) : writeRecord(record, true, current.raw);
    const taskRelevant = Boolean(mutation.task?.id
      || mutation.completionUpsert?.taskId
      || mutation.completionDeleteId
      || (Array.isArray(mutation.completionUpserts)
        && mutation.completionUpserts.some(row => row?.taskId)));
    afterJournalWrite(saved, taskRelevant);
    return saved;
  }

  function afterJournalWrite(saved, taskRelevant) {
    mutationGeneration += 1;
    try { core.noteStorageUserInteraction?.(); } catch (_) {}
    // saved is the exact successfully written normalized journal; avoid
    // immediately re-reading and deep-cloning all pending rows just to
    // schedule an idle compaction. persistPending() still reloads at execution.
    try { if (!saved.detachedEvidence) scheduleCompaction('mutation', saved); }
    catch (error) {
      compactionScheduled = false;
      // The exact journal bytes are already durable. A timer failure must
      // not tell the foreground caller that its edit was never committed.
      console.warn('Task mutation saved; idle compaction was not scheduled.', error);
    }
    // Observe successful live V1 Task interactions on preview hosts only.
    // The V2 preview side runs after deep idle, never before the synchronous
    // journal write or before the UI can show the saved Task.
    if (taskRelevant) {
      try { global.TaskPointsStateRuntimeV2?.queueObservedLegacyTaskJournal?.(); }
      catch (_) {}
    }
  }

  // Prepare a single logical edit from the latest durable versions of the
  // selected tasks. No caller-owned Task or unrelated completion is mutated.
  function journalTaskUpdates(ids, prepare) {
    if (!Array.isArray(ids) || !ids.length) throw new TypeError('Task update batch requires a non-empty ID array.');
    if (ids.some(id => !((typeof id === 'string' && id) || Number.isFinite(id))) || typeof prepare !== 'function')
      throw new TypeError('Task update batch requires valid Task IDs and a synchronous prepare callback.');
    const current = assertJournalWritable();
    core.assertIsolatedCollectionJournalWrite?.({taskUpdates:ids}, current.record);
    const snapshotRaw = storage.getItem(STORAGE_KEY);
    if (snapshotRaw !== null && (typeof snapshotRaw !== 'string' || !snapshotRaw))
      throw new Error('The TaskPoints snapshot could not be read.');
    const selected = new Set(ids.map(String));
    const latest = new Map();
    for (const row of current.record.tasks) {
      const id = String(row.id);
      if (selected.has(id)) latest.set(id, row);
    }
    if (latest.size < selected.size && snapshotRaw !== null) {
      const snapshot = core.parseTaskPointsStorageJson(snapshotRaw, null);
      if (!Array.isArray(snapshot?.tasks)) throw new Error('Saved tasks could not be read.');
      let rows = snapshot.tasks.filter(row => row && selected.has(String(row.id))
        && !latest.has(String(row.id)));
      if (snapshot.__storageCompactVersion === 1)
        rows = core.normalizeState({tasks:rows, __storageCompactVersion:1}).tasks;
      for (const row of rows) {
        const id = String(row.id);
        if (!latest.has(id)) latest.set(id, row);
      }
    }

    const updates = new Map();
    for (const id of selected) {
      const row = latest.get(id);
      if (!row) throw new Error('A selected task is no longer available. Refresh the task list.');
      const draft = clone(row);
      const changed = prepare(draft);
      if (typeof changed !== 'boolean') throw new Error('Task updates must finish synchronously.');
      if (changed) {
        if (String(draft.id) !== id) throw new Error('A Task update changed its ID.');
        updates.set(id, draft);
      }
    }
    if (!updates.size) return latest;
    const record = current.record;
    record.tasks = record.tasks.filter(row => !updates.has(String(row.id))).concat([...updates.values()]);
    record.updatedAtISO = new Date().toISOString();
    const saved = writeRecord(record, true, current.raw, snapshotRaw);
    afterJournalWrite(saved, true);
    for (const [id, row] of updates) latest.set(id, row);
    return latest;
  }

  function applyRecord(sourceState, suppliedRecord = null) {
    const state = sourceState && typeof sourceState === 'object' && !Array.isArray(sourceState)
      ? { ...sourceState }
      : {};
    const pending = suppliedRecord || readRecord().record;
    const record = core.filterIsolatedRollbackTaskJournal?.(pending) ?? pending;

    const retired=new Set(record.detachedEvidence?.events.filter(event=>event.operation==='delete-forever').map(event=>event.taskId));
    const tasks = Array.isArray(state.tasks) ? state.tasks.filter(task=>!retired.has(task?.id)) : [];
    const taskIndex = record.tasks.length >= 8 ? new Map() : null;
    if (taskIndex) {
      for (let i = 0; i < tasks.length; i++) {
        const id = String(tasks[i]?.id || '');
        if (!taskIndex.has(id)) taskIndex.set(id, i);
      }
    }
    for (const patch of record.tasks) {
      const id = String(patch.id);
      if (retired.has(id)) continue;
      const at = taskIndex ? (taskIndex.get(id) ?? -1)
        : tasks.findIndex((task) => String(task?.id || '') === id);
      if (at >= 0) tasks[at] = clone(patch);
      else {
        taskIndex?.set(id, tasks.length);
        tasks.push(clone(patch));
      }
    }
    const created=record.detachedEvidence?.events.filter(event=>event.operation==='create' && !retired.has(event.taskId));
    if (created?.length) {
      const ids=new Set(created.map(event=>event.taskId));
      const rows=new Map(tasks.filter(row=>ids.has(row.id)).map(row=>[row.id,row]));
      state.tasks=[...created.slice().reverse().map(event=>rows.get(event.taskId)).filter(Boolean),...tasks.filter(row=>!ids.has(row.id))];
    } else {
      state.tasks = tasks;
    }

    const deleteIds = new Set(record.completionDeletes.map(String));
    const completions = (Array.isArray(state.completions) ? state.completions : [])
      .filter((entry) => !deleteIds.has(String(entry?.id || '')));
    if (record.completionUpserts.length < 8) {
      // Single-row interaction replays stay cheap; indexing the entire
      // completion history would cost more than a handful of lookups.
      for (const patch of record.completionUpserts) {
        const id = String(patch.id);
        const at = completions.findIndex((entry) => String(entry?.id || '') === id);
        if (at >= 0) completions[at] = clone(patch);
        else completions.unshift(clone(patch));
      }
      state.completions = completions;
    } else {
      // When an un-compacted journal contains many completion edits,
      // findIndex for every patch repeatedly scans the full history.
      // Record the FIRST existing index so duplicate legacy IDs behave
      // exactly like findIndex, and hold new IDs in a front buffer so we
      // never shift the large array for each insertion.
      const existingIndex = new Map();
      for (let i = 0; i < completions.length; i += 1) {
        const id = String(completions[i]?.id || '');
        if (!existingIndex.has(id)) existingIndex.set(id, i);
      }
      const front = [];
      const frontIndex = new Map();
      for (const patch of record.completionUpserts) {
        const id = String(patch.id);
        if (frontIndex.has(id)) {
          front[frontIndex.get(id)] = clone(patch);
        } else if (existingIndex.has(id)) {
          completions[existingIndex.get(id)] = clone(patch);
        } else {
          frontIndex.set(id, front.length);
          front.push(clone(patch));
        }
      }
      // Legacy unshift order is newest unseen ID first. Repeated IDs
      // replace their prior first insertion rather than duplicating it.
      state.completions = front.length ? front.reverse().concat(completions) : completions;
    }
    return state;
  }

  function valueMatches(savedValue, patchValue) {
    try { return JSON.stringify(savedValue) === JSON.stringify(patchValue); }
    catch (_) { return false; }
  }

  function rowMatchesExpected(saved, expected) {
    if (!saved || !expected) return false;
    for (const [key, value] of Object.entries(expected)) {
      if (!valueMatches(saved[key], value)) return false;
    }
    return true;
  }

  function compactedTaskOmissionMatches(saved, key, expectedValue, compactedStorage) {
    if (!compactedStorage || Object.prototype.hasOwnProperty.call(saved, key)) return false;
    if (key === 'originalDueDateISO') return valueMatches(saved.dueDateISO, expectedValue);
    if (key === 'recurrence') return valueMatches(expectedValue, { mode: 'none' });
    if (key === 'tags' || key === 'skipDates') return Array.isArray(expectedValue) && expectedValue.length === 0;
    if (key === 'skills') {
      return valueMatches(expectedValue, [{ skill: '', pts: '' }, { skill: '', pts: '' }]);
    }
    if (key === 'hidden') return expectedValue === false;
    if (key === 'deletedAt' || key === 'deletedFrom' || key === 'prevStatus' || key === 'completedAtISO') {
      return expectedValue == null;
    }
    if (key === 'postponedDays') return Number(expectedValue) === 0;
    return false;
  }

  function taskPatchVerified(saved, patch, normalized, compactedStorage) {
    if (!saved || !patch) return false;
    for (const [key, patchValue] of Object.entries(patch)) {
      // `deletedAt` is a legacy alias. The canonical save path may retain only
      // `deletedAtISO`; that omission is safe only when the normalized output
      // still carries the canonical deletion timestamp.
      if (key === 'deletedAt' && normalized && !Object.prototype.hasOwnProperty.call(normalized, key)) {
        if (!Object.prototype.hasOwnProperty.call(normalized, 'deletedAtISO')) return false;
        continue;
      }
      const expectedValue = normalized && Object.prototype.hasOwnProperty.call(normalized, key)
        ? normalized[key]
        : patchValue;
      if (valueMatches(saved[key], expectedValue)) continue;
      // Large snapshots are intentionally compacted before localStorage write.
      // That representation omits only canonical defaults that the load path
      // reconstructs (empty arrays, false/null defaults, zero postponements,
      // and originalDueDateISO when it equals dueDateISO). Treat only those
      // documented omissions as equivalent; every substantive field remains
      // mandatory for journal verification.
      if (compactedTaskOmissionMatches(saved, key, expectedValue, compactedStorage)) continue;
      return false;
    }
    return true;
  }

  function firstRowLookup(rows, lookups) {
    if (lookups < 8) return id => rows.find(row => String(row?.id || '') === id);
    const first = new Map();
    for (const row of rows) {
      const id = String(row?.id || '');
      if (!first.has(id)) first.set(id, row);
    }
    return id => first.get(id);
  }

  function snapshotVerified(savedState, record, normalizedExpectedState = null) {
    if (!savedState || typeof savedState !== 'object') return false;
    const compactedStorage = Number(savedState.__storageCompactVersion) === 1;
    const savedTask = firstRowLookup(savedState.tasks || [], record.tasks.length);
    const expectedTask = firstRowLookup(normalizedExpectedState?.tasks || [], record.tasks.length);
    for (const patch of record.tasks) {
      const id = String(patch.id);
      const normalized = expectedTask(id);
      if (normalizedExpectedState && !normalized) return false;
      if (!taskPatchVerified(savedTask(id), patch, normalized, compactedStorage)) return false;
    }
    const deletes = record.completionDeletes;
    if (deletes.length && (!Array.isArray(savedState.completions)
      || !Array.isArray(normalizedExpectedState?.completions))) return false;
    const savedCompletion = firstRowLookup(savedState.completions || [], record.completionUpserts.length + deletes.length);
    const expectedCompletion = firstRowLookup(normalizedExpectedState?.completions || [], deletes.length);
    for (const patch of record.completionUpserts) {
      if (!rowMatchesExpected(savedCompletion(String(patch.id)), patch)) return false;
    }
    for (const id of deletes) {
      if (savedCompletion(String(id)) || expectedCompletion(String(id))) return false;
    }
    return true;
  }

  function clearVerifiedSnapshot(original, normalizedState) {
    // The ordered detached evidence remains available even after snapshot
    // saves incorporate the pending row patches.
    if (original.record.detachedEvidence) return false;
    // Keep the specific bytes that passed verification as a condition of
    // cleanup. Another tab can replace the full save while we examine it.
    const savedRaw = storage.getItem(STORAGE_KEY);
    if (typeof savedRaw !== 'string' || !savedRaw) return false;
    const saved = persistedState(savedRaw);
    if (!snapshotVerified(saved, original.record, normalizedState)) return false;

    const journalRaw = storage.getItem(JOURNAL_KEY);
    let remaining = emptyRecord();
    if (journalRaw !== original.raw) {
      if (journalRaw === undefined) return false;
      const current = readRecord(journalRaw);
      if (current.malformed) return false;
      if (current.record.detachedEvidence) return false;
      remaining = current.record;
      // A legacy journal can contain repeated IDs, or a deletion followed by
      // an upsert. Keep those operations together: removing only the last
      // matching row could replay an older edit or a deletion on reload.
      const verifiedDeletes = new Set(original.record.completionDeletes);
      for (const field of ['tasks', 'completionUpserts']) {
        const completions = field === 'completionUpserts';
        const seen = new Set(completions ? remaining.completionDeletes : []);
        const repeated = new Set();
        for (const row of remaining[field]) {
          const id = String(row.id);
          if (seen.has(id)) repeated.add(id);
          seen.add(id);
        }
        if (original.record[field].length) {
          const verified = new Set(original.record[field].map(row => JSON.stringify(row)));
          remaining[field] = remaining[field].filter(row =>
            repeated.has(String(row.id)) || !verified.has(JSON.stringify(row)));
        }
        if (completions) remaining.completionDeletes = remaining.completionDeletes.filter(id =>
          repeated.has(id) || !verifiedDeletes.has(id));
      }
      remaining.updatedAtISO = new Date().toISOString();
    }
    writeRecord(remaining, true, journalRaw, savedRaw);
    return true;
  }

  function persistedState(rawOverride) {
    // Allow compaction to parse the exact V1 bytes it first observed. A
    // second implicit getItem here would hide a peer change during preparation.
    const raw = arguments.length ? rawOverride : storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    if (typeof core.parseTaskPointsStorageJson === 'function') return core.parseTaskPointsStorageJson(raw, {}) || {};
    return JSON.parse(raw) || {};
  }

  function isoToMs(value) {
    if (!value) return 0;
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : 0;
  }

  function taskVersionMs(task) {
    if (!task || typeof task !== 'object' || Array.isArray(task)) return 0;
    return Math.max(
      isoToMs(task.updatedAtISO),
      isoToMs(task.createdAtISO),
      isoToMs(task.completedAtISO),
      isoToMs(task.deletedAtISO)
    );
  }

  function protectNewerPersistedTaskRows(candidateState, options = {}, suppliedSavedState = null) {
    if (options.allowDestructiveOverwrite === true) return candidateState;
    if ((options.storageKey || STORAGE_KEY) !== STORAGE_KEY) return candidateState;
    if (!candidateState || typeof candidateState !== 'object' || !Array.isArray(candidateState.tasks)) return candidateState;

    let savedState = suppliedSavedState;
    if (!savedState) {
      try { savedState = persistedState(); }
      catch (_) { return candidateState; }
    }
    if (!Array.isArray(savedState?.tasks) || savedState.tasks.length === 0) return candidateState;

    const savedById = new Map();
    savedState.tasks.forEach((task) => {
      const id = String(task?.id || '');
      if (id) savedById.set(id, task);
    });

    let protectedCount = 0;
    const tasks = candidateState.tasks.map((task) => {
      const id = String(task?.id || '');
      if (!id) return task;
      const saved = savedById.get(id);
      if (!saved) return task;

      // A delayed full-state save may have been captured before a journaled
      // task edit (+1 Day, Edit Save, Won't Do) compacted successfully. Once
      // the journal clears, that older snapshot must not roll the task back.
      // Preserve only strictly newer persisted rows; equal/newer incoming rows
      // still win, and destructive import/restore explicitly bypasses this.
      if (taskVersionMs(saved) > taskVersionMs(task)) {
        protectedCount += 1;
        return clone(saved);
      }
      return task;
    });

    if (!protectedCount) return candidateState;
    try {
      global.TaskPointsPerf?.mark?.('taskMutation.staleTaskRowsProtected', {
        count: protectedCount,
        savePath: options.savePath || options.source || options.reason || ''
      });
    } catch (_) {}
    return { ...candidateState, tasks };
  }

  // The Home screen may hold an older in-memory snapshot while another
  // journal compacts (or another tab commits an SCWM entry). Once that
  // journal clears, a delayed Home season/score save must not delete the
  // newer, already-persisted metric completion. Protect only recently
  // persisted *missing IDs*, not edits or explicit import/reset operations.
  function protectRecentScwmRowsFromStaleHomeSave(candidateState, savedState, options = {}) {
    if (options.allowDestructiveOverwrite === true
      || options.allowScwmCompletionRemoval === true
      || (options.storageKey || STORAGE_KEY) !== STORAGE_KEY) return candidateState;
    const pathname = String(global.location?.pathname || '');
    const homePage = pathname === '/' || pathname === '' || pathname.endsWith('/index.html');
    const savePath = String(options.savePath || options.source || options.reason || '');
    if (!homePage && !savePath.startsWith('home-')) return candidateState;
    if (!Array.isArray(candidateState?.completions) || !Array.isArray(savedState?.completions)) return candidateState;

    const currentIds = new Set(candidateState.completions
      .filter((entry) => entry?.id != null)
      .map((entry) => String(entry.id)));
    const protectedRows = [];
    const cutoff = Date.now() - 14 * 86400000;
    const isScwm = (entry) => {
      const title = String(entry?.title || '');
      return title.startsWith('Sleep Score') || title.startsWith('Mood Score')
        || title.startsWith('Work Score') || title.startsWith('Calories');
    };
    // Do not restore an older entry deliberately replaced by another record
    // of the same category and day (or an explicit SCWM deletion).
    const categoryDay = (entry) => {
      const title = String(entry?.title || '');
      const category = title.startsWith('Sleep Score') ? 'sleep'
        : title.startsWith('Mood Score') ? 'mood'
        : title.startsWith('Work Score') ? 'work'
        : title.startsWith('Calories') ? 'calories' : '';
      const date = String(entry?.completedAtISO || '').slice(0, 10);
      return category && /^\d{4}-\d{2}-\d{2}$/.test(date) ? category + ':' + date : '';
    };
    const currentCategoryDays = new Set(candidateState.completions.map(categoryDay).filter(Boolean));
    for (const entry of savedState.completions) {
      const id = String(entry?.id || '');
      if (!id || !isScwm(entry) || currentIds.has(id)) continue;
      const at = Date.parse(entry?.completedAtISO || '');
      if (!Number.isFinite(at) || at < cutoff || at > Date.now() + 86400000) continue;
      const slot = categoryDay(entry);
      if (slot && currentCategoryDays.has(slot)) continue;
      currentIds.add(id);
      if (slot) currentCategoryDays.add(slot);
      protectedRows.push(clone(entry));
    }
    if (!protectedRows.length) return candidateState;
    try {
      global.TaskPointsPerf?.mark?.('taskMutation.staleScwmRowsProtected', {
        count: protectedRows.length,
        savePath
      });
    } catch (_) {}
    return { ...candidateState, completions: [...protectedRows, ...candidateState.completions] };
  }

  // V2-only containment for the stale-Home save race observed during the
  // rapid Habit WAL interruption test. These two background maintenance paths
  // do not edit Habits or completion records. They must not replace those
  // authoritative collections using an old in-memory Home snapshot.
  // A fresh journal overlay is applied *after* the newest stored snapshot,
  // so a tap that has not yet compacted still wins (including off/failed).
  function preserveHabitPilotOnHomeMaintenance(candidateState, savedState, options = {}) {
    const savePath = String(options.savePath || options.source || options.reason || '');
    if (savePath !== 'home-season-slate-idle-materialization'
      && savePath !== 'home-live-diff-capture') return candidateState;
    if (options.allowDestructiveOverwrite === true
      || options.allowHabitCompletionRemoval === true
      || (options.storageKey || STORAGE_KEY) !== STORAGE_KEY) return candidateState;
    if (!candidateState || typeof candidateState !== 'object'
      || !Array.isArray(candidateState.completions)
      || !Array.isArray(savedState?.completions)) {
      throw new Error('Latest persisted Habit pilot unavailable; background save blocked');
    }
    // Older snapshots may legitimately omit the Habits key when the user
    // has no Habits at all. Only block a missing *persisted* Habit collection
    // when the candidate actually claims Habit data could be lost.
    const candidateHabits = Array.isArray(candidateState.habits) ? candidateState.habits : [];
    const savedHabits = Array.isArray(savedState.habits) ? savedState.habits : [];
    if (candidateHabits.length && !Array.isArray(savedState.habits)) {
      throw new Error('Latest persisted Habits collection unavailable; background save blocked');
    }

    // A malformed nonempty Habit journal is evidence of an unresolved write.
    // Never discard that evidence by running another full-state maintenance save.
    const pending = typeof core.readPendingHabitDeltas === 'function'
      ? core.readPendingHabitDeltas()
      : [];
    if (pending.length && typeof core.applyPendingHabitDeltas !== 'function') {
      throw new Error('Habit journal replay unavailable; stale Home maintenance save blocked');
    }
    // Keep nonpilot candidate completions (SCWM, Tasks, Flex, manual etc.)
    // untouched. Only Habit/Vice completion records are owned by this guard.
    // Preserve saved pilot ordering even if the old Home snapshot has fewer
    // pilot entries; never duplicate a restored completion.
    const isPilot = (row) => Boolean(row?.habitId)
      && (row.source === 'habit' || row.source === 'vice');
    const savedPilot = savedState.completions.filter(isPilot).map(clone);
    const merged = [];
    let position = 0;
    candidateState.completions.forEach((row) => {
      if (!isPilot(row)) {
        merged.push(row);
      } else if (position < savedPilot.length) {
        merged.push(savedPilot[position]);
        position += 1;
      }
    });
    const missingSavedPilot = savedPilot.slice(position);
    const authoritative = {
      habits: clone(savedHabits),
      completions: missingSavedPilot.concat(merged)
    };
    if (pending.length) core.applyPendingHabitDeltas(authoritative, pending);
    try {
      global.TaskPointsPerf?.mark?.('stateV2.legacyHabitMaintenanceRebased', {
        savePath,
        pendingDeltas: pending.length,
        savedHabits: authoritative.habits.length,
        savedCompletions: authoritative.completions.length
      });
    } catch (_) {}
    return { ...candidateState, habits: authoritative.habits, completions: authoritative.completions };
  }

  function persistPending(reason = 'quiet') {
    if (compactionRunning || !originalSaveStateSnapshot) return false;
    // A resumed idle callback from a pre-reset preview tab may not
    // compact its stale Task journal into the newly restored V1 snapshot.
    try { assertPreviewTaskGeneration(); } catch (_) { return false; }
    const current = readRecord();
    if (current.malformed || current.record.detachedEvidence || isEmpty(current.record)) return false;
    compactionRunning = true;
    compactionsStarted += 1;
    try { global.TaskPointsPerf?.mark?.('taskMutation.compactionStart', { reason }); } catch (_) {}
    const snapshot = current.record;
    try {
      if ((core.filterIsolatedRollbackTaskJournal?.(snapshot) ?? snapshot) !== snapshot)
        throw new Error('Detached rollback retained a journal that conflicts with a permanent deletion.');
      // Freeze the *raw* V1 snapshot used to build this candidate. Reading
      // and decoding a large compressed snapshot can give a peer tab time
      // to commit a newer full-state save even if the Task journal is unchanged.
      const snapshotSourceRaw = storage.getItem(STORAGE_KEY);
      if (snapshotSourceRaw === undefined
        || (snapshotSourceRaw !== null && typeof snapshotSourceRaw !== 'string'))
        throw new Error('Task compaction source snapshot is unreadable.');
      const candidate = applyRecord(persistedState(snapshotSourceRaw), snapshot);
      // Another tab may finish a Task edit or compact/clear its journal
      // while this tab decodes the full V1 snapshot. Refuse to overwrite
      // that peer's newer snapshot using a candidate based on older journal
      // evidence. This check narrows a known race; localStorage cannot
      // provide an atomic cross-tab compare-and-swap or certify V2 ownership.
      let latestJournalRaw;
      try { latestJournalRaw = storage.getItem(JOURNAL_KEY); }
      catch (_) { latestJournalRaw = undefined; }
      if (latestJournalRaw === undefined
        || latestJournalRaw !== current.raw) {
        journalSourceConflicts += 1;
        throw new Error('Task journal changed during compaction preparation; older snapshot was not saved.');
      }
      // Refuse a stale full-state candidate before invoking the writer. This
      // detects peer V1 saves that contain new Task, completion, or unrelated
      // app data not represented in this pending Task journal.
      let latestSnapshotRaw;
      try { latestSnapshotRaw = storage.getItem(STORAGE_KEY); }
      catch (_) { latestSnapshotRaw = undefined; }
      if (latestSnapshotRaw === undefined || latestSnapshotRaw !== snapshotSourceRaw) {
        snapshotSourceConflicts += 1;
        throw new Error('V1 snapshot changed during Task compaction preparation; pending journal retained for retry.');
      }
      // The V1 generation can rotate while a large Task snapshot is being
      // decoded. Refuse immediately before the underlying full-state write.
      assertPreviewTaskGeneration();
      const result = originalSaveStateSnapshot(candidate, {
        storageKey: STORAGE_KEY,
        immediateWrite: true,
        replaceCompletions: true,
        allowGeneratedCacheClear: true,
        storageEmergencyCompaction: true,
        savePath: SAVE_PATH,
        taskMutationReason: reason
      });
      if (result?.skipped || result?.blockedByQuotaCircuit || !result?.state) throw new Error('Task mutation journal compaction was not committed.');
      // Verify the actual persisted rows against the normalized result before
      // removing any acknowledged edits from the journal.
      if (!clearVerifiedSnapshot(current, result.state))
        throw new Error('Task mutation journal cleanup could not be confirmed; pending changes retained.');
      retryCount = 0;
      compactionsCompleted += 1;
      try { global.TaskPointsPerf?.mark?.('taskMutation.compactionComplete', { reason }); } catch (_) {}
      return true;
    } catch (error) {
      try { global.TaskPointsPerf?.mark?.('taskMutation.compactionFailed', { reason, message: String(error?.message || error) }); } catch (_) {}
      console.warn('TaskPoints retained pending task changes for a later compaction retry.', error);
      return false;
    } finally {
      compactionRunning = false;
    }
  }

  function scheduleRetry() {
    if (retryTimer || retryCount >= MAX_RETRIES) return;
    const delay = Math.min(RETRY_BASE_DELAY_MS * (2 ** retryCount), RETRY_MAX_DELAY_MS);
    retryCount += 1;
    retryTimer = global.setTimeout?.(() => {
      retryTimer = 0;
      scheduleCompaction('retry');
    }, delay) || 0;
  }

  function delay(ms) {
    return new Promise((resolve) => {
      if (typeof global.setTimeout === 'function') global.setTimeout(resolve, Math.max(0, Number(ms) || 0));
      else resolve();
    });
  }

  function maintenanceStillQuiet() {
    try {
      return typeof core.isStorageMaintenanceQuiet !== 'function' || core.isStorageMaintenanceQuiet() === true;
    } catch (_) {
      return false;
    }
  }

  function runInIdleSlot(run, scheduledGeneration) {
    return new Promise((resolve) => {
      const invoke = () => {
        if (scheduledGeneration !== mutationGeneration) {
          preflightDeferrals += 1;
          try { global.TaskPointsPerf?.mark?.('taskMutation.compactionDeferred', { stage: 'journal-mutated' }); } catch (_) {}
          resolve(false);
          return;
        }
        if (!maintenanceStillQuiet()) {
          preflightDeferrals += 1;
          try { global.TaskPointsPerf?.mark?.('taskMutation.compactionDeferred', { stage: 'idle-preflight' }); } catch (_) {}
          resolve(false);
          return;
        }
        resolve(run());
      };
      if (typeof global.requestIdleCallback === 'function') {
        global.requestIdleCallback(invoke, { timeout: 1200 });
      } else if (typeof global.requestAnimationFrame === 'function') {
        global.requestAnimationFrame(() => global.setTimeout?.(invoke, 0));
      } else {
        global.setTimeout?.(invoke, 0);
      }
    });
  }

  async function runWhenQuiet(reason, scheduledGeneration) {
    const gate = core.whenStorageMaintenanceQuiet;
    if (typeof gate === 'function') {
      const gateReady = await Promise.resolve(gate(() => true, { reason: SAVE_PATH }));
      if (gateReady !== true) return false;
    } else {
      await delay(1500);
      if (!maintenanceStillQuiet()) return false;
    }

    // Do not launch a long, non-yielding compression immediately after the
    // generic 1.4 s gate. Require a full 7 s since the most recent interaction,
    // then verify quiet again immediately before entering compression. A new
    // journal mutation also invalidates this countdown even if an older
    // startup-replay attempt had already passed the generic quiet gate.
    const idleStatus = core.getStorageMaintenanceIdleStatus?.() || null;
    const idleAgo = Math.max(0, Number(idleStatus?.lastInteractionAgoMs) || 0);
    await delay(Math.max(0, COMPACTION_MIN_IDLE_MS - idleAgo));
    const finalIdleStatus = core.getStorageMaintenanceIdleStatus?.() || null;
    const finalIdleAgo = Math.max(0, Number(finalIdleStatus?.lastInteractionAgoMs) || 0);
    if (scheduledGeneration !== mutationGeneration) {
      preflightDeferrals += 1;
      try { global.TaskPointsPerf?.mark?.('taskMutation.compactionDeferred', { stage: 'journal-mutated' }); } catch (_) {}
      return false;
    }
    if (!maintenanceStillQuiet() || finalIdleAgo < COMPACTION_MIN_IDLE_MS) {
      preflightDeferrals += 1;
      try { global.TaskPointsPerf?.mark?.('taskMutation.compactionDeferred', { stage: 'sustained-quiet' }); } catch (_) {}
      return false;
    }
    return runInIdleSlot(() => persistPending(reason), scheduledGeneration);
  }

  function scheduleCompaction(reason = 'scheduled', knownJustWrittenRecord = null) {
    if (compactionScheduled || compactionRunning) return false;
    // Foreground mutations already wrote and validated this exact journal
    // synchronously. Startup, retries and other callers still read durable
    // storage here. Actual idle compaction ALWAYS re-reads the current bytes.
    if (knownJustWrittenRecord !== null) {
      if (knownJustWrittenRecord.detachedEvidence || isEmpty(knownJustWrittenRecord)) return false;
    } else {
      const current = readRecord();
      if (current.malformed || current.record.detachedEvidence || isEmpty(current.record)) return false;
    }
    compactionScheduled = true;
    const scheduledGeneration = mutationGeneration;
    global.setTimeout?.(() => {
      runWhenQuiet(reason, scheduledGeneration)
        .then((ok) => { if (!ok && !isEmpty(readRecord().record)) scheduleRetry(); })
        .catch(() => scheduleRetry())
        .finally(() => { compactionScheduled = false; });
    }, 0);
    return true;
  }

  if (originalReadStored) {
    core.readTaskPointsStoredState = function readTaskPointsStoredStateWithTaskJournal(...args) {
      const state = originalReadStored(...args);
      const current = readRecord();
      if (current.malformed || isEmpty(current.record) || !state) return state;
      return applyRecord(state, current.record);
    };
  }

  if (originalLoadAppState) {
    core.loadAppState = function loadAppStateWithTaskJournal(...args) {
      const result = originalLoadAppState(...args);
      const current = readRecord();
      if (current.malformed || isEmpty(current.record) || !result?.state) return result;
      return { ...result, state: applyRecord(result.state, current.record), pendingTaskMutations: current.record.tasks.length + current.record.completionUpserts.length + current.record.completionDeletes.length };
    };
  }

  if (originalSaveStateSnapshot) {
    core.saveStateSnapshot = function saveStateSnapshotWithTaskJournal(state, options = {}) {
      let current;
      try { current = readRecord(); }
      catch (error) {
        // Home's save() catch branch may use a direct last-ditch writer that
        // bypasses the Task overlay. A denied journal read is not evidence of
        // an empty journal. Return a *skipped* result instead of throwing
        // into that unsafe fallback; do not change or acknowledge V1 bytes.
        fullSaveSourceRefusals += 1;
        console.warn('TaskPoints postponed full save because the pending Task journal could not be read.', error);
        return { state, skipped:true, blockedByTaskJournalUnreadable:true };
      }
      // Read the persisted snapshot once for both stale-task and stale-SCWM
      // guards; large TaskPoints datasets should not be parsed twice.
      let savedForProtection = null;
      let fullSaveSourceRaw;
      try {
        fullSaveSourceRaw = storage.getItem(STORAGE_KEY);
        if (fullSaveSourceRaw === null || typeof fullSaveSourceRaw === 'string')
          savedForProtection = persistedState(fullSaveSourceRaw);
      } catch (_) {}
      const protectedTasks = protectNewerPersistedTaskRows(state, options, savedForProtection);
      const protectedState = protectRecentScwmRowsFromStaleHomeSave(protectedTasks, savedForProtection, options);
      let habitSafeState;
      try {
        habitSafeState = preserveHabitPilotOnHomeMaintenance(protectedState, savedForProtection, options);
      } catch (error) {
        // Home's save() catch branch has an unguarded last-ditch writer.
        // Return a skipped save instead of throwing into that fallback.
        console.warn('V2 Habit authority guard postponed Home maintenance save.', error);
        try {
          global.TaskPointsPerf?.mark?.('stateV2.legacyHabitMaintenanceBlocked', {
            savePath: options.savePath || options.source || options.reason || ''
          });
        } catch (_) {}
        return { state, skipped: true, blockedByHabitJournal: true };
      }
      const candidate = current.malformed || isEmpty(current.record)
        ? habitSafeState
        : applyRecord(habitSafeState, current.record);
      // Keep deletion intent attached to this *specific*, already-read
      // durable Task journal. The core's ordinary sticky-array rescue must
      // not reinterpret a valid final empty completions array as accidental
      // corruption, nor drop unrelated completions from newer tabs.
      const pendingTaskCompletionDeleteIds = !current.malformed
        && current.record.completionDeletes.length
        ? [...current.record.completionDeletes] : null;
      const protectedSaveOptions = pendingTaskCompletionDeleteIds
        ? { ...options, pendingTaskCompletionDeleteIds }
        : options;
      // A full Home/Today/Season save may spend time parsing/merging a large
      // V1 snapshot. If another tab replaced the pending Task journal or the
      // V1 snapshot during that work, the candidate is no longer safe to save.
      // Refuse rather than throwing into Home's unguarded fallback writer.
      // This is a best-effort synchronous check, not an atomic old-tab fence.
      // A dark-preview Home tab can also hold a stale full snapshot when
      // the Task journal is EMPTY: a peer may have completed compaction or
      // written a newer snapshot while this tab prepared its save. Cover
      // that gap in preview only, without changing deployed V1 behavior.
      // The two source reads are observational, never atomic cross-tab CAS.
      const previewSourceFence = previewGenerationEnforced
        && (() => {
          try { return storage.getItem(PREVIEW_DARK_KEY) === '1'; }
          catch (_) { return true; } // unreadable mode cannot grant admission
        })();
      if (previewSourceFence || (!current.malformed && !isEmpty(current.record))) {
        let nowJournalRaw, nowSnapshotRaw;
        try {
          nowJournalRaw = storage.getItem(JOURNAL_KEY);
          nowSnapshotRaw = storage.getItem(STORAGE_KEY);
        } catch (_) {
          nowJournalRaw = undefined;
          nowSnapshotRaw = undefined;
        }
        const journalChanged = nowJournalRaw === undefined
          || nowJournalRaw !== current.raw;
        const snapshotChanged = fullSaveSourceRaw === undefined
          || nowSnapshotRaw === undefined || nowSnapshotRaw !== fullSaveSourceRaw
          || savedForProtection === null;
        if (journalChanged || snapshotChanged) {
          fullSaveSourceRefusals += 1;
          if (journalChanged) journalSourceConflicts += 1;
          if (snapshotChanged) snapshotSourceConflicts += 1;
          return {
            state, skipped: true, blockedByTaskSourceChanged: true,
            taskJournalSourceChanged: journalChanged,
            taskSnapshotSourceChanged: snapshotChanged
          };
        }
      }
      // A preview tab can remain open across Reset All or an imported restore
      // even when its Task journal was already compacted/cleared. The ordinary
      // full-state writer must obey the same generation fence as foreground
      // Task edits and background Task compaction. Recheck immediately before
      // calling the real saver, after potentially expensive state preparation.
      // This is preview-only, best-effort admission; localStorage is not an
      // atomic cross-tab compare-and-swap and V1 remains authoritative.
      const fullSaveGeneration = previewFullSaveGeneration !== previewGenerationAtOpen
        && allowedSamePageReplacementCheckpoint(options)
        ? previewFullSaveGeneration : previewGenerationAtOpen;
      try { assertPreviewTaskGeneration(fullSaveGeneration); }
      catch (_) {
        fullSaveSourceRefusals += 1;
        return { state, skipped: true, blockedByTaskPreviewGenerationChanged: true };
      }
      const result = originalSaveStateSnapshot(candidate, protectedSaveOptions);
      if (!current.malformed && !isEmpty(current.record) && !result?.skipped && !result?.blockedByQuotaCircuit && result?.state) {
        try {
          clearVerifiedSnapshot(current, result.state);
        } catch (_) {}
      }
      return result;
    };
  }

  core.readPendingTaskMutations = (raw) => {
    const current = readRecord(raw);
    // Keep the public absent-key convention. Internal write guards compare
    // the actual storage value so a newly appeared empty string is a conflict.
    if (current.raw === null) current.raw = '';
    return current;
  };
  core.applyPendingTaskMutations = applyRecord;
  core.assertTaskMutationJournalWritable = assertJournalWritable;
  core.journalTaskMutation = journalMutation;
  core.journalTaskUpdates = journalTaskUpdates;
  // V2-branch migration stepping stone. This remains an ordinary V1
  // synchronous journal until real multi-context writer admission is proven.
  // Older journalTaskMutation callers and all recovery formats stay intact.
  core.journalTaskCompletionBatch = (rows) => journalMutation({ completionUpserts: rows });
  core.schedulePendingTaskMutationCompaction = scheduleCompaction;
  core.flushPendingTaskMutations = () => persistPending('explicit-flush');
  core.appendIsolatedDetachedTaskEvidence = journalMutationWithEvidence;
  core.clearPendingTaskMutations = () => {
    if (core.isIsolatedTaskCollectionSelected?.()) throw new Error('The collection requires its pending Task journal evidence.');
    if (core.allowsIsolatedDetachedEvidence?.() && readRecord().record.detachedEvidence)
      throw new Error('The detached collection requires its pending Task journal evidence.');
    // Unlike a normal edit, a SAME-PAGE Reset All may finish a scheduled
    // cleanup after its verified local epoch rotation. Only that exact,
    // snapshot-absent reset may use the new token once. Other old tabs must
    // reload, and an import/restore does not authorize Task-journal deletion.
    const localReset = previewLocalResetClear;
    let clearEpoch = previewGenerationAtOpen;
    if (localReset && previewGenerationEnforced) {
      let removedSnapshot = false;
      try { removedSnapshot = storage.getItem(STORAGE_KEY) === null; }
      catch (_) {}
      if (removedSnapshot) clearEpoch = localReset.generation;
    }
    assertPreviewTaskGeneration(clearEpoch);
    // Reset/recovery cleanup is a separate V1 writer, not an ordinary
    // Task mutation. Recheck the exact pending bytes immediately before
    // deletion so a detectable peer edit cannot be erased by an older
    // reset callback. This is best effort; localStorage has no atomic CAS.
    // Deliberately allow malformed bytes to be cleared by an authorized
    // destructive reset, as before; do not parse/normalize them here.
    let priorRaw, latestRaw;
    try {
      priorRaw = storage.getItem(JOURNAL_KEY);
      latestRaw = storage.getItem(JOURNAL_KEY);
    } catch (_) {
      journalSourceConflicts += 1;
      const error = new Error('Task journal reset cleanup source is unreadable; pending edits were not cleared.');
      error.code = 'TASKPOINTS_TASK_MUTATION_JOURNAL_CLEAR_SOURCE_UNREADABLE';
      throw error;
    }
    if ((priorRaw !== null && typeof priorRaw !== 'string')
      || (latestRaw !== null && typeof latestRaw !== 'string')
      || latestRaw !== priorRaw
      || (localReset && clearEpoch === localReset.generation
        && priorRaw !== localReset.pendingRaw)) {
      journalSourceConflicts += 1;
      const error = new Error('Task journal changed before reset cleanup; newer pending edits were preserved.');
      error.code = 'TASKPOINTS_TASK_MUTATION_JOURNAL_CLEAR_SOURCE_CHANGED';
      throw error;
    }
    // A cooperating peer can rotate the reset epoch during the source
    // preflight. Recheck before the destructive remove. This does not
    // promise atomic cross-tab CAS, which localStorage cannot provide.
    assertPreviewTaskGeneration(clearEpoch);
    if (localReset && clearEpoch === localReset.generation) {
      // The reset's absent V1 source is part of its one-use authorization:
      // if a peer restored/recreated the snapshot during the journal reads,
      // never delete that peer's pending Task work under an old reset.
      let stillAbsent = false;
      try { stillAbsent = storage.getItem(STORAGE_KEY) === null; }
      catch (_) {}
      if (!stillAbsent) {
        snapshotSourceConflicts += 1;
        const error = new Error('Task reset source changed before cleanup; pending edits were preserved.');
        error.code = 'TASKPOINTS_TASK_MUTATION_JOURNAL_CLEAR_RESET_SOURCE_CHANGED';
        throw error;
      }
    }
    storage.removeItem(JOURNAL_KEY);
    // Reset/recovery callers must never report a cleared Task journal while
    // stale pending edits can still replay after a later app restart.
    let remaining;
    try { remaining = storage.getItem(JOURNAL_KEY); }
    catch (_) { remaining = undefined; }
    if (remaining !== null) {
      journalWritesUnverified += 1;
      const error = new Error('Task mutation journal cleanup was not verified; pending changes were preserved.');
      error.code = 'TASKPOINTS_TASK_MUTATION_JOURNAL_UNVERIFIED_CLEAR';
      throw error;
    }
    journalWritesVerified += 1;
    if (localReset && clearEpoch === localReset.generation)
      previewLocalResetClear = null; // single-use authorization
    invalidateReadCaches();
    return true;
  };
  core.getTaskMutationJournalStatus = () => {
    const current = readRecord();
    return {
      installed: true,
      malformed: current.malformed,
      tasks: current.record.tasks.length,
      completionUpserts: current.record.completionUpserts.length,
      completionDeletes: current.record.completionDeletes.length,
      compactionScheduled,
      compactionRunning,
      retryCount,
      minIdleBeforeCompactionMs: COMPACTION_MIN_IDLE_MS,
      preflightDeferrals,
      compactionsStarted,
      compactionsCompleted,
      mutationGeneration,
      journalWritesVerified,
      journalWritesUnverified,
      journalSourceConflicts,
      snapshotSourceConflicts,
      fullSaveSourceRefusals,
      previewGenerationEnforced,
      previewGenerationBlocks
    };
  };

  const detachedRollback = ['localhost','127.0.0.1'].includes(global.location?.hostname)
    && global.location.pathname === '/experiments/v2-home-plus-one-day/full/rollback.html';
  if (!detachedRollback) global.setTimeout?.(() => scheduleCompaction('startup-replay'), 0);
})(typeof window !== 'undefined' ? window : globalThis);
