const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function boot(day, saved = true, official = null) {
  const reads = [];
  const writes = [];
  const window = {
    document: {},
    __tpMobileBootCoordinator: official === null ? undefined : { isRevealed: () => false },
    localStorage: { getItem: () => saved ? 'saved' : null },
    TaskPointsBracketBuilder: {},
    TaskPointsCore: {
      isOfficialStartupSeason: (raw, id) => official && raw === 'saved' && id === 'season_4_december_2026',
      todayKey: () => day,
      normalizeState: state => state,
      loadAppState(options) {
        reads.push({ ...options });
        return { state: { seasonHistory: [
          { id: 'season_3_october_2026' }, { id: 'season_4_december_2026' }
        ] } };
      },
      saveStateSnapshot(state) { writes.push(state); }
    }
  };
  for (const n of [3, 4]) {
    const source = fs.readFileSync(require.resolve('../season' + n + '_tournament_rollover.js'), 'utf8');
    vm.runInNewContext(source, { window, console: { error: (...args) => assert.fail(args.join(' ')) } });
  }
  return { reads, writes, october: window.TaskPointsSeasonThreeTournamentRollover };
}

test('December Home skips only a confirmed official season, keeping normal rollover on a miss', () => {
  assert.deepEqual(boot('2026-12-24', true, true).reads, []);
  assert.equal(boot('2026-12-24', true, false).reads.length, 1);
  assert.deepEqual(boot('2026-12-24', false, true).writes, []);
});

test('inactive automatic tournament hooks do not load history', () => {
  for (const day of ['2026-09-30', '2026-11-01', '2026-11-30', '2027-01-01']) {
    assert.deepEqual(boot(day).reads, [], day);
  }
  assert.deepEqual(boot('2026-12-19', false).reads, []);
});

test('only the active tournament reads on startup, including both boundaries', () => {
  for (const day of ['2026-10-01','2026-10-31','2026-12-01','2026-12-19','2026-12-31']) {
    const { reads, writes } = boot(day);
    assert.deepEqual(reads, [{ syncDerived: false, persistSync: false }], day);
    assert.deepEqual(writes, [], day);
  }
});

test('explicit October rollover retains state and late override outside October', () => {
  const { october, reads } = boot('2026-11-03');
  const ordinary = october.persistAutomaticRollover();
  assert.equal(ordinary.reason, 'after_tournament_window');
  assert.equal(ordinary.state.seasonHistory.length, 2);
  const late = october.persistAutomaticRollover({ allowLateRollover: true });
  assert.notEqual(late.reason, 'after_tournament_window');
  assert.equal(reads.length, 2);
});
