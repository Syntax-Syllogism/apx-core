import { mkdtempSync, readFileSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect } from 'chai';
import { isApxError } from '../../src/errors.js';
import {
  renderManifest,
  writeDestructiveManifest,
  renderDestructiveChanges,
  renderEmptyPackage,
} from '../../src/dead/destructiveManifest.js';
import type { DeadClassFinding, DeadCodeResult, RemovalGroup } from '../../src/dead/types.js';

const group = (
  result: DeadCodeResult,
  subjects: string[],
  tests: string[] = [],
  requires: number[] = []
): RemovalGroup => {
  const all = [...result.dead, ...result.testOnly, ...result.testOfDead];
  const named = (name: string): DeadClassFinding => all.find((finding) => finding.name === name)!;
  return { subjects: subjects.map(named), tests: tests.map(named), requires };
};
const weatherGroup = (result: DeadCodeResult): RemovalGroup =>
  group(result, ['WeatherService'], ['WeatherServiceTest']);

const buckets = (): DeadCodeResult => ({
  scanned: 5,
  rounds: 1,
  dead: [{ id: '1', name: 'OldHelper', bucket: 'dead', round: 1, reason: 'no inbound references', referrers: [] }],
  testOnly: [
    {
      id: '2',
      name: 'WeatherService',
      bucket: 'test-only',
      round: 1,
      reason: 'only referenced by tests',
      referrers: [{ id: '3', name: 'WeatherServiceTest', type: 'ApexClass' }],
    },
  ],
  testOfDead: [
    {
      id: '3',
      name: 'WeatherServiceTest',
      bucket: 'test-of-dead',
      round: 1,
      reason: 'test for WeatherService',
      referrers: [],
      subject: { id: '2', name: 'WeatherService', type: 'ApexClass' },
    },
  ],
  retained: [{ id: '4', name: 'Retained', bucket: 'retained', round: 0, reason: 'retained', referrers: [] }],
  suppressed: [{ id: '5', name: 'LiveEntry', bucket: 'suppressed', round: 0, reason: '@AuraEnabled', referrers: [] }],
  removalGroups: [],
  bindingSources: [],
  withoutSymbolTable: 0,
});

const result = (): DeadCodeResult => {
  const findings = buckets();
  findings.removalGroups = [group(findings, ['OldHelper']), weatherGroup(findings)];
  return findings;
};

describe('writeDestructiveManifest', () => {
  it('renders XML as pure strings and escapes member names and versions', () => {
    expect(renderDestructiveChanges(['A&B<"\'>'], '60&0')).to.include('<members>A&amp;B&lt;&quot;&apos;&gt;</members>');
    expect(renderEmptyPackage('60&0')).to.include('<version>60&amp;0</version>');
  });
  it('wraps filesystem failures with the manifest path and cause', async () => {
    const root = mkdtempSync(join(tmpdir(), 'apxc-dead-write-'));
    const outputBase = join(root, 'blocker');
    await writeFile(outputBase, 'file');
    try {
      await writeDestructiveManifest(result(), { outputBase, apiVersion: '60.0', deadOnly: false, dryRun: false });
      expect.fail('Expected write failure');
    } catch (error) {
      if (!isApxError(error)) throw error;
      expect(error.code).to.equal('write-failed');
      const data = error.data as { absolutePath: string; cause: Error };
      expect(data.absolutePath).to.equal(join(outputBase, 'dead-code', 'destructiveChanges.xml'));
      expect(data.cause).to.be.instanceOf(Error);
      expect(error.message).to.equal(`Failed to write artifact "${data.absolutePath}": ${data.cause.message}`);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps a subject whose paired test is missing from the result', () => {
    const findings = result();
    findings.testOfDead = [];
    const manifest = renderManifest(findings, '62.0', false);
    expect(manifest.members).to.deep.equal(['OldHelper']);
    expect(manifest.excluded.map(({ name, reason }) => [name, reason])).to.deep.equal([['WeatherService', 'referrer']]);
  });

  it('keeps a paired test when its group is excluded, naming the subjects that hold it back', () => {
    const findings = result();
    const test = { id: '3', name: 'WeatherServiceTest', type: 'ApexClass' };
    const cycle = (id: string, name: string, other: { id: string; name: string }): DeadClassFinding => ({
      id,
      name,
      bucket: 'dead',
      round: 1,
      reason: 'orphaned dependency cycle',
      referrers: [test],
      inboundReferrers: [{ ...other, type: 'ApexClass' }, test],
    });
    findings.dead = [
      { ...cycle('20', 'A', { id: '21', name: 'B' }), risk: 'di' },
      cycle('21', 'B', { id: '20', name: 'A' }),
    ];
    findings.testOnly = [];
    findings.removalGroups = [group(findings, ['A', 'B'], ['WeatherServiceTest'])];
    const manifest = renderManifest(findings, '62.0', false);
    expect(manifest.members).to.deep.equal([]);
    expect(manifest.excluded).to.deep.equal([
      { name: 'A', reason: 'di-risk', blockedBy: [{ id: '21', name: 'B', type: 'ApexClass' }, test] },
      { name: 'B', reason: 'referrer', blockedBy: [{ id: '20', name: 'A', type: 'ApexClass' }, test] },
      {
        name: 'WeatherServiceTest',
        reason: 'referrer',
        blockedBy: [
          { id: '20', name: 'A', type: 'ApexClass' },
          { id: '21', name: 'B', type: 'ApexClass' },
        ],
      },
    ]);
    expect(renderManifest(findings, '62.0', false, true).members).to.deep.equal(['A', 'B', 'WeatherServiceTest']);
  });
  it('returns an empty result when there are no dead findings', async () => {
    const findings = result();
    findings.dead = [];
    expect(
      await writeDestructiveManifest(findings, {
        outputBase: '/unused',
        apiVersion: '60.0',
        deadOnly: true,
        dryRun: false,
      })
    ).to.deep.equal({});
  });

  it('writes sorted destructive and empty package manifests', async () => {
    const outputBase = mkdtempSync(join(tmpdir(), 'apx-dead-manifest-'));
    const written = await writeDestructiveManifest(result(), {
      outputBase,
      apiVersion: '60.0',
      deadOnly: false,
      dryRun: false,
    });

    expect(written.manifestFiles).to.have.length(2);
    expect(readFileSync(written.manifestFiles![0], 'utf8')).to.include(
      '<members>OldHelper</members>\n        <members>WeatherService</members>'
    );
    expect(readFileSync(written.manifestFiles![1], 'utf8')).to.not.include('<types>');
    await rm(outputBase, { recursive: true, force: true });
  });

  it('honors dead-only and dry-run without writing files', async () => {
    const outputBase = mkdtempSync(join(tmpdir(), 'apx-dead-dry-'));
    const manifest = await writeDestructiveManifest(result(), {
      outputBase,
      apiVersion: '60.0',
      deadOnly: true,
      dryRun: true,
    });

    expect(manifest.wouldWrite).to.have.length(2);
    expect(manifest.manifestFiles).to.equal(undefined);
    await rm(outputBase, { recursive: true, force: true });
  });

  it('records excluded dead-only members with their blocking referrers', () => {
    const findings = result();
    findings.dead = [
      {
        id: '10',
        name: 'BlockedDead',
        bucket: 'dead',
        round: 2,
        reason: 'no inbound references',
        referrers: [{ id: '2', name: 'WeatherService', type: 'ApexClass' }],
        inboundReferrers: [{ id: '2', name: 'WeatherService', type: 'ApexClass' }],
      },
      {
        id: '11',
        name: 'CascadedDead',
        bucket: 'dead',
        round: 3,
        reason: 'no inbound references',
        referrers: [{ id: '10', name: 'BlockedDead', type: 'ApexClass' }],
        inboundReferrers: [{ id: '10', name: 'BlockedDead', type: 'ApexClass' }],
      },
      { id: '1', name: 'OldHelper', bucket: 'dead', round: 1, reason: 'no inbound references', referrers: [] },
    ];
    findings.removalGroups = [
      group(findings, ['OldHelper']),
      weatherGroup(findings),
      group(findings, ['BlockedDead'], [], [1]),
      group(findings, ['CascadedDead'], [], [2]),
    ];
    const manifest = renderManifest(findings, '62.0', true);
    expect(manifest.members).to.deep.equal(['OldHelper']);
    expect(manifest.excluded).to.deep.equal([
      {
        name: 'BlockedDead',
        reason: 'referrer',
        blockedBy: [{ id: '2', name: 'WeatherService', type: 'ApexClass' }],
      },
      {
        name: 'CascadedDead',
        reason: 'referrer',
        blockedBy: [{ id: '10', name: 'BlockedDead', type: 'ApexClass' }],
      },
    ]);
  });

  it('computes blocked-by referrers from the final member set independent of input order', () => {
    const cyclic = (order: Array<'A' | 'B'>) => {
      const findings = result();
      const byName = new Map([
        [
          'A',
          {
            id: '20',
            name: 'A',
            bucket: 'dead' as const,
            round: 1,
            reason: 'no inbound references',
            referrers: [],
            inboundReferrers: [
              { id: '21', name: 'B', type: 'ApexClass' },
              { id: '40', name: 'Injected', type: 'ApexClass' },
            ],
          },
        ],
        [
          'B',
          {
            id: '21',
            name: 'B',
            bucket: 'dead' as const,
            round: 1,
            reason: 'no inbound references',
            referrers: [],
            inboundReferrers: [
              { id: '20', name: 'A', type: 'ApexClass' },
              { id: '40', name: 'Injected', type: 'ApexClass' },
            ],
          },
        ],
      ]);
      const injected = {
        id: '40',
        name: 'Injected',
        bucket: 'dead' as const,
        round: 1,
        reason: 'no inbound references',
        risk: 'di' as const,
        referrers: [],
      };
      findings.dead = [injected, ...order.map((name) => byName.get(name)!)];
      findings.removalGroups = [group(findings, ['Injected']), group(findings, [...order], [], [0])];
      return renderManifest(findings, '62.0', true);
    };
    const expected = [
      {
        name: 'A',
        reason: 'referrer',
        blockedBy: [
          { id: '21', name: 'B', type: 'ApexClass' },
          { id: '40', name: 'Injected', type: 'ApexClass' },
        ],
      },
      {
        name: 'B',
        reason: 'referrer',
        blockedBy: [
          { id: '20', name: 'A', type: 'ApexClass' },
          { id: '40', name: 'Injected', type: 'ApexClass' },
        ],
      },
      { name: 'Injected', reason: 'di-risk', blockedBy: [] },
    ];
    for (const order of [
      ['A', 'B'],
      ['B', 'A'],
    ] as const) {
      const manifest = cyclic([...order]);
      expect(manifest.members).to.deep.equal([]);
      expect(manifest.excluded).to.deep.equal(expected);
    }
  });

  it('never selects a finding that classification did not group', () => {
    const findings = result();
    findings.dead = [
      {
        id: '10',
        name: 'BlockedDead',
        bucket: 'dead',
        round: 2,
        reason: 'no inbound references',
        referrers: [{ id: '4', name: 'Retained', type: 'ApexClass' }],
        inboundReferrers: [{ id: '4', name: 'Retained', type: 'ApexClass' }],
      },
      { id: '1', name: 'OldHelper', bucket: 'dead', round: 1, reason: 'no inbound references', referrers: [] },
    ];
    findings.removalGroups = [group(findings, ['OldHelper']), weatherGroup(findings)];
    const manifest = renderManifest(findings, '62.0', false);
    expect(manifest.members).to.deep.equal(['OldHelper', 'WeatherService', 'WeatherServiceTest']);
    expect(manifest.excluded).to.deep.equal([
      {
        name: 'BlockedDead',
        reason: 'referrer',
        blockedBy: [{ id: '4', name: 'Retained', type: 'ApexClass' }],
      },
    ]);
  });

  it('excludes DI-risk findings by default, blocks downstream classes, and records the reason', () => {
    const findings = result();
    findings.dead = [
      {
        id: '30',
        name: 'InjectedImpl',
        bucket: 'dead',
        round: 1,
        reason: 'no inbound references',
        risk: 'di',
        riskDetail: 'implements IAccountService, no binding found',
        referrers: [],
      },
      {
        id: '31',
        name: 'Downstream',
        bucket: 'dead',
        round: 2,
        reason: 'no inbound references',
        referrers: [{ id: '30', name: 'InjectedImpl', type: 'ApexClass' }],
        inboundReferrers: [{ id: '30', name: 'InjectedImpl', type: 'ApexClass' }],
      },
      { id: '1', name: 'OldHelper', bucket: 'dead', round: 1, reason: 'no inbound references', referrers: [] },
    ];
    findings.removalGroups = [
      group(findings, ['OldHelper']),
      group(findings, ['InjectedImpl']),
      group(findings, ['Downstream'], [], [1]),
    ];
    const manifest = renderManifest(findings, '62.0', true);
    expect(manifest.members).to.deep.equal(['OldHelper']);
    expect(manifest.excluded).to.deep.equal([
      {
        name: 'Downstream',
        reason: 'referrer',
        blockedBy: [{ id: '30', name: 'InjectedImpl', type: 'ApexClass' }],
      },
      { name: 'InjectedImpl', reason: 'di-risk', blockedBy: [] },
    ]);

    const included = renderManifest(findings, '62.0', true, true);
    expect(included.members).to.deep.equal(['Downstream', 'InjectedImpl', 'OldHelper']);
    expect(included.excluded).to.deep.equal([]);
  });
});
