;(function installTaskPointsAuditGoldIntegrity(global) {
  'use strict';

  // Pure, read-only checks. No Gold recalculation or historical recovery.
  // Pre-launch transactions belong to the legacy economy and cannot be
  // reconstructed from goldOutcome without double-counting opening balances.
  const EPS = 0.11;
  const LIMIT = 60;
  const round = value => Math.round((value + Number.EPSILON) * 10) / 10;
  const asId = value => String(value == null ? '' : value).trim();
  const entries = value => Array.isArray(value) ? value : [];
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
  const day = row => {
    for (const value of [row?.dateKey, row?.date, row?.completedAtISO, row?.finalizedAtISO,
      row?.recordedAtISO, row?.createdAtISO]) {
      const candidate = asId(value).slice(0, 10);
      if (validDate(candidate)) return candidate;
    }
    return '';
  };
  const issue = (list, message) => {
    if (list.length < LIMIT) list.push(message);
  };
  const make = (id, title, status, expected, actual, details, trace, tips) => ({
    id, title, section: 'Gold Integrity', status, expected, actual,
    details, trace, ...(tips ? { tips } : {})
  });

  // The December 12 incident repair predates durable repair receipts. Recognize
  // only this exact evidenced transition, never a generic backward date change.
  const incidentLaunch = { date: '2026-12-12', stamp: '2026-12-13T02:17:53.484Z' };
  const originalLaunch = { date: '2026-11-05', stamp: '2026-11-05T11:46:23.479Z' };
  const canonical = value => Array.isArray(value)
    ? '[' + value.map(canonical).join(',') + ']'
    : value && typeof value === 'object'
      ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
      : JSON.stringify(value);
  function verifyDecemberLaunchRepair(economy, ledger, previous, balanceIssues) {
    const prior = previous.goldEconomy;
    const priorRows = previous.goldLedger;
    if (economy?.launchedAtISO !== originalLaunch.stamp || prior.launchedAtISO !== incidentLaunch.stamp)
      return { ok: false, reason: 'Not the known incident timestamp transition.' };
    if (balanceIssues.length) return { ok: false, reason: 'Current ledger balance integrity failed.' };
    if (economy.launchDateKey !== originalLaunch.date || prior.launchDateKey !== incidentLaunch.date)
      return { ok: false, reason: 'Launch date key differs (current: ' + asId(economy.launchDateKey) +
        ', backup: ' + asId(prior.launchDateKey) + ').' };
    if (!priorRows.length || priorRows.length >= ledger.length)
      return { ok: false, reason: 'Unexpected ledger length (backup: ' + priorRows.length + ', current: ' + ledger.length + ').' };
    const openings = ledger.filter(row => row?.type === 'opening_balance');
    if (!openings.length || openings.some(row => row.dateKey !== originalLaunch.date ||
        row.createdAtISO !== originalLaunch.stamp))
      return { ok: false, reason: 'Original opening-balance date or timestamp does not match.' };
    // Every earlier row, not just its ID, must survive unchanged in append order.
    const mismatch = priorRows.findIndex((row, i) => canonical(row) !== canonical(ledger[i]));
    if (mismatch !== -1) {
      const a = priorRows[mismatch], b = ledger[mismatch];
      const fields = [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])]
        .filter(key => canonical(a?.[key]) !== canonical(b?.[key])).slice(0, 8);
      return { ok: false, reason: 'Backup ledger differs at row ' + (mismatch + 1) +
        ' of ' + priorRows.length + ' (fields: ' + (fields.join(', ') || 'row shape') + ').' };
    }
    const originals = new Map(ledger.map((row, i) => [row?.id, { row, i }]));
    const corrections = ledger.map((row, i) => ({ row, i })).filter(({ row }) =>
      row?.meta?.reason === 'gold_incident_historical_champion_reversal');
    if (corrections.length !== 3) return { ok: false, reason: 'Expected three incident reversals; found ' + corrections.length + '.' };
    const reversed = new Set();
    const amounts = [];
    for (const { row, i } of corrections) {
      const id = row.meta.reversalOf;
      const original = originals.get(id);
      if (i < priorRows.length)
        return { ok: false, reason: 'Backup already contains an incident reversal despite the old launch timestamp.' };
      if (!original || reversed.has(id) || original.i >= i ||
          row.id !== 'gold:incident-champion-reversal:' + id || row.type !== 'manual_adjustment' ||
          original.row.type !== 'champion_bonus' || row.playerId !== original.row.playerId ||
          !row.seasonId || row.seasonId !== original.row.seasonId ||
          !entries(economy.ignoredChampionKeys).includes(row.seasonId) ||
          !validDate(original.row.dateKey) || original.row.dateKey >= originalLaunch.date ||
          row.meta.originalDateKey !== original.row.dateKey ||
          !Number.isFinite(Date.parse(row.createdAtISO)) || Date.parse(row.createdAtISO) < Date.parse(incidentLaunch.stamp) ||
          typeof original.row.amount !== 'number' || typeof row.amount !== 'number' ||
          row.amount !== -original.row.amount) return { ok: false, reason: 'Incident reversal at current row ' + (i + 1) + ' did not match its original award or exclusion metadata.' };
      reversed.add(id);
      amounts.push(row.amount);
    }
    return amounts.sort((a,b) => a-b).join(',') === '-30,-25,-25'
      ? { ok: true } : { ok: false, reason: 'Incident reversal amounts differ from the three approved corrections.' };
  }

  function isEmptyIncidentSnapshot(snapshot) {
    const previous = snapshot?.state || snapshot;
    return Number(previous?.goldEconomy?.version) === 1 &&
      previous.goldEconomy.launchedAtISO === incidentLaunch.stamp &&
      previous.goldEconomy.launchDateKey === incidentLaunch.date &&
      Array.isArray(previous.goldLedger) && previous.goldLedger.length === 0;
  }

  function buildGoldIntegrityChecks(inputState, options = {}) {
    const state = inputState && typeof inputState === 'object' ? inputState : {};
    const ledger = entries(state.goldLedger);
    const economy = state.goldEconomy && typeof state.goldEconomy === 'object' ? state.goldEconomy : null;
    const launch = asId(economy?.launchDateKey).slice(0, 10);
    const hasEconomy = Number(economy?.version) === 1 && validDate(launch);
    const participantNames = new Map([['YOU', asId(state.youName) || 'You']]);
    entries(state.players).forEach(player => {
      const id = asId(player?.id || player?.playerId);
      if (id) participantNames.set(id, asId(player?.name) || id);
    });
    const name = id => participantNames.get(id) || id;
    const money = value => (Number.isFinite(value) ? round(value).toFixed(1) : '?');

    // 1: Recompute each running balance from append order and compare balanceAfter.
    // Include every player, even if inactive or missing from state.players.
    const balanceIssues = [];
    const balanceWarnings = [];
    const ids = new Set();
    const balances = new Map();
    const rowIds = new Set();
    const allPlayers = new Set([...participantNames.keys()]);
    ledger.forEach((row, index) => {
      const label = 'Row ' + (index + 1) + ' (' + asId(row?.id || 'no ID') + ')';
      const rowId = asId(row?.id);
      const playerId = asId(row?.playerId);
      const amount = row?.amount == null || row.amount === '' ? NaN : Number(row.amount);
      if (!rowId) issue(balanceIssues, label + ': missing transaction ID.');
      else if (rowIds.has(rowId)) issue(balanceIssues, label + ': duplicate transaction ID.');
      else rowIds.add(rowId);
      if (!playerId) { issue(balanceIssues, label + ': missing player ID.'); return; }
      if (!Number.isFinite(amount)) { issue(balanceIssues, label + ': invalid Gold amount.'); return; }
      ids.add(playerId);
      allPlayers.add(playerId);
      const next = round((balances.get(playerId) || 0) + amount);
      balances.set(playerId, next);
      if (next < -EPS) issue(balanceIssues, name(playerId) + ': wallet became negative (' + money(next) + ') after ' + label + '.');
      if (row.balanceAfter == null || row.balanceAfter === '') {
        issue(balanceWarnings, label + ': saved balanceAfter is missing.');
      } else if (!Number.isFinite(Number(row.balanceAfter)) || Math.abs(Number(row.balanceAfter) - next) > EPS) {
        issue(balanceIssues, name(playerId) + ': ' + label + ' stored balanceAfter ' +
          money(Number(row.balanceAfter)) + ', but running total is ' + money(next) + '.');
      }
    });
    if (typeof options.getGoldBalance === 'function' && hasEconomy) {
      allPlayers.forEach(playerId => {
        try {
          const displayed = Number(options.getGoldBalance(state, playerId));
          const actual = balances.get(playerId) || 0;
          if (!Number.isFinite(displayed) || Math.abs(displayed - actual) > EPS) {
            issue(balanceIssues, name(playerId) + ': displayed Gold ' + money(displayed) +
              ' differs from ledger ' + money(actual) + '.');
          }
        } catch (error) {
          issue(balanceWarnings, name(playerId) + ': could not verify displayed Gold (' +
            String(error?.message || error) + ').');
        }
      });
    }
    const balanceStatus = balanceIssues.length ? 'FAIL' : !hasEconomy || balanceWarnings.length ? 'WARN' : 'PASS';
    const balanceCheck = make('gold-ledger-balance-integrity', 'Gold balances and ledger entries reconcile',
      balanceStatus, 'All player balances equal the signed ledger sum; transaction IDs are unique; saved running balances agree; no negative wallets',
      ledger.length + ' transactions • ' + ids.size + ' ledger players • ' + balanceIssues.length +
      ' error(s) • ' + balanceWarnings.length + ' warning(s)',
      [...balanceIssues, ...balanceWarnings, ...(!hasEconomy ? ['Gold economy is absent or has invalid version/launch date.'] : [])],
      'state.goldLedger[] amount/balanceAfter/id + TaskPointsCore.getGoldBalance',
      'Investigate the saved Gold ledger; do not automatically recreate or credit missing transactions.');

    // 2: A transfer must have exactly one loss and one equal gain, no duplicates.
    const transferIssues = [];
    const transferWarnings = [];
    const transfers = new Map();
    ledger.forEach((row, index) => {
      if (row?.type !== 'matchup_theft') return;
      const transferId = asId(row.transferId);
      const matchupId = asId(row.matchupId);
      const key = transferId || (matchupId ? 'legacy-matchup:' + matchupId : '');
      if (!key) {
        issue(transferWarnings, 'Theft row ' + (index + 1) + ' has no transferId or matchupId.');
        return;
      }
      if (!transfers.has(key)) transfers.set(key, []);
      transfers.get(key).push(row);
    });
    transfers.forEach((rows, transferId) => {
      const positives = rows.filter(row => Number(row.amount) > 0);
      const negatives = rows.filter(row => Number(row.amount) < 0);
      if (rows.length !== 2 || positives.length !== 1 || negatives.length !== 1) {
        issue(transferIssues, transferId + ': expected one gain and one loss; found ' +
          positives.length + ' gain(s), ' + negatives.length + ' loss(es), ' + rows.length + ' total.');
        return;
      }
      const gain = positives[0];
      const loss = negatives[0];
      if (Math.abs(Number(gain.amount) + Number(loss.amount)) > 0.051) {
        issue(transferIssues, transferId + ': gain ' + money(Number(gain.amount)) +
          ' and loss ' + money(Number(loss.amount)) + ' do not cancel.');
      }
      const winner = asId(gain.playerId);
      const loser = asId(loss.playerId);
      if (!winner || !loser || winner === loser ||
          asId(gain.opponentId) !== loser || asId(loss.opponentId) !== winner) {
        issue(transferIssues, transferId + ': theft player/opponent IDs do not form a reciprocal transfer.');
      }
      if (asId(gain.matchupId) !== asId(loss.matchupId)) {
        issue(transferIssues, transferId + ': gain and loss refer to different matchups.');
      }
    });
    const theftCheck = make('gold-theft-pair-integrity', 'Gold theft transfers are paired and unique',
      transferIssues.length ? 'FAIL' : !hasEconomy || transferWarnings.length ? 'WARN' : 'PASS',
      'Every theft has one positive and one matching negative transaction, opposite players and matching matchup IDs',
      transfers.size + ' transfers checked • ' + transferIssues.length + ' error(s) • ' +
      transferWarnings.length + ' warning(s)',
      [...transferIssues, ...transferWarnings],
      'state.goldLedger[] type=matchup_theft, transferId, matchupId, playerId, opponentId, amount');

    // 3: Every saved post-launch settled matchup outcome must have its matching
    // win-margin and theft gain, except intentionally ignored launch-day games.
    const coverageIssues = [];
    const coverageWarnings = [];
    const prelaunch = { count: 0 };
    const covered = new Set();
    const marginIndex = new Set();
    const theftIndex = new Set();
    ledger.forEach(row => {
      const match = asId(row?.matchupId);
      const player = asId(row?.playerId);
      if (!match || !player || !Number.isFinite(Number(row?.amount)) || Number(row.amount) <= 0) return;
      if (row.type === 'matchup_margin') marginIndex.add(match + '|' + player);
      if (row.type === 'matchup_theft') theftIndex.add(match + '|' + player);
    });
    const ignored = new Set(entries(economy?.ignoredSameDayMatchupKeys).map(asId));
    const walk = (rows, kind = 'matchups') => entries(rows).forEach(row => {
      const outcome = row?.goldOutcome;
      if (outcome?.settled !== true) return;
      const theft = Number(outcome.theftGoldStolen || 0);
      const margin = Number(outcome.marginGoldAwarded || 0);
      if (!(theft > 0 || margin > 0)) return;
      const winner = asId(outcome.winnerId);
      const match = asId(kind === 'gameHistory'
        ? (row?.matchupId || row?.id)
        : (row?.id || row?.matchupId));
      const when = day(row);
      if (!winner || !match || !when) {
        issue(coverageWarnings, 'Settled Gold outcome has missing winner, matchup ID, or date; cannot check matching transactions.');
        return;
      }
      const key = match + '|' + winner;
      if (covered.has(key)) return;
      covered.add(key);
      if (hasEconomy && when < launch) { prelaunch.count++; return; }
      if (!hasEconomy) return;
      const identity = typeof options.matchupIdentity === 'function'
        ? options.matchupIdentity(row) : 'id:' + match;
      if (when === launch && ignored.has(asId(identity))) return;
      if (theft > 0 && !theftIndex.has(key)) {
        issue(coverageIssues, when + ' ' + name(winner) + ': settled theft of ' + money(theft) +
          ' Gold has no positive ledger entry (' + match + ').');
      }
      if (margin > 0 && !marginIndex.has(key)) {
        issue(coverageIssues, when + ' ' + name(winner) + ': settled margin award of ' + money(margin) +
          ' Gold has no matching ledger entry (' + match + ').');
      }
    });
    walk(state.matchups);
    walk(state.gameHistory, 'gameHistory');
    walk(state.currentSeason?.tournamentMatchupResults);
    entries(state.seasonHistory).forEach(season => walk(season?.tournamentMatchupResults));
    entries(state.schedule).forEach(slate => walk(slate?.matchups));
    const coverageCheck = make('gold-post-launch-outcome-coverage', 'Settled Gold outcomes have ledger transactions',
      !hasEconomy ? 'WARN' : coverageIssues.length ? 'FAIL' : coverageWarnings.length ? 'WARN' : 'PASS',
      'Every post-launch settled Gold theft/margin has a corresponding ledger gain; historical pre-launch outcomes are exempt',
      covered.size + ' unique outcome(s) • ' + prelaunch.count + ' pre-launch excluded • ' +
      coverageIssues.length + ' missing entry/entries',
      [...coverageIssues, ...coverageWarnings, ...(!hasEconomy ? ['Gold launch date unavailable; post-launch coverage cannot be assessed.'] : [])],
      'matchups/gameHistory/seasonHistory goldOutcome vs goldLedger[] dateKey/matchupId',
      'Investigate missing post-launch entries before correcting Gold totals. Do not replay pre-launch thefts on top of opening balances.');

    // 4: Detect a changed launch epoch or disappearing ledger IDs relative to
    // older rolling snapshots. This is a read-only comparison, not a restore.
    const launchIssues = [];
    const launchWarnings = [];
    let comparable = 0;
    let recognizedRepairs = 0;
    let emptyIncidentSnapshots = 0;
    let verifiedRecoveryRows = 0;
    let recoveryVerification;
    if (!hasEconomy) issue(launchIssues, 'Gold economy version or launch date missing/invalid.');
    if (!Array.isArray(state.goldLedger)) issue(launchIssues, 'Gold ledger array is missing.');
    const nowLaunch = asId(economy?.launchedAtISO);
    if (hasEconomy && (!nowLaunch || !Number.isFinite(Date.parse(nowLaunch)))) {
      issue(launchIssues, 'Gold economy has no valid initialization timestamp.');
    }
    ledger.filter(row => row?.type === 'opening_balance').forEach(row => {
      if (hasEconomy && asId(row.dateKey).slice(0,10) !== launch) {
        issue(launchIssues, 'Opening balance for ' + name(asId(row.playerId)) +
          ' is dated ' + asId(row.dateKey) + ', not the ledger launch date ' + launch + '.');
      }
    });
    entries(options.rollingBackups).forEach(snapshot => {
      const previous = snapshot?.state || snapshot;
      if (!previous || typeof previous !== 'object') return;
      const prevEconomy = previous.goldEconomy;
      const prevLedger = previous.goldLedger;
      if (!prevEconomy || Number(prevEconomy.version) !== 1 || !Array.isArray(prevLedger)) return;
      const before = asId(prevEconomy.launchedAtISO);
      if (!before || !Number.isFinite(Date.parse(before))) return;
      const source = asId(snapshot?.source) || 'rolling backup';
      if (!prevLedger.length && isEmptyIncidentSnapshot(snapshot) && nowLaunch === originalLaunch.stamp) {
        emptyIncidentSnapshots++;
        // An empty rolling backup cannot prove history. Use only the separate,
        // hash-checked recovery copy created just before the incident repair.
        if (!recoveryVerification) {
          const recovery = options.verifiedIncidentRecovery?.state;
          const timestamp = Date.parse(options.verifiedIncidentRecovery?.timestamp);
          const reversalIndex = ledger.findIndex(row => row?.meta?.reason === 'gold_incident_historical_champion_reversal');
          const reversalTime = Date.parse(ledger[reversalIndex]?.createdAtISO);
          if (!recovery || Number(recovery.goldEconomy?.version) !== 1 ||
              !Array.isArray(recovery.goldLedger) || recovery.goldLedger.length !== reversalIndex ||
              !Number.isFinite(timestamp) ||
              !Number.isFinite(reversalTime) || timestamp < Date.parse(incidentLaunch.stamp) || timestamp > reversalTime) {
            recoveryVerification = { ok: false, reason: 'No eligible independently verified pre-repair recovery snapshot.' };
          } else {
            recoveryVerification = verifyDecemberLaunchRepair(economy, ledger, recovery, balanceIssues);
            if (recoveryVerification.ok) {
              verifiedRecoveryRows = recovery.goldLedger.length;
              comparable++;
            }
          }
        }
        if (!recoveryVerification.ok) issue(launchIssues, source + ': empty incident ledger; ' + recoveryVerification.reason);
        return;
      }
      if (!prevLedger.length && nowLaunch === before) {
        issue(launchWarnings, source + ': empty Gold ledger; cannot verify history from this snapshot.');
        return;
      }
      comparable++;
      if (nowLaunch && before !== nowLaunch) {
        const verification = hasEconomy
          ? verifyDecemberLaunchRepair(economy, ledger, previous, balanceIssues)
          : { ok: false, reason: 'Current economy metadata is invalid.' };
        if (verification.ok) {
          recognizedRepairs++;
        } else {
          issue(launchIssues, source + ': Gold ledger initialization changed from ' +
            before + ' to ' + nowLaunch + '. ' + verification.reason);
        }
      }
      const currentIds = rowIds;
      const missing = prevLedger.filter(row => row?.id && !currentIds.has(asId(row.id)));
      if (missing.length) issue(launchIssues, source + ': ' + missing.length +
        ' previously saved Gold transaction ID(s) are missing from the current ledger.');
    });
    entries(options.backupReadErrors).forEach(message => issue(launchWarnings, String(message)));
    if (!comparable) issue(launchWarnings,
      'No earlier readable Gold ledger snapshot was available for launch-date/transaction continuity comparison.');
    const launchCheck = make('gold-ledger-launch-continuity', 'Gold Ledger initialization and history stay stable',
      launchIssues.length ? 'FAIL' : launchWarnings.length ? 'WARN' : 'PASS',
      'Ledger launch timestamp is valid and unchanged from available rolling backups (except the verified December incident repair), and previously saved transactions are retained',
      'Launch ' + (nowLaunch || 'missing') + ' • ' + comparable + ' prior snapshot(s) compared' +
      (recognizedRepairs ? ' • ' + recognizedRepairs + ' pre-repair snapshot(s) verified and retained' : '') +
      (emptyIncidentSnapshots ? ' • ' + emptyIncidentSnapshots + ' empty incident snapshot(s), not used as history evidence' : '') +
      (verifiedRecoveryRows ? ' • Independent pre-repair copy: ' + verifiedRecoveryRows + ' unchanged transactions verified' : ''),
      [...launchIssues, ...launchWarnings],
      'state.goldEconomy + goldLedger[] + rolling backups + verified incident recovery snapshot',
      'Do not reset the Gold economy automatically; inspect older verified backups if the launch date unexpectedly changed.');

    return [balanceCheck, theftCheck, coverageCheck, launchCheck];
  }

  const api = { buildGoldIntegrityChecks, isEmptyIncidentSnapshot };
  global.TaskPointsAuditGoldIntegrity = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
