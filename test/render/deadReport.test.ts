import { readFile } from 'node:fs/promises';
import { expect } from 'chai';
import { MAX_ROUNDS } from '../../src/dead/classify.js';
import { renderDeadCodeReport } from '../../src/render/dead.js';
import { renderTable } from '../../src/render/table.js';
import type { ComponentRef, DeadClassFinding, DeadCodeResult } from '../../src/dead/types.js';

const ref = (name: string): ComponentRef => ({ id: name, name, type: 'ApexClass' });
const finding = (name: string, bucket: DeadClassFinding['bucket'], extra: Partial<DeadClassFinding> = {}) => ({
  id: name,
  name,
  bucket,
  round: 1,
  reason: 'no inbound references',
  referrers: [],
  ...extra,
});
const alsoCovers = [
  'wdn_AppFactory',
  'wdn_IDmlGateway',
  'wdn_IGroupMemberSelector',
  'wdn_IGroupSelector',
  'wdn_IPermissionSetAssignmentSelector',
  'wdn_IPermissionSetGroupSelector',
  'wdn_IPermissionSetSelector',
  'wdn_IPersonaAssignmentSelector',
  'wdn_IPersonaComponentSelector',
  'wdn_IProvisionedGrantSelector',
  'wdn_ReconcilerService',
  'wdn_ReconciliationException',
  'wdn_ReconciliationScope',
].map(ref);

/** Equivalent to the real-org result captured from the pre-extraction apx plugin. */
const result: DeadCodeResult = {
  scanned: 70,
  rounds: 1,
  withoutSymbolTable: 0,
  bindingSources: [
    'ApplicationFactory_ServiceBinding__mdt',
    'ApplicationFactory_SelectorBinding__mdt',
    'ApplicationFactory_DomainBinding__mdt',
    'DomainProcessBinding__mdt',
  ].map((object) => ({ object, available: false, recordCount: 0 })),
  dead: ['PluginSmokeReference', 'PluginSmokeUserSeed', 'PSM_Apx_DeadLeaf'].map((name) => finding(name, 'dead')),
  testOnly: [finding('PSM_Apx_TestOnlySubject', 'test-only', { referrers: [ref('PSM_Apx_TestOnlySubjectTest')] })],
  testOfDead: [finding('PSM_Apx_TestOnlySubjectTest', 'test-of-dead', { subject: ref('PSM_Apx_TestOnlySubject') })],
  retained: [
    finding('wdn_ConformanceFixtures', 'retained', {
      referrers: [ref('wdn_ConformanceFixturesTest'), ref('wdn_ReconcilerServiceTest')],
      blockedBy: alsoCovers,
    }),
  ],
  suppressed: Array.from({ length: 21 }, (_, index) => finding(`Suppressed${index}`, 'suppressed')),
  removalGroups: [],
};
result.removalGroups = [
  ...result.dead.map((subject) => ({ subjects: [subject], tests: [], requires: [] })),
  { subjects: result.testOnly, tests: result.testOfDead, requires: [] },
];

describe('dead report rendering', () => {
  it('reproduces the pre-extraction apx plugin output byte for byte', async () => {
    const golden = await readFile('test/fixtures/render/dead-golden.txt', 'utf8');
    expect(`${renderDeadCodeReport(result)}\n`).to.equal(golden);
  });

  it('renders the suppressed table in the oclif ux.table layout', () => {
    const report = renderDeadCodeReport(
      {
        ...result,
        dead: [],
        testOnly: [],
        testOfDead: [],
        retained: [],
        suppressed: [
          finding('Zeta', 'suppressed', { reason: '@IsTest', wouldBeDead: false }),
          finding('Beta', 'suppressed', { reason: 'ignored by pattern', wouldBeDead: false }),
          finding('Alpha', 'suppressed', { reason: '@InvocableMethod', wouldBeDead: true }),
        ],
      },
      { includeSuppressed: true }
    );
    expect(report).to.contain(
      [
        'before deleting.',
        'SUPPRESSED',
        '┌───────┬────────────────────┬───────────────┐',
        '│ Class │ Reason             │ Would Be Dead │',
        '├───────┼────────────────────┼───────────────┤',
        '│ Alpha │ @InvocableMethod   │ yes           │',
        '│ Beta  │ ignored by pattern │ no            │',
        '│ Zeta  │ @IsTest            │ no            │',
        '└───────┴────────────────────┴───────────────┘',
        '',
        'Scanned 70 classes over 1 round(s): 0 dead, 0 test-only, 0 retained, 3 suppressed.',
      ].join('\n')
    );
  });

  it('renders ANSI-free box tables with Title Case headers and empty cells', () => {
    const table = renderTable(['ROUND', 'TEST OF', 'WOULD_BE-DEAD'], [{ ROUND: 1 }]);
    expect(table).to.equal(
      [
        '┌───────┬─────────┬───────────────┐',
        '│ Round │ Test Of │ Would Be Dead │',
        '├───────┼─────────┼───────────────┤',
        '│ 1     │         │               │',
        '└───────┴─────────┴───────────────┘',
      ].join('\n')
    );
    expect(table).not.to.contain('\u001b');
  });

  it('uses manifest snapshot counts and renders excluded classes with blocking referrers', () => {
    const manifest = {
      members: ['OnlyIncluded'],
      excluded: [{ name: 'BlockedDead', reason: 'referrer' as const, blockedBy: [ref('WeatherService')] }],
      destructiveChangesXml: '<Package/>',
      packageXml: '<Package/>',
    };
    const report = renderDeadCodeReport(
      { ...result, manifest },
      { manifestDir: '/project/dead-code', dryRun: true, deadOnly: false }
    );
    expect(report).to.contain('Would write a destructive manifest for 1 classes to /project/dead-code');
    expect(report).to.contain('Warning: 1 class(es) were excluded from the destructive manifest');
    expect(report).to.contain('EXCLUDED FROM MANIFEST');
    expect(report).to.contain('Reason');
    expect(report).to.contain('referrer');
    expect(report).to.contain('BlockedDead');
    expect(report).to.contain('WeatherService');

    const emptyWritten = renderDeadCodeReport({
      ...result,
      dead: [finding('BlockedDead', 'dead', { referrers: [ref('WeatherService')] })],
      testOnly: [],
      testOfDead: [],
      retained: [],
      manifest: {
        members: [],
        excluded: [{ name: 'BlockedDead', reason: 'di-risk' as const, blockedBy: [] }],
        destructiveChangesXml: '<Package/>',
        packageXml: '<Package/>',
      },
    });
    expect(emptyWritten).to.contain('EXCLUDED FROM MANIFEST');
    expect(emptyWritten).to.contain('di-risk');
    expect(emptyWritten).not.to.contain('No dead classes found.');
  });

  it('renders a legacy manifest snapshot without excluded as having no exclusions', () => {
    const legacyManifest = {
      members: ['PluginSmokeReference'],
      destructiveChangesXml: '<Package/>',
      packageXml: '<Package/>',
    };
    const report = renderDeadCodeReport(
      { ...result, manifest: legacyManifest },
      { manifestDir: '/project/dead-code', dryRun: true }
    );
    expect(report).to.contain('Would write a destructive manifest for 1 classes to /project/dead-code');
    expect(report).not.to.contain('excluded from the destructive manifest');
    expect(report).not.to.contain('EXCLUDED FROM MANIFEST');
  });

  it('warns on max rounds only when the result is marked truncated', () => {
    const converged = renderDeadCodeReport({ ...result, rounds: MAX_ROUNDS });
    expect(converged).not.to.contain(`Cascade stopped at the ${MAX_ROUNDS}-round safety limit`);

    const truncated = renderDeadCodeReport({ ...result, rounds: MAX_ROUNDS, truncated: true });
    expect(truncated).to.contain(`Warning: Cascade stopped at the ${MAX_ROUNDS}-round safety limit`);
  });
});
