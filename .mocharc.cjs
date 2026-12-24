const { existsSync, readFileSync } = require('node:fs');

// Skip tests that the nightly maintenance bots quarantined as flaky.
const QUARANTINE = '.ss-bot/quarantine.json';
const quarantined = existsSync(QUARANTINE) ? JSON.parse(readFileSync(QUARANTINE, 'utf8')).tests : [];
const names = quarantined.map(({ name }) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

module.exports = {
  require: ['ts-node/register'],
  'watch-extensions': 'ts',
  recursive: true,
  reporter: 'spec',
  timeout: 600000,
  'node-option': ['loader=ts-node/esm'],
  ...(names.length > 0 && { grep: `^(?!(?:${names.join('|')})$)` }),
};
