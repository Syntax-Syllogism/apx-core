import { expect } from 'chai';
import { renderManifest } from '../../src/dead/destructiveManifest.js';
import { classifyClasses, MAX_ROUNDS } from '../../src/dead/classify.js';
import type { CandidateClass, ComponentRef, SymbolTable } from '../../src/dead/types.js';

const plainSymbol = (overrides: Partial<SymbolTable> = {}): SymbolTable => ({
  tableDeclaration: { annotations: [], modifiers: [] },
  methods: [],
  interfaces: [],
  parentClass: '',
  innerClasses: [],
  ...overrides,
});

const candidate = (id: string, name = id, symbolTable: SymbolTable | null = plainSymbol()): CandidateClass => ({
  id,
  name,
  symbolTable,
});

const ref = (id: string, name = id, type = 'ApexClass'): ComponentRef => ({ id, name, type });

const classify = (args: {
  candidates: CandidateClass[];
  inbound?: Array<[string, ComponentRef[]]>;
  outbound?: Array<[string, ComponentRef[]]>;
  boundClasses?: Array<[string, string]>;
  ignorePatterns?: string[];
  incompleteDependencyTargets?: string[];
  entryInterfaces?: { include?: string[]; exclude?: string[] };
}) =>
  classifyClasses({
    candidates: args.candidates,
    inbound: new Map(args.inbound),
    outbound: new Map(args.outbound),
    boundClasses: new Map(args.boundClasses),
    ignorePatterns: args.ignorePatterns ?? [],
    incompleteDependencyTargets: args.incompleteDependencyTargets,
    entryInterfaces: args.entryInterfaces,
  });

/** mulberry32: a tiny seeded generator, so a failing graph can be replayed from its seed. */
const seeded = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

const randomGraph = (seed: number) => {
  const random = seeded(seed);
  const chance = (probability: number): boolean => random() < probability;
  const testTable = plainSymbol({ tableDeclaration: { annotations: [{ name: 'IsTest' }], modifiers: [] } });
  const classes = Array.from({ length: 2 + Math.floor(random() * 6) }, (_, index) =>
    candidate(`c${index}`, `c${index}`, plainSymbol({ interfaces: chance(0.2) ? ['IThing'] : [] }))
  );
  const tests = Array.from({ length: Math.floor(random() * 4) }, (_, index) =>
    candidate(`t${index}`, `t${index}`, testTable)
  );
  const candidates = [...classes, ...tests];
  const edges: Array<[string, string]> = [];
  for (const source of classes) {
    for (const target of classes) if (source !== target && chance(0.2)) edges.push([source.id, target.id]);
    if (chance(0.05)) edges.push(['lwc', source.id]);
  }
  for (const source of tests) {
    for (const target of classes) if (chance(0.2)) edges.push([source.id, target.id]);
    for (const target of tests) if (source !== target && chance(0.1)) edges.push([source.id, target.id]);
  }
  const inbound = new Map(
    candidates.map(({ id }) => [id, edges.filter(([, target]) => target === id).map(([source]) => ref(source))])
  );
  const outbound = candidates.map(({ id }): [string, ComponentRef[]] => [
    id,
    edges.filter(([source]) => source === id).map(([, target]) => ref(target)),
  ]);
  return { inbound, result: classify({ candidates, inbound: [...inbound], outbound }) };
};

describe('classifyClasses', () => {
  const testSymbol = plainSymbol({ tableDeclaration: { annotations: [{ name: 'IsTest' }], modifiers: [] } });

  for (const cycle of [false, true]) {
    for (const blocker of ['live test', 'ignored class']) {
      it(`keeps a ${cycle ? 'cycle' : 'test-only subject'} when its test is blocked by a ${blocker}`, () => {
        const candidates = [
          candidate('a'),
          candidate('helper', 'TestDataFactory', testSymbol),
          candidate('live', 'LiveTest', testSymbol),
          candidate('ignored', 'Ignored'),
          ...(cycle ? [candidate('b')] : []),
        ];
        const edges = [
          ['helper', 'a'],
          ...(cycle
            ? [
                ['a', 'b'],
                ['b', 'a'],
              ]
            : []),
          blocker === 'live test' ? ['live', 'helper'] : ['helper', 'ignored'],
        ];
        const result = classify({
          candidates,
          inbound: candidates.map(({ id }) => [
            id,
            edges.filter((edge) => edge[1] === id).map(([source]) => ref(source)),
          ]),
          outbound: candidates.map(({ id }) => [
            id,
            edges.filter((edge) => edge[0] === id).map(([, target]) => ref(target)),
          ]),
          ignorePatterns: ['Ignored'],
        });
        expect(result.testOfDead).to.deep.equal([]);
        expect(renderManifest(result, '62.0', false).members).to.deep.equal([]);
      });
    }
  }

  it('emits closed removal groups that the manifest takes whole, over generated graphs', () => {
    const covered = { paired: 0, multiSubject: 0, dependent: 0, partial: 0, deadOnlyMembers: 0 };
    for (let seed = 1; seed <= 2000; seed += 1) {
      const { inbound, result } = randomGraph(seed);
      const context = `seed ${seed}`;
      const groups = result.removalGroups;
      const idsOf = (index: number): string[] =>
        [...groups[index].subjects, ...groups[index].tests].map(({ id }) => id);
      const findingIds = [...result.dead, ...result.testOnly, ...result.testOfDead].map(({ id }) => id);
      expect(groups.flatMap((_, index) => idsOf(index)).sort(), context).to.deep.equal(findingIds.sort());

      groups.forEach(({ subjects, tests, requires }, index) => {
        expect(subjects, context).not.to.be.empty;
        expect(
          requires.every((required) => required < index),
          context
        ).to.equal(true);
        const available = new Set([index, ...requires].flatMap(idsOf));
        for (const id of idsOf(index)) {
          for (const referrer of inbound.get(id) ?? []) expect(available, context).to.include(referrer.id);
        }
        for (const test of tests) {
          expect(
            subjects.map(({ id }) => id),
            context
          ).to.include(test.subject?.id);
        }
        if (tests.length) covered.paired += 1;
        if (tests.length && subjects.length > 1) covered.multiSubject += 1;
        if (requires.length) covered.dependent += 1;
      });

      for (const deadOnly of [false, true]) {
        for (const includeRisky of [false, true]) {
          const manifest = renderManifest(result, '62.0', deadOnly, includeRisky);
          const members = new Set(manifest.members);
          // With nothing restricted every group is eligible, so none may be left out.
          if (!deadOnly && includeRisky) {
            expect([...manifest.members].sort(), context).to.deep.equal(
              groups.flatMap((_, index) => idsOf(index)).sort()
            );
          }
          for (const id of members) {
            for (const referrer of inbound.get(id) ?? []) expect(members, context).to.include(referrer.id);
          }
          groups.forEach((_, index) => {
            const taken = idsOf(index).filter((id) => members.has(id)).length;
            expect(taken === 0 || taken === idsOf(index).length, `${context}: split group ${index}`).to.equal(true);
          });
          if (deadOnly) {
            expect(
              result.testOfDead.filter(({ name }) => members.has(name)),
              context
            ).to.deep.equal([]);
            covered.deadOnlyMembers += members.size;
          }
          if (!includeRisky) {
            expect(
              result.dead.filter(({ name, risk }) => risk === 'di' && members.has(name)),
              context
            ).to.deep.equal([]);
            if (members.size && manifest.excluded.length) covered.partial += 1;
          }
        }
      }
    }
    for (const [shape, count] of Object.entries(covered)) expect(count, shape).to.be.greaterThan(0);
  });

  it('keeps dead-only manifests closed through multiple cascade rounds', () => {
    const result = classify({
      candidates: [
        candidate('a'),
        candidate('b'),
        candidate('c'),
        candidate('test', 'ATest', testSymbol),
        candidate('unrelated'),
      ],
      inbound: [
        ['a', [ref('test')]],
        ['b', [ref('a')]],
        ['c', [ref('b')]],
      ],
      outbound: [
        ['test', [ref('a')]],
        ['a', [ref('b')]],
        ['b', [ref('c')]],
      ],
    });
    expect(result.dead.map(({ id }) => id)).to.deep.equal(['b', 'c', 'unrelated']);
    expect(renderManifest(result, '62.0', true).members).to.deep.equal(['unrelated']);
    expect(renderManifest(result, '62.0', false).members).to.deep.equal(['a', 'ATest', 'b', 'c', 'unrelated']);
  });

  it('finds an unreferenced class and keeps Apex and non-Apex references alive', () => {
    const result = classify({
      candidates: [candidate('dead'), candidate('apexLive'), candidate('lwcLive')],
      inbound: [
        ['apexLive', [ref('caller')]],
        ['lwcLive', [ref('bundle', 'GuestExperience', 'LightningComponentBundle')]],
      ],
    });

    expect(result.dead.map(({ name }) => name)).to.deep.equal(['dead']);
  });

  it('ignores self references and suppresses test classes by default', () => {
    const result = classify({
      candidates: [
        candidate('dead', 'DeadClass'),
        candidate(
          'test',
          'DeadClassTest',
          plainSymbol({ tableDeclaration: { annotations: [{ name: 'IsTest' }], modifiers: [] } })
        ),
      ],
      inbound: [['dead', [ref('dead')]]],
    });

    expect(result.dead.map(({ name }) => name)).to.deep.equal(['DeadClass']);
    expect(result.suppressed[0]).to.include({ name: 'DeadClassTest', reason: 'test class' });
  });

  it('keeps suppressed classes out of classification regardless of presentation flags', () => {
    const result = classify({
      candidates: [
        candidate(
          'entry',
          'LiveEntry',
          plainSymbol({
            methods: [{ name: 'invoke', annotations: [{ name: 'AuraEnabled' }], modifiers: [] }],
          })
        ),
        candidate(
          'test',
          'LiveEntryTest',
          plainSymbol({
            tableDeclaration: { annotations: [{ name: 'IsTest' }], modifiers: [] },
          })
        ),
      ],
    });

    expect(result.dead).to.deep.equal([]);
    expect(result.testOnly).to.deep.equal([]);
    expect(result.testOfDead).to.deep.equal([]);
    expect(result.suppressed.map(({ name, wouldBeDead }) => ({ name, wouldBeDead }))).to.deep.equal([
      { name: 'LiveEntry', wouldBeDead: true },
      { name: 'LiveEntryTest', wouldBeDead: true },
    ]);
  });

  it('pairs a test-only subject with its test', () => {
    const result = classify({
      candidates: [
        candidate('subject', 'WeatherService'),
        candidate(
          'test',
          'WeatherServiceTest',
          plainSymbol({
            tableDeclaration: { annotations: [{ name: 'IsTest' }], modifiers: [] },
          })
        ),
      ],
      inbound: [['subject', [ref('test', 'WeatherServiceTest')]]],
      outbound: [['test', [ref('subject', 'WeatherService')]]],
    });

    expect(result.testOnly.map(({ name }) => name)).to.deep.equal(['WeatherService']);
    expect(result.testOfDead[0]).to.include({ name: 'WeatherServiceTest' });
    expect(result.testOfDead[0].subject?.name).to.equal('WeatherService');
  });

  it('retains a test-only subject when the test covers surviving code', () => {
    const result = classify({
      candidates: [
        candidate('subject', 'WeatherService'),
        candidate('live', 'PricingEngine'),
        candidate(
          'test',
          'WeatherServiceTest',
          plainSymbol({
            tableDeclaration: { annotations: [{ name: 'IsTest' }], modifiers: [] },
          })
        ),
      ],
      inbound: [
        ['subject', [ref('test', 'WeatherServiceTest')]],
        ['live', [ref('controller', 'PricingController')]],
      ],
      outbound: [['test', [ref('subject', 'WeatherService'), ref('live', 'PricingEngine')]]],
    });

    expect(result.testOnly).to.have.length(0);
    expect(result.retained[0].blockedBy?.map(({ name }) => name)).to.deep.equal(['PricingEngine']);
  });

  it('cascades removals to a fixpoint and reports rounds', () => {
    const result = classify({
      candidates: [candidate('a'), candidate('b'), candidate('c')],
      inbound: [
        ['b', [ref('a')]],
        ['c', [ref('b')]],
      ],
      outbound: [
        ['a', [ref('b')]],
        ['b', [ref('c')]],
      ],
    });

    expect(result.rounds).to.equal(3);
    expect(result.dead.map(({ name, round }) => [name, round])).to.deep.equal([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
  });

  it('resolves DI bindings without suppressing an unbound implementation', () => {
    const implementation = plainSymbol({ interfaces: ['IAccountService'] });
    const result = classify({
      candidates: [
        candidate('bound', 'AccountServiceImpl', implementation),
        candidate('orphan', 'AccountServiceImplV2', implementation),
      ],
      boundClasses: [['accountserviceimpl', 'ApplicationFactory_ServiceBinding.IAccountService']],
    });

    expect(result.suppressed[0]).to.include({
      name: 'AccountServiceImpl',
      reason: 'bound: ApplicationFactory_ServiceBinding.IAccountService',
    });
    expect(result.dead[0]).to.include({ name: 'AccountServiceImplV2', risk: 'di' });
    expect(result.dead[0].riskDetail).to.include('IAccountService');
  });

  it('matches ignored names literally and supports wildcard patterns', () => {
    const result = classify({
      candidates: [candidate('one', 'Foo.Bar'), candidate('two', 'LegacyTwo'), candidate('three', 'Keep')],
      ignorePatterns: ['Foo.Bar', 'Legacy*'],
    });

    expect(result.scanned).to.equal(1);
    expect(result.dead.map(({ name }) => name)).to.deep.equal(['Keep']);
  });

  it('removes an otherwise orphaned dependency cycle', () => {
    const result = classify({
      candidates: [candidate('a'), candidate('b')],
      inbound: [
        ['a', [ref('b')]],
        ['b', [ref('a')]],
      ],
      outbound: [
        ['a', [ref('b')]],
        ['b', [ref('a')]],
      ],
    });

    expect(result.dead.map(({ name }) => name)).to.deep.equal(['a', 'b']);
  });

  it('disables test pairing while dependency data is incomplete', () => {
    const base: Parameters<typeof classify>[0] = {
      candidates: [
        candidate('dead', 'DeadHelper'),
        candidate('capped', 'BigUtility'),
        candidate('test', 'SharedTest', testSymbol),
      ],
      inbound: [['dead', [ref('test', 'SharedTest')]]],
      // Outbound omits the edge from SharedTest to the capped live class BigUtility.
      outbound: [['test', [ref('dead', 'DeadHelper')]]],
    };

    const incomplete = classify({ ...base, incompleteDependencyTargets: ['capped'] });
    expect(incomplete.dead).to.deep.equal([]);
    expect(incomplete.testOnly).to.deep.equal([]);
    expect(incomplete.testOfDead).to.deep.equal([]);
    expect(incomplete.retained.map(({ id, reason }) => [id, reason])).to.deep.equal([
      ['capped', 'incomplete dependency query'],
      ['dead', 'a referring test must remain'],
    ]);
    expect(renderManifest(incomplete, '62.0', false).members).to.deep.equal([]);

    const complete = classify(base);
    expect(complete.testOnly.map(({ name }) => name)).to.deep.equal(['DeadHelper']);
    expect(complete.testOfDead.map(({ name }) => name)).to.deep.equal(['SharedTest']);
  });

  it('suppresses classes inheriting entry points from ignored parent classes', () => {
    const result = classify({
      candidates: [
        candidate('base', 'AbstractJob', plainSymbol({ interfaces: ['Database.Batchable'] })),
        candidate('child', 'ConcreteJob', plainSymbol({ parentClass: 'AbstractJob' })),
      ],
      ignorePatterns: ['AbstractJob'],
    });
    expect(result.dead).to.deep.equal([]);
    expect(result.suppressed).to.have.length(1);
    expect(result.suppressed[0]).to.include({
      name: 'ConcreteJob',
      reason: 'extends AbstractJob: implements Database.Batchable',
    });
  });

  it('applies configured entry-interface includes and excludes during classification', () => {
    const result = classify({
      candidates: [
        candidate('saml', 'SamlHandler', plainSymbol({ interfaces: ['Auth.SamlJitHandler'] })),
        candidate('custom', 'CustomHandler', plainSymbol({ interfaces: ['Custom.PluginHandler'] })),
      ],
      entryInterfaces: {
        include: [' custom.pluginhandler<Account> '],
        exclude: ['AUTH.SAMLJITHANDLER'],
      },
    });
    expect(result.suppressed.map(({ name, reason }) => [name, reason])).to.deep.equal([
      ['CustomHandler', 'implements Custom.PluginHandler'],
    ]);
    expect(result.dead.map(({ name }) => name)).to.deep.equal(['SamlHandler']);
  });

  it('groups independent test-only subjects sharing a test and removes them together', () => {
    const result = classify({
      candidates: [
        candidate('a', 'AlphaHelper'),
        candidate('b', 'BetaHelper'),
        candidate('test', 'SharedHelpersTest', testSymbol),
      ],
      inbound: [
        ['a', [ref('test', 'SharedHelpersTest')]],
        ['b', [ref('test', 'SharedHelpersTest')]],
      ],
      outbound: [['test', [ref('a', 'AlphaHelper'), ref('b', 'BetaHelper')]]],
    });
    expect(result.retained).to.deep.equal([]);
    expect(result.testOnly.map(({ name }) => name)).to.deep.equal(['AlphaHelper', 'BetaHelper']);
    expect(result.testOfDead).to.have.length(1);
    expect(result.testOfDead[0]).to.include({ name: 'SharedHelpersTest' });
    expect(result.testOfDead[0].subject?.name).to.equal('AlphaHelper');
    expect(renderManifest(result, '62.0', false).members).to.deep.equal([
      'AlphaHelper',
      'BetaHelper',
      'SharedHelpersTest',
    ]);
  });

  it('retains an entire shared-test group when any test in the group references surviving code', () => {
    const result = classify({
      candidates: [
        candidate('a', 'AlphaHelper'),
        candidate('b', 'BetaHelper'),
        candidate('live', 'LiveService'),
        candidate('t1', 'FirstTest', testSymbol),
        candidate('t2', 'SecondTest', testSymbol),
      ],
      inbound: [
        ['a', [ref('t1', 'FirstTest')]],
        ['b', [ref('t1', 'FirstTest'), ref('t2', 'SecondTest')]],
        ['live', [ref('caller', 'Controller')]],
      ],
      outbound: [
        ['t1', [ref('a', 'AlphaHelper'), ref('b', 'BetaHelper')]],
        ['t2', [ref('b', 'BetaHelper'), ref('live', 'LiveService')]],
      ],
    });
    expect(result.testOnly).to.deep.equal([]);
    expect(result.testOfDead).to.deep.equal([]);
    expect(result.retained.map(({ name }) => name)).to.deep.equal(['AlphaHelper', 'BetaHelper']);
  });

  it('does not mark a run truncated when it converges in exactly MAX_ROUNDS rounds', () => {
    const candidates = Array.from({ length: MAX_ROUNDS }, (_, index) => candidate(`c${index}`));
    const inbound = candidates.slice(1).map(({ id }, index): [string, ComponentRef[]] => [id, [ref(`c${index}`)]]);
    const outbound = candidates
      .slice(0, -1)
      .map(({ id }, index): [string, ComponentRef[]] => [id, [ref(`c${index + 1}`)]]);

    const result = classify({ candidates, inbound, outbound });
    expect(result.rounds).to.equal(MAX_ROUNDS);
    expect(result.dead).to.have.length(MAX_ROUNDS);
    expect(result.truncated).to.equal(undefined);
  });

  it('marks a run truncated when more work remains after MAX_ROUNDS rounds', () => {
    const candidates = Array.from({ length: MAX_ROUNDS + 1 }, (_, index) => candidate(`c${index}`));
    const inbound = candidates.slice(1).map(({ id }, index): [string, ComponentRef[]] => [id, [ref(`c${index}`)]]);
    const outbound = candidates
      .slice(0, -1)
      .map(({ id }, index): [string, ComponentRef[]] => [id, [ref(`c${index + 1}`)]]);

    const result = classify({ candidates, inbound, outbound });
    expect(result.rounds).to.equal(MAX_ROUNDS);
    expect(result.dead).to.have.length(MAX_ROUNDS);
    expect(result.truncated).to.equal(true);
    expect(result.dead.some(({ id }) => id === `c${MAX_ROUNDS}`)).to.equal(false);
  });
});
