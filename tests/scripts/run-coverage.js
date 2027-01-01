#!/usr/bin/env node
/**
 * Runs all tests, and writes a report of the code that they run to coverage/.
 * See tests/utils/coverage.js.
 */

const { spawnSync } = require('child_process');
const path = require('path');
const { UNIT_DIR, clearCoverage, writeCoverageReport } = require('../utils/coverage');

const ROOT = path.join(__dirname, '../..');

// Without a transform, the positions in the code are those in index.html. Some of the unit
// tests use a browser too.
function runTests(directory, env = {}) {
  const { status } = spawnSync('npx', ['jest', directory, '--runInBand', '--transform', '{}'],
    { stdio: 'inherit', cwd: ROOT, env: { ...process.env, COLLECT_COVERAGE: '1', ...env } });
  return status === 0;
}

async function main() {
  clearCoverage();
  const passed = [
    runTests('tests/unit', { NODE_V8_COVERAGE: UNIT_DIR }),
    runTests('tests/integration')
  ];
  await writeCoverageReport(path.join(ROOT, 'coverage'));
  if (passed.includes(false)) {
    console.error('Some tests failed, so the report may show too little');
    process.exit(1);
  }
}

main();
