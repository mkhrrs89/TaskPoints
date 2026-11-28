const test = require('node:test');
const assert = require('node:assert/strict');

global.window = global;
const storage = new Map();
global.localStorage = {
  getItem: (key) => storage.has(String(key)) ? storage.get(String(key)) : null,
  setItem: (key, value) => { storage.set(String(key), String(value)); },
  removeItem: (key) => { storage.delete(String(key)); },
  key: (index) => Array.from(storage.keys())[index] || null,
  get length() { return storage.size; }
};
require('../scoring_core.js');

const core = global.TaskPointsCore;

test('computeCalLogBonusPoints handles edge cases', () => {
  assert.equal(core.computeCalLogBonusPoints([]), 0);
  assert.equal(core.computeCalLogBonusPoints([{ calories: 0 }]), 0);
  assert.equal(core.computeCalLogBonusPoints([{ calories: 0 }, { calories: '0' }]), 0);
  assert.equal(core.computeCalLogBonusPoints([{ calories: 10 }]), 2);
  assert.equal(core.computeCalLogBonusPoints([{ calories: 0 }, { calories: 10 }]), 2);
  assert.equal(core.computeCalLogBonusPoints([{ calories: NaN }, { calories: 0 }]), 0);
  assert.equal(core.computeCalLogBonusPoints([{ calories: -10 }]), 0);
});

test('computeCalLogBonusPoints uses configurable calories.logBonus', () => {
  const entries = [{ calories: 120 }];
  assert.equal(core.computeCalLogBonusPoints(entries, { scoringSettings: { calories: { logBonus: 3.5 } } }), 3.5);
  assert.equal(core.computeCalLogBonusPoints(entries, { scoringSettings: { calories: { logBonus: 0 } } }), 0);
});

test('aggregateCompletionsByDate adds/removes cal log bonus idempotently', () => {
  const dateIso = '2026-02-01T12:00:00.000Z';
  const entry = {
    id: 'cal-1',
    title: 'Calories (100)',
    completedAtISO: dateIso,
    calories: 100,
    points: 0,
  };

  let rollup = core.aggregateCompletionsByDate([entry], {});
  assert.equal(rollup.dailyTotals['2026-02-01'], 10 + 2);

  const edited = { ...entry, title: 'Calories (0)', calories: 0 };
  rollup = core.aggregateCompletionsByDate([edited], {});
  assert.equal(rollup.dailyTotals['2026-02-01'], 10);
});


test('saveStateSnapshot preserves existing reminders from stale snapshots', () => {
  storage.clear();
  const existing = core.normalizeState({
    tasks: [],
    reminders: [{ id: 'rem-1', text: 'Do not drop me', createdAtISO: '2026-05-28T12:00:00.000Z' }],
    completions: [],
    players: [],
    habits: [],
    flexActions: [],
    gameHistory: [],
    matchups: [],
    schedule: [],
    opponentDripSchedules: []
  });
  global.localStorage.setItem(core.STORAGE_KEY, JSON.stringify(existing));

  const stale = core.normalizeState({
    tasks: [],
    completions: [],
    players: [],
    habits: [],
    flexActions: [],
    gameHistory: [],
    matchups: [],
    schedule: [],
    opponentDripSchedules: []
  });
  core.saveStateSnapshot(stale, { storageKey: core.STORAGE_KEY });
  const saved = core.parseTaskPointsStorageJson(global.localStorage.getItem(core.STORAGE_KEY), {});
  assert.equal(saved.reminders.length, 1);
  assert.equal(saved.reminders[0].text, 'Do not drop me');
});

test('routine stale snapshots cannot overwrite an authoritative Notes cache', () => {
  storage.clear();
  const canonicalNotes = 'shorter current notes';
  const existing = core.normalizeState({
    tasks: [],
    reminders: [],
    completions: [],
    players: [],
    habits: [],
    flexActions: [],
    gameHistory: [],
    matchups: [],
    schedule: [],
    opponentDripSchedules: [],
    notes: canonicalNotes
  });
  global.localStorage.setItem(core.STORAGE_KEY, JSON.stringify(existing));
  global.localStorage.setItem('taskpoints_notes_v1', canonicalNotes);
  global.localStorage.setItem('taskpoints_notes_authoritative_v1', '1');

  const stale = core.normalizeState({
    ...existing,
    notes: 'older and much longer stale notes that must not come back'
  });
  core.saveStateSnapshot(stale, { storageKey: core.STORAGE_KEY, savePath: 'unrelated-page-save' });

  const saved = core.parseTaskPointsStorageJson(global.localStorage.getItem(core.STORAGE_KEY), {});
  assert.equal(saved.notes, canonicalNotes);
  assert.equal(global.localStorage.getItem('taskpoints_notes_v1'), canonicalNotes);
});

test('dirty Notes cache is protected before the full-state mirror catches up', () => {
  storage.clear();
  const existing = core.normalizeState({
    tasks: [],
    reminders: [],
    completions: [],
    players: [],
    habits: [],
    flexActions: [],
    gameHistory: [],
    matchups: [],
    schedule: [],
    opponentDripSchedules: [],
    notes: 'old state copy'
  });
  global.localStorage.setItem(core.STORAGE_KEY, JSON.stringify(existing));
  global.localStorage.setItem('taskpoints_notes_v1', '');
  global.localStorage.setItem('taskpoints_notes_dirty_v1', '1');

  core.saveStateSnapshot(
    { ...existing, notes: 'old state copy' },
    { storageKey: core.STORAGE_KEY, savePath: 'background-save' }
  );

  const saved = core.parseTaskPointsStorageJson(global.localStorage.getItem(core.STORAGE_KEY), {});
  assert.equal(saved.notes, '', 'an intentional in-progress clear must not be resurrected by a stale snapshot');
});

test('explicit destructive restore can replace Notes independently of the cache guard', () => {
  storage.clear();
  const existing = core.normalizeState({
    tasks: [],
    reminders: [],
    completions: [],
    players: [],
    habits: [],
    flexActions: [],
    gameHistory: [],
    matchups: [],
    schedule: [],
    opponentDripSchedules: [],
    notes: 'current notes'
  });
  global.localStorage.setItem(core.STORAGE_KEY, JSON.stringify(existing));
  global.localStorage.setItem('taskpoints_notes_v1', 'current notes');
  global.localStorage.setItem('taskpoints_notes_authoritative_v1', '1');

  core.saveStateSnapshot(
    { ...existing, notes: 'restored backup notes' },
    {
      storageKey: core.STORAGE_KEY,
      allowDestructiveOverwrite: true,
      savePath: 'explicit-restore'
    }
  );

  const saved = core.parseTaskPointsStorageJson(global.localStorage.getItem(core.STORAGE_KEY), {});
  assert.equal(saved.notes, 'restored backup notes');
});

test('saveStateSnapshot allows explicit reminder deletion by id', () => {
  storage.clear();
  const existing = core.normalizeState({
    tasks: [],
    reminders: [
      { id: 'rem-delete', text: 'Delete me', createdAtISO: '2026-05-28T12:00:00.000Z' },
      { id: 'rem-keep', text: 'Keep me', createdAtISO: '2026-05-28T12:01:00.000Z' }
    ],
    completions: [],
    players: [],
    habits: [],
    flexActions: [],
    gameHistory: [],
    matchups: [],
    schedule: [],
    opponentDripSchedules: []
  });
  global.localStorage.setItem(core.STORAGE_KEY, JSON.stringify(existing));

  const next = { ...existing, reminders: existing.reminders.filter((reminder) => reminder.id !== 'rem-delete') };
  core.saveStateSnapshot(next, { storageKey: core.STORAGE_KEY, deletedReminderIds: ['rem-delete'] });
  const saved = core.parseTaskPointsStorageJson(global.localStorage.getItem(core.STORAGE_KEY), {});
  assert.deepEqual(saved.reminders.map((reminder) => reminder.id), ['rem-keep']);
});

test('normalizeState adds safe season championship defaults', () => {
  const normalized = core.normalizeState({});
  assert.equal(normalized.currentSeason, null);
  assert.equal(normalized.latestSeasonId, '');
  assert.deepEqual(normalized.seasonHistory, []);
});

test('normalizeState preserves existing fields while normalizing malformed season fields', () => {
  const normalized = core.normalizeState({
    tasks: [{ id: 'task-1', title: 'Keep task', status: 'active' }],
    reminders: [{ id: 'rem-1', text: 'Keep reminder' }],
    latestSeasonId: 123,
    seasonHistory: { bad: true },
    currentSeason: 'invalid'
  });

  assert.equal(normalized.tasks.length, 1);
  assert.equal(normalized.tasks[0].title, 'Keep task');
  assert.equal(normalized.reminders.length, 1);
  assert.equal(normalized.latestSeasonId, '');
  assert.deepEqual(normalized.seasonHistory, []);
  assert.equal(normalized.currentSeason, null);
});

test('season helper date windows and empty drafts are safe', () => {
  assert.equal(core.getSeasonRoundForDate('2026-06-02').id, 'play_in');
  assert.equal(core.getSeasonSeriesLength('finals'), 7);
  assert.equal(core.getSeasonDisplayName('round_of_32'), 'Round of 32');
  assert.equal(core.isJuneSeasonDate('2026-06-30'), true);
  assert.equal(core.isSeasonDate('2026-07-01'), false);

  const draft = core.createEmptySeasonDraft({ nowISO: '2026-05-29T00:00:00.000Z' });
  assert.equal(draft.name, 'June 2026 TaskPoints Championship');
  assert.equal(draft.status, 'preview');
  assert.deepEqual(draft.playerPool, []);
});

test('saveStateSnapshot preserves existing season fields from stale snapshots', () => {
  storage.clear();
  const existingSeason = core.createEmptySeasonDraft({
    nowISO: '2026-05-29T00:00:00.000Z',
    id: 'season-1'
  });
  const existing = core.normalizeState({
    tasks: [],
    reminders: [],
    completions: [],
    players: [],
    habits: [],
    flexActions: [],
    gameHistory: [],
    matchups: [],
    schedule: [],
    opponentDripSchedules: [],
    currentSeason: existingSeason,
    latestSeasonId: 'season-1',
    seasonHistory: [existingSeason]
  });
  global.localStorage.setItem(core.STORAGE_KEY, JSON.stringify(existing));

  const stale = core.normalizeState({
    tasks: [],
    reminders: [],
    completions: [],
    players: [],
    habits: [],
    flexActions: [],
    gameHistory: [],
    matchups: [],
    schedule: [],
    opponentDripSchedules: []
  });
  core.saveStateSnapshot(stale, { storageKey: core.STORAGE_KEY });
  const saved = core.parseTaskPointsStorageJson(global.localStorage.getItem(core.STORAGE_KEY), {});
  assert.equal(saved.currentSeason.id, 'season-1');
  assert.equal(saved.latestSeasonId, 'season-1');
  assert.equal(saved.seasonHistory.length, 1);
});

require('../season.js');
const seasonUi = global.TaskPointsSeason;

test('season UI helpers render safe shell without creating a current season', () => {
  storage.clear();
  const before = storage.get(core.STORAGE_KEY);
  const html = seasonUi.renderSeasonView(core.normalizeState({}));
  const after = storage.get(core.STORAGE_KEY);

  assert.equal(before, after);
  assert.match(html, /Season 1/);
  assert.match(html, /June 2026 TaskPoints Championship/);
  assert.match(html, /Open this tab before June 1, 2026/);
  assert.match(html, /Best-of-7 Finals/);
});

test('season UI helpers render current season and trophy case states defensively', () => {
  const currentSeason = core.createEmptySeasonDraft({
    nowISO: '2026-05-29T00:00:00.000Z',
    status: 'active'
  });
  const currentHtml = seasonUi.renderSeasonView(core.normalizeState({ currentSeason }));
  assert.match(currentHtml, /Current Season/);
  assert.match(currentHtml, /Active/);
  assert.match(currentHtml, /2026-06/);
  assert.match(currentHtml, /Season tools will appear here in the next update/);

  const archivedHtml = seasonUi.renderSeasonView(core.normalizeState({
    seasonHistory: [{ ...currentSeason, currentSeason: null, championSummary: { name: 'Champion Bot' } }]
  }));
  assert.match(archivedHtml, /Trophy Case/);
  assert.match(archivedHtml, /Champion Bot/);
});


test('season preview load auto-creates dormant Season 1 only before June 1 when appropriate', () => {
  storage.clear();
  const originalLoadAppState = core.loadAppState;
  const baseState = core.normalizeState({
    players: Array.from({ length: 33 }, (_, index) => ({ id: `P${index + 1}`, name: `Player ${index + 1}`, active: true })),
    matchups: [{ id: 'normal-matchup', dateKey: '2026-05-20', playerAId: 'YOU', playerBId: 'P1', scoreA: 10, scoreB: 8 }]
  });
  core.loadAppState = () => ({ state: baseState });

  try {
    const loaded = seasonUi.loadSeasonState({ effectiveDateKey: '2026-05-29', nowISO: '2026-05-29T12:00:00.000Z' });
    assert.equal(loaded.currentSeason.status, 'preview');
    assert.equal(loaded.currentSeason.id, seasonUi.SEASON_ONE_ID);
    assert.equal(loaded.currentSeason.name, 'Season 1');
    assert.equal(loaded.currentSeason.label, 'June 2026 TaskPoints Championship');
    assert.equal(loaded.currentSeason.seedMode, 'auto');
    assert.equal(loaded.currentSeason.seeds.length, 34);
    assert.equal(loaded.matchups.length, 1);
    assert.equal(loaded.matchups[0].id, 'normal-matchup');

    const afterStart = seasonUi.prepareSeasonStateForPreview(baseState, { effectiveDateKey: '2026-06-01' });
    assert.equal(afterStart.state.currentSeason, null);
    assert.equal(afterStart.changed, false);

    const finalized = core.createEmptySeasonDraft({ id: seasonUi.SEASON_ONE_ID, status: 'finalized' });
    const withFinalized = seasonUi.prepareSeasonStateForPreview({ ...baseState, seasonHistory: [finalized] }, { effectiveDateKey: '2026-05-29' });
    assert.equal(withFinalized.state.currentSeason, null);
    assert.equal(withFinalized.changed, false);
  } finally {
    core.loadAppState = originalLoadAppState;
  }
});

test('season projected seeds are defensive with missing stats and render warnings', () => {
  const state = core.normalizeState({ players: [{ id: 'P1', name: 'No Stats Bot', active: true }] });
  const projected = seasonUi.generateProjectedSeeds(state);
  assert.equal(projected.seeds.length, 2);
  assert.ok(projected.seeds.every((seed) => Array.isArray(seed.warningFlags)));
  assert.ok(projected.warnings.some((warning) => warning.code === 'incomplete_seeding_data'));

  const season = seasonUi.createSeasonOnePreview(state, { nowISO: '2026-05-29T12:00:00.000Z' });
  const html = seasonUi.renderSeasonView(core.normalizeState({ currentSeason: season }));
  assert.match(html, /Warning: 2 players have incomplete seeding data/);
  assert.match(html, /Affected players/);
});

test('season projected bracket contains expected Play-In and Round of 32 structure', () => {
  const seeds = Array.from({ length: 34 }, (_, index) => ({
    seed: index + 1,
    playerId: `P${index + 1}`,
    playerName: `Player ${index + 1}`,
    wins: 0,
    losses: 0,
    winPct: 0,
    totalPoints: 0,
    averageScore: 0,
    marginOfVictory: null,
    warningFlags: []
  }));
  const bracket = seasonUi.buildProjectedBracket(seeds);
  const playIn = bracket.rounds.find((round) => round.id === 'play_in');
  const roundOf32 = bracket.rounds.find((round) => round.id === 'round_of_32');

  assert.deepEqual(playIn.matches.map((match) => match.competitors.map((competitor) => competitor.seed)), [[31, 34], [32, 33]]);
  assert.equal(roundOf32.matches.length, 16);
  assert.equal(roundOf32.matches[0].competitors[0].seed, 1);
  assert.equal(roundOf32.matches[0].competitors[1].label, 'Play-In Winner Low');
  assert.equal(roundOf32.matches[8].competitors[0].seed, 2);
  assert.equal(roundOf32.matches[8].competitors[1].label, 'Play-In Winner Other');
  assert.deepEqual(roundOf32.matches[1].competitors.map((competitor) => competitor.seed), [16, 17]);
  assert.deepEqual(roundOf32.matches[15].competitors.map((competitor) => competitor.seed), [11, 22]);
});

test('season manual reorder freezes seeds and rebuild from standings returns to auto mode', () => {
  const state = core.normalizeState({
    players: Array.from({ length: 4 }, (_, index) => ({ id: `P${index + 1}`, name: `Player ${index + 1}`, active: true }))
  });
  const season = seasonUi.createSeasonOnePreview(state, { nowISO: '2026-05-29T12:00:00.000Z' });
  const moved = seasonUi.applyManualSeedReorder(season, 0, 2, { nowISO: '2026-05-29T12:05:00.000Z' });
  assert.equal(moved.seedMode, 'manual');
  assert.equal(moved.seeds[2].playerId, season.seeds[0].playerId);
  assert.deepEqual(moved.seeds.map((seed) => seed.seed), [1, 2, 3, 4, 5]);
  assert.equal(moved.bracket.rounds.find((round) => round.id === 'round_of_32').matches.length, 16);

  const rebuiltManual = seasonUi.rebuildPreviewFromManualOrder(moved, { nowISO: '2026-05-29T12:10:00.000Z' });
  assert.equal(rebuiltManual.seedMode, 'manual');
  assert.equal(rebuiltManual.seeds[2].playerId, season.seeds[0].playerId);

  const rebuiltAuto = seasonUi.rebuildPreviewFromStandings(state, moved, { nowISO: '2026-05-29T12:15:00.000Z' });
  assert.equal(rebuiltAuto.seedMode, 'auto');
  assert.equal(rebuiltAuto.seeds.length, season.seeds.length);
});

test('season preview preparation leaves normal matchup generation data unchanged', () => {
  const matchups = [
    { id: 'm1', dateKey: '2026-05-20', playerAId: 'YOU', playerBId: 'P1', scoreA: 12, scoreB: 9 },
    { id: 'm2', dateKey: '2026-05-21', playerAId: 'P2', playerBId: 'P3', scoreA: 7, scoreB: 10 }
  ];
  const state = core.normalizeState({
    players: [
      { id: 'P1', name: 'Player 1', active: true },
      { id: 'P2', name: 'Player 2', active: true },
      { id: 'P3', name: 'Player 3', active: true }
    ],
    matchups
  });
  const before = JSON.stringify(state.matchups);
  const prepared = seasonUi.prepareSeasonStateForPreview(state, { effectiveDateKey: '2026-05-29', nowISO: '2026-05-29T12:00:00.000Z' });
  assert.equal(JSON.stringify(prepared.state.matchups), before);
  assert.equal(prepared.state.currentSeason.status, 'preview');
  assert.equal(prepared.state.currentSeason.series && Object.keys(prepared.state.currentSeason.series).length, 0);
  assert.equal(prepared.state.currentSeason.dailyTournamentResults && Object.keys(prepared.state.currentSeason.dailyTournamentResults).length, 0);
});

test('season load path unwraps loadAppState state wrapper for current season', () => {
  const originalLoadAppState = core.loadAppState;
  const currentSeason = core.createEmptySeasonDraft({
    nowISO: '2026-05-29T00:00:00.000Z',
    status: 'active'
  });

  core.loadAppState = () => ({
    state: core.normalizeState({ currentSeason }),
    storageKeysFound: [core.STORAGE_KEY]
  });

  try {
    const loaded = seasonUi.loadSeasonState();
    assert.equal(loaded.currentSeason.id, currentSeason.id);
    const html = seasonUi.renderSeasonView(loaded);
    assert.match(html, /Current Season/);
    assert.match(html, /Active/);
  } finally {
    core.loadAppState = originalLoadAppState;
  }
});

test('season load path unwraps loadAppState state wrapper for trophy case history', () => {
  const originalLoadAppState = core.loadAppState;
  const archivedSeason = core.createEmptySeasonDraft({
    nowISO: '2026-05-29T00:00:00.000Z',
    status: 'finalized',
    championSummary: { name: 'Archive Champ' }
  });

  core.loadAppState = () => ({
    state: core.normalizeState({ seasonHistory: [archivedSeason] }),
    storageKeysFound: [core.STORAGE_KEY]
  });

  try {
    const loaded = seasonUi.loadSeasonState();
    assert.equal(loaded.seasonHistory.length, 1);
    const html = seasonUi.renderSeasonView(loaded);
    assert.match(html, /Trophy Case/);
    assert.match(html, /Archive Champ/);
  } finally {
    core.loadAppState = originalLoadAppState;
  }
});

test('season load path still accepts raw state objects defensively', () => {
  const originalLoadAppState = core.loadAppState;
  const currentSeason = core.createEmptySeasonDraft({ nowISO: '2026-05-29T00:00:00.000Z' });
  core.loadAppState = () => core.normalizeState({ currentSeason });

  try {
    const loaded = seasonUi.loadSeasonState();
    assert.equal(loaded.currentSeason.id, currentSeason.id);
  } finally {
    core.loadAppState = originalLoadAppState;
  }
});

function makeOfficialSeasonSeedList(count = 34) {
  return Array.from({ length: count }, (_, index) => ({
    seed: index + 1,
    playerId: `P${index + 1}`,
    playerName: `Player ${index + 1}`,
    wins: 0,
    losses: 0,
    winPct: 0,
    totalPoints: 0,
    averageScore: 0,
    marginOfVictory: null,
    warningFlags: []
  }));
}

test('official season bracket creation from 34 seeds creates Play-In, Round of 32, and later placeholders', () => {
  const seeds = makeOfficialSeasonSeedList();
  const bracket = core.buildOfficialSeasonBracketFromSeeds(seeds, { seasonId: 'season_1_june_2026', nowISO: '2026-05-31T12:00:00.000Z' });
  const series = core.createOfficialSeasonSeriesFromSeeds(seeds, { seasonId: 'season_1_june_2026', nowISO: '2026-05-31T12:00:00.000Z' });
  const byRound = (roundId) => Object.values(series).filter((item) => item.roundId === roundId);

  assert.equal(bracket.type, 'official_34_player_championship');
  assert.equal(byRound('play_in').length, 2);
  assert.equal(byRound('round_of_32').length, 16);
  assert.equal(byRound('sweet_16').length, 8);
  assert.equal(byRound('quarterfinals').length, 4);
  assert.equal(byRound('semifinals').length, 2);
  assert.equal(byRound('finals').length, 1);
  assert.equal(byRound('round_of_32').sort((a, b) => a.seriesIndex - b.seriesIndex)[0].placeholderB, 'Lowest Play-In winner');
  assert.equal(byRound('round_of_32').sort((a, b) => a.seriesIndex - b.seriesIndex)[8].placeholderB, 'Other Play-In winner');
  assert.match(byRound('sweet_16')[0].placeholderA, /Winner of Series/);
});

test('locking a season preview creates official series while preserving normal matchups', () => {
  const matchups = [{ id: 'normal-matchup', dateKey: '2026-05-20', playerAId: 'P1', playerBId: 'P2' }];
  const preview = core.createEmptySeasonDraft({
    id: 'season_1_june_2026',
    status: 'preview',
    seedMode: 'manual',
    seeds: makeOfficialSeasonSeedList(),
    warnings: [{ code: 'keep_me', message: 'Preserve warning' }],
    meta: { seedSource: 'test' }
  });
  const lockedState = core.lockSeasonPreviewToOfficialBracket(core.normalizeState({ currentSeason: preview, matchups }), { nowISO: '2026-05-31T12:00:00.000Z' });

  assert.equal(lockedState.currentSeason.status, 'locked');
  assert.equal(lockedState.currentSeason.seedMode, 'manual');
  assert.equal(lockedState.currentSeason.warnings[0].code, 'keep_me');
  assert.equal(lockedState.currentSeason.meta.seedSource, 'test');
  assert.equal(lockedState.currentSeason.meta.seedsLocked, true);
  assert.equal(Object.keys(lockedState.currentSeason.series).length, 33);
  assert.deepEqual(lockedState.matchups, matchups);
});

test('Play-In winner resolution uses NBA-style protection for seeds 31 and 33', () => {
  let season = core.createEmptySeasonDraft({
    id: 'season_1_june_2026',
    status: 'locked',
    seeds: makeOfficialSeasonSeedList(),
    series: core.createOfficialSeasonSeriesFromSeeds(makeOfficialSeasonSeedList(), { seasonId: 'season_1_june_2026' })
  });
  const playIn = Object.values(season.series).filter((item) => item.roundId === 'play_in').sort((a, b) => a.seriesIndex - b.seriesIndex);
  for (let i = 0; i < 2; i += 1) {
    const result = core.recordSeasonSeriesGameResult(season, playIn[0].id, { dateKey: `2026-06-0${i + 1}`, matchupId: `pi1-${i}`, winnerId: 'P31', loserId: 'P34', source: 'manual' });
    assert.equal(result.ok, true);
    season = result.season;
  }
  for (let i = 0; i < 2; i += 1) {
    const result = core.recordSeasonSeriesGameResult(season, playIn[1].id, { dateKey: `2026-06-0${i + 1}`, matchupId: `pi2-${i}`, winnerId: 'P33', loserId: 'P32', source: 'manual' });
    assert.equal(result.ok, true);
    season = result.season;
  }
  const resolved = core.resolvePlayInWinnersIntoRoundOf32(season, { nowISO: '2026-06-03T12:00:00.000Z' });
  assert.equal(resolved.ok, true);
  const roundOf32 = Object.values(resolved.season.series).filter((item) => item.roundId === 'round_of_32').sort((a, b) => a.seriesIndex - b.seriesIndex);
  assert.equal(roundOf32[0].playerASeed, 1);
  assert.equal(roundOf32[0].playerBSeed, 33);
  assert.equal(roundOf32[8].playerASeed, 2);
  assert.equal(roundOf32[8].playerBSeed, 31);
});

test('season series game recording increments wins, rejects duplicates, and completes best-of lengths', () => {
  let season = core.createEmptySeasonDraft({
    id: 'season_1_june_2026',
    status: 'locked',
    seeds: makeOfficialSeasonSeedList(),
    series: core.createOfficialSeasonSeriesFromSeeds(makeOfficialSeasonSeedList(), { seasonId: 'season_1_june_2026' })
  });
  const playIn = Object.values(season.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  let result = core.recordSeasonSeriesGameResult(season, playIn.id, { dateKey: '2026-06-01', matchupId: 'dupe', winnerId: 'P31', loserId: 'P34', playerAScore: 90, playerBScore: 80, source: 'manual' });
  assert.equal(result.ok, true);
  assert.equal(result.series.winsA, 1);
  assert.equal(result.series.winsB, 0);
  const duplicate = core.recordSeasonSeriesGameResult(result.season, playIn.id, { dateKey: '2026-06-01', matchupId: 'dupe', winnerId: 'P31', loserId: 'P34', source: 'manual' });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.error, 'duplicate_game_result');
  result = core.recordSeasonSeriesGameResult(result.season, playIn.id, { dateKey: '2026-06-02', matchupId: 'g2', winnerId: 'P31', loserId: 'P34', source: 'manual' });
  assert.equal(result.ok, true);
  assert.equal(result.series.status, 'complete');
  assert.equal(result.series.winnerId, 'P31');
  assert.equal(result.series.loserId, 'P34');
  assert.equal(core.isSeasonSeriesComplete(result.series), true);

  season = result.season;
  const bestOfFive = Object.values(season.series).find((item) => item.roundId === 'round_of_32' && item.seriesIndex === 2);
  for (let i = 0; i < 2; i += 1) {
    result = core.recordSeasonSeriesGameResult(season, bestOfFive.id, { dateKey: `2026-06-0${i + 4}`, matchupId: `r32-${i}`, winnerId: 'P16', loserId: 'P17', source: 'manual' });
    assert.equal(result.ok, true);
    season = result.season;
    assert.notEqual(result.series.status, 'complete');
  }
  result = core.recordSeasonSeriesGameResult(season, bestOfFive.id, { dateKey: '2026-06-06', matchupId: 'r32-2', winnerId: 'P16', loserId: 'P17', source: 'manual' });
  assert.equal(result.series.status, 'complete');
  assert.equal(result.series.winnerId, 'P16');
});

test('Round of 32 advancement fills Sweet 16 placeholders', () => {
  let season = core.createEmptySeasonDraft({
    id: 'season_1_june_2026',
    status: 'locked',
    seeds: makeOfficialSeasonSeedList(),
    series: core.createOfficialSeasonSeriesFromSeeds(makeOfficialSeasonSeedList(), { seasonId: 'season_1_june_2026' })
  });
  const r32 = Object.values(season.series).find((item) => item.roundId === 'round_of_32' && item.seriesIndex === 2);
  for (let i = 0; i < 3; i += 1) {
    const result = core.recordSeasonSeriesGameResult(season, r32.id, { dateKey: `2026-06-0${i + 4}`, matchupId: `advance-${i}`, winnerId: 'P16', loserId: 'P17', source: 'manual' });
    assert.equal(result.ok, true);
    season = result.season;
  }
  const advanced = core.advanceSeasonSeriesWinner(season, r32.id, { nowISO: '2026-06-08T12:00:00.000Z' });
  assert.equal(advanced.ok, true);
  assert.equal(advanced.nextSeries.roundId, 'sweet_16');
  assert.equal(advanced.nextSeries.playerBId, 'P16');
  assert.equal(advanced.nextSeries.placeholderB, '');
});

test('official season helpers remain dormant and do not generate daily tournament matchups', () => {
  const state = core.normalizeState({
    matchups: [{ id: 'normal-matchup', dateKey: '2026-06-04', playerAId: 'P1', playerBId: 'P2' }],
    currentSeason: core.createEmptySeasonDraft({ id: 'season_1_june_2026', status: 'preview', seeds: makeOfficialSeasonSeedList() })
  });
  const beforeMatchups = JSON.stringify(state.matchups);
  const lockedState = core.lockSeasonPreviewToOfficialBracket(state, { nowISO: '2026-05-31T12:00:00.000Z' });

  assert.equal(JSON.stringify(lockedState.matchups), beforeMatchups);
  assert.equal(Object.keys(lockedState.currentSeason.dailyTournamentResults).length, 0);
  assert.equal(lockedState.currentSeason.series[Object.keys(lockedState.currentSeason.series)[0]].gameResults.length, 0);
  assert.equal(core.getActiveSeasonSeriesForDate(lockedState.currentSeason, '2026-06-04').length, 0);
});

function makeSeasonPlayers(count = 33) {
  return Array.from({ length: count }, (_, index) => ({
    id: `P${index + 1}`,
    name: `Player ${index + 1}`,
    active: true
  }));
}

function makeLockedSeasonWithControl(enabled = true) {
  const seeds = [{ seed: 1, playerId: 'YOU', playerName: 'You' }].concat(makeOfficialSeasonSeedList(33).map((seed, index) => ({ ...seed, seed: index + 2 })));
  return core.createEmptySeasonDraft({
    id: 'season_1_june_2026',
    status: 'locked',
    seeds,
    series: core.createOfficialSeasonSeriesFromSeeds(seeds, { seasonId: 'season_1_june_2026' }),
    meta: { seasonMatchupControlEnabled: enabled }
  });
}

test('Season matchup control gate requires feature flag, June 2026, valid status, official series, and players', () => {
  const baseState = core.normalizeState({ players: makeSeasonPlayers(), currentSeason: makeLockedSeasonWithControl(false) });
  assert.equal(core.shouldUseSeasonMatchupControl(baseState, '2026-06-01'), false);
  assert.equal(core.shouldUseSeasonMatchupControl({ ...baseState, currentSeason: makeLockedSeasonWithControl(true) }, '2026-07-01'), false);
  assert.equal(core.shouldUseSeasonMatchupControl({ ...baseState, players: [], currentSeason: makeLockedSeasonWithControl(true) }, '2026-06-01'), false);
  assert.equal(core.shouldUseSeasonMatchupControl({ ...baseState, currentSeason: { ...makeLockedSeasonWithControl(true), status: 'preview' } }, '2026-06-01'), false);
  assert.equal(core.shouldUseSeasonMatchupControl({ ...baseState, currentSeason: makeLockedSeasonWithControl(true) }, '2026-06-01'), true);
});

test('Season daily slate creates tournament games first and exhibitions without duplicate players', () => {
  const state = core.normalizeState({ players: makeSeasonPlayers(), currentSeason: makeLockedSeasonWithControl(true) });
  const slate = core.buildSeasonDailySlate(state, '2026-06-01', { random: () => 0.42 });
  assert.equal(slate.ok, true);
  assert.equal(slate.tournamentMatchups.length, 2);
  assert.equal(slate.exhibitionMatchups.length, 15);
  assert.equal(slate.allMatchups.length, 17);
  assert.ok(slate.allMatchups.slice(0, 2).every((matchup) => matchup.matchupType === 'tournament'));
  const participants = slate.allMatchups.flatMap((matchup) => [matchup.playerAId, matchup.playerBId]);
  assert.equal(new Set(participants).size, participants.length);
});

test('Season daily slate skips completed series and returns early-complete players to exhibitions later', () => {
  let season = makeLockedSeasonWithControl(true);
  const playIn = Object.values(season.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  let result = core.recordSeasonSeriesGameResult(season, playIn.id, { dateKey: '2026-06-01', matchupId: 'g1', winnerId: playIn.playerAId, loserId: playIn.playerBId, source: 'manual' });
  season = result.season;
  result = core.recordSeasonSeriesGameResult(season, playIn.id, { dateKey: '2026-06-02', matchupId: 'g2', winnerId: playIn.playerAId, loserId: playIn.playerBId, source: 'manual' });
  season = result.season;
  const state = core.normalizeState({ players: makeSeasonPlayers(), currentSeason: season });
  const slate = core.buildSeasonDailySlate(state, '2026-06-03', { random: () => 0.12 });
  assert.equal(slate.ok, true);
  assert.equal(slate.tournamentMatchups.some((matchup) => matchup.seriesId === playIn.id), false);
  assert.equal(slate.exhibitionMatchups.some((matchup) => matchup.playerAId === playIn.playerAId || matchup.playerBId === playIn.playerAId), true);
  assert.equal(slate.exhibitionMatchups.some((matchup) => matchup.playerAId === playIn.playerBId || matchup.playerBId === playIn.playerBId), true);
});

test('Season exhibition pairing avoids previous June pairings and falls back to least-recent repeat', () => {
  const history = new Map([
    [core.getPairingKey('A', 'B'), { lastDateKey: '2026-06-01' }],
    [core.getPairingKey('A', 'C'), { lastDateKey: '2026-06-03' }],
    [core.getPairingKey('A', 'D'), { lastDateKey: '2026-06-02' }],
    [core.getPairingKey('B', 'C'), { lastDateKey: '2026-06-04' }],
    [core.getPairingKey('B', 'D'), { lastDateKey: '2026-06-05' }],
    [core.getPairingKey('C', 'D'), { lastDateKey: '2026-06-06' }]
  ]);
  const fallback = core.generateRandomNonRepeatPairs(['A', 'B', 'C', 'D'], history, { random: () => 0 });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.relaxedRepeatCount, 2);
  assert.equal(fallback.pairs.some((pair) => core.getPairingKey(pair.playerAId, pair.playerBId) === core.getPairingKey('A', 'B')), true);

  const avoid = core.generateRandomNonRepeatPairs(['A', 'B', 'C', 'D'], new Map([[core.getPairingKey('A', 'B'), { lastDateKey: '2026-06-01' }]]), { random: () => 0.1 });
  assert.equal(avoid.ok, true);
  assert.equal(avoid.pairs.some((pair) => core.getPairingKey(pair.playerAId, pair.playerBId) === core.getPairingKey('A', 'B')), false);
});

test('Season result sync records tournament results once, ignores exhibitions, and advances completed Play-In', () => {
  const season = makeLockedSeasonWithControl(true);
  const playIn = Object.values(season.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  let state = core.normalizeState({
    players: makeSeasonPlayers(),
    currentSeason: season,
    matchups: [
      { id: 't1', dateKey: '2026-06-01', seasonId: season.id, seriesId: playIn.id, matchupType: 'tournament', playerAId: playIn.playerAId, playerBId: playIn.playerBId, scoreA: 90, scoreB: 80 },
      { id: 'ex1', dateKey: '2026-06-01', seasonId: season.id, matchupType: 'exhibition', playerAId: 'P1', playerBId: 'P2', scoreA: 1, scoreB: 2 }
    ]
  });
  let synced = core.syncSeasonResultsFromDailyMatchups(state, '2026-06-01');
  assert.equal(synced.changed, true);
  assert.equal(synced.updatedSeason.series[playIn.id].gameResults.length, 1);
  synced = core.syncSeasonResultsFromDailyMatchups(synced.state, '2026-06-01');
  assert.equal(synced.updatedSeason.series[playIn.id].gameResults.length, 1);

  state = core.normalizeState({
    ...synced.state,
    matchups: synced.state.matchups.concat({ id: 't2', dateKey: '2026-06-02', seasonId: season.id, seriesId: playIn.id, matchupType: 'tournament', playerAId: playIn.playerAId, playerBId: playIn.playerBId, scoreA: 95, scoreB: 70 })
  });
  synced = core.syncSeasonResultsFromDailyMatchups(state, '2026-06-02');
  assert.equal(synced.updatedSeason.series[playIn.id].status, 'complete');
  assert.equal(synced.updatedSeason.series[playIn.id].winnerId, playIn.playerAId);
});



test('schedule rebuild code preserves full stored matchup metadata instead of stripping to player ids', () => {
  const indexHtml = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  const gameHtml = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'game.html'), 'utf8');
  const toolbarJs = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'toolbar.js'), 'utf8');

  assert.match(indexHtml, /existingMatchupsByDate\.get\(key\)\.push\(\{ \.\.\.m \}\)/);
  assert.match(indexHtml, /\.map\(\(m\) => \(\{ \.\.\.m, playerAId: m\.playerAId, playerBId: m\.playerBId/);
  assert.match(gameHtml, /existingMatchupsByDate\.get\(key\)\.push\(\{ \.\.\.m \}\)/);
  assert.match(gameHtml, /todaysStoredMatchups\.map\(\(m\) => \(\{ \.\.\.m, playerAId: m\.playerAId, playerBId: m\.playerBId \}\)\)/);
  assert.match(toolbarJs, /existingMatchupsByDate\.get\(key\)\.push\(\{ \.\.\.m, playerAId: aId, playerBId: bId \}\)/);
  assert.match(toolbarJs, /\.map\(\(m\) => \(\{ \.\.\.m, playerAId: m\.playerAId, playerBId: m\.playerBId \}\)\)/);
});

test('Season result sync infers stripped Play-In matchups, repairs metadata, completes best-of-3, and advances protected Round of 32 slots', () => {
  const season = makeLockedSeasonWithControl(true);
  const playIn = Object.values(season.series).filter((item) => item.roundId === 'play_in').sort((a, b) => a.seriesIndex - b.seriesIndex);
  const state = core.normalizeState({
    players: makeSeasonPlayers(),
    currentSeason: season,
    matchups: [
      { id: `${playIn[0].id}_stripped-pi1-g1`, dateKey: '2026-06-01', playerAId: playIn[0].playerAId, playerBId: playIn[0].playerBId, scoreA: 91, scoreB: 80 },
      { id: `${playIn[0].id}_stripped-pi1-g2`, dateKey: '2026-06-02', playerAId: playIn[0].playerAId, playerBId: playIn[0].playerBId, scoreA: 89, scoreB: 70 },
      { id: `${playIn[1].id}_stripped-pi2-g1`, dateKey: '2026-06-01', playerAId: playIn[1].playerAId, playerBId: playIn[1].playerBId, scoreA: 75, scoreB: 86 },
      { id: `${playIn[1].id}_stripped-pi2-g2`, dateKey: '2026-06-02', playerAId: playIn[1].playerAId, playerBId: playIn[1].playerBId, scoreA: 77, scoreB: 90 }
    ]
  });

  const synced = core.syncCurrentSeasonSeriesFromRecordedResults(state, { nowISO: '2026-06-05T12:00:00.000Z' });
  assert.equal(synced.ok, true);
  assert.equal(synced.changed, true);
  assert.equal(synced.updatedSeason.series[playIn[0].id].status, 'complete');
  assert.equal(synced.updatedSeason.series[playIn[0].id].winnerId, playIn[0].playerAId);
  assert.equal(synced.updatedSeason.series[playIn[0].id].winsA, 2);
  assert.equal(synced.updatedSeason.series[playIn[1].id].status, 'complete');
  assert.equal(synced.updatedSeason.series[playIn[1].id].winnerId, playIn[1].playerBId);
  assert.equal(synced.updatedSeason.series[playIn[1].id].winsB, 2);

  const repaired = synced.state.matchups.find((matchup) => matchup.id === `${playIn[0].id}_stripped-pi1-g1`);
  assert.equal(repaired.seasonId, season.id);
  assert.equal(repaired.seriesId, playIn[0].id);
  assert.equal(repaired.seasonSeriesId, playIn[0].id);
  assert.equal(repaired.matchupType, 'tournament');
  assert.equal(repaired.roundId, 'play_in');
  assert.equal(repaired.bestOf, 3);
  assert.equal(repaired.winsNeeded, 2);

  const roundOf32 = Object.values(synced.updatedSeason.series).filter((item) => item.roundId === 'round_of_32').sort((a, b) => a.seriesIndex - b.seriesIndex);
  assert.equal(roundOf32[0].playerBId, playIn[1].playerBId);
  assert.equal(roundOf32[0].placeholderB, '');
  assert.equal(roundOf32[8].playerBId, playIn[0].playerAId);
  assert.equal(roundOf32[8].placeholderB, '');
});

test('Season inference does not count or repair plain exhibitions that share a unique Season series pairing', () => {
  const season = makeLockedSeasonWithControl(true);
  const playIn = Object.values(season.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  const exhibition = {
    id: 'plain-exhibition',
    dateKey: '2026-06-01',
    matchupType: 'exhibition',
    playerAId: playIn.playerAId,
    playerBId: playIn.playerBId,
    scoreA: 100,
    scoreB: 50
  };
  const state = core.normalizeState({
    players: makeSeasonPlayers(),
    currentSeason: season,
    matchups: [exhibition]
  });

  const synced = core.syncCurrentSeasonSeriesFromRecordedResults(state, { nowISO: '2026-06-05T12:00:00.000Z' });
  assert.equal(synced.changed, false);
  assert.equal(synced.updatedSeason.series[playIn.id].gameResults.length, 0);
  assert.deepEqual(synced.state.matchups[0], exhibition);
});

test('Season cleanup preserves inferable in-season tournament rows missing series ids and strips invalid lookalikes', () => {
  const season = makeLockedSeasonWithControl(true);
  const playIn = Object.values(season.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  const inferable = {
    id: 'inferable-tournament-no-series-id',
    dateKey: '2026-06-02',
    playerAId: playIn.playerAId,
    playerBId: playIn.playerBId,
    matchupType: 'tournament',
    seasonId: season.id,
    roundId: 'play_in',
    seasonMatchupLabel: 'Play-In Game 1',
    scoreA: 88,
    scoreB: 80
  };
  const pollutedMay = {
    id: 'polluted-may-no-series-id',
    dateKey: '2026-05-20',
    playerAId: playIn.playerAId,
    playerBId: playIn.playerBId,
    matchupType: 'tournament',
    seasonId: season.id,
    roundId: 'play_in',
    seasonMatchupLabel: 'Play-In Game 1',
    scoreA: 88,
    scoreB: 80
  };
  const exhibition = {
    id: 'plain-exhibition-same-pair',
    dateKey: '2026-06-02',
    playerAId: playIn.playerAId,
    playerBId: playIn.playerBId,
    matchupType: 'exhibition',
    scoreA: 99,
    scoreB: 1
  };
  const state = core.normalizeState({
    players: makeSeasonPlayers(),
    currentSeason: season,
    matchups: [inferable, pollutedMay, exhibition]
  });

  const synced = core.syncCurrentSeasonSeriesFromRecordedResults(state, { nowISO: '2026-06-05T12:00:00.000Z' });
  const repaired = synced.state.matchups.find((matchup) => matchup.id === inferable.id);
  assert.equal(repaired.seasonId, season.id);
  assert.equal(repaired.seriesId, playIn.id);
  assert.equal(repaired.seasonSeriesId, playIn.id);
  assert.equal(repaired.matchupType, 'tournament');
  assert.equal(repaired.roundId, 'play_in');
  assert.equal(synced.updatedSeason.series[playIn.id].winsA, 1);
  assert.equal(synced.updatedSeason.series[playIn.id].gameResults.length, 1);

  const cleanedMay = synced.state.matchups.find((matchup) => matchup.id === pollutedMay.id);
  assert.equal(cleanedMay.seasonId, undefined);
  assert.equal(cleanedMay.seriesId, undefined);
  assert.equal(cleanedMay.matchupType, undefined);
  assert.equal(cleanedMay.roundId, undefined);

  const untouchedExhibition = synced.state.matchups.find((matchup) => matchup.id === exhibition.id);
  assert.deepEqual(untouchedExhibition, exhibition);
});


test('Season repair overwrites stale series identifier variants after inference', () => {
  const season = makeLockedSeasonWithControl(true);
  const playIn = Object.values(season.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  const stale = {
    id: 'stale-season-series-id-tournament',
    dateKey: '2026-06-02',
    playerAId: playIn.playerAId,
    playerBId: playIn.playerBId,
    matchupType: 'tournament',
    seasonId: season.id,
    seriesId: 'old_missing_series_id',
    seasonSeriesId: 'old_missing_season_series_id',
    seriesID: 'legacy_missing_series_id',
    seasonSeriesID: 'legacy_missing_season_series_id',
    roundId: 'play_in',
    scoreA: 77,
    scoreB: 70
  };
  const state = core.normalizeState({
    players: makeSeasonPlayers(),
    currentSeason: season,
    matchups: [stale]
  });

  const synced = core.syncCurrentSeasonSeriesFromRecordedResults(state, { nowISO: '2026-06-05T12:00:00.000Z' });
  const repaired = synced.state.matchups.find((matchup) => matchup.id === stale.id);
  assert.equal(repaired.seriesId, playIn.id);
  assert.equal(repaired.seasonSeriesId, playIn.id);
  assert.equal(repaired.seriesID, undefined);
  assert.equal(repaired.seasonSeriesID, undefined);
  assert.equal(core.getRecordedSeriesId(repaired), playIn.id);
  assert.equal(synced.updatedSeason.series[playIn.id].gameResults.length, 1);
  assert.equal(synced.updatedSeason.series[playIn.id].winsA, 1);
});

test('Season sync does not count explicit exhibition records toward Season series', () => {
  const season = makeLockedSeasonWithControl(true);
  const playIn = Object.values(season.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  const state = core.normalizeState({
    players: makeSeasonPlayers(),
    currentSeason: season,
    matchups: [{
      id: 'explicit-exhibition-series',
      dateKey: '2026-06-01',
      matchupType: 'exhibition',
      seriesId: playIn.id,
      playerAId: playIn.playerAId,
      playerBId: playIn.playerBId,
      scoreA: 100,
      scoreB: 50
    }]
  });

  const synced = core.syncCurrentSeasonSeriesFromRecordedResults(state, { nowISO: '2026-06-05T12:00:00.000Z' });
  assert.equal(synced.updatedSeason.series[playIn.id].gameResults.length, 0);
  assert.equal(synced.updatedSeason.series[playIn.id].winsA, 0);
  assert.equal(synced.state.matchups[0].matchupType, 'exhibition');
});

test('getActiveSeasonSeriesForDate includes overdue active prior rounds only when Season Matchup Control is enabled', () => {
  const enabledSeason = makeLockedSeasonWithControl(true);
  const overduePlayIn = Object.values(enabledSeason.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  const enabledActive = core.getActiveSeasonSeriesForDate(enabledSeason, '2026-06-05');
  assert.equal(enabledActive.some((series) => series.id === overduePlayIn.id), true);

  const disabledSeason = makeLockedSeasonWithControl(false);
  const disabledActive = core.getActiveSeasonSeriesForDate(disabledSeason, '2026-06-05');
  assert.equal(disabledActive.some((series) => series.roundId === 'play_in'), false);
});

test('Season schedule signature includes overdue active prior-round series on later-round dates', () => {
  const state = core.normalizeState({ players: makeSeasonPlayers(), currentSeason: makeLockedSeasonWithControl(true) });
  const season = state.currentSeason;
  const overduePlayIn = Object.values(season.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  const activeSeries = core.getActiveSeasonSeriesForDate(season, '2026-06-05');
  const stateSignature = core.getSeasonScheduleSignature(state, '2026-06-05');
  const seasonSignature = core.getSeasonScheduleSignature(season, '2026-06-05');

  assert.equal(activeSeries.some((series) => series.id === overduePlayIn.id), true);
  assert.match(stateSignature, new RegExp(`${overduePlayIn.id}~play_in~active`));
  assert.match(seasonSignature, new RegExp(`${overduePlayIn.id}~play_in~active`));
});

test('Season schedule validation rejects days missing an overdue prior-round tournament matchup', () => {
  const state = core.normalizeState({ players: makeSeasonPlayers(), currentSeason: makeLockedSeasonWithControl(true) });
  const overduePlayIn = Object.values(state.currentSeason.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  const validSignature = core.getSeasonScheduleSignature(state, '2026-06-05');
  const staleDay = {
    date: '2026-06-05',
    participantSignature: 'unchanged',
    seasonMatchupControl: true,
    seasonScheduleSignature: validSignature,
    matchups: [{
      id: 'missing-overdue-exhibition',
      dateKey: '2026-06-05',
      seasonId: state.currentSeason.id,
      matchupType: 'exhibition',
      playerAId: 'P1',
      playerBId: 'P2'
    }]
  };

  assert.equal(core.getActiveSeasonSeriesForDate(state.currentSeason, '2026-06-05').some((series) => series.id === overduePlayIn.id), true);
  assert.equal(core.isValidSeasonControlledScheduleDay(state, '2026-06-05', staleDay), false);
  assert.equal(core.shouldRegenerateScheduleDayForSeasonControl(state, '2026-06-05', staleDay), true);
});

test('Round of 32 slate activates all ready fixed series after Play-In resolves', () => {
  let season = makeLockedSeasonWithControl(true);
  const playIn = Object.values(season.series).filter((item) => item.roundId === 'play_in').sort((a, b) => a.seriesIndex - b.seriesIndex);
  playIn.forEach((series, index) => {
    for (let game = 1; game <= 2; game += 1) {
      const result = core.recordSeasonSeriesGameResult(season, series.id, {
        dateKey: `2026-06-0${game}`,
        matchupId: `pi-${index}-${game}`,
        winnerId: series.playerAId,
        loserId: series.playerBId,
        source: 'manual'
      });
      assert.equal(result.ok, true);
      season = result.season;
    }
  });
  const resolved = core.resolvePlayInWinnersIntoRoundOf32(season, { nowISO: '2026-06-03T12:00:00.000Z' });
  assert.equal(resolved.ok, true);
  season = { ...resolved.season, meta: { ...resolved.season.meta, seasonMatchupControlEnabled: true } };
  const state = core.normalizeState({ players: makeSeasonPlayers(), currentSeason: season });
  const slate = core.buildSeasonDailySlate(state, '2026-06-04', { random: () => 0.2 });
  assert.equal(slate.ok, true);
  assert.equal(slate.tournamentMatchups.length, 16);
  assert.equal(slate.exhibitionMatchups.length, 1);
  assert.equal(slate.allMatchups.length, 17);
  assert.equal(slate.updatedSeason.series[slate.tournamentMatchups.find((matchup) => matchup.playerAId === 'P15' && matchup.playerBId === 'P16').seriesId].status, 'active');
});

test('Season schedule cache validity invalidates stale June normal schedules only when control applies', () => {
  const enabledState = core.normalizeState({ players: makeSeasonPlayers(), currentSeason: makeLockedSeasonWithControl(true) });
  const cachedNormalJune = {
    date: '2026-06-01',
    participantSignature: 'unchanged',
    matchups: [{ playerAId: 'YOU', playerBId: 'P1' }]
  };
  assert.equal(core.shouldRegenerateScheduleDayForSeasonControl(enabledState, '2026-06-01', cachedNormalJune), true);

  const slate = core.buildSeasonDailySlate(enabledState, '2026-06-01', { random: () => 0.3 });
  const validSeasonDay = {
    date: '2026-06-01',
    participantSignature: 'unchanged',
    seasonMatchupControl: true,
    seasonScheduleSignature: core.getSeasonScheduleSignature({ ...enabledState, currentSeason: slate.updatedSeason }, '2026-06-01'),
    matchups: slate.allMatchups
  };
  assert.equal(core.isValidSeasonControlledScheduleDay({ ...enabledState, currentSeason: slate.updatedSeason }, '2026-06-01', validSeasonDay), true);
  assert.equal(core.shouldRegenerateScheduleDayForSeasonControl({ ...enabledState, currentSeason: slate.updatedSeason }, '2026-06-01', validSeasonDay), false);

  assert.equal(core.shouldRegenerateScheduleDayForSeasonControl(enabledState, '2026-07-01', { date: '2026-07-01', matchups: [] }), false);
  const disabledState = core.normalizeState({ players: makeSeasonPlayers(), currentSeason: makeLockedSeasonWithControl(false) });
  assert.equal(core.shouldRegenerateScheduleDayForSeasonControl(disabledState, '2026-06-01', cachedNormalJune), false);
});

test('edited tournament result sync updates existing result and recalculates series wins', () => {
  const season = makeLockedSeasonWithControl(true);
  const playIn = Object.values(season.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  let state = core.normalizeState({
    players: makeSeasonPlayers(),
    currentSeason: season,
    matchups: [{ id: 'edit-one', dateKey: '2026-06-01', seasonId: season.id, seriesId: playIn.id, matchupType: 'tournament', playerAId: playIn.playerAId, playerBId: playIn.playerBId, scoreA: 90, scoreB: 80 }]
  });
  let synced = core.syncSeasonResultsFromDailyMatchups(state, '2026-06-01');
  assert.equal(synced.changed, true);
  state = core.normalizeState({
    ...synced.state,
    matchups: [{ ...synced.state.matchups[0], scoreA: 70, scoreB: 95 }]
  });
  synced = core.syncSeasonResultsFromDailyMatchups(state, '2026-06-01');
  assert.equal(synced.changed, true);
  const updated = synced.updatedSeason.series[playIn.id];
  assert.equal(updated.gameResults.length, 1);
  assert.equal(updated.gameResults[0].winnerId, playIn.playerBId);
  assert.equal(updated.winsA, 0);
  assert.equal(updated.winsB, 1);
});

test('unchanged duplicate sync is no-op but winner-changing edits warn safely', () => {
  const season = makeLockedSeasonWithControl(true);
  const playIn = Object.values(season.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  let state = core.normalizeState({
    players: makeSeasonPlayers(),
    currentSeason: season,
    matchups: [
      { id: 'winner-change-1', dateKey: '2026-06-01', seasonId: season.id, seriesId: playIn.id, matchupType: 'tournament', playerAId: playIn.playerAId, playerBId: playIn.playerBId, scoreA: 90, scoreB: 80 },
      { id: 'winner-change-2', dateKey: '2026-06-02', seasonId: season.id, seriesId: playIn.id, matchupType: 'tournament', playerAId: playIn.playerAId, playerBId: playIn.playerBId, scoreA: 70, scoreB: 85 },
      { id: 'winner-change-3', dateKey: '2026-06-03', seasonId: season.id, seriesId: playIn.id, matchupType: 'tournament', playerAId: playIn.playerAId, playerBId: playIn.playerBId, scoreA: 88, scoreB: 81 }
    ]
  });
  ['2026-06-01', '2026-06-02', '2026-06-03'].forEach((dateKey) => {
    const synced = core.syncSeasonResultsFromDailyMatchups(state, dateKey);
    state = synced.state;
  });
  let series = state.currentSeason.series[playIn.id];
  assert.equal(series.winnerId, playIn.playerAId);
  const duplicate = core.syncSeasonResultsFromDailyMatchups(state, '2026-06-03');
  assert.equal(duplicate.changed, false);

  state = core.normalizeState({
    ...state,
    matchups: state.matchups.map((matchup) => matchup.id === 'winner-change-3' ? { ...matchup, scoreA: 75, scoreB: 92 } : matchup)
  });
  const edited = core.syncSeasonResultsFromDailyMatchups(state, '2026-06-03');
  assert.equal(edited.changed, true);
  assert.equal(edited.warnings.some((warning) => /manual admin repair/.test(warning)), true);
  series = edited.updatedSeason.series[playIn.id];
  assert.equal(series.winnerId, playIn.playerBId);
  assert.equal(series.winsA, 1);
  assert.equal(series.winsB, 2);
});

test('season series presentation helpers render status and placeholders defensively', () => {
  const pending = { roundName: 'Round of 32', bestOf: 5, placeholderA: 'Winner of A', playerBName: 'Rocco', playerBSeed: 29 };
  assert.equal(core.getSeriesStatusText(pending), 'Awaiting opponent');
  assert.match(core.getSeriesCompactTitle(pending), /Winner of A vs #29 Rocco/);

  const active = { playerAId: 'P1', playerAName: 'Miggy', playerASeed: 4, playerBId: 'P2', playerBName: 'Rocco', playerBSeed: 29, winsA: 2, winsB: 1, bestOf: 5, winsNeeded: 3, status: 'active' };
  assert.equal(core.getSeriesStatusText(active), 'Miggy leads series 2–1');
  assert.equal(core.getSeriesGameNumber({ ...active, gameResults: [{ winnerId: 'P1' }, { winnerId: 'P2' }, { winnerId: 'P1' }] }, '2026-06-07'), 4);
  assert.equal(core.isSeasonEliminationGame(active), true);
});

test('expanded season series details render with missing placeholders', () => {
  const season = core.createEmptySeasonDraft({ status: 'active' });
  const html = seasonUi.renderSeasonView(core.normalizeState({ currentSeason: { ...season, series: {
    s1: { id: 's1', roundId: 'round_of_32', roundName: 'Round of 32', roundIndex: 1, seriesIndex: 1, bestOf: 5, winsNeeded: 3, status: 'pending', placeholderA: 'Winner of Play-In', placeholderB: 'Awaiting opponent', gameResults: [] }
  } } }));
  assert.match(html, /Winner of Play-In vs Awaiting opponent/);
  assert.match(html, /No game results recorded yet/);
});

test('eliminated players are derived from completed series', () => {
  const season = { series: {
    s1: { id: 's1', roundId: 'sweet_16', roundName: 'Sweet 16', roundIndex: 2, playerAId: 'P1', playerAName: 'Miggy', playerASeed: 4, playerBId: 'P2', playerBName: 'Rocco', playerBSeed: 29, winsA: 3, winsB: 1, winnerId: 'P1', loserId: 'P2', status: 'complete' }
  } };
  const eliminated = core.getEliminatedPlayers(season);
  assert.equal(eliminated.length, 1);
  assert.equal(eliminated[0].playerName, 'Rocco');
  assert.equal(eliminated[0].eliminatedByName, 'Miggy');
  assert.equal(eliminated[0].roundLost, 'Sweet 16');
});

test('featured matchup priority prefers finals, elimination, tied, then seed quality', () => {
  const season = { series: {
    a: { id: 'a', roundId: 'round_of_32', roundName: 'Round of 32', roundIndex: 1, seriesIndex: 1, playerAId: 'P1', playerAName: 'One', playerASeed: 1, playerBId: 'P32', playerBName: 'Thirty Two', playerBSeed: 32, winsA: 2, winsB: 0, bestOf: 5, winsNeeded: 3, status: 'active' },
    b: { id: 'b', roundId: 'finals', roundName: 'Finals', roundIndex: 5, seriesIndex: 1, playerAId: 'P2', playerAName: 'Two', playerASeed: 2, playerBId: 'P3', playerBName: 'Three', playerBSeed: 3, winsA: 1, winsB: 1, bestOf: 7, winsNeeded: 4, status: 'active' }
  } };
  const featured = core.getFeaturedSeasonMatchup(season, '2026-06-24', { matchups: [{ dateKey: '2026-06-24', matchupType: 'tournament', seriesId: 'b' }] });
  assert.equal(featured.series.id, 'b');
  assert.match(featured.title, /#2 Two vs #3 Three/);
});

test('user season status handles active, eliminated, awaiting fallback, and exhibition', () => {
  const base = core.normalizeState({ youName: 'Miggy', currentSeason: { seeds: [{ playerId: 'YOU', playerName: 'Miggy', seed: 4 }], series: {} } });
  const activeSeason = { seeds: base.currentSeason.seeds, series: { s: { id: 's', roundId: 'quarterfinals', roundName: 'Quarterfinals', playerAId: 'YOU', playerAName: 'Miggy', playerBId: 'R', playerBName: 'Rick', winsA: 2, winsB: 1, bestOf: 5, winsNeeded: 3, status: 'active', gameResults: [{}, {}, {}] } } };
  assert.match(core.getUserSeasonStatus(activeSeason, '2026-06-16', { ...base, currentSeason: activeSeason }).statusText, /Miggy vs Rick — Quarterfinals, Game 4/);

  const eliminatedSeason = { seeds: base.currentSeason.seeds, series: { s: { id: 's', roundId: 'sweet_16', roundName: 'Sweet 16', playerAId: 'YOU', playerAName: 'Miggy', playerBId: 'D', playerBName: 'Delilah', winsA: 1, winsB: 3, winnerId: 'D', loserId: 'YOU', status: 'complete', bestOf: 5, winsNeeded: 3 } } };
  assert.match(core.getUserSeasonStatus(eliminatedSeason, '2026-06-12', { ...base, currentSeason: eliminatedSeason }).statusText, /Miggy is eliminated/);

  const awaitingSeason = { seeds: base.currentSeason.seeds, series: { s: { id: 's', roundId: 'semifinals', roundName: 'Semifinals', playerAId: 'YOU', playerAName: 'Miggy', placeholderB: 'Winner of Jax vs Poppy', bestOf: 5, winsNeeded: 3, status: 'pending' } } };
  assert.match(core.getUserSeasonStatus(awaitingSeason, '2026-06-20', { ...base, currentSeason: awaitingSeason }).statusText, /Miggy is awaiting opponent/);

  const exhibition = core.getUserSeasonStatus({ seeds: base.currentSeason.seeds, series: {} }, '2026-06-10', { ...base, matchups: [{ dateKey: '2026-06-10', matchupType: 'exhibition', playerAId: 'YOU', playerBId: 'C', playerBName: 'Cooper' }], players: [{ id: 'C', name: 'Cooper' }] });
  assert.match(exhibition.statusText, /Today: exhibition matchup vs Cooper/);

  const none = core.getUserSeasonStatus({ seeds: base.currentSeason.seeds, series: {} }, '2026-06-10', base);
  assert.match(none.statusText, /no tournament game today/);
});

test('champion summary helper handles completed Finals', () => {
  const season = { series: {
    f: { id: 'f', roundId: 'finals', roundName: 'Finals', roundIndex: 5, playerAId: 'P1', playerAName: 'Miggy', playerBId: 'P2', playerBName: 'Rick', winsA: 4, winsB: 2, winnerId: 'P1', loserId: 'P2', status: 'complete', gameResults: [{ winnerId: 'P1', loserId: 'P2', playerAScore: 10, playerBScore: 8 }] }
  } };
  const summary = core.getChampionSummary(season, {});
  assert.equal(summary.championName, 'Miggy');
  assert.match(summary.finalsResult, /Miggy defeats Rick, 4–2/);
  assert.equal(summary.record, '1–0');
});

test('matchups grouping helper remains inactive for normal non-Season days', () => {
  const season = core.createEmptySeasonDraft({ status: 'active' });
  const featured = core.getFeaturedSeasonMatchup(season, '2026-07-02', { matchups: [{ dateKey: '2026-07-02', playerAId: 'YOU', playerBId: 'P1' }] });
  assert.equal(featured, null);
});

test('season admin helpers handle missing series and manual winner edits defensively', () => {
  const season = core.createEmptySeasonDraft({ status: 'active', series: {
    pending: { id: 'pending', roundId: 'sweet_16', roundName: 'Sweet 16', roundIndex: 2, seriesIndex: 1, bestOf: 5, winsNeeded: 3, status: 'pending', placeholderA: 'Winner A', placeholderB: 'Winner B', gameResults: [] },
    finals: { id: 'finals', roundId: 'finals', roundName: 'Finals', roundIndex: 5, seriesIndex: 1, bestOf: 7, winsNeeded: 4, status: 'active', playerAId: 'P1', playerAName: 'One', playerASeed: 1, playerBId: 'P2', playerBName: 'Two', playerBSeed: 2, winsA: 3, winsB: 2, gameResults: [] }
  } });

  assert.equal(core.updateSeasonSeriesManualResult(season, 'missing', { winsA: 1 }).ok, false);
  const edited = core.updateSeasonSeriesManualResult(season, 'finals', { winsA: 4, winsB: 2, winnerId: 'P1' });
  assert.equal(edited.ok, true);
  assert.equal(edited.series.status, 'complete');
  assert.equal(edited.series.winnerId, 'P1');

  const cleared = core.updateSeasonSeriesManualResult(edited.season, 'finals', { clear: true });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.series.winnerId, '');
  assert.equal(cleared.series.status, 'active');

  const reassigned = core.assignSeasonBracketSlot(season, 'pending', 'A', 'P1');
  assert.equal(reassigned.ok, true);
  assert.equal(reassigned.series.playerAId, 'P1');
});

test('season sync preserves durable manual series results alongside recorded results', () => {
  const state = buildJuneSeason();
  const series = state.currentSeason.series.season_1_june_2026_play_in_1;
  const edited = core.updateSeasonSeriesManualResult(state.currentSeason, series.id, {
    winsA: 2,
    winsB: 0,
    winnerId: series.playerAId
  }, { nowISO: '2026-06-05T12:00:00.000Z' });

  assert.equal(edited.ok, true);
  assert.equal(edited.series.manualResult, true);
  assert.equal(edited.series.resultSource, 'manual');
  assert.equal(edited.series.gameResults.length, 2);
  assert.equal(edited.series.gameResults[1].source, 'admin_manual');
  assert.equal(edited.series.gameResults[1].manualResult, true);

  const emptySync = core.syncCurrentSeasonSeriesFromRecordedResults({
    ...state,
    currentSeason: edited.season,
    matchups: []
  }, { nowISO: '2026-06-06T12:00:00.000Z' });
  const preserved = emptySync.updatedSeason.series[series.id];
  assert.equal(preserved.winsA, 2);
  assert.equal(preserved.winsB, 0);
  assert.equal(preserved.winnerId, series.playerAId);
  assert.equal(preserved.loserId, series.playerBId);
  assert.equal(preserved.status, 'complete');
  assert.equal(preserved.gameResults.length, 2);
  assert.equal(preserved.gameResults[1].source, 'admin_manual');

  const recorded = [
    resultFor(series, '2026-06-01', series.playerBId, { suffix: 'recorded-a' }),
    resultFor(series, '2026-06-02', series.playerBId, { suffix: 'recorded-b' })
  ];
  const recordedSync = core.syncCurrentSeasonSeriesFromRecordedResults({
    ...state,
    currentSeason: edited.season,
    matchups: recorded
  }, { nowISO: '2026-06-06T12:00:00.000Z' });
  const superseded = recordedSync.updatedSeason.series[series.id];
  assert.equal(superseded.winsA, 2);
  assert.equal(superseded.winsB, 0);
  assert.equal(superseded.winnerId, series.playerAId);
  assert.equal(superseded.loserId, series.playerBId);
  assert.equal(superseded.status, 'complete');
  assert.equal(superseded.gameResults.some((result) => result.source === 'admin_manual'), true);
});

test('season result sync repair helper can be triggered safely', () => {
  const seeds = makeOfficialSeasonSeedList();
  let season = core.createEmptySeasonDraft({
    id: 'season_1_june_2026',
    status: 'locked',
    seeds,
    series: core.createOfficialSeasonSeriesFromSeeds(seeds, { seasonId: 'season_1_june_2026' }),
    meta: { seasonMatchupControlEnabled: true }
  });
  const playIn = Object.values(season.series).find((item) => item.roundId === 'play_in' && item.seriesIndex === 1);
  const state = core.normalizeState({ currentSeason: season, players: makeSeasonPlayers(), matchups: [{
    id: 'sync-game', dateKey: '2026-06-01', matchupType: 'tournament', seasonId: season.id, seriesId: playIn.id,
    playerAId: playIn.playerAId, playerBId: playIn.playerBId, playerAName: playIn.playerAName, playerBName: playIn.playerBName, scoreA: 11, scoreB: 8
  }] });
  const synced = core.syncSeasonResultsFromDailyMatchups(state, '2026-06-01');
  assert.equal(synced.ok, true);
  assert.equal(synced.changed, true);
  assert.equal(synced.updatedSeason.series[playIn.id].winsA, 1);
});

test('season finalization archives completed Finals and clears currentSeason', () => {
  const seeds = makeOfficialSeasonSeedList(2);
  const season = core.createEmptySeasonDraft({
    id: 'final-season',
    name: 'Final Season',
    status: 'champion_crowned',
    seeds,
    series: {
      f: { id: 'f', roundId: 'finals', roundName: 'Finals', roundIndex: 5, seriesIndex: 1, bestOf: 7, winsNeeded: 4, status: 'complete', playerAId: 'P1', playerAName: 'Player 1', playerASeed: 1, playerBId: 'P2', playerBName: 'Player 2', playerBSeed: 2, winsA: 4, winsB: 1, winnerId: 'P1', loserId: 'P2', gameResults: [
        { dateKey: '2026-06-24', winnerId: 'P1', loserId: 'P2', playerAScore: 10, playerBScore: 8, matchupId: 'f1' }
      ] }
    }
  });
  const incomplete = { ...season, series: { f: { ...season.series.f, status: 'active', winnerId: '', loserId: '', winsA: 2 } } };
  assert.equal(core.canFinalizeSeason(incomplete, {}, '2026-06-30'), false);
  assert.equal(core.canFinalizeSeason(season, {}, '2026-06-30'), true);

  const state = core.normalizeState({ currentSeason: season, latestSeasonId: season.id, matchups: [{ id: 'f1', dateKey: '2026-06-24', matchupType: 'tournament', seasonId: season.id, seriesId: 'f', scoreA: 10, scoreB: 8 }] });
  const finalized = core.finalizeCurrentSeason(state, { dateKey: '2026-06-30' });
  assert.equal(finalized.ok, true);
  assert.equal(finalized.state.currentSeason, null);
  assert.equal(finalized.state.latestSeasonId, 'final-season');
  assert.equal(finalized.state.seasonHistory.length, 1);
  const archive = finalized.archiveEntry;
  assert.equal(archive.championSummary.championName, 'Player 1');
  assert.equal(archive.runnerUpName, 'Player 2');
  assert.match(archive.finalsResult, /Player 1 defeats Player 2/);
  assert.equal(archive.originalSeeds.length, 2);
  assert.equal(archive.seriesResults.length, 1);
  assert.equal(archive.finalPlacements[0].playerId, 'P1');
  assert.equal(archive.tournamentMatchupResults.length, 1);
});

test('Trophy Case rendering handles archived seasons with full season details defensively', () => {
  const archived = core.createEmptySeasonDraft({
    id: 'archive-1',
    name: 'Archive One',
    status: 'finalized',
    championSummary: { championName: 'Trophy Champ', runnerUpName: 'Runner Bot', finalsResult: 'Trophy Champ defeats Runner Bot, 4–3', record: '4–3' },
    finalPlacements: [{ playerId: 'P1', playerName: 'Trophy Champ', seed: 1, finish: 'Champion', wins: 4, losses: 3, averageScore: 11 }],
    seriesResults: [{ id: 'f', roundId: 'finals', roundName: 'Finals', playerAName: 'Trophy Champ', playerBName: 'Runner Bot', winnerName: 'Trophy Champ', resultText: 'Trophy Champ wins series 4–3' }]
  });
  const html = seasonUi.renderSeasonView(core.normalizeState({ seasonHistory: [archived] }));
  assert.match(html, /Trophy Case/);
  assert.match(html, /Create New Season/);
  assert.match(html, /Trophy Champ/);
  assert.match(html, /Full Season/);
  assert.match(html, /Final Placements/);
});

test('Create New Season shell supports 34 players and warns on non-34 player count', () => {
  const state34 = core.normalizeState({ players: makeSeasonPlayers(33) });
  const manual34 = seasonUi.buildManualSeasonPreview(state34, { name: 'Manual 34', startDate: '2026-07-01', endDate: '2026-07-31' });
  assert.equal(manual34.seeds.length, 34);
  assert.equal(manual34.meta.canCreateOfficialBracket, true);
  assert.equal(manual34.warnings.some((warning) => warning.code === 'non_34_player_pool'), false);

  const stateSmall = core.normalizeState({ players: makeSeasonPlayers(10) });
  const manualSmall = seasonUi.buildManualSeasonPreview(stateSmall, { name: 'Manual Small', startDate: '2026-07-01', endDate: '2026-07-31' });
  assert.equal(manualSmall.seeds.length, 11);
  assert.equal(manualSmall.meta.canCreateOfficialBracket, false);
  assert.equal(manualSmall.warnings.some((warning) => warning.code === 'non_34_player_pool'), true);

  const html = seasonUi.renderSeasonView(core.normalizeState({ seasonHistory: [core.createEmptySeasonDraft({ status: 'finalized', championSummary: { championName: 'Past Champ' } })], players: makeSeasonPlayers(10) }));
  assert.equal(manualSmall.warnings.find(warning => warning.code === 'non_34_player_pool').message, 'This format was designed for 34 players.');
  // The archive form now defaults to Season 3, while manually selected
  // legacy season dates continue to use the original 34-player checks.
  assert.match(html, /data-create-season-name value="Season 3"/);
  assert.match(html, /data-create-season-start value="2026-10-01"/);
  assert.match(html, /Season 3 needs at least 60 active ranked players before the official bracket can be created/);
  assert.match(html, /data-season-action="create-manual-season-preview"/);
  assert.equal((html.match(/data-create-season-player value=/g) || []).length, 11);
});

test('saveStateSnapshot preserves protected Home histories from stale Matchups-style snapshots', () => {
  storage.clear();
  const existing = core.normalizeState({
    tasks: [],
    reminders: [],
    completions: [],
    players: [],
    habits: [],
    flexActions: [],
    gameHistory: [{ id: 'game-1', date: '2026-05-31', playerId: 'npc-1', score: 8 }],
    matchups: [{ id: 'match-1', date: '2026-05-31', playerAId: 'npc-1', playerBId: 'npc-2', scoreA: 8, scoreB: 7 }],
    schedule: [],
    opponentDripSchedules: [],
    weightHistory: [{ id: 'w-1', date: '2026-05-01', dateKey: '2026-05-01', weight: 180 }],
    vo2MaxHistory: [{ id: 'v-1', date: '2026-05-01', dateKey: '2026-05-01', value: 45 }],
    liveDiffHistory: { '2026-06-01': [{ slot: '05:00', diff: 1.5 }] },
    liveDiffSnapshots: { '2026-06-01': { '05:00': { slot: '05:00', diff: 1.5 } } }
  });
  global.localStorage.setItem(core.STORAGE_KEY, JSON.stringify(existing));

  const staleMatchupsSave = core.normalizeState({
    tasks: [],
    reminders: [],
    completions: [],
    players: [],
    habits: [],
    flexActions: [],
    gameHistory: [{ id: 'game-1', date: '2026-05-31', playerId: 'npc-1', score: 9 }],
    matchups: [{ id: 'match-1', date: '2026-05-31', playerAId: 'npc-1', playerBId: 'npc-2', scoreA: 9, scoreB: 7 }],
    schedule: [],
    opponentDripSchedules: [],
    weightHistory: [],
    vo2MaxHistory: [],
    liveDiffHistory: {},
    liveDiffSnapshots: {}
  });

  core.saveStateSnapshot(staleMatchupsSave, { storageKey: core.STORAGE_KEY, savePath: 'matchups-edit-result' });
  const saved = core.parseTaskPointsStorageJson(global.localStorage.getItem(core.STORAGE_KEY), {});
  assert.equal(saved.weightHistory.length, 1);
  assert.equal(saved.weightHistory[0].id, 'w-1');
  assert.equal(saved.vo2MaxHistory.length, 1);
  assert.equal(saved.vo2MaxHistory[0].id, 'v-1');
  assert.equal(saved.liveDiffHistory['2026-06-01'].length, 1);
  assert.equal(saved.liveDiffSnapshots['2026-06-01']['05:00'].diff, 1.5);
  assert.equal(saved.matchups[0].scoreA, 9);
  assert.equal(saved.gameHistory[0].score, 9);
});

test('protected Home histories can be explicitly reset with allowProtectedHistoryOverwriteKeys', () => {
  storage.clear();
  const existing = core.normalizeState({
    tasks: [],
    reminders: [],
    completions: [],
    players: [],
    habits: [],
    flexActions: [],
    gameHistory: [],
    matchups: [],
    schedule: [],
    opponentDripSchedules: [],
    weightHistory: [{ id: 'w-1', date: '2026-05-01', dateKey: '2026-05-01', weight: 180 }],
    vo2MaxHistory: [{ id: 'v-1', date: '2026-05-01', dateKey: '2026-05-01', value: 45 }]
  });
  global.localStorage.setItem(core.STORAGE_KEY, JSON.stringify(existing));

  core.saveStateSnapshot({ ...existing, weightHistory: [], vo2MaxHistory: [] }, {
    storageKey: core.STORAGE_KEY,
    savePath: 'metrics-explicit-reset',
    allowProtectedHistoryOverwriteKeys: ['weightHistory', 'vo2MaxHistory']
  });
  const saved = core.parseTaskPointsStorageJson(global.localStorage.getItem(core.STORAGE_KEY), {});
  assert.deepEqual(saved.weightHistory, []);
  assert.deepEqual(saved.vo2MaxHistory, []);
});

function buildJuneSeason(overrides = {}) {
  const seasonId = 'season_1_june_2026';
  const seeds = Array.from({ length: 34 }, (_, index) => ({
    seed: index + 1,
    playerId: `seed${index + 1}`,
    playerName: `Seed ${index + 1}`
  }));
  seeds[0].playerName = 'Lily';
  seeds[30].playerName = 'Edward';
  seeds[31].playerName = 'Rico';
  seeds[32].playerName = 'Kylan';
  seeds[33].playerName = 'Mildred';
  const series = core.createOfficialSeasonSeriesFromSeeds(seeds, {
    seasonId,
    nowISO: '2026-06-01T00:00:00.000Z'
  });
  return core.normalizeState({
    players: seeds.map((seed) => ({ id: seed.playerId, name: seed.playerName, active: true })),
    matchups: [],
    schedule: [],
    gameHistory: [],
    currentSeason: core.normalizeState({}).currentSeason || {
      id: seasonId,
      name: 'June 2026 TaskPoints Championship',
      label: 'June 2026 TaskPoints Championship',
      monthKey: '2026-06',
      month: '2026-06',
      startDate: '2026-06-01',
      endDate: '2026-06-30',
      startDateKey: '2026-06-01',
      endDateKey: '2026-06-30',
      status: 'active',
      playerPool: seeds,
      seeds,
      bracket: core.buildOfficialSeasonBracketFromSeeds(seeds, { seasonId }),
      series,
      meta: { seasonMatchupControlEnabled: true },
      ...overrides.currentSeason
    },
    latestSeasonId: seasonId,
    ...overrides
  });
}

function resultFor(series, dateKey, winnerId, extra = {}) {
  return {
    id: `${dateKey}_${series.id}_${winnerId}_${extra.suffix || 'game'}`,
    date: dateKey,
    dateKey,
    playerAId: series.playerAId,
    playerBId: series.playerBId,
    scoreA: winnerId === series.playerAId ? 40 : 25,
    scoreB: winnerId === series.playerBId ? 40 : 25,
    winnerId,
    matchupType: 'tournament',
    seasonId: series.seasonId,
    seriesId: series.id,
    seasonSeriesId: series.id,
    roundId: series.roundId,
    ...extra
  };
}

test('manual Play-In Game 3 result survives current-season sync', () => {
  const state = buildJuneSeason();
  const series = state.currentSeason.series.season_1_june_2026_play_in_1;
  const tied = {
    ...series,
    winsA: 1,
    winsB: 1,
    status: 'active',
    gameResults: [
      resultFor(series, '2026-06-01', series.playerAId, { suffix: 'g1', gameNumber: 1, source: 'matchup' }),
      resultFor(series, '2026-06-02', series.playerBId, { suffix: 'g2', gameNumber: 2, source: 'matchup' })
    ]
  };
  const currentSeason = { ...state.currentSeason, series: { ...state.currentSeason.series, [series.id]: tied } };
  const edited = core.updateSeasonSeriesManualResult(currentSeason, series.id, {
    winsA: 1,
    winsB: 2,
    winnerId: series.playerBId
  }, { nowISO: '2026-06-05T12:00:00.000Z' });

  assert.equal(edited.ok, true);
  assert.equal(edited.series.gameResults.length, 3);
  assert.equal(edited.series.gameResults[2].gameNumber, 3);
  assert.equal(edited.series.gameResults[2].dateKey, '2026-06-03');
  assert.equal(edited.series.gameResults[2].winnerId, series.playerBId);
  assert.equal(edited.series.gameResults[2].source, 'admin_manual');
  assert.equal(edited.series.gameResults[2].manualResult, true);
  assert.equal(edited.series.winsA, 1);
  assert.equal(edited.series.winsB, 2);
  assert.equal(edited.series.winnerId, series.playerBId);
  assert.equal(edited.series.status, 'complete');

  const synced = core.syncCurrentSeasonSeriesFromRecordedResults({ ...state, currentSeason: edited.season, matchups: [] }, { nowISO: '2026-06-06T12:00:00.000Z' });
  const preserved = synced.updatedSeason.series[series.id];
  assert.equal(preserved.winsA, 1);
  assert.equal(preserved.winsB, 2);
  assert.equal(preserved.winnerId, series.playerBId);
  assert.equal(preserved.status, 'complete');
  assert.equal(preserved.gameResults.some((result) => result.source === 'admin_manual' && result.gameNumber === 3), true);
});

test('manual Round of 32 catch-up results survive sync without forcing a winner', () => {
  const state = buildJuneSeason();
  const series = state.currentSeason.series.season_1_june_2026_round_of_32_1;
  const assigned = { ...series, playerBId: 'seed34', playerBName: 'Mildred', playerBSeed: 34, placeholderB: '', status: 'active', winsA: 0, winsB: 0, gameResults: [] };
  const currentSeason = { ...state.currentSeason, series: { ...state.currentSeason.series, [series.id]: assigned } };
  const edited = core.updateSeasonSeriesManualResult(currentSeason, series.id, {
    winsA: 2,
    winsB: 0,
    winnerId: ''
  }, { nowISO: '2026-06-05T12:00:00.000Z' });

  assert.equal(edited.ok, true);
  assert.equal(edited.series.gameResults.length, 2);
  assert.deepEqual(edited.series.gameResults.map((result) => result.dateKey), ['2026-06-04', '2026-06-05']);
  assert.deepEqual(edited.series.gameResults.map((result) => result.gameNumber), [1, 2]);
  assert.equal(edited.series.gameResults.every((result) => result.source === 'admin_manual' && result.manualResult === true), true);
  assert.equal(edited.series.winsA, 2);
  assert.equal(edited.series.winsB, 0);
  assert.equal(edited.series.winnerId, '');
  assert.equal(edited.series.status, 'active');

  const synced = core.syncCurrentSeasonSeriesFromRecordedResults({ ...state, currentSeason: edited.season, matchups: [] }, { nowISO: '2026-06-06T12:00:00.000Z' });
  const preserved = synced.updatedSeason.series[series.id];
  assert.equal(preserved.winsA, 2);
  assert.equal(preserved.winsB, 0);
  assert.equal(preserved.winnerId, '');
  assert.equal(preserved.status, 'active');
  assert.equal(preserved.gameResults.length, 2);
});

test('manual Play-In winners advance into protected Round of 32 slots', () => {
  const state = buildJuneSeason();
  const pi1 = state.currentSeason.series.season_1_june_2026_play_in_1;
  const pi2 = state.currentSeason.series.season_1_june_2026_play_in_2;
  const first = core.updateSeasonSeriesManualResult(state.currentSeason, pi1.id, { winsA: 1, winsB: 2, winnerId: pi1.playerBId }, { nowISO: '2026-06-05T12:00:00.000Z' });
  const second = core.updateSeasonSeriesManualResult(first.season, pi2.id, { winsA: 2, winsB: 1, winnerId: pi2.playerAId }, { nowISO: '2026-06-05T12:01:00.000Z' });
  const synced = core.syncCurrentSeasonSeriesFromRecordedResults({ ...state, currentSeason: second.season, matchups: [] }, { nowISO: '2026-06-06T12:00:00.000Z' });

  const seed1Protected = synced.updatedSeason.series.season_1_june_2026_round_of_32_1;
  const seed2Protected = synced.updatedSeason.series.season_1_june_2026_round_of_32_9;
  assert.equal(seed1Protected.playerBId, pi1.playerBId);
  assert.equal(seed2Protected.playerBId, pi2.playerAId);
});

function buildLateBoundRoundOf32State() {
  const state = buildJuneSeason();
  const r32Seed1 = state.currentSeason.series.season_1_june_2026_round_of_32_1;
  const r32Seed2 = state.currentSeason.series.season_1_june_2026_round_of_32_9;
  const r32ExistingA = state.currentSeason.series.season_1_june_2026_round_of_32_2;
  const r32ExistingB = state.currentSeason.series.season_1_june_2026_round_of_32_3;
  const assignedSeed1 = {
    ...r32Seed1,
    playerAId: 'seed1',
    playerAName: 'Lily',
    playerASeed: 1,
    playerBId: 'seed34',
    playerBName: 'Mildred',
    playerBSeed: 34,
    placeholderB: '',
    status: 'active',
    winsA: 0,
    winsB: 0,
    gameResults: []
  };
  const assignedSeed2 = {
    ...r32Seed2,
    playerAId: 'seed2',
    playerAName: 'Verrick/Jax',
    playerASeed: 2,
    playerBId: 'seed32',
    playerBName: 'Rico',
    playerBSeed: 32,
    placeholderB: '',
    status: 'active',
    winsA: 0,
    winsB: 0,
    gameResults: []
  };
  const existingA = core.recalculateSeasonSeriesFromGameResults({
    ...r32ExistingA,
    status: 'active',
    gameResults: [
      resultFor(r32ExistingA, '2026-06-04', r32ExistingA.playerAId, { suffix: 'existing-a-1', gameNumber: 1, source: 'matchup' }),
      resultFor(r32ExistingA, '2026-06-05', r32ExistingA.playerBId, { suffix: 'existing-a-2', gameNumber: 2, source: 'matchup' })
    ]
  }, { nowISO: '2026-06-05T23:00:00.000Z' });
  const existingB = core.recalculateSeasonSeriesFromGameResults({
    ...r32ExistingB,
    status: 'active',
    gameResults: [
      resultFor(r32ExistingB, '2026-06-04', r32ExistingB.playerAId, { suffix: 'existing-b-1', gameNumber: 1, source: 'matchup' }),
      resultFor(r32ExistingB, '2026-06-05', r32ExistingB.playerAId, { suffix: 'existing-b-2', gameNumber: 2, source: 'matchup' })
    ]
  }, { nowISO: '2026-06-05T23:00:00.000Z' });
  return {
    ...state,
    currentSeason: {
      ...state.currentSeason,
      series: {
        ...state.currentSeason.series,
        [assignedSeed1.id]: assignedSeed1,
        [assignedSeed2.id]: assignedSeed2,
        [existingA.id]: existingA,
        [existingB.id]: existingB
      }
    }
  };
}


test('repairs incomplete Play-In winners from protected Round of 32 slots', () => {
  const state = buildLateBoundRoundOf32State();
  const pi1 = state.currentSeason.series.season_1_june_2026_play_in_1;
  const pi2 = state.currentSeason.series.season_1_june_2026_play_in_2;
  const tiedPi1 = core.recalculateSeasonSeriesFromGameResults({
    ...pi1,
    status: 'active',
    gameResults: [
      resultFor(pi1, '2026-06-01', pi1.playerAId, { suffix: 'pi1-g1', gameNumber: 1, source: 'matchup' }),
      resultFor(pi1, '2026-06-02', pi1.playerBId, { suffix: 'pi1-g2', gameNumber: 2, source: 'matchup' })
    ]
  }, { nowISO: '2026-06-02T23:00:00.000Z' });
  const tiedPi2 = core.recalculateSeasonSeriesFromGameResults({
    ...pi2,
    status: 'active',
    gameResults: [
      resultFor(pi2, '2026-06-01', pi2.playerBId, { suffix: 'pi2-g1', gameNumber: 1, source: 'matchup' }),
      resultFor(pi2, '2026-06-02', pi2.playerAId, { suffix: 'pi2-g2', gameNumber: 2, source: 'matchup' })
    ]
  }, { nowISO: '2026-06-02T23:00:00.000Z' });
  const season = { ...state.currentSeason, series: { ...state.currentSeason.series, [pi1.id]: tiedPi1, [pi2.id]: tiedPi2 } };

  const repair = core.repairPlayInSeriesFromProtectedRoundOf32Slots(season, { nowISO: '2026-06-06T12:00:00.000Z' });

  assert.equal(repair.ok, true);
  assert.equal(repair.changed, true);
  const repairedPi1 = repair.season.series[pi1.id];
  const repairedPi2 = repair.season.series[pi2.id];
  assert.equal(repairedPi1.winnerId, 'seed34');
  assert.equal(repairedPi1.loserId, 'seed31');
  assert.equal(repairedPi1.status, 'complete');
  assert.equal(repairedPi1.winsA, 1);
  assert.equal(repairedPi1.winsB, 2);
  assert.equal(repairedPi2.winnerId, 'seed32');
  assert.equal(repairedPi2.loserId, 'seed33');
  assert.equal(repairedPi2.status, 'complete');
  assert.equal(repairedPi2.winsA, 2);
  assert.equal(repairedPi2.winsB, 1);
  const recalculatedPi1 = core.recalculateSeasonSeriesFromGameResults(repairedPi1, { nowISO: '2026-06-06T12:01:00.000Z' });
  const recalculatedPi2 = core.recalculateSeasonSeriesFromGameResults(repairedPi2, { nowISO: '2026-06-06T12:01:00.000Z' });
  assert.equal(recalculatedPi1.winsA, repairedPi1.winsA);
  assert.equal(recalculatedPi1.winsB, repairedPi1.winsB);
  assert.equal(recalculatedPi2.winsA, repairedPi2.winsA);
  assert.equal(recalculatedPi2.winsB, repairedPi2.winsB);

  [repairedPi1, repairedPi2].forEach((series) => {
    const repairResults = series.gameResults.filter((result) => result.playInProtectedSlotRepair === true);
    assert.equal(repairResults.length, 1);
    const result = repairResults[0];
    assert.equal(result.id, `${series.id}_protected_slot_repair_game_3`);
    assert.equal(result.seasonId, 'season_1_june_2026');
    assert.equal(result.seriesId, series.id);
    assert.equal(result.seasonSeriesId, series.id);
    assert.equal(result.roundId, 'play_in');
    assert.equal(result.dateKey, '2026-06-03');
    assert.equal(result.gameNumber, 3);
    assert.equal(result.seriesGameNumber, 3);
    assert.equal(result.matchupType, 'tournament');
    assert.equal(result.source, 'admin_manual');
    assert.equal(result.manualResult, true);
    assert.equal(result.catchUpResult, true);
    assert.ok([series.playerAId, series.playerBId].includes(result.winnerId));
    assert.ok([series.playerAId, series.playerBId].includes(result.loserId));
  });
});

test('protected-slot Play-In repair is idempotent', () => {
  const state = buildLateBoundRoundOf32State();
  const pi1 = state.currentSeason.series.season_1_june_2026_play_in_1;
  const pi2 = state.currentSeason.series.season_1_june_2026_play_in_2;
  const season = {
    ...state.currentSeason,
    series: {
      ...state.currentSeason.series,
      [pi1.id]: core.recalculateSeasonSeriesFromGameResults({ ...pi1, gameResults: [resultFor(pi1, '2026-06-01', pi1.playerAId, { gameNumber: 1 }), resultFor(pi1, '2026-06-02', pi1.playerBId, { gameNumber: 2 })] }),
      [pi2.id]: core.recalculateSeasonSeriesFromGameResults({ ...pi2, gameResults: [resultFor(pi2, '2026-06-01', pi2.playerBId, { gameNumber: 1 }), resultFor(pi2, '2026-06-02', pi2.playerAId, { gameNumber: 2 })] })
    }
  };
  const first = core.repairPlayInSeriesFromProtectedRoundOf32Slots(season, { nowISO: '2026-06-06T12:00:00.000Z' });
  const second = core.repairPlayInSeriesFromProtectedRoundOf32Slots(first.season, { nowISO: '2026-06-06T12:30:00.000Z' });

  assert.equal(second.changed, false);
  [pi1.id, pi2.id].forEach((seriesId) => {
    const series = second.season.series[seriesId];
    assert.equal(series.gameResults.filter((result) => result.playInProtectedSlotRepair === true).length, 1);
    assert.equal(series.winsA + series.winsB, 3);
  });
});

test('protected-slot Play-In repair prunes duplicate stale repair results before recalculating', () => {
  const state = buildLateBoundRoundOf32State();
  const pi1 = state.currentSeason.series.season_1_june_2026_play_in_1;
  const realSplit = [
    resultFor(pi1, '2026-06-01', pi1.playerAId, { suffix: 'real-g1', gameNumber: 1, source: 'matchup' }),
    resultFor(pi1, '2026-06-02', pi1.playerBId, { suffix: 'real-g2', gameNumber: 2, source: 'matchup' })
  ];
  const staleRepairs = [
    resultFor(pi1, '2026-06-03', pi1.playerBId, { id: 'stale-repair-g3-a', matchupId: 'stale-repair-g3-a', suffix: 'stale-g3-a', gameNumber: 3, source: 'admin_manual', manualResult: true, catchUpResult: true, playInProtectedSlotRepair: true }),
    resultFor(pi1, '2026-06-03', pi1.playerBId, { id: 'stale-repair-g3-b', matchupId: 'stale-repair-g3-b', suffix: 'stale-g3-b', gameNumber: 3, source: 'admin_manual', manualResult: true, catchUpResult: true, playInProtectedSlotRepair: true }),
    resultFor(pi1, '2026-06-04', pi1.playerBId, { id: 'stale-repair-g4', matchupId: 'stale-repair-g4', suffix: 'stale-g4', gameNumber: 4, source: 'admin_manual', manualResult: true, catchUpResult: true, playInProtectedSlotRepair: true })
  ];
  const pollutedPi1 = { ...pi1, status: 'active', gameResults: realSplit.concat(staleRepairs), winsA: 0, winsB: 2, winnerId: pi1.playerBId, loserId: pi1.playerAId };
  const season = { ...state.currentSeason, series: { ...state.currentSeason.series, [pi1.id]: pollutedPi1 } };

  const repair = core.repairPlayInSeriesFromProtectedRoundOf32Slots(season, { nowISO: '2026-06-06T12:00:00.000Z' });
  const repairedPi1 = repair.season.series[pi1.id];
  const recalculated = core.recalculateSeasonSeriesFromGameResults(repairedPi1, { nowISO: '2026-06-06T12:01:00.000Z' });

  assert.equal(repair.ok, true);
  assert.equal(repairedPi1.winsA, 1);
  assert.equal(repairedPi1.winsB, 2);
  assert.equal(repairedPi1.gameResults.length, 3);
  assert.equal(repairedPi1.gameResults.filter((result) => result.playInProtectedSlotRepair === true).length, 1);
  assert.equal(repairedPi1.gameResults.at(-1).id, `${pi1.id}_protected_slot_repair_game_3`);
  assert.equal(recalculated.winsA, repairedPi1.winsA);
  assert.equal(recalculated.winsB, repairedPi1.winsB);
  assert.notEqual(`${recalculated.winsA}-${recalculated.winsB}`, '1-3');
});

test('protected-slot Play-In repair dedupes matching state.matchups and series.gameResults', () => {
  const state = buildLateBoundRoundOf32State();
  const pi1 = state.currentSeason.series.season_1_june_2026_play_in_1;
  const g1 = resultFor(pi1, '2026-06-01', pi1.playerAId, { id: 'shared-play-in-g1', matchupId: 'shared-play-in-g1', gameNumber: 1, source: 'matchup' });
  const g2 = resultFor(pi1, '2026-06-02', pi1.playerBId, { id: 'shared-play-in-g2', matchupId: 'shared-play-in-g2', gameNumber: 2, source: 'matchup' });
  const season = { ...state.currentSeason, series: { ...state.currentSeason.series, [pi1.id]: { ...pi1, status: 'active', gameResults: [g1, g2] } } };
  const stateWithDuplicates = { ...state, currentSeason: season, matchups: [g1, g2] };

  const repair = core.repairPlayInSeriesFromProtectedRoundOf32SlotsForCurrentSeason(stateWithDuplicates, { nowISO: '2026-06-06T12:00:00.000Z' });
  const repairedPi1 = repair.state.currentSeason.series[pi1.id];
  const recalculated = core.recalculateSeasonSeriesFromGameResults(repairedPi1, { nowISO: '2026-06-06T12:01:00.000Z' });

  assert.equal(repair.ok, true);
  assert.equal(repairedPi1.gameResults.length, 3);
  assert.equal(repairedPi1.winsA, 1);
  assert.equal(repairedPi1.winsB, 2);
  assert.equal(recalculated.winsA, 1);
  assert.equal(recalculated.winsB, 2);
});



test('protected-slot Play-In repair rejects two winners from the same Play-In series', () => {
  const state = buildLateBoundRoundOf32State();
  const r32Seed2 = state.currentSeason.series.season_1_june_2026_round_of_32_9;
  const invalidSeason = {
    ...state.currentSeason,
    series: {
      ...state.currentSeason.series,
      [r32Seed2.id]: {
        ...r32Seed2,
        playerAId: 'seed2',
        playerAName: 'Verrick/Jax',
        playerASeed: 2,
        playerBId: 'seed31',
        playerBName: 'Edward',
        playerBSeed: 31,
        placeholderB: '',
        status: 'active'
      }
    }
  };
  const beforePi1 = JSON.stringify(invalidSeason.series.season_1_june_2026_play_in_1);
  const beforePi2 = JSON.stringify(invalidSeason.series.season_1_june_2026_play_in_2);

  const repair = core.repairPlayInSeriesFromProtectedRoundOf32Slots(invalidSeason, { nowISO: '2026-06-06T12:00:00.000Z' });

  assert.equal(repair.ok, false);
  assert.equal(repair.changed, false);
  assert.equal(repair.error, 'protected_slots_same_play_in_series');
  assert.match(repair.reason, /same Play-In series/);
  assert.equal(JSON.stringify(repair.season.series.season_1_june_2026_play_in_1), beforePi1);
  assert.equal(JSON.stringify(repair.season.series.season_1_june_2026_play_in_2), beforePi2);
  assert.equal(repair.season.series.season_1_june_2026_play_in_1.gameResults.length, 0);
  assert.equal(repair.season.series.season_1_june_2026_play_in_2.gameResults.length, 0);
  assert.equal(repair.season.series.season_1_june_2026_play_in_1.winnerId, '');
  assert.equal(repair.season.series.season_1_june_2026_play_in_2.winnerId, '');
});

test('protected-slot Play-In repair does not fabricate ambiguous winners', () => {
  const state = buildJuneSeason();
  const emptyRepair = core.repairPlayInSeriesFromProtectedRoundOf32Slots(state.currentSeason, { nowISO: '2026-06-06T12:00:00.000Z' });
  assert.equal(emptyRepair.ok, false);
  assert.equal(emptyRepair.changed, false);
  const pi1 = emptyRepair.season.series.season_1_june_2026_play_in_1;
  assert.equal(pi1.gameResults.length, 0);
  assert.equal(pi1.winnerId, '');

  const r32 = state.currentSeason.series.season_1_june_2026_round_of_32_1;
  const nonPlayInSeason = {
    ...state.currentSeason,
    series: {
      ...state.currentSeason.series,
      [r32.id]: { ...r32, playerBId: 'seed30', playerBName: 'Seed 30', playerBSeed: 30, placeholderB: '' }
    }
  };
  const nonPlayInRepair = core.repairPlayInSeriesFromProtectedRoundOf32Slots(nonPlayInSeason, { nowISO: '2026-06-06T12:00:00.000Z' });
  assert.equal(nonPlayInRepair.ok, false);
  assert.equal(nonPlayInRepair.changed, false);
});

test('protected-slot Play-In repair does not override existing complete valid winners', () => {
  const state = buildLateBoundRoundOf32State();
  const pi1 = state.currentSeason.series.season_1_june_2026_play_in_1;
  const completePi1 = core.updateSeasonSeriesManualResult(state.currentSeason, pi1.id, { winsA: 2, winsB: 0, winnerId: pi1.playerAId }, { nowISO: '2026-06-03T12:00:00.000Z' }).series;
  const season = { ...state.currentSeason, series: { ...state.currentSeason.series, [pi1.id]: completePi1 } };

  const repair = core.repairPlayInSeriesFromProtectedRoundOf32Slots(season, { nowISO: '2026-06-06T12:00:00.000Z' });

  assert.equal(repair.ok, true);
  assert.equal(repair.season.series[pi1.id].winnerId, pi1.playerAId);
  assert.equal(repair.season.series[pi1.id].winsA, 2);
  assert.equal(repair.season.series[pi1.id].winsB, 0);
});

test('repaired Play-In winners keep protected Round of 32 advancement checkable', () => {
  const state = buildLateBoundRoundOf32State();
  const repair = core.repairPlayInSeriesFromProtectedRoundOf32Slots(state.currentSeason, { nowISO: '2026-06-06T12:00:00.000Z' });
  const advancement = core.resolvePlayInWinnersIntoRoundOf32(repair.season, { nowISO: '2026-06-06T12:05:00.000Z' });

  assert.equal(repair.ok, true);
  assert.equal(advancement.ok, true);
  assert.equal(advancement.error, undefined);
  assert.equal(advancement.season.series.season_1_june_2026_play_in_1.winnerId, 'seed34');
  assert.equal(advancement.season.series.season_1_june_2026_play_in_2.winnerId, 'seed32');
  assert.equal(advancement.season.series.season_1_june_2026_round_of_32_1.playerBId, 'seed34');
  assert.equal(advancement.season.series.season_1_june_2026_round_of_32_9.playerBId, 'seed32');
});

test('late Play-In Round of 32 series catch-up backfills missed games through yesterday', () => {
  const state = buildLateBoundRoundOf32State();
  const repair = core.backfillLateBoundSeasonSeriesResults(state, state.currentSeason, { nowISO: '2026-06-06T12:00:00.000Z' });

  assert.equal(repair.ok, true);
  assert.equal(repair.backfilledCount, 4);
  ['season_1_june_2026_round_of_32_1', 'season_1_june_2026_round_of_32_9'].forEach((seriesId) => {
    const series = repair.updatedSeason.series[seriesId];
    assert.deepEqual(series.gameResults.map((result) => result.dateKey), ['2026-06-04', '2026-06-05']);
    assert.deepEqual(series.gameResults.map((result) => result.gameNumber), [1, 2]);
    series.gameResults.forEach((result) => {
      assert.equal(result.seasonId, 'season_1_june_2026');
      assert.equal(result.seriesId, seriesId);
      assert.equal(result.seasonSeriesId, seriesId);
      assert.equal(result.roundId, 'round_of_32');
      assert.equal(result.matchupType, 'tournament');
      assert.equal(result.source, 'admin_catch_up');
      assert.equal(result.manualResult, true);
      assert.equal(result.catchUpResult, true);
      assert.equal(result.lateBoundSeriesCatchUp, true);
    });
    assert.equal(series.winsA + series.winsB, 2);
    assert.equal(series.status, 'active');
    assert.equal(core.getSeriesGameNumber(series, '2026-06-06'), 3);
  });
});

test('late Play-In Round of 32 catch-up is idempotent', () => {
  const state = buildLateBoundRoundOf32State();
  const first = core.backfillLateBoundSeasonSeriesResults(state, state.currentSeason, { nowISO: '2026-06-06T12:00:00.000Z' });
  const second = core.backfillLateBoundSeasonSeriesResults(first.state, first.updatedSeason, { nowISO: '2026-06-06T12:30:00.000Z' });
  const series = second.updatedSeason.series.season_1_june_2026_round_of_32_1;

  assert.equal(second.changed, false);
  assert.equal(second.backfilledCount, 0);
  assert.deepEqual(series.gameResults.map((result) => result.dateKey), ['2026-06-04', '2026-06-05']);
  assert.equal(series.winsA + series.winsB, 2);
});

test('late Play-In Round of 32 catch-up does not touch unrelated Round of 32 series', () => {
  const state = buildLateBoundRoundOf32State();
  const beforeA = JSON.stringify(state.currentSeason.series.season_1_june_2026_round_of_32_2.gameResults);
  const beforeB = JSON.stringify(state.currentSeason.series.season_1_june_2026_round_of_32_3.gameResults);
  const repair = core.backfillLateBoundSeasonSeriesResults(state, state.currentSeason, { nowISO: '2026-06-06T12:00:00.000Z' });

  assert.equal(JSON.stringify(repair.updatedSeason.series.season_1_june_2026_round_of_32_2.gameResults), beforeA);
  assert.equal(JSON.stringify(repair.updatedSeason.series.season_1_june_2026_round_of_32_3.gameResults), beforeB);
});

test('late Play-In Round of 32 catch-up does not create current-day or future results', () => {
  const state = buildLateBoundRoundOf32State();
  const repair = core.backfillLateBoundSeasonSeriesResults(state, state.currentSeason, { nowISO: '2026-06-06T12:00:00.000Z' });
  const dates = repair.updatedSeason.series.season_1_june_2026_round_of_32_1.gameResults.map((result) => result.dateKey);

  assert.deepEqual(dates, ['2026-06-04', '2026-06-05']);
  assert.equal(dates.includes('2026-06-06'), false);
});

test('sync preserves late Play-In Round of 32 catch-up results', () => {
  const state = buildLateBoundRoundOf32State();
  const repair = core.backfillLateBoundSeasonSeriesResults(state, state.currentSeason, { nowISO: '2026-06-06T12:00:00.000Z' });
  const synced = core.syncCurrentSeasonSeriesFromRecordedResults(repair.state, { nowISO: '2026-06-06T13:00:00.000Z' });
  const series = synced.updatedSeason.series.season_1_june_2026_round_of_32_1;

  assert.equal(series.gameResults.length, 2);
  assert.equal(series.gameResults.every((result) => result.source === 'admin_catch_up' && result.catchUpResult === true), true);
  assert.equal(series.winsA + series.winsB, 2);
  assert.notEqual(`${series.winsA}-${series.winsB}`, '0-0');
});

test('late Play-In Round of 32 catch-up does not let a reused game number block an earlier missed date', () => {
  const state = buildLateBoundRoundOf32State();
  const series = state.currentSeason.series.season_1_june_2026_round_of_32_1;
  const existingLateGame = {
    id: 'late-generated-r32-1-2026-06-05',
    matchupId: 'late-generated-r32-1-2026-06-05',
    seasonId: state.currentSeason.id,
    seriesId: series.id,
    seasonSeriesId: series.id,
    roundId: 'round_of_32',
    dateKey: '2026-06-05',
    matchupType: 'tournament',
    gameNumber: 1,
    seriesGameNumber: 1,
    game: 1,
    playerAId: series.playerAId,
    playerBId: series.playerBId,
    winnerId: series.playerAId,
    loserId: series.playerBId,
    playerAScore: 42,
    playerBScore: 31,
    source: 'matchup'
  };
  const currentSeason = {
    ...state.currentSeason,
    series: {
      ...state.currentSeason.series,
      [series.id]: { ...series, winsA: 1, winsB: 0, gameResults: [existingLateGame] }
    }
  };

  const repair = core.backfillLateBoundSeasonSeriesResults({ ...state, currentSeason }, currentSeason, { nowISO: '2026-06-06T12:00:00.000Z' });
  const repaired = repair.updatedSeason.series[series.id];

  assert.deepEqual(repaired.gameResults.map((result) => result.dateKey), ['2026-06-04', '2026-06-05']);
  assert.deepEqual(repaired.gameResults.map((result) => result.gameNumber), [1, 2]);
  assert.deepEqual(repaired.gameResults.map((result) => result.seriesGameNumber), [1, 2]);
  assert.deepEqual(repaired.gameResults.map((result) => result.game), [1, 2]);
  assert.equal(repaired.gameResults[0].source, 'admin_catch_up');
  assert.equal(repaired.gameResults[1].id, existingLateGame.id);
  assert.equal(repaired.gameResults[1].source, 'matchup');
});

test('sync advances a Round of 32 winner completed by late Play-In catch-up in the same pass', () => {
  const state = buildLateBoundRoundOf32State();
  const series = state.currentSeason.series.season_1_june_2026_round_of_32_1;
  assert.equal(state.currentSeason.series.season_1_june_2026_sweet_16_1.playerAId, '');

  const synced = core.syncCurrentSeasonSeriesFromRecordedResults(state, { nowISO: '2026-06-08T12:00:00.000Z' });
  const repaired = synced.updatedSeason.series[series.id];
  const sweet16 = synced.updatedSeason.series.season_1_june_2026_sweet_16_1;

  assert.equal(synced.changed, true);
  assert.deepEqual(repaired.gameResults.map((result) => result.dateKey), ['2026-06-04', '2026-06-05', '2026-06-06']);
  assert.equal(repaired.status, 'complete');
  assert.equal(repaired.winnerId, series.playerAId);
  assert.equal(repaired.winsA, 3);
  assert.equal(sweet16.playerAId, series.playerAId);
  assert.equal(sweet16.playerAName, series.playerAName);
});

test('clearing a manual season result removes admin_manual game results', () => {
  const state = buildJuneSeason();
  const series = state.currentSeason.series.season_1_june_2026_round_of_32_1;
  const assigned = { ...series, playerBId: 'seed34', playerBName: 'Mildred', playerBSeed: 34, placeholderB: '', status: 'active' };
  const currentSeason = { ...state.currentSeason, series: { ...state.currentSeason.series, [series.id]: assigned } };
  const edited = core.updateSeasonSeriesManualResult(currentSeason, series.id, { winsA: 2, winsB: 0 }, { nowISO: '2026-06-05T12:00:00.000Z' });
  const cleared = core.updateSeasonSeriesManualResult(edited.season, series.id, { clear: true }, { nowISO: '2026-06-05T12:05:00.000Z' });

  assert.equal(cleared.ok, true);
  assert.equal(cleared.series.gameResults.some((result) => result.source === 'admin_manual' || result.manualResult === true), false);
  assert.equal(cleared.series.winsA, 0);
  assert.equal(cleared.series.winsB, 0);
  assert.equal(cleared.series.winnerId, '');
  assert.equal(cleared.series.loserId, '');
  assert.equal(cleared.series.status, 'active');
});

test('recalculate from game results keeps admin_manual game results', () => {
  const state = buildJuneSeason();
  const series = state.currentSeason.series.season_1_june_2026_play_in_1;
  const edited = core.updateSeasonSeriesManualResult(state.currentSeason, series.id, { winsA: 2, winsB: 1, winnerId: series.playerAId }, { nowISO: '2026-06-05T12:00:00.000Z' });
  const recalculated = core.updateSeasonSeriesManualResult(edited.season, series.id, { recalculate: true }, { nowISO: '2026-06-05T12:05:00.000Z' });

  assert.equal(recalculated.ok, true);
  assert.equal(recalculated.series.gameResults.some((result) => result.source === 'admin_manual'), true);
  assert.equal(recalculated.series.winsA, 2);
  assert.equal(recalculated.series.winsB, 1);
  assert.equal(recalculated.series.winnerId, series.playerAId);
  assert.equal(recalculated.series.status, 'complete');
});

test('season sync rejects and cleans pre-season matchups while preserving true June split Play-In results', () => {
  const state = buildJuneSeason();
  const playIn = state.currentSeason.series.season_1_june_2026_play_in_1;
  const pollutedMay = {
    id: '1b499437-fe3e-4302-8322-0fcf03ac11c6',
    date: '2026-05-13',
    dateKey: '2026-05-13',
    playerAId: playIn.playerAId,
    playerBId: playIn.playerBId,
    scoreA: 24.3,
    scoreB: 32.2,
    seasonId: 'season_1_june_2026',
    seriesId: playIn.id,
    seasonSeriesId: playIn.id,
    matchupType: 'tournament',
    roundId: 'play_in'
  };
  const plainMay = {
    id: 'plain-may-edward-mildred',
    date: '2026-05-24',
    dateKey: '2026-05-24',
    playerAId: playIn.playerBId,
    playerBId: playIn.playerAId,
    scoreA: 31,
    scoreB: 29
  };
  const juneA = resultFor(playIn, '2026-06-02', playIn.playerAId, { suffix: 'a' });
  const juneB = resultFor(playIn, '2026-06-03', playIn.playerBId, { suffix: 'b' });
  const pollutedSeries = {
    ...playIn,
    winsA: 2,
    winsB: 2,
    gameResults: [
      { ...pollutedMay, matchupId: pollutedMay.id },
      { ...plainMay, matchupId: plainMay.id, seriesId: playIn.id, seasonSeriesId: playIn.id },
      { ...juneA, matchupId: juneA.id },
      { ...juneB, matchupId: juneB.id }
    ]
  };
  const sync = core.syncCurrentSeasonSeriesFromRecordedResults({
    ...state,
    matchups: [pollutedMay, plainMay, juneA, juneB],
    currentSeason: {
      ...state.currentSeason,
      series: { ...state.currentSeason.series, [playIn.id]: pollutedSeries }
    }
  });

  assert.equal(core.inferSeasonSeriesIdFromRecord(state, state.currentSeason, plainMay), '');
  const cleanedMay = sync.state.matchups.find((matchup) => matchup.id === pollutedMay.id);
  assert.equal(cleanedMay.seasonId, undefined);
  assert.equal(cleanedMay.seriesId, undefined);
  assert.equal(cleanedMay.matchupType, undefined);
  const syncedPlayIn = sync.updatedSeason.series[playIn.id];
  assert.equal(syncedPlayIn.winsA, 1);
  assert.equal(syncedPlayIn.winsB, 1);
  assert.equal(syncedPlayIn.winnerId, '');
  assert.equal(syncedPlayIn.loserId, '');
  assert.equal(syncedPlayIn.status, 'active');
  assert.deepEqual(syncedPlayIn.gameResults.map((result) => result.dateKey), ['2026-06-02', '2026-06-03']);
  assert.equal(core.withInferredSeasonMatchupMetadata(state, state.currentSeason, plainMay), plainMay);
});

test('season sync caps best-of-3 results at the valid winner instead of creating 2-2 series', () => {
  const state = buildJuneSeason();
  const series = state.currentSeason.series.season_1_june_2026_play_in_1;
  const matchups = [
    resultFor(series, '2026-06-01', series.playerAId, { suffix: '1' }),
    resultFor(series, '2026-06-02', series.playerBId, { suffix: '2' }),
    resultFor(series, '2026-06-03', series.playerAId, { suffix: '3' }),
    resultFor(series, '2026-06-03', series.playerBId, { suffix: '4', id: 'late-extra' })
  ];
  const sync = core.syncCurrentSeasonSeriesFromRecordedResults({ ...state, matchups });
  const repaired = sync.updatedSeason.series[series.id];
  assert.equal(repaired.winsA, 2);
  assert.equal(repaired.winsB, 1);
  assert.equal(repaired.winnerId, series.playerAId);
  assert.equal(repaired.status, 'complete');
  assert.equal(repaired.gameResults.length, 3);
  assert.notDeepEqual([repaired.winsA, repaired.winsB], [2, 2]);
});

test('overdue active Play-In appears in June 5 slate and schedule validation rejects missing tournament matchups', () => {
  const state = buildJuneSeason();
  const playIn1 = { ...state.currentSeason.series.season_1_june_2026_play_in_1, winsA: 1, winsB: 1, status: 'active' };
  const playIn2 = { ...state.currentSeason.series.season_1_june_2026_play_in_2, winsA: 1, winsB: 1, status: 'active' };
  const currentSeason = {
    ...state.currentSeason,
    series: { ...state.currentSeason.series, [playIn1.id]: playIn1, [playIn2.id]: playIn2 },
    meta: { ...state.currentSeason.meta, seasonMatchupControlEnabled: true }
  };
  const slateState = { ...state, currentSeason, players: state.players.filter((player) => [playIn1.playerAId, playIn1.playerBId, playIn2.playerAId, playIn2.playerBId].includes(player.id)) };
  const activeIds = core.getActiveSeasonSeriesForDate(currentSeason, '2026-06-05').map((series) => series.id);
  assert.ok(activeIds.includes(playIn1.id));
  assert.ok(activeIds.includes(playIn2.id));
  const slate = core.buildSeasonDailySlate(slateState, '2026-06-05');
  assert.deepEqual(slate.tournamentMatchups.map((matchup) => matchup.seriesId).slice(0, 2), [playIn1.id, playIn2.id]);
  assert.equal(core.isValidSeasonControlledScheduleDay(slateState, '2026-06-05', {
    dateKey: '2026-06-05',
    seasonMatchupControl: true,
    seasonScheduleSignature: core.getSeasonScheduleSignature(slateState, '2026-06-05'),
    matchups: slate.tournamentMatchups.slice(0, 1)
  }), false);
});

test('valid explicit overdue tournament result counts for an active prior-round series', () => {
  const state = buildJuneSeason();
  const series = state.currentSeason.series.season_1_june_2026_play_in_1;
  const overdue = resultFor(series, '2026-06-05', series.playerAId, { suffix: 'overdue' });
  const sync = core.syncCurrentSeasonSeriesFromRecordedResults({ ...state, matchups: [overdue] });
  const repaired = sync.updatedSeason.series[series.id];
  assert.equal(repaired.winsA, 1);
  assert.equal(repaired.gameResults[0].dateKey, '2026-06-05');
});

test('status complete alone does not make a Season series complete', () => {
  assert.equal(core.isSeasonSeriesComplete({
    playerAId: 'a',
    playerBId: 'b',
    winsA: 1,
    winsB: 1,
    winsNeeded: 2,
    winnerId: '',
    status: 'complete'
  }), false);
  assert.equal(core.getSeasonSeriesWinner({
    playerAId: 'a',
    playerBId: 'b',
    winsA: 1,
    winsB: 0,
    winsNeeded: 2,
    winnerId: 'not-a-player',
    status: 'complete'
  }), null);
});

test('stored winnerId cannot prematurely clinch a best-of-5 series', () => {
  assert.equal(core.getSeasonSeriesWinner({
    playerAId: 'a',
    playerBId: 'b',
    winsA: 1,
    winsB: 1,
    bestOf: 5,
    winsNeeded: 3,
    winnerId: 'a',
    status: 'complete'
  }), null);

  assert.equal(core.getSeasonSeriesWinner({
    playerAId: 'a',
    playerBId: 'b',
    winsA: 2,
    winsB: 1,
    bestOf: 5,
    winsNeeded: 3,
    winnerId: 'a',
    status: 'complete'
  }), null);
});

test('championship repair clears a prematurely advanced next-round slot', () => {
  const state = core.normalizeState({
    currentSeason: {
      id: 'season_test_oct_2026',
      status: 'active',
      monthKey: '2026-10',
      series: {
        r32_1: {
          id: 'r32_1',
          roundId: 'round_of_32',
          roundIndex: 1,
          seriesIndex: 1,
          playerAId: 'a',
          playerAName: 'A',
          playerASeed: 2,
          playerBId: 'b',
          playerBName: 'B',
          playerBSeed: 31,
          bestOf: 5,
          winsNeeded: 3,
          winsA: 1,
          winsB: 1,
          winnerId: 'a',
          loserId: 'b',
          status: 'complete',
          nextSeriesId: 's16_1',
          nextSlot: 'A',
          gameResults: []
        },
        s16_1: {
          id: 's16_1',
          roundId: 'sweet_16',
          roundIndex: 2,
          seriesIndex: 1,
          playerAId: 'a',
          playerAName: 'A',
          playerASeed: 2,
          playerBId: 'c',
          playerBName: 'C',
          playerBSeed: 15,
          bestOf: 5,
          winsNeeded: 3,
          winsA: 0,
          winsB: 0,
          winnerId: '',
          loserId: '',
          status: 'pending',
          gameResults: []
        }
      }
    }
  });

  const repaired = core.repairSeasonChampionshipData(state, { nowISO: '2026-10-07T12:00:00.000Z' });
  assert.equal(repaired.state.currentSeason.series.r32_1.winnerId, '');
  assert.equal(repaired.state.currentSeason.series.r32_1.status, 'active');
  assert.equal(repaired.state.currentSeason.series.s16_1.playerAId, '');
  assert.equal(repaired.state.currentSeason.series.s16_1.status, 'pending');
});

test('completed Play-In and Round of 32 series advance valid winners during sync', () => {
  const state = buildJuneSeason();
  const pi1 = state.currentSeason.series.season_1_june_2026_play_in_1;
  const pi2 = state.currentSeason.series.season_1_june_2026_play_in_2;
  const r32 = state.currentSeason.series.season_1_june_2026_round_of_32_2;
  const matchups = [
    resultFor(pi1, '2026-06-01', pi1.playerAId, { suffix: 'pi1a' }),
    resultFor(pi1, '2026-06-02', pi1.playerAId, { suffix: 'pi1b' }),
    resultFor(pi2, '2026-06-01', pi2.playerBId, { suffix: 'pi2a' }),
    resultFor(pi2, '2026-06-02', pi2.playerBId, { suffix: 'pi2b' }),
    resultFor(r32, '2026-06-04', r32.playerAId, { suffix: 'r32a' }),
    resultFor(r32, '2026-06-05', r32.playerAId, { suffix: 'r32b' }),
    resultFor(r32, '2026-06-06', r32.playerAId, { suffix: 'r32c' })
  ];
  const sync = core.syncCurrentSeasonSeriesFromRecordedResults({ ...state, matchups });
  const seed1Protected = sync.updatedSeason.series.season_1_june_2026_round_of_32_1;
  const seed2Protected = sync.updatedSeason.series.season_1_june_2026_round_of_32_9;
  const sweet16 = sync.updatedSeason.series.season_1_june_2026_sweet_16_1;
  assert.equal(seed1Protected.playerBId, pi2.playerBId);
  assert.equal(seed2Protected.playerBId, pi1.playerAId);
  assert.equal(sweet16.playerBId, r32.playerAId);
});

test('TaskPoints storage parser accepts plain, packed, and compressed packed saves', () => {
  const state = {
    tasks: [{ id: 'task-1', title: 'Task One', points: 1 }],
    completions: Array.from({ length: 80 }, (_, index) => ({
      id: `completion-${index}`,
      taskId: 'task-1',
      title: 'Task One',
      points: 1,
      completedAtISO: `2026-01-${String((index % 28) + 1).padStart(2, '0')}T00:00:00.000Z`,
      dateKey: `2026-01-${String((index % 28) + 1).padStart(2, '0')}`
    })),
    matchups: [{ id: 'm1', playerAId: 'p1', playerBId: 'p2', scoreA: 11, scoreB: 8 }],
    gameHistory: [{ id: 'g1', playerId: 'p1', score: 11, dateKey: '2026-01-01' }],
    seasonHistory: [{ id: 's1', tournamentMatchupResults: [{ id: 'tm1', scoreA: 1, scoreB: 0 }] }]
  };

  const plainRaw = JSON.stringify(state);
  assert.equal(core.parseTaskPointsStorageJson(plainRaw).completions.length, 80);

  const packedRaw = JSON.stringify(core.packTaskPointsStorageState(state));
  const packedParsed = core.parseTaskPointsStorageJson(packedRaw);
  assert.equal(packedParsed.matchups[0].scoreA, 11);
  assert.ok(Array.isArray(packedParsed.gameHistory));

  const compressedRaw = JSON.stringify(core.makeCompressedStorageWrapper(packedRaw));
  const compressedParsed = core.parseTaskPointsStorageJson(compressedRaw);
  assert.equal(compressedParsed.completions.length, 80);
  assert.ok(Array.isArray(compressedParsed.matchups));
  assert.ok(Array.isArray(compressedParsed.gameHistory));
  assert.ok(Array.isArray(compressedParsed.seasonHistory));
});

test('central TaskPoints storage read/write helpers preserve histories from compressed storage', () => {
  storage.clear();
  const initial = core.normalizeState({
    tasks: [{ id: 'task-preserve', title: 'Preserve Task', points: 2 }],
    completions: [{ id: 'c-preserve', taskId: 'task-preserve', points: 2, completedAtISO: '2026-02-01T00:00:00.000Z', dateKey: '2026-02-01' }],
    matchups: [{ id: 'm-preserve', playerAId: 'p1', playerBId: 'p2', scoreA: 21, scoreB: 19 }],
    gameHistory: [{ id: 'g-preserve', playerId: 'p1', score: 21, dateKey: '2026-02-01' }],
    seasonHistory: [{ id: 'season-preserve', tournamentMatchupResults: [{ id: 'tm-preserve', scoreA: 21, scoreB: 19 }] }],
    notes: 'before'
  });
  const compressedRaw = JSON.stringify(core.makeCompressedStorageWrapper(JSON.stringify(core.packTaskPointsStorageState(initial))));
  global.localStorage.setItem(core.STORAGE_KEY, compressedRaw);

  const loaded = core.readTaskPointsStoredState(core.STORAGE_KEY, {});
  assert.equal(loaded.completions.length, 1);
  assert.equal(loaded.matchups.length, 1);
  assert.equal(loaded.gameHistory.length, 1);
  assert.equal(loaded.seasonHistory.length, 1);

  const raw = core.writeTaskPointsStoredState({ ...loaded, notes: 'after' }, { storageKey: core.STORAGE_KEY });
  assert.equal(typeof raw, 'string');
  assert.equal(global.localStorage.getItem(core.STORAGE_KEY), raw);
  const saved = core.parseTaskPointsStorageJson(raw, {});
  assert.equal(saved.notes, 'after');
  assert.equal(saved.completions.length, 1);
  assert.equal(saved.matchups.length, 1);
  assert.equal(saved.matchups[0].scoreA, 21);
  assert.equal(saved.gameHistory.length, 1);
  assert.equal(saved.seasonHistory.length, 1);
  for (const key of ['tasks', 'completions', 'matchups', 'gameHistory', 'seasonHistory']) {
    assert.deepEqual(saved[key], loaded[key], 'direct write must preserve every ' + key + ' record');
  }
});

test('direct storage write defaults and explicit options preserve protected Notes and histories', () => {
  storage.clear();
  const state = core.normalizeState({
    notes: 'initial notes',
    tasks: [{ id: 'task-write', title: 'Keep this task', points: 5 }],
    completions: [{ id: 'complete-write', taskId: 'task-write', points: 5, dateKey: '2026-02-01', completedAtISO: '2026-02-01T12:00:00.000Z' }],
    matchups: [{ id: 'match-write', playerAId: 'p1', playerBId: 'p2', scoreA: 15, scoreB: 12 }],
    gameHistory: [{ id: 'game-write', playerId: 'p1', score: 15, dateKey: '2026-02-01' }]
  });
  try {
    const raw = core.writeTaskPointsStoredState(state);
    assert.equal(typeof raw, 'string');
    const first = core.parseTaskPointsStorageJson(raw, {});
    assert.equal(first.notes, state.notes);
    global.localStorage.setItem('taskpoints_notes_v1', 'authoritative current notes');
    global.localStorage.setItem('taskpoints_notes_authoritative_v1', '1');
    const protectedRaw = core.writeTaskPointsStoredState({ ...first, notes: 'stale' }, { storageKey: core.STORAGE_KEY });
    const protectedState = core.parseTaskPointsStorageJson(protectedRaw, {});
    assert.equal(protectedState.notes, 'authoritative current notes');
    const replacedRaw = core.writeTaskPointsStoredState({ ...protectedState, notes: 'explicit restore' }, { storageKey: core.STORAGE_KEY, allowDestructiveOverwrite: true });
    const replaced = core.parseTaskPointsStorageJson(replacedRaw, {});
    assert.equal(replaced.notes, 'explicit restore');
    assert.equal(global.localStorage.getItem(core.STORAGE_KEY), replacedRaw);
    for (const key of ['tasks', 'completions', 'matchups', 'gameHistory']) {
      assert.deepEqual(first[key], state[key], key + ' must survive default serialization');
      assert.deepEqual(protectedState[key], first[key], key + ' must survive protected serialization');
      assert.deepEqual(replaced[key], first[key], key + ' must survive explicit restore serialization');
    }
  } finally {
    storage.clear();
  }
});

test('explicit Not tracked calorie completion earns zero and no logging bonus',()=>{
 const entry={id:'skipped-cal',source:'metric',title:'Calories (Not tracked)',
   calories:null,points:0,caloriesNotTracked:true,calLogBonusEnabled:false,
   completedAtISO:'2026-11-04T12:00:00.000Z'};
 const settings={scoringSettings:{calories:{target:2400,pointsPer100:1,minPoints:0,maxPoints:10,logBonus:2}}};
 assert.equal(core.deriveCompletionPoints(entry,settings).formula,'calories');
 assert.equal(core.pointsForCompletion(entry,settings),0);
 assert.equal(core.computeCalLogBonusPoints([entry],settings),0);
 assert.equal(core.aggregateCompletionsByDate([entry],settings).dailyTotals['2026-11-04'],0);
});
test('not tracked flag survives packed storage round trip',()=>{
 const entry={id:'skipped-cal',source:'metric',title:'Calories (Not tracked)',
   calories:null,points:0,caloriesNotTracked:true,calLogBonusEnabled:false,
   completedAtISO:'2026-11-03T12:00:00.000Z'};
 const normalized=core.normalizeState({completions:[entry],tasks:[],habits:[],players:[],matchups:[],gameHistory:[]});
 const packed=core.packTaskPointsStorageState(normalized);
 const unpacked=core.unpackTaskPointsStorageState(packed);
 const restored=unpacked.completions.find(c=>c.id==='skipped-cal');
 assert.equal(restored.caloriesNotTracked,true);
 assert.equal(core.pointsForCompletion(restored,unpacked),0);
});

test('Not tracked calories remains distinguishable in personal score history CSV',()=>{
 const entry={id:'explicit-no-calories',source:'metric',title:'Calories (Not tracked)',
  points:0,calories:null,caloriesNotTracked:true,calLogBonusEnabled:false,
  completedAtISO:'2026-11-04T12:00:00.000Z'};
 const rows=core.buildPersonalScoreHistoryRows({completions:[entry],tasks:[],players:[],habits:[],matchups:[],gameHistory:[]});
 const row=rows.find(r=>r.completion_id==='explicit-no-calories');
 assert.equal(row.type,'calories');
 assert.equal(row.raw_value,'Not tracked');
 assert.equal(row.points,0);
});
