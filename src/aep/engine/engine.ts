/* eslint-disable no-await-in-loop -- Writes must finish in order for progress and partial cancellation. */
import { access, lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path';
import { ApxError } from '../../errors.js';
import type {
  EngineOptions,
  GenerationManifest,
  GenerationPlan,
  OverwritePolicy,
  PlannedArtifact,
} from '../model/types.js';

export const ensureNoPlanCollisions = (plan: GenerationPlan): void => {
  const seen = new Set<string>();
  for (const artifact of plan.artifacts) {
    if (seen.has(artifact.relativePath)) {
      throw new ApxError(
        'duplicate-path',
        `Generation plan contains duplicate relativePath "${artifact.relativePath}".`,
        { relativePath: artifact.relativePath }
      );
    }
    seen.add(artifact.relativePath);
  }
};

const fileExists = async (absolutePath: string): Promise<boolean> => {
  try {
    await access(absolutePath);
    return true;
  } catch {
    return false;
  }
};

const outsideOutput = (baseDir: string, relativePath: string): ApxError =>
  new ApxError('path-outside-output', `Artifact must be inside the output folder: "${relativePath}".`, {
    baseDir,
    relativePath,
  });

type ResolvedArtifact = PlannedArtifact & { absolutePath: string; fromBase: string };

const escapesBase = (fromBase: string): boolean =>
  fromBase === '..' || fromBase.startsWith(`..${sep}`) || isAbsolute(fromBase);

const checkSymbolicLinks = async (base: string, { fromBase, relativePath }: ResolvedArtifact): Promise<void> => {
  let current = base;
  for (const part of fromBase.split(sep)) {
    current = join(current, part);
    const entry = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined;
      throw error;
    });
    if (!entry) return;
    if (!entry.isSymbolicLink()) continue;
    const [canonicalBase, target] = await Promise.all([realpath(base), realpath(current)]).catch(() => {
      throw outsideOutput(base, relativePath);
    });
    if (escapesBase(relative(canonicalBase, target))) throw outsideOutput(base, relativePath);
  }
};

export const resolveArtifacts = async (plan: GenerationPlan, baseDir: string): Promise<ResolvedArtifact[]> => {
  const base = resolve(baseDir);
  const artifacts = plan.artifacts.map((artifact) => {
    const { relativePath } = artifact;
    const absolutePath = resolve(base, relativePath);
    const fromBase = relative(base, absolutePath);
    if (!fromBase || escapesBase(fromBase) || win32.isAbsolute(relativePath)) throw outsideOutput(base, relativePath);
    return { ...artifact, absolutePath, fromBase };
  });
  ensureNoPlanCollisions({
    artifacts: artifacts.map((artifact) => ({ ...artifact, relativePath: artifact.fromBase })),
  });
  await Promise.all(artifacts.map((artifact) => checkSymbolicLinks(base, artifact)));
  return artifacts;
};

export class GenerationEngine {
  public static async execute(plan: GenerationPlan, options: EngineOptions): Promise<GenerationManifest> {
    const overwritePolicy: OverwritePolicy = options.overwrite ?? 'overwrite';
    const baseDir = resolve(options.baseDir);
    const absoluteArtifacts = await resolveArtifacts(plan, baseDir);

    if (options.dryRun) return { created: [], skipped: [], wouldCreate: absoluteArtifacts.map((a) => a.absolutePath) };

    const existenceResults = await Promise.all(
      absoluteArtifacts.map(async (artifact) => ({
        artifact,
        exists: await fileExists(artifact.absolutePath),
      }))
    );
    if (overwritePolicy === 'error') {
      const existing = existenceResults.find((r) => r.exists);
      if (existing)
        throw new ApxError('file-exists', `Refusing to overwrite existing file: ${existing.artifact.absolutePath}`, {
          absolutePath: existing.artifact.absolutePath,
        });
    }

    const created: string[] = [];
    const skipped: string[] = [];
    const checkCancellation = (): void => {
      if (options.signal?.aborted) throw new ApxError('cancelled', 'Operation cancelled.', { created: [...created] });
    };
    for (const artifact of absoluteArtifacts) {
      checkCancellation();
      await checkSymbolicLinks(baseDir, artifact);
      let status: 'created' | 'skipped' = 'created';
      try {
        await mkdir(dirname(artifact.absolutePath), { recursive: true });
        // Exclusive creation enforces skip even if a file appears after planning or preflight.
        await writeFile(artifact.absolutePath, artifact.content, {
          encoding: 'utf8',
          flag: overwritePolicy === 'skip' ? 'wx' : 'w',
        });
        created.push(artifact.absolutePath);
      } catch (error) {
        if (overwritePolicy === 'skip' && (error as NodeJS.ErrnoException).code === 'EEXIST') {
          skipped.push(artifact.absolutePath);
          status = 'skipped';
        } else {
          const message = error instanceof Error ? error.message : String(error);
          throw new ApxError('write-failed', `Failed to write artifact "${artifact.absolutePath}": ${message}`, {
            absolutePath: artifact.absolutePath,
            cause: error,
          });
        }
      }
      options.onFile?.({
        absolutePath: artifact.absolutePath,
        status,
        done: created.length + skipped.length,
        total: absoluteArtifacts.length,
      });
    }
    checkCancellation();

    return { created, skipped };
  }
}
