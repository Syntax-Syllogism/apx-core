#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const git = async (...args) => (await promisify(execFile)('git', args)).stdout.trim();
const decision = (message) => new Error(`${message} An explicit release-version decision is required.`);

const parseVersion = (version) => version.split('.').map(Number);

const compareVersionsDesc = (left, right) => {
  const [leftMajor, leftMinor, leftPatch] = parseVersion(left);
  const [rightMajor, rightMinor, rightPatch] = parseVersion(right);
  return rightMajor - leftMajor || rightMinor - leftMinor || rightPatch - leftPatch;
};

export const dependencyMajor = (name, range) => {
  const match = /^[~^]?(\d+)(?:\.(\d+|x|\*)(?:\.(?:\d+|x|\*))?)?(?:-[\w.-]+)?(?:\+[\w.-]+)?$/i.exec(range);
  if (!match) throw decision(`Cannot determine a single major for ${name}@${range}.`);
  const major = Number(match[1]);
  if (major !== 0) return major;
  if (!match[2] || !/^\d+$/.test(match[2])) {
    throw decision(`Cannot determine a single major for ${name}@${range}.`);
  }
  return `0.${Number(match[2])}`;
};

export const selectBaselineTag = (tags, currentVersion) => {
  const releaseTags = tags
    .map((tag) => tag.trim())
    .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag))
    .sort((left, right) => compareVersionsDesc(left.slice(1), right.slice(1)));
  const currentTag = `v${currentVersion}`;
  if (releaseTags.includes(currentTag)) return currentTag;
  return releaseTags.find((tag) => compareVersionsDesc(tag.slice(1), currentVersion) > 0) ?? null;
};

export const isCiEnv = (env = process.env) => Boolean(env.CI || env.GITHUB_ACTIONS);

export const compareRuntimeDeps = ({ current, released, baselineTag }) => {
  const changes = Object.entries(current.dependencies ?? {}).flatMap(([name, range]) => {
    const previous = released.dependencies?.[name];
    if (!previous || previous === range || dependencyMajor(name, previous) === dependencyMajor(name, range)) {
      return [];
    }
    return [`${name} (${previous} → ${range})`];
  });
  const [major, minor] = parseVersion(current.version);
  const [releasedMajor, releasedMinor] = parseVersion(released.version);
  const breakingBump = major > releasedMajor || (major === 0 && releasedMajor === 0 && minor > releasedMinor);
  if (changes.length && !breakingBump) {
    throw decision(
      `Runtime dependency majors changed since ${baselineTag} without a breaking version bump: ${changes.join(', ')}.`
    );
  }
  return { baselineTag, breakingBump, changes };
};

export const checkRuntimeDeps = async ({
  tags,
  current,
  loadReleasedPackage,
  env = process.env,
  log = console.log,
}) => {
  const baselineTag = selectBaselineTag(tags, current.version);
  if (!baselineTag) {
    if (isCiEnv(env)) {
      throw decision(`No previous release tag found to compare against version ${current.version}.`);
    }
    log('No previous release tag found. Skipping runtime dependency major check.');
    return { skipped: true, baselineTag: null };
  }
  const released = await loadReleasedPackage(baselineTag);
  const result = compareRuntimeDeps({ current, released, baselineTag });
  log(`Runtime dependency majors checked against ${baselineTag}.`);
  return { skipped: false, ...result };
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const tags = (await git('tag', '--list', 'v*', '--sort=-version:refname')).split('\n').filter(Boolean);
  const current = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  await checkRuntimeDeps({
    tags,
    current,
    loadReleasedPackage: async (tag) => JSON.parse(await git('show', `${tag}:package.json`)),
  });
}
