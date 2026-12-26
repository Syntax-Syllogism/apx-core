import { lstat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ApxError } from '../errors.js';
import { escapeXml } from '../xml.js';
import type { ComponentRef, DeadClassFinding, DeadCodeResult } from './types.js';

export type ManifestOptions = {
  outputBase: string;
  apiVersion: string;
  deadOnly: boolean;
  dryRun: boolean;
  includeRisky?: boolean;
};

export type ManifestResult = {
  manifestDir?: string;
  manifestFiles?: string[];
  wouldWrite?: string[];
  staleFiles?: string[];
};

export type ExcludedManifestMember = {
  name: string;
  reason: 'di-risk' | 'referrer';
  blockedBy: ComponentRef[];
};

const selectManifestMembers = (
  result: DeadCodeResult,
  deadOnly: boolean,
  includeRisky = false
): { members: DeadClassFinding[]; excluded: ExcludedManifestMember[] } => {
  const findings = deadOnly ? result.dead : [...result.dead, ...result.testOnly, ...result.testOfDead];
  const byId = new Map(findings.map((finding) => [finding.id, finding]));
  const diRiskIds = new Set<string>();
  if (!includeRisky) {
    for (const finding of findings) {
      if (finding.risk === 'di') {
        byId.delete(finding.id);
        diRiskIds.add(finding.id);
      }
    }
  }
  let changed: boolean;
  do {
    changed = false;
    for (const [id, finding] of byId) {
      const refs = finding.inboundReferrers ?? finding.referrers;
      if (refs.some((ref) => !byId.has(ref.id))) {
        byId.delete(id);
        changed = true;
      }
    }
  } while (changed);
  const excluded: ExcludedManifestMember[] = findings
    .filter((finding) => !byId.has(finding.id))
    .map(
      (finding): ExcludedManifestMember => ({
        name: finding.name,
        reason: diRiskIds.has(finding.id) ? 'di-risk' : 'referrer',
        blockedBy: (finding.inboundReferrers ?? finding.referrers).filter((ref) => !byId.has(ref.id)),
      })
    )
    .sort((left, right) => left.name.localeCompare(right.name));
  return {
    members: [...byId.values()].sort((left, right) => left.name.localeCompare(right.name)),
    excluded,
  };
};

export const membersFor = (result: DeadCodeResult, deadOnly: boolean, includeRisky = false): DeadClassFinding[] =>
  selectManifestMembers(result, deadOnly, includeRisky).members;

export const renderDestructiveChanges = (
  members: string[],
  apiVersion: string
): string => `<?xml version="1.0" encoding="UTF-8"?>
<Package xmlns="http://soap.sforce.com/2006/04/metadata">
    <types>
${members.map((member) => `        <members>${escapeXml(member)}</members>`).join('\n')}
        <name>ApexClass</name>
    </types>
    <version>${escapeXml(apiVersion)}</version>
</Package>
`;

export const renderEmptyPackage = (apiVersion: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<Package xmlns="http://soap.sforce.com/2006/04/metadata">
    <version>${escapeXml(apiVersion)}</version>
</Package>
`;

export const writeDestructiveManifest = async (
  result: DeadCodeResult,
  options: ManifestOptions
): Promise<ManifestResult> =>
  writeRenderedManifest(
    renderManifest(result, options.apiVersion, options.deadOnly, options.includeRisky ?? false),
    options.outputBase,
    options.dryRun
  );

export type RenderedDeadManifest = {
  destructiveChangesXml: string;
  packageXml: string;
  members: string[];
  excluded: ExcludedManifestMember[];
};

export const renderManifest = (
  result: DeadCodeResult,
  apiVersion: string,
  deadOnly: boolean,
  includeRisky = false
): RenderedDeadManifest => {
  if (!deadOnly) {
    const ids = new Set([...result.dead, ...result.testOnly, ...result.testOfDead].map(({ id }) => id));
    for (const finding of result.testOnly) {
      if (finding.referrers.some(({ id }) => !ids.has(id))) {
        throw new ApxError('test-pairing-invariant', `Test pairing invariant failed for ${finding.name}.`, {
          name: finding.name,
        });
      }
    }
  }
  const selection = selectManifestMembers(result, deadOnly, includeRisky);
  const members = selection.members.map(({ name }) => name);
  return {
    members,
    excluded: selection.excluded,
    destructiveChangesXml: renderDestructiveChanges(members, apiVersion),
    packageXml: renderEmptyPackage(apiVersion),
  };
};

export const writeRenderedManifest = async (
  manifest: RenderedDeadManifest | undefined,
  outputBase: string,
  dryRun: boolean
): Promise<ManifestResult> => {
  if (!manifest) return {};
  const dir = path.join(outputBase, 'dead-code');
  const files = [path.join(dir, 'destructiveChanges.xml'), path.join(dir, 'package.xml')];
  if (!manifest.members.length) {
    const existing = await Promise.all(
      files.map(async (file) => {
        try {
          await lstat(file);
          return [file];
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          return [];
        }
      })
    );
    const staleFiles = existing.flat();
    return staleFiles.length ? { staleFiles } : {};
  }
  if (dryRun) return { manifestDir: dir, wouldWrite: files };

  let absolutePath = files[0];
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(absolutePath, manifest.destructiveChangesXml, 'utf8');
    absolutePath = files[1];
    await writeFile(absolutePath, manifest.packageXml, 'utf8');
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new ApxError('write-failed', `Failed to write artifact "${absolutePath}": ${message}`, {
      absolutePath,
      cause,
    });
  }
  return { manifestDir: dir, manifestFiles: files };
};
