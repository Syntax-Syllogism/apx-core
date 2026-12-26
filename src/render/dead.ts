import type { DeadCodeResult } from '../dead/types.js';
import { membersFor, type RenderedDeadManifest } from '../dead/destructiveManifest.js';
import { MAX_ROUNDS } from '../dead/classify.js';
import { renderTable } from './table.js';
import { deadText, formatText } from './text.js';

export type DeadReportOptions = {
  includeSuppressed?: boolean;
  includeRisky?: boolean;
  deadOnly?: boolean;
  username?: string;
  manifestDir?: string;
  dryRun?: boolean;
};
export type DeadReportBlock = { kind: 'info' | 'warning' | 'table' | 'summary'; key?: string; text: string };

type DeadReportManifest = Omit<RenderedDeadManifest, 'excluded'> & {
  excluded?: RenderedDeadManifest['excluded'];
};
type DeadReportInput = DeadCodeResult & { manifest?: DeadReportManifest };
type AddInfo = (key: keyof typeof deadText, ...values: Array<string | number>) => void;

const appendManifestInfo = (result: DeadReportInput, options: DeadReportOptions, info: AddInfo): void => {
  if (result.staleFiles?.length) return;
  const manifestDir = options.manifestDir ?? result.manifestDir;
  const count = manifestDir
    ? result.manifest
      ? result.manifest.members.length
      : membersFor(result, options.deadOnly ?? false, options.includeRisky ?? false).length
    : 0;
  if (manifestDir && (Boolean(options.dryRun) || Boolean(result.wouldWrite)))
    info('info.dryRunManifest', count, manifestDir);
  else if (manifestDir && (Boolean(options.manifestDir) || Boolean(result.manifestFiles))) {
    info('info.manifestWritten', count, manifestDir);
    info('info.nextStep');
    info('info.deployCommand', options.username ?? '<org>', manifestDir, manifestDir);
  } else if (!result.dead.length && !result.testOnly.length) info('info.noResults');
};

export const renderDeadCodeReportBlocks = (
  result: DeadReportInput,
  options: DeadReportOptions = {}
): DeadReportBlock[] => {
  const blocks: DeadReportBlock[] = [];
  const info = (key: keyof typeof deadText, ...values: Array<string | number>): void => {
    blocks.push({ kind: key === 'info.summary' ? 'summary' : 'info', key, text: formatText(deadText[key], ...values) });
  };
  const warn = (key: keyof typeof deadText, ...values: Array<string | number>): void => {
    blocks.push({ kind: 'warning', key, text: formatText(deadText[key], ...values) });
  };
  const table = (title: string, columns: string[], rows: Array<Record<string, string | number>>): void => {
    if (rows.length) blocks.push({ kind: 'table', key: title, text: `${title}\n${renderTable(columns, rows)}\n` });
  };
  info('info.bindingSources');
  for (const source of result.bindingSources) {
    if (source.available) info('info.bindingSourceRow', source.object, source.recordCount);
    else info('info.bindingSourceMissing', source.object);
  }
  if (result.bindingSources.every((source) => !source.available)) warn('warn.noBindingSources');
  warn('warn.stringReferences');
  if (result.incompleteDependencyTargets?.length) {
    const names = new Map(result.retained.map(({ id, name }) => [id, name]));
    warn('warn.incompleteDependencies', result.incompleteDependencyTargets.map((id) => names.get(id) ?? id).join(', '));
  }
  if (result.staleFiles?.length) warn('warn.staleFiles', result.staleFiles.join('\n'));
  const cascaded = [...result.dead, ...result.testOnly, ...result.testOfDead, ...result.retained].filter(
    (finding) => finding.round > 1
  ).length;
  if (cascaded) warn('warn.cascade', cascaded);
  if (result.withoutSymbolTable) warn('warn.missingSymbolTable', result.withoutSymbolTable);
  if (result.truncated) warn('warn.maxRounds', MAX_ROUNDS);
  table(
    'DEAD',
    ['ROUND', 'CLASS', 'RISK', 'REASON'],
    result.dead.map((finding) => ({
      ROUND: finding.round,
      CLASS: finding.name,
      RISK: finding.risk ? 'DI?' : '',
      REASON: finding.riskDetail ?? finding.reason,
    }))
  );
  table(
    'TEST-ONLY',
    ['ROUND', 'CLASS', 'TESTS'],
    result.testOnly.map((finding) => ({
      ROUND: finding.round,
      CLASS: finding.name,
      TESTS: finding.referrers.map((ref) => ref.name).join(', '),
    }))
  );
  table(
    'TEST-OF-DEAD',
    ['ROUND', 'CLASS', 'TEST OF'],
    result.testOfDead.map((finding) => ({
      ROUND: finding.round,
      CLASS: finding.name,
      'TEST OF': finding.subject?.name ?? '',
    }))
  );
  table(
    'RETAINED',
    ['CLASS', 'TEST', 'ALSO COVERS'],
    result.retained.flatMap((finding) =>
      finding.referrers.map((test) => ({
        CLASS: finding.name,
        TEST: test.name,
        'ALSO COVERS': finding.blockedBy?.map((ref) => ref.name).join(', ') ?? '',
      }))
    )
  );
  if (options.includeSuppressed) {
    const suppressed = [...result.suppressed].sort(
      (left, right) =>
        Number(right.wouldBeDead ?? false) - Number(left.wouldBeDead ?? false) || left.name.localeCompare(right.name)
    );
    table(
      'SUPPRESSED',
      ['CLASS', 'REASON', 'WOULD BE DEAD'],
      suppressed.map((finding) => ({
        CLASS: finding.name,
        REASON: finding.reason,
        'WOULD BE DEAD': finding.wouldBeDead ? 'yes' : 'no',
      }))
    );
  }
  info(
    'info.summary',
    result.scanned,
    result.rounds,
    result.dead.length,
    result.testOnly.length,
    result.retained.length,
    result.suppressed.length
  );
  const excluded = result.manifest?.excluded ?? [];
  if (excluded.length) {
    warn('warn.manifestExcluded', excluded.length);
    table(
      'EXCLUDED FROM MANIFEST',
      ['CLASS', 'REASON', 'BLOCKED BY'],
      excluded.map((entry) => ({
        CLASS: entry.name,
        REASON: entry.reason,
        'BLOCKED BY': entry.blockedBy.map((ref) => ref.name).join(', '),
      }))
    );
  }
  appendManifestInfo(result, options, info);
  return blocks;
};

export const renderDeadCodeReport = (result: DeadReportInput, options: DeadReportOptions = {}): string =>
  renderDeadCodeReportBlocks(result, options)
    .map(({ kind, text }) => (kind === 'warning' ? `Warning: ${text}` : text))
    .join('\n');
