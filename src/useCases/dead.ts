import { deadOptionsSchema } from '../commandOptions.js';
import { fetchClassInventory } from '../dead/inventory.js';
import { scanBindings } from '../dead/bindings.js';
import { fetchDependencyGraph } from '../dead/dependencies.js';
import { classifyClasses } from '../dead/classify.js';
import {
  renderManifest,
  writeRenderedManifest,
  type RenderedDeadManifest,
  type ManifestResult,
} from '../dead/destructiveManifest.js';
import type { DeadCodeResult, DeadConnection } from '../dead/types.js';
import { resolveApiVersion } from '../aep/support.js';
import { checkCancelled, startProgress, requireConnection, type ReadUseCase } from '../useCase.js';

export type DeadUseCaseResult = DeadCodeResult & { manifest?: RenderedDeadManifest };
export const dead: ReadUseCase<typeof deadOptionsSchema, DeadUseCaseResult> = {
  kind: 'read',
  descriptor: {
    id: 'dead',
    cliId: 'apx:dead',
    title: 'Find Dead Code',
    group: 'analyze',
    destructive: false,
    requiresOrg: 'required',
    optionsSchema: deadOptionsSchema,
  },
  async run(conn, options, ctx) {
    checkCancelled(ctx);
    const connection = requireConnection(conn, dead.descriptor);
    const parsed = deadOptionsSchema.parse(options);
    const queries: DeadConnection = {
      tooling: {
        autoFetchQuery: async <T>(soql: string) =>
          connection.tooling.query<T & Record<string, unknown>>(soql, { autoFetch: true }),
        query: async <T>(soql: string) => connection.tooling.query<T & Record<string, unknown>>(soql),
      },
      query: async <T>(soql: string) => {
        let page = await connection.query<T & Record<string, unknown>>(soql);
        const { totalSize } = page;
        const records: T[] = [...page.records];
        const locators = new Set<string>();
        while (!page.done && page.nextRecordsUrl && !locators.has(page.nextRecordsUrl)) {
          locators.add(page.nextRecordsUrl);
          // eslint-disable-next-line no-await-in-loop -- Each page supplies the next query locator.
          page = await connection.queryMore<T & Record<string, unknown>>(page.nextRecordsUrl);
          for (const record of page.records) records.push(record);
        }
        return { records, done: page.done, totalSize };
      },
    };
    startProgress(ctx, 'inventory');
    const fetchOptions = { concurrency: parsed.concurrency };
    const candidates = await fetchClassInventory(queries, fetchOptions);
    startProgress(ctx, 'bindings');
    const bindings = await scanBindings(queries);
    startProgress(ctx, 'dependencies');
    const graph = await fetchDependencyGraph(
      queries,
      candidates.map(({ id }) => id),
      fetchOptions
    );
    startProgress(ctx, 'classify');
    const result: DeadUseCaseResult = {
      ...classifyClasses({
        candidates,
        ...graph,
        boundClasses: bindings.boundClasses,
        ignorePatterns: parsed.ignore,
        entryInterfaces: {
          include: parsed.includeEntryInterfaces,
          exclude: parsed.excludeEntryInterfaces,
        },
      }),
      bindingSources: bindings.reports,
    };
    if (parsed.destructiveManifest) {
      startProgress(ctx, 'manifest');
      const apiVersion = await resolveApiVersion({ conn: connection, explicit: parsed.apiVersion });
      checkCancelled(ctx);
      result.manifest = renderManifest(result, apiVersion, parsed.deadOnly, parsed.includeRisky);
    }
    checkCancelled(ctx);
    return result;
  },
};

/** Write exactly the pure manifest returned by dead.run; no org calls or reclassification. */
export const writeDeadCodeManifest = (
  result: DeadUseCaseResult,
  outputBase: string,
  options: { dryRun?: boolean } = {}
): Promise<ManifestResult> => writeRenderedManifest(result.manifest, outputBase, options.dryRun ?? false);
