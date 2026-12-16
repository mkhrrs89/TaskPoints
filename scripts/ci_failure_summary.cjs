'use strict';

// Node's test-runner reporter: retain compact failure identities without
// retrieving or distributing raw CI logs. The runner still owns exit status.
const path = require('node:path');
const MAX_FAILURES = 150;
const MAX_MESSAGE = 500;
const MAX_NAME = 250;
const MAX_FILE = 240;
const clip = (value, max) => String(value ?? '').replace(/[\r\n\t]+/g, ' ').slice(0,max);
const relativeFile = file => {
  if (!file) return '';
  return clip(path.relative(process.cwd(), file), MAX_FILE);
};

module.exports = async function* compactFailureSummary(source) {
  const failures = [];
  const diagnostics = {};
  let passed = 0, failed = 0, skipped = 0, todo = 0;
  for await (const event of source) {
    const data = event.data || {};
    if (event.type === 'test:diagnostic') {
      const match = String(data.message || '').match(/^(tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\s+([\d.]+)$/);
      if (match) diagnostics[match[1]] = Number(match[2]);
      continue;
    }
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const error = data.details?.error;
    // Parent suites can fail merely because a child failed. Keep the actual
    // child failure and file-level setup failures, not duplicate containers.
    if (error?.failureType === 'subtestsFailed' || data.details?.type === 'suite') continue;
    if (data.skip) { skipped++; continue; }
    if (data.todo) { todo++; continue; }
    if (event.type === 'test:pass') { passed++; continue; }
    failed++;
    if (failures.length >= MAX_FAILURES) continue;
    const cause = error?.cause || error;
    failures.push({
      file: relativeFile(data.file),
      line: data.line || null,
      name: clip(data.name, MAX_NAME),
      code: clip(cause?.code || error?.code, 80),
      failureType: clip(error?.failureType, 80),
      message: clip(cause?.message || error?.message || 'Test failed', MAX_MESSAGE)
    });
  }
  yield JSON.stringify({
    schemaVersion: 1,
    commit: process.env.GITHUB_SHA || null,
    counts: { passed, failed, skipped, todo, ...diagnostics },
    omittedFailures: Math.max(0, failed - failures.length),
    failures
  }, null, 2) + '\n';
};
