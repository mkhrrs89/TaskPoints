(function installRecoveryHoldCompletion(global) {
  'use strict';
  const PRIMARY = 'taskpoints_v1';
  const HOLD = 'taskpoints_emergency_recovery_hold_v1';
  const MODE = 'taskpoints_phase4_storage_mode_v1';
  const DIAGNOSTICS = 'taskpoints_storage_data_loss_guard_v1';
  const PAGE_LOCK = 'taskpoints_active_page_v1';
  const JOURNALS = [
    'taskpoints_pending_habit_deltas_v1', 'taskpoints_pending_player_edits_v1',
    'taskpoints_pending_task_mutations_v1', 'taskpoints_pending_flex_completions_v1',
    'taskpoints_pending_flex_order_v1', 'taskpoints_pending_inbox_state_v1',
    'taskpoints_phase5b_pending_changes_v1'
  ];
  const parse = raw => { try { return JSON.parse(raw); } catch (_) { return null; } };

  function capture(storage) {
    const primary = storage.getItem(PRIMARY);
    const holdRaw = storage.getItem(HOLD);
    const hold = parse(holdRaw);
    const diagnostics = parse(storage.getItem(DIAGNOSTICS));
    if (!primary) throw Error('The current save is missing. Recovery hold was retained.');
    const manual = hold?.reason === 'manual_emergency_recovery' && Number.isFinite(Date.parse(hold.enteredAtISO));
    const restored = hold?.reason === 'verified_secondary_post_restore_validation' && hold.restored === true
      && typeof hold.restoredAtISO === 'string' && Number.isFinite(Date.parse(hold.restoredAtISO));
    if (hold?.active !== true || !(manual || restored))
      throw Error('No eligible recovery hold was found. No protection changed.');
    const commitRaw = restored ? storage.getItem('taskpoints_recovery_write_lock_v1') : null;
    if (restored) {
      const commit = parse(commitRaw);
      if (commit?.active !== true || commit.reason !== 'verified_secondary_manual_restore' ||
          !commit.token || !(Number(commit.committedAtMs) > 0) ||
          Number(commit.committedAtMs) > Date.parse(hold.restoredAtISO))
        throw Error('The completed restore could not be verified. Recovery hold was retained.');
    }
    if (storage.getItem(MODE) !== 'off') throw Error('IndexedDB Primary must remain Off.');
    if (diagnostics?.enabled !== true || diagnostics?.phase5bLiveBundleDisabled !== true)
      throw Error('The data-loss guard could not be verified.');
    if (storage.getItem('taskpoints_storage_guard_incident_v1') !== null
      || storage.getItem('taskpoints_recovery_attempt_lock_v1') !== null)
      throw Error('A storage incident or recovery attempt is still active. Recovery hold was retained.');
    for (const key of JOURNALS) {
      const value = storage.getItem(key);
      if (value === null) continue;
      const decoded = parse(value);
      if (key === 'taskpoints_pending_player_edits_v1') {
        // The core's verified compaction writes {version:1, edits:[]} rather
        // than deleting the journal. Do not misclassify this valid empty
        // envelope as pending, and never modify or discard its bytes.
        if (decoded && decoded.version === 1 && Array.isArray(decoded.edits)
          && Object.keys(decoded).length === 2) {
          if (decoded.edits.length === 0) continue;
          throw Error(`${decoded.edits.length} pending player edit(s) were found. Recovery hold was retained; no edits were discarded.`);
        }
        throw Error('Player edit journal has an unreadable or unsupported format. Recovery hold was retained.');
      }
      // Other journals remain fail-closed: only absent or explicitly empty
      // arrays are accepted. Never treat unknown objects as empty.
      if (!(Array.isArray(decoded) && decoded.length === 0))
        throw Error(`Pending or unreadable saved changes (${key}). Recovery hold was retained.`);
    }
    return {primary, holdRaw, commitRaw};
  }

  function requireUnchanged(storage, expected) {
    const now = capture(storage);
    if (now.primary !== expected.primary || now.holdRaw !== expected.holdRaw || now.commitRaw !== expected.commitRaw)
      throw Error('The current save or recovery hold changed. No protection changed. Retry from Storage Health.');
  }

  async function finish({storage, locks, verifySecondary, confirm, notify = () => {}}) {
    if (typeof locks?.request !== 'function' || typeof verifySecondary !== 'function')
      throw Error('Exclusive page access or secondary verification is unavailable. Recovery hold was retained.');
    return locks.request(PAGE_LOCK, {mode:'exclusive', ifAvailable:true}, async lock => {
      if (!lock) throw Error('Another TaskPoints page is active. Close other pages and try again.');
      const expected = capture(storage);
      notify('Checking the current save against the independent secondary mirror…');
      const checked = await verifySecondary(expected.primary);
      requireUnchanged(storage, expected);
      if (checked?.verified !== true || !(checked.majorTotal > 0))
        throw Error('The current save, independent secondary copy, or known-good vault baseline could not be verified. Recovery hold was retained.');
      if (!confirm(`Keep the current save (${checked.majorTotal.toLocaleString()} major records) and finish the recovery hold? No saved records will be replaced. Confirm that a fresh full backup was exported and other TaskPoints pages are closed.`))
        return {finished:false, cancelled:true};
      // Confirmation can remain open indefinitely. Re-read the independent
      // mirror and live protection conditions after it, then compare the
      // exact captured primary and hold immediately before the only write.
      const final = await verifySecondary(expected.primary);
      requireUnchanged(storage, expected);
      if (final?.verified !== true || final.majorTotal !== checked.majorTotal)
        throw Error('The independent verification changed. Recovery hold was retained.');
      storage.removeItem(HOLD);
      if (storage.getItem(HOLD) !== null) throw Error('Recovery hold could not be released.');
      if (storage.getItem(PRIMARY) !== expected.primary || storage.getItem(MODE) !== 'off')
        throw Error('Storage changed unexpectedly. Do not apply Gold repair; reopen Storage Health.');
      return {finished:true, majorTotal:checked.majorTotal};
    });
  }
  global.TaskPointsRecoveryHoldCompletion = {finish};
  const panel = global.document?.getElementById('finishRecoveryPanel');
  const button = global.document?.getElementById('finishRecoveryBtn');
  const status = global.document?.getElementById('finishRecoveryStatus');
  if (!panel || !button || !status) return;
  try { panel.hidden = !global.localStorage.getItem(HOLD); } catch (_) { return; }
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const result = await finish({storage:global.localStorage,locks:global.navigator?.locks,
        verifySecondary:global.TaskPointsStorageHealth?.verifySecondaryForRecoveryCompletion,
        confirm:message=>global.confirm(message),notify:message=>{status.textContent=message;}});
      if (result.finished) {
        status.textContent = `Recovery hold finished. All ${result.majorTotal.toLocaleString()} major records remain unchanged. IndexedDB Primary is Off. Refresh Storage Health to confirm.`;
        global.document.getElementById('refreshBtn')?.click();
      } else {
        status.textContent = 'Cancelled. Recovery hold and all saved data remain unchanged.';
        button.disabled = false;
      }
    } catch (error) {
      status.textContent = String(error?.message || error);
      button.disabled = false;
    }
  });
})(typeof window !== 'undefined' ? window : globalThis);
