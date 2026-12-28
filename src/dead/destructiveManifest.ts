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

/**
 * Take classification's removal groups whole. A group is selected when all of its
 * members are selectable and every group it requires was selected; `requires`
 * only points backwards, so one pass is enough.
 */
const selectManifestMembers = (
  result: DeadCodeResult,
  deadOnly: boolean,
  includeRisky = false
): { members: DeadClassFinding[]; excluded: ExcludedManifestMember[] } => {
  const findings = deadOnly ? result.dead : [...result.dead, ...result.testOnly, ...result.testOfDead];
  const byId = new Map(findings.map((finding) => [finding.id, finding]));
  const isDiRisk = (finding: DeadClassFinding): boolean => !includeRisky && finding.risk === 'di';
  const selectable = ({ id }: DeadClassFinding): boolean => {
    const finding = byId.get(id);
    return finding !== undefined && !isDiRisk(finding);
  };

  const selectedGroups = new Set<number>();
  const memberIds = new Set<string>();
  const subjectsById = new Map<string, DeadClassFinding[]>();
  result.removalGroups.forEach(({ subjects, tests, requires }, index) => {
    const group = [...subjects, ...tests];
    for (const { id } of group) subjectsById.set(id, subjects);
    if (!group.every(selectable) || !requires.every((required) => selectedGroups.has(required))) return;
    selectedGroups.add(index);
    for (const { id } of group) memberIds.add(id);
  });

  const blockers = (finding: DeadClassFinding): ComponentRef[] => {
    const outside = (finding.inboundReferrers ?? finding.referrers).filter((ref) => !memberIds.has(ref.id));
    if (outside.length || isDiRisk(finding)) return outside;
    // Nothing outside refers to it: it is held back by the subjects it can only be removed with.
    return (subjectsById.get(finding.id) ?? [])
      .filter(({ id }) => id !== finding.id)
      .map(({ id, name }) => ({ id, name, type: 'ApexClass' }));
  };
  const byName = (left: { name: string }, right: { name: string }): number => left.name.localeCompare(right.name);
  const all = [...byId.values()];
  return {
    members: all.filter(({ id }) => memberIds.has(id)).sort(byName),
    excluded: all
      .filter(({ id }) => !memberIds.has(id))
      .map(
        (finding): ExcludedManifestMember => ({
          name: finding.name,
          reason: isDiRisk(finding) ? 'di-risk' : 'referrer',
          blockedBy: blockers(finding),
        })
      )
      .sort(byName),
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
