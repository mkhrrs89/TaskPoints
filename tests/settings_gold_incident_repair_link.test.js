const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Settings links to the existing same-origin Gold repair preview below Gold Interest Rate', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'settings.html'), 'utf8');
  const section = html.match(/<details\b[^>]*id="goldIncidentRepairSettingsSection"[^>]*>[\s\S]*?<\/details>/);
  assert.ok(section);
  assert.match(section[0], /<summary\b[^>]*>[\s\S]*?Gold Incident Repair[\s\S]*?<\/summary>/);
  const shortcut = html.match(/<a\b[^>]*id="goldIncidentRepairShortcut"[^>]*href="gold_incident_repair_preview\.html"[^>]*>Gold Incident Repair Preview<\/a>/);
  assert.ok(shortcut);
  assert.ok(html.indexOf('Navigation Shortcuts') < shortcut.index && shortcut.index < html.indexOf('id="dataManagementSection"'));
  assert.doesNotMatch(shortcut[0], /\b(?:target|onclick)\s*=/);
  const interest = html.indexOf('id="goldInterestSettingsSection"');
  const season = html.indexOf('id="seasonChampionshipRepairSection"');
  assert.ok(interest >= 0 && interest < section.index && section.index < season);
  assert.match(section[0], /<a\b[^>]*href="gold_incident_repair_preview\.html"[^>]*>Open Repair Preview<\/a>/);
  assert.doesNotMatch(section[0], /\b(?:target|onclick)\s*=/);
  assert.ok(fs.existsSync(path.join(root, 'gold_incident_repair_preview.html')));
});
