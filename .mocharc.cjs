const { readQuarantine } = require('./scripts/quarantine.cjs');

// Skip tests that the nightly maintenance bots quarantined as flaky.
const QUARANTINE = '.ss-bot/quarantine.json';
const { names, count, grep } = readQuarantine(QUARANTINE, 'mocha');
if (count > 0) {
  console.warn(`Quarantined mocha tests skipped (${count}): ${names.join(', ')} (see ${QUARANTINE})`);
}

module.exports = {
  'watch-extensions': 'ts',
  recursive: true,
  reporter: 'spec',
  timeout: 600000,
  'node-option': ['import=tsx/esm'],
  ...(grep && { grep }),
};
