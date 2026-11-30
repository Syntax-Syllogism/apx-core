import { mkdtempSync, readFileSync } from 'node:fs';
import { access, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect } from 'chai';
import { isApxError } from '../../src/errors.js';
import { GenerationEngine } from '../../src/aep/engine/engine.js';
import { planGeneration, applyGeneration } from '../../src/useCases/generation.js';
import { buildServicePlan } from '../../src/aep/plan/planBuilders.js';
import { buildServiceNames } from '../../src/aep/naming/naming.js';
import { PathResolver } from '../../src/aep/paths/paths.js';
import type { GenerationPlan } from '../../src/aep/model/types.js';

const exists = async (pathValue: string): Promise<boolean> => {
  try {
    await access(pathValue);
    return true;
  } catch {
    return false;
  }
};

describe('aep generation engine', () => {
  const rejectsPath = async (operation: Promise<unknown>): Promise<void> => {
    try {
      await operation;
      expect.fail('Expected the output path to be rejected');
    } catch (error) {
      if (!isApxError(error)) throw error;
      expect(error.code).to.equal('path-outside-output');
    }
  };

  it('rejects traversal, absolute paths and an escaping layout in preview and apply', async () => {
    const root = mkdtempSync(join(tmpdir(), 'apx-engine-'));
    try {
      const baseDir = join(root, 'output');
      const layoutPlan = buildServicePlan({
        names: buildServiceNames({ basename: 'Billing' }),
        flavor: 'fflib',
        apiVersion: '62.0',
        paths: new PathResolver({ mainClasses: '../escape', mainSchema: 'schema', testClasses: 'test' }),
        includeBinding: false,
      });
      const plans = [
        { artifacts: [{ id: 'serviceInterface' as const, relativePath: '../x.cls', content: 'x' }] },
        { artifacts: [{ id: 'serviceInterface' as const, relativePath: join(root, 'absolute.cls'), content: 'x' }] },
        layoutPlan,
      ];
      await Promise.all(
        plans.map(async (plan) => {
          await rejectsPath(planGeneration(plan, baseDir, 'generateService'));
          await rejectsPath(
            applyGeneration({
              baseDir,
              commandId: 'generateService',
              files: plan.artifacts.map(({ id, relativePath, content }) => ({
                artifactId: id,
                relativePath,
                content,
                absolutePath: join(baseDir, 'ignored.cls'),
                status: 'new',
              })),
            })
          );
        })
      );
      expect(await exists(baseDir)).to.equal(false);
      expect(await exists(join(root, 'escape'))).to.equal(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a symlink introduced between preview and apply', async () => {
    const root = mkdtempSync(join(tmpdir(), 'apx-engine-'));
    try {
      const baseDir = join(root, 'output');
      const plan = { artifacts: [{ id: 'serviceInterface' as const, relativePath: 'link/A.cls', content: 'x' }] };
      const preview = await planGeneration(plan, baseDir, 'generateService');
      await mkdir(baseDir);
      await symlink(root, join(baseDir, 'link'), 'junction');
      await rejectsPath(applyGeneration(preview));
      await rejectsPath(planGeneration(plan, baseDir, 'generateService'));
      expect(await exists(join(root, 'A.cls'))).to.equal(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('allows a symbolic link whose target is inside the output folder', async () => {
    const baseDir = mkdtempSync(join(tmpdir(), 'apx-engine-'));
    try {
      const target = join(baseDir, 'real');
      const plan = { artifacts: [{ id: 'serviceInterface' as const, relativePath: 'link/A.cls', content: 'x' }] };
      await mkdir(target);
      await symlink(target, join(baseDir, 'link'), 'junction');
      const preview = await planGeneration(plan, baseDir, 'generateService');
      await applyGeneration(preview);
      expect(readFileSync(join(target, 'A.cls'), 'utf8')).to.equal('x');
    } finally {
      await rm(baseDir, { recursive: true, force: true });
    }
  });

  it('wraps filesystem failures with path and cause', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apx-engine-'));
    const blocker = join(dir, 'blocker');
    await writeFile(blocker, 'file');
    const absolutePath = join(blocker, 'A.cls');
    try {
      await GenerationEngine.execute(
        { artifacts: [{ id: 'serviceInterface', relativePath: 'blocker/A.cls', content: 'x' }] },
        { baseDir: dir }
      );
      expect.fail('Expected write failure');
    } catch (error) {
      expect(isApxError(error)).to.equal(true);
      if (!isApxError(error)) throw error;
      expect(error.code).to.equal('write-failed');
      const data = error.data as { absolutePath: string; cause: Error };
      expect(data.absolutePath).to.equal(absolutePath);
      expect(data.cause).to.be.instanceOf(Error);
      expect(error.message).to.equal(`Failed to write artifact "${absolutePath}": ${data.cause.message}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('writes files and returns manifest', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apx-engine-'));
    const plan: GenerationPlan = {
      artifacts: [
        {
          id: 'serviceInterface',
          relativePath: 'main/classes/services/IFooService.cls',
          content: 'public interface IFooService {}',
        },
      ],
    };

    const manifest = await GenerationEngine.execute(plan, { baseDir: dir, overwrite: 'overwrite' });
    expect(manifest.created).to.have.length(1);
    expect(readFileSync(join(dir, 'main/classes/services/IFooService.cls'), 'utf8')).to.include('IFooService');
    await rm(dir, { recursive: true, force: true });
  });

  it('supports dry-run without writing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apx-engine-'));
    const plan: GenerationPlan = {
      artifacts: [{ id: 'serviceInterface', relativePath: 'main/classes/services/IFooService.cls', content: 'x' }],
    };
    const manifest = await GenerationEngine.execute(plan, { baseDir: dir, dryRun: true });
    expect(manifest.wouldCreate).to.have.length(1);
    expect(await exists(join(dir, 'main/classes/services/IFooService.cls'))).to.equal(false);
    await rm(dir, { recursive: true, force: true });
  });

  it('detects duplicate relative paths before writes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apx-engine-'));
    const plan: GenerationPlan = {
      artifacts: [
        { id: 'serviceInterface', relativePath: 'dup.cls', content: 'a' },
        { id: 'serviceInterface', relativePath: 'dup.cls', content: 'b' },
      ],
    };
    try {
      await GenerationEngine.execute(plan, { baseDir: dir });
      expect.fail('Expected duplicate relativePath error');
    } catch (error) {
      expect(isApxError(error)).to.equal(true);
      if (!isApxError(error)) throw error;
      expect(error.code).to.equal('duplicate-path');
      expect(error.data).to.deep.equal({ relativePath: 'dup.cls' });
      expect(error.message).to.equal('Generation plan contains duplicate relativePath "dup.cls".');
    }
    expect(await exists(join(dir, 'dup.cls'))).to.equal(false);
    await rm(dir, { recursive: true, force: true });
  });

  it('supports overwrite=skip', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apx-engine-'));
    const target = join(dir, 'main/classes/services/IFooService.cls');
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, 'existing', 'utf8');
    const plan: GenerationPlan = {
      artifacts: [{ id: 'serviceInterface', relativePath: 'main/classes/services/IFooService.cls', content: 'new' }],
    };

    const manifest = await GenerationEngine.execute(plan, { baseDir: dir, overwrite: 'skip' });
    expect(manifest.created).to.have.length(0);
    expect(manifest.skipped).to.deep.equal([target]);
    expect(readFileSync(target, 'utf8')).to.equal('existing');
    await rm(dir, { recursive: true, force: true });
  });

  it('supports overwrite=error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apx-engine-'));
    const target = join(dir, 'main/classes/services/IFooService.cls');
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, 'existing', 'utf8');
    const plan: GenerationPlan = {
      artifacts: [{ id: 'serviceInterface', relativePath: 'main/classes/services/IFooService.cls', content: 'new' }],
    };

    try {
      await GenerationEngine.execute(plan, { baseDir: dir, overwrite: 'error' });
      expect.fail('Expected overwrite error');
    } catch (error) {
      expect(isApxError(error)).to.equal(true);
      if (!isApxError(error)) throw error;
      expect(error.code).to.equal('file-exists');
      expect(error.data).to.deep.equal({ absolutePath: target });
      expect(error.message).to.equal(`Refusing to overwrite existing file: ${target}`);
    }
    await rm(dir, { recursive: true, force: true });
  });
});
