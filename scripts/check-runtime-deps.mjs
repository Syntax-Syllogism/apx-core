#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';

const git = async (...args) => (await promisify(execFile)('git', args)).stdout.trim();
const decision = (message) => new Error(`${message} An explicit release-version decision is required.`);

const dependencyMajor = (name, range) => {
  const match = /^[~^]?(\d+)(?:\.(?:\d+|x|\*)){0,2}(?:-[\w.-]+)?(?:\+[\w.-]+)?$/i.exec(range);
  if (!match) throw decision(`Cannot determine a single major for ${name}@${range}.`);
  return Number(match[1]);
};

const latest = (await git('tag', '--list', 'v*', '--sort=-version:refname'))
  .split('\n')
  .find((tag) => /^v\d+\.\d+\.\d+$/.test(tag));

if (!latest) {
  console.log('No release tag found. Skipping runtime dependency major check.');
} else {
  const current = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const released = JSON.parse(await git('show', `${latest}:package.json`));
  const [major, minor] = current.version.split('.').map(Number);
  const [releasedMajor, releasedMinor] = released.version.split('.').map(Number);
  const breakingBump = major > releasedMajor || (major === 0 && releasedMajor === 0 && minor > releasedMinor);

  if (!breakingBump) {
    const changes = Object.entries(current.dependencies ?? {}).flatMap(([name, range]) => {
      const previous = released.dependencies?.[name];
      if (!previous || previous === range || dependencyMajor(name, previous) === dependencyMajor(name, range))
        return [];
      return [`${name} (${previous} → ${range})`];
    });
    if (changes.length) {
      throw decision(
        `Runtime dependency majors changed since ${latest} without a breaking version bump: ${changes.join(', ')}.`
      );
    }
  }
  console.log(`Runtime dependency majors checked against ${latest}.`);
}
