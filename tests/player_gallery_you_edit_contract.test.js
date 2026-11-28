const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'game.html'), 'utf8');

test('gallery avatar opens the profile and its advanced action retains both existing editors', () => {
  const galleryStart = source.indexOf('// ----- GALLERY VIEW (image + name only) -----');
  const galleryEnd = source.indexOf('// ----- CARD VIEW', galleryStart);
  assert.ok(galleryStart >= 0 && galleryEnd > galleryStart);

  const gallery = source.slice(galleryStart, galleryEnd);
  assert.match(gallery, /imgArea\.addEventListener\("click", \(\) => playerProfiles\?\.open\(p\.id\)\);/);
  assert.match(gallery, /imgArea\.addEventListener\("keydown", \(event\) => \{[\s\S]*?event\.preventDefault\(\);\s*playerProfiles\?\.open\(p\.id\);/);
  const profiles = fs.readFileSync(path.join(__dirname, '..', 'player_profile.js'), 'utf8');
  assert.match(profiles, /if \(action === 'advanced'\) \{\s*var id = activeId;\s*if \(id === 'YOU'\) \{ close\(\{ immediate: true \}\); deps\.editSelf\(\); \}\s*else deps\.editNpc\(id\);/);
  const self = source.match(/editSelf: \(\) => \{[\s\S]*?\n\s*\}\s*\n\s*\}\);/)?.[0] || '';
  assert.match(self, /editingPlayerId = "YOU";/);
  assert.match(self, /viewMode = "card";/);
  assert.match(self, /renderPlayers\(\);/);
  assert.match(self, /updateViewToggleUI\(\);/);
  assert.match(source, /editNpc: \(id\) => openPlayerEditor\(id\)/);
});

test('NPC modal editor still resolves normal players from state.players', () => {
  assert.match(source, /function openPlayerEditor\(playerId\) \{\s*const player = state\.players\.find\(\(p\) => p\.id === playerId\);/);
});
