import { describeDiShape, detectEntryPoint, isTestClass, type EntryInterfaces } from './entryPoints.js';
import type { CandidateClass, ComponentRef, DeadClassFinding, DeadCodeResult, RemovalGroup } from './types.js';

export const MAX_ROUNDS = 50;

type ClassificationInput = {
  candidates: CandidateClass[];
  inbound: Map<string, ComponentRef[]>;
  outbound: Map<string, ComponentRef[]>;
  boundClasses: Map<string, string>;
  ignorePatterns: string[];
  incompleteDependencyTargets?: string[];
  entryInterfaces?: EntryInterfaces;
};

type Analysis = CandidateClass & {
  isTest: boolean;
  entryPoint: string | null;
  diShape: string | null;
};

const uniqueRefs = (refs: ComponentRef[]): ComponentRef[] => {
  const seen = new Set<string>();
  return refs.filter((ref) => {
    if (seen.has(ref.id)) return false;
    seen.add(ref.id);
    return true;
  });
};

const matchesIgnore = (name: string, patterns: string[]): boolean =>
  patterns.some((pattern) => {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
    return new RegExp(`^${escaped}$`, 'i').test(name);
  });

const asComponentRef = (candidate: CandidateClass): ComponentRef => ({
  id: candidate.id,
  name: candidate.name,
  type: 'ApexClass',
});

const findStronglyConnectedComponents = (
  ids: string[],
  outbound: Map<string, ComponentRef[]>,
  candidateIds: Set<string>,
  excluded: Set<string>
): string[][] => {
  const activeIds = ids.filter((id) => !excluded.has(id));
  const activeSet = new Set(activeIds);
  const indexById = new Map<string, number>();
  const lowLinkById = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  let nextIndex = 0;

  const visit = (id: string): void => {
    indexById.set(id, nextIndex);
    lowLinkById.set(id, nextIndex);
    nextIndex += 1;
    stack.push(id);
    onStack.add(id);

    for (const ref of outbound.get(id) ?? []) {
      if (!candidateIds.has(ref.id) || !activeSet.has(ref.id)) continue;
      if (!indexById.has(ref.id)) {
        visit(ref.id);
        lowLinkById.set(id, Math.min(lowLinkById.get(id)!, lowLinkById.get(ref.id)!));
      } else if (onStack.has(ref.id)) {
        lowLinkById.set(id, Math.min(lowLinkById.get(id)!, indexById.get(ref.id)!));
      }
    }

    if (lowLinkById.get(id) !== indexById.get(id)) return;
    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      onStack.delete(member);
      component.push(member);
    } while (member !== id);
    components.push(component);
  };

  for (const id of activeIds) if (!indexById.has(id)) visit(id);
  return components.filter((component) => component.length > 1);
};

const sortFindings = (findings: DeadClassFinding[]): DeadClassFinding[] =>
  findings.sort((left, right) => left.name.localeCompare(right.name));

type ClassificationState = {
  byId: Map<string, Analysis>;
  pairableTests: Set<string>;
  testById: Map<string, boolean>;
  activeIds: string[];
  activeSet: Set<string>;
  inbound: Map<string, ComponentRef[]>;
  outbound: Map<string, ComponentRef[]>;
  removal: Set<string>;
};

/** IDs of one removal group, before its findings exist. */
type PlannedGroup = { subjects: string[]; tests: string[] };

type RoundPlan = {
  planned: Set<string>;
  groups: PlannedGroup[];
  dead: Array<{ analysis: Analysis; refs: ComponentRef[]; reason: string }>;
  testOnly: Array<{ analysis: Analysis; tests: ComponentRef[] }>;
  testOfDead: Array<{ test: Analysis; subject: ComponentRef }>;
};

const liveInbound = (state: ClassificationState, id: string, planned = new Set<string>()): ComponentRef[] =>
  uniqueRefs(
    (state.inbound.get(id) ?? []).filter((ref) => ref.id !== id && !state.removal.has(ref.id) && !planned.has(ref.id))
  );

const testBlockers = (state: ClassificationState, testId: string, planned: Set<string>): ComponentRef[] =>
  uniqueRefs(
    (state.outbound.get(testId) ?? []).filter(
      (ref) => !state.testById.get(ref.id) && !state.removal.has(ref.id) && !planned.has(ref.id)
    )
  );

const canRemoveWithTests = (
  state: ClassificationState,
  planned: Set<string>,
  subjects: string[],
  tests: ComponentRef[]
): boolean => {
  const group = new Set([...planned, ...subjects, ...tests.map(({ id }) => id)]);
  return tests.every(
    ({ id }) =>
      state.pairableTests.has(id) &&
      liveInbound(state, id, group).length === 0 &&
      testBlockers(state, id, group).length === 0
  );
};

const findZeroInbound = (state: ClassificationState, planned: Set<string>): RoundPlan['dead'] => {
  const findings: RoundPlan['dead'] = [];
  for (const id of state.activeIds) {
    if (state.removal.has(id)) continue;
    const refs = liveInbound(state, id);
    if (!refs.length) {
      findings.push({ analysis: state.byId.get(id)!, refs, reason: 'no inbound references' });
      planned.add(id);
    }
  }
  return findings;
};

const findTestOnly = (
  state: ClassificationState,
  planned: Set<string>
): Pick<RoundPlan, 'testOnly' | 'testOfDead' | 'groups'> => {
  const testOnly: RoundPlan['testOnly'] = [];
  const planGroups: PlannedGroup[] = [];
  const testOfDead = new Map<string, RoundPlan['testOfDead'][number]>();
  const candidates = state.activeIds
    .filter((id) => !state.removal.has(id) && !planned.has(id))
    .map((id) => ({ analysis: state.byId.get(id)!, refs: liveInbound(state, id) }))
    .filter(({ refs }) => refs.length > 0 && refs.every((ref) => state.testById.get(ref.id) === true));

  const candidateById = new Map(candidates.map((candidate) => [candidate.analysis.id, candidate]));
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    const root = parent.get(id) ?? id;
    if (root === id) return id;
    const found = find(root);
    parent.set(id, found);
    return found;
  };
  const union = (left: string, right: string): void => {
    const rootLeft = find(left);
    const rootRight = find(right);
    if (rootLeft !== rootRight) parent.set(rootRight, rootLeft);
  };
  const testToSubjects = new Map<string, string[]>();
  const linkTest = (testId: string, subjectId: string): void => {
    const subjects = testToSubjects.get(testId) ?? [];
    if (!subjects.includes(subjectId)) subjects.push(subjectId);
    testToSubjects.set(testId, subjects);
  };
  for (const { analysis, refs } of candidates) {
    parent.set(analysis.id, analysis.id);
    for (const ref of refs) {
      linkTest(ref.id, analysis.id);
      for (const target of state.outbound.get(ref.id) ?? []) {
        if (candidateById.has(target.id)) linkTest(ref.id, target.id);
      }
    }
  }
  for (const subjects of testToSubjects.values()) {
    for (let index = 1; index < subjects.length; index += 1) union(subjects[0], subjects[index]);
  }
  const connected = new Map<string, typeof candidates>();
  for (const candidate of candidates) {
    const root = find(candidate.analysis.id);
    const members = connected.get(root) ?? [];
    members.push(candidate);
    connected.set(root, members);
  }
  for (const members of connected.values()) {
    const groupSubjectIds = members.map(({ analysis }) => analysis.id);
    const unionTests = uniqueRefs(members.flatMap(({ refs }) => refs));
    if (!canRemoveWithTests(state, planned, groupSubjectIds, unionTests)) continue;
    const primarySubject = asComponentRef(members[0].analysis);
    for (const { analysis, refs } of members) {
      testOnly.push({ analysis, tests: uniqueRefs(refs) });
      planned.add(analysis.id);
    }
    const pairedTests: string[] = [];
    for (const test of unionTests) {
      if (state.removal.has(test.id) || testOfDead.has(test.id)) continue;
      testOfDead.set(test.id, { test: state.byId.get(test.id)!, subject: primarySubject });
      planned.add(test.id);
      pairedTests.push(test.id);
    }
    planGroups.push({ subjects: groupSubjectIds, tests: pairedTests });
  }
  return { testOnly, testOfDead: [...testOfDead.values()], groups: planGroups };
};

const findOrphanCycles = (
  state: ClassificationState,
  planned: Set<string>
): Pick<RoundPlan, 'dead' | 'testOfDead' | 'groups'> => {
  const dead: RoundPlan['dead'] = [];
  const groups: PlannedGroup[] = [];
  const testOfDead = new Map<string, RoundPlan['testOfDead'][number]>();
  const cycleCandidates = state.activeIds.filter((id) => !state.removal.has(id) && !planned.has(id));
  for (const component of findStronglyConnectedComponents(cycleCandidates, state.outbound, state.activeSet, planned)) {
    const componentSet = new Set(component);
    const externalRefs = uniqueRefs(
      component.flatMap((id) => liveInbound(state, id, new Set([...planned, ...componentSet])))
    );
    if (externalRefs.some((ref) => !state.testById.get(ref.id))) continue;
    const tests = externalRefs.filter((ref) => state.testById.get(ref.id));
    if (!canRemoveWithTests(state, planned, component, tests)) continue;
    for (const id of component) {
      dead.push({ analysis: state.byId.get(id)!, refs: externalRefs, reason: 'orphaned dependency cycle' });
      planned.add(id);
    }
    const pairedTests: string[] = [];
    for (const test of tests) {
      if (state.removal.has(test.id)) continue;
      pairedTests.push(test.id);
      testOfDead.set(test.id, {
        test: state.byId.get(test.id)!,
        subject: asComponentRef(state.byId.get(component[0])!),
      });
      planned.add(test.id);
    }
    groups.push({ subjects: component, tests: pairedTests });
  }
  return { dead, testOfDead: [...testOfDead.values()], groups };
};

const planRound = (state: ClassificationState): RoundPlan | null => {
  const planned = new Set<string>();
  const dead = findZeroInbound(state, planned);
  const zeroInboundGroups = dead.map(({ analysis }) => ({ subjects: [analysis.id], tests: [] }));
  const testOnly = findTestOnly(state, planned);
  const cycles = findOrphanCycles(state, planned);
  dead.push(...cycles.dead);
  // Each step only relies on what the steps before it planned, so this order is dependency order.
  const groups: PlannedGroup[] = [...zeroInboundGroups, ...testOnly.groups, ...cycles.groups];
  const testOfDead = [...testOnly.testOfDead, ...cycles.testOfDead];
  return planned.size ? { planned, groups, dead, testOnly: testOnly.testOnly, testOfDead } : null;
};

const addDeadFinding = (
  findings: DeadClassFinding[],
  analysis: Analysis,
  round: number,
  reason: string,
  refs: ComponentRef[]
): void => {
  const finding: DeadClassFinding = {
    id: analysis.id,
    name: analysis.name,
    bucket: 'dead',
    round,
    reason,
    referrers: uniqueRefs(refs),
  };
  if (analysis.diShape) {
    finding.risk = 'di';
    finding.riskDetail = `${analysis.diShape}, no binding found`;
  }
  findings.push(finding);
};

const appendRoundFindings = (
  result: { dead: DeadClassFinding[]; testOnly: DeadClassFinding[]; testOfDead: DeadClassFinding[] },
  plan: RoundPlan,
  round: number
): void => {
  for (const { analysis, refs, reason } of plan.dead) addDeadFinding(result.dead, analysis, round, reason, refs);
  for (const { analysis, tests } of plan.testOnly) {
    result.testOnly.push({
      id: analysis.id,
      name: analysis.name,
      bucket: 'test-only',
      round,
      reason: 'only referenced by tests',
      referrers: tests,
    });
  }
  for (const { test, subject } of plan.testOfDead) {
    result.testOfDead.push({
      id: test.id,
      name: test.name,
      bucket: 'test-of-dead',
      round,
      reason: `test for ${subject.name}`,
      referrers: [],
      subject,
    });
  }
};

const buildRemovalGroups = (planned: PlannedGroup[], findings: DeadClassFinding[]): RemovalGroup[] => {
  const findingById = new Map(findings.map((finding) => [finding.id, finding]));
  const groupIndexById = new Map(
    planned.flatMap(({ subjects, tests }, index) => [...subjects, ...tests].map((id) => [id, index] as const))
  );
  return planned.map(({ subjects, tests }, index) => {
    const members = (ids: string[]): DeadClassFinding[] => sortFindings(ids.map((id) => findingById.get(id)!));
    const group = { subjects: members(subjects), tests: members(tests) };
    const requires = [...group.subjects, ...group.tests]
      .flatMap(({ inboundReferrers = [] }) => inboundReferrers.map(({ id }) => groupIndexById.get(id)!))
      .filter((required) => required !== index);
    return { ...group, requires: [...new Set(requires)].sort((left, right) => left - right) };
  });
};

const collectInitialFindings = (
  analyses: Analysis[],
  inbound: Map<string, ComponentRef[]>,
  boundClasses: Map<string, string>,
  incompleteIds: Set<string>
): {
  suppressedIds: Set<string>;
  pairableTests: Set<string>;
  retained: DeadClassFinding[];
  suppressed: DeadClassFinding[];
} => {
  const suppressedIds = new Set<string>();
  const pairableTests = new Set<string>();
  const retained: DeadClassFinding[] = [];
  const suppressed: DeadClassFinding[] = [];
  const allowTestPairing = incompleteIds.size === 0;
  for (const analysis of analyses) {
    if (incompleteIds.has(analysis.id)) {
      suppressedIds.add(analysis.id);
      retained.push({
        id: analysis.id,
        name: analysis.name,
        bucket: 'retained',
        round: 0,
        reason: 'incomplete dependency query',
        referrers: [],
      });
      continue;
    }
    const binding = boundClasses.get(analysis.name.trim().toLowerCase());
    const reason = binding ? `bound: ${binding}` : analysis.entryPoint ?? (analysis.isTest ? 'test class' : null);
    if (!reason) continue;
    if (reason === 'test class' && allowTestPairing) pairableTests.add(analysis.id);
    suppressedIds.add(analysis.id);
    suppressed.push({
      id: analysis.id,
      name: analysis.name,
      bucket: 'suppressed',
      round: 0,
      reason,
      referrers: uniqueRefs(inbound.get(analysis.id) ?? []),
    });
  }
  return { suppressedIds, pairableTests, retained, suppressed };
};

export const classifyClasses = ({
  candidates,
  inbound,
  outbound,
  boundClasses,
  ignorePatterns,
  incompleteDependencyTargets = [],
  entryInterfaces,
}: ClassificationInput): DeadCodeResult => {
  const symbolTablesByName = new Map(
    candidates.map((candidate) => [candidate.name.trim().toLowerCase(), candidate.symbolTable])
  );
  const considered = candidates.filter((candidate) => !matchesIgnore(candidate.name, ignorePatterns));
  const analyses: Analysis[] = considered.map((candidate) => ({
    ...candidate,
    isTest: isTestClass(candidate.symbolTable, candidate.name),
    entryPoint: detectEntryPoint(candidate.symbolTable, symbolTablesByName, entryInterfaces),
    diShape: describeDiShape(candidate.symbolTable),
  }));
  const byId = new Map(analyses.map((analysis) => [analysis.id, analysis]));
  const testById = new Map(analyses.map((analysis) => [analysis.id, analysis.isTest]));
  const removal = new Set<string>();
  const dead: DeadClassFinding[] = [];
  const testOnly: DeadClassFinding[] = [];
  const testOfDead: DeadClassFinding[] = [];
  const plannedGroups: PlannedGroup[] = [];

  const incompleteIds = new Set(incompleteDependencyTargets);
  const { suppressedIds, pairableTests, retained, suppressed } = collectInitialFindings(
    analyses,
    inbound,
    boundClasses,
    incompleteIds
  );

  const activeIds = analyses.filter(({ id }) => !suppressedIds.has(id)).map(({ id }) => id);
  const state: ClassificationState = {
    byId,
    pairableTests,
    testById,
    activeIds,
    activeSet: new Set(activeIds),
    inbound,
    outbound,
    removal,
  };

  let rounds = 0;
  while (rounds < MAX_ROUNDS) {
    const round = rounds + 1;
    const plan = planRound(state);
    if (!plan) break;
    rounds = round;
    for (const id of plan.planned) removal.add(id);
    plannedGroups.push(...plan.groups);
    appendRoundFindings({ dead, testOnly, testOfDead }, plan, round);
  }
  const truncated = rounds === MAX_ROUNDS && planRound(state) !== null;

  for (const id of activeIds) {
    if (removal.has(id)) continue;
    const analysis = byId.get(id)!;
    const refs = liveInbound(state, id);
    if (!refs.length || !refs.every((ref) => testById.get(ref.id) === true)) continue;
    const blockers = uniqueRefs(
      refs.flatMap((test) => [...testBlockers(state, test.id, new Set([id])), ...liveInbound(state, test.id)])
    );
    retained.push({
      id: analysis.id,
      name: analysis.name,
      bucket: 'retained',
      round: 0,
      reason: 'a referring test must remain',
      referrers: refs,
      blockedBy: blockers,
    });
  }

  const result: DeadCodeResult = {
    scanned: considered.length,
    rounds,
    dead: sortFindings(dead),
    testOnly: sortFindings(testOnly),
    testOfDead: sortFindings(testOfDead),
    retained: sortFindings(retained),
    suppressed: sortFindings(
      suppressed
        .filter((finding) => !removal.has(finding.id))
        .map((finding) => ({ ...finding, wouldBeDead: liveInbound(state, finding.id).length === 0 }))
    ),
    removalGroups: [],
    bindingSources: [],
    ...(incompleteIds.size && { incompleteDependencyTargets: [...incompleteIds] }),
    ...(truncated && { truncated: true }),
    withoutSymbolTable: considered.filter(({ symbolTable }) => symbolTable === null).length,
  };
  for (const finding of [...dead, ...testOnly, ...testOfDead]) {
    finding.inboundReferrers = uniqueRefs((inbound.get(finding.id) ?? []).filter((ref) => ref.id !== finding.id));
  }
  result.removalGroups = buildRemovalGroups(plannedGroups, [...dead, ...testOnly, ...testOfDead]);
  return result;
};
