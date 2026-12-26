import { expect } from 'chai';
import {
  checkRuntimeDeps,
  compareRuntimeDeps,
  dependencyMajor,
  isCiEnv,
  selectBaselineTag,
} from '../scripts/check-runtime-deps.mjs';

describe('runtime dependency major guard', () => {
  it('selects the current version tag when present, otherwise the newest earlier tag', () => {
    expect(selectBaselineTag(['v0.3.3', 'v0.4.1', 'v0.4.0', 'notes-tag'], '0.4.1')).to.equal('v0.4.1');
    expect(selectBaselineTag(['v0.4.1'], '0.4.1')).to.equal('v0.4.1');
    expect(selectBaselineTag(['v0.6.0', 'v0.4.1', 'v0.4.0', 'notes-tag'], '0.5.0')).to.equal('v0.4.1');
    expect(selectBaselineTag(['v0.5.0'], '0.4.1')).to.equal(null);
    expect(selectBaselineTag([], '0.4.1')).to.equal(null);
  });

  it('passes when dependencies are unchanged or when the version bump is breaking', () => {
    const unchanged = compareRuntimeDeps({
      baselineTag: 'v0.4.0',
      current: { version: '0.4.1', dependencies: { zod: '^4' } },
      released: { version: '0.4.0', dependencies: { zod: '^4' } },
    });
    expect(unchanged).to.deep.equal({ baselineTag: 'v0.4.0', breakingBump: false, changes: [] });

    const breaking = compareRuntimeDeps({
      baselineTag: 'v0.4.0',
      current: { version: '0.5.0', dependencies: { '@salesforce/core': '^10' } },
      released: { version: '0.4.0', dependencies: { '@salesforce/core': '^9' } },
    });
    expect(breaking).to.deep.equal({
      baselineTag: 'v0.4.0',
      breakingBump: true,
      changes: ['@salesforce/core (^9 → ^10)'],
    });
  });

  it('fails in the post-release state when a runtime major changes without a version bump', async () => {
    const released = { version: '0.5.0', dependencies: { zod: '^4' } };
    const passed = await checkRuntimeDeps({
      tags: ['v0.5.0', 'v0.4.1', 'v0.4.0'],
      current: { version: '0.5.0', dependencies: { zod: '^4' } },
      loadReleasedPackage: async (tag: string) => {
        expect(tag).to.equal('v0.5.0');
        return released;
      },
      log: () => undefined,
    });
    expect(passed).to.deep.equal({ skipped: false, baselineTag: 'v0.5.0', breakingBump: false, changes: [] });

    try {
      await checkRuntimeDeps({
        tags: ['v0.5.0', 'v0.4.1', 'v0.4.0'],
        current: { version: '0.5.0', dependencies: { zod: '^5' } },
        loadReleasedPackage: async (tag: string) => {
          expect(tag).to.equal('v0.5.0');
          return released;
        },
        log: () => undefined,
      });
      expect.fail('Expected post-release major bump failure');
    } catch (error) {
      expect((error as Error).message).to.include('zod (^4 → ^5)');
    }
  });

  it('fails on a non-breaking runtime dependency major change with package versions', () => {
    expect(() =>
      compareRuntimeDeps({
        baselineTag: 'v0.4.0',
        current: { version: '0.4.1', dependencies: { '@salesforce/core': '^10' } },
        released: { version: '0.4.0', dependencies: { '@salesforce/core': '^9' } },
      })
    ).to.throw(/@salesforce\/core \(\^9 → \^10\)/);
  });

  it('treats 0.x dependency ranges as breaking on minor changes', () => {
    expect(dependencyMajor('zod', '^4')).to.equal(4);
    expect(dependencyMajor('unstable', '^0.5')).to.equal('0.5');
    expect(dependencyMajor('unstable', '^0.5.2')).to.equal('0.5');
    expect(dependencyMajor('unstable', '^0.6')).to.equal('0.6');
    expect(() => dependencyMajor('unstable', '^0.x')).to.throw(/Cannot determine a single major for unstable@\^0\.x/);
    expect(() => dependencyMajor('unstable', '^0')).to.throw(/Cannot determine a single major for unstable@\^0/);

    expect(
      compareRuntimeDeps({
        baselineTag: 'v0.5.0',
        current: { version: '0.5.1', dependencies: { unstable: '^0.5.3' } },
        released: { version: '0.5.0', dependencies: { unstable: '^0.5.0' } },
      })
    ).to.deep.equal({ baselineTag: 'v0.5.0', breakingBump: false, changes: [] });

    expect(() =>
      compareRuntimeDeps({
        baselineTag: 'v0.5.0',
        current: { version: '0.5.1', dependencies: { unstable: '^0.6.0' } },
        released: { version: '0.5.0', dependencies: { unstable: '^0.5.0' } },
      })
    ).to.throw(/unstable \(\^0\.5\.0 → \^0\.6\.0\)/);
  });

  it('fails on malformed dependency ranges even with a breaking version bump', () => {
    expect(() => dependencyMajor('example', '>=1 <3')).to.throw(/Cannot determine a single major for example@>=1 <3/);
    expect(() =>
      compareRuntimeDeps({
        baselineTag: 'v0.4.0',
        current: { version: '0.5.0', dependencies: { example: '>=1 <3' } },
        released: { version: '0.4.0', dependencies: { example: '^1' } },
      })
    ).to.throw(/Cannot determine a single major for example@>=1 <3/);
  });

  it('fails on missing baseline in CI and skips outside CI', async () => {
    expect(isCiEnv({})).to.equal(false);
    expect(isCiEnv({ CI: 'true' })).to.equal(true);
    expect(isCiEnv({ GITHUB_ACTIONS: 'true' })).to.equal(true);

    const logs: string[] = [];
    const localResult = await checkRuntimeDeps({
      tags: ['v0.5.0'],
      current: { version: '0.4.1', dependencies: {} },
      loadReleasedPackage: async () => ({ version: '0.4.0', dependencies: {} }),
      env: {},
      log: (message: string) => logs.push(message),
    });
    expect(localResult).to.deep.equal({ skipped: true, baselineTag: null });
    expect(logs[0]).to.include('Skipping');

    try {
      await checkRuntimeDeps({
        tags: [],
        current: { version: '0.4.1', dependencies: {} },
        loadReleasedPackage: async () => ({ version: '0.4.0', dependencies: {} }),
        env: { CI: 'true' },
      });
      expect.fail('Expected missing baseline error in CI');
    } catch (error) {
      expect((error as Error).message).to.include('No previous release tag found');
    }
  });
});
