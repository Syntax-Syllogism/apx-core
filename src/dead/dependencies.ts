import { mapWithConcurrency, resolveConcurrency, type DeadFetchOptions } from './pool.js';
import type { ComponentRef, DeadConnection } from './types.js';

const BATCH_SIZE = 200;
export const DEPENDENCY_ROW_CAP = 2000;

type DependencyRow = {
  MetadataComponentId: string;
  MetadataComponentName: string;
  MetadataComponentType: string;
  RefMetadataComponentId: string;
  RefMetadataComponentName: string;
  RefMetadataComponentType: string;
};

export type DependencyGraph = {
  inbound: Map<string, ComponentRef[]>;
  outbound: Map<string, ComponentRef[]>;
  incompleteDependencyTargets: string[];
};

const addRef = (map: Map<string, ComponentRef[]>, id: string, ref: ComponentRef): void => {
  const refs = map.get(id) ?? [];
  if (!refs.some((existing) => existing.id === ref.id && existing.type === ref.type)) refs.push(ref);
  map.set(id, refs);
};

export const fetchDependencyGraph = async (
  conn: DeadConnection,
  candidateIds: string[],
  options: DeadFetchOptions = {}
): Promise<DependencyGraph> => {
  const concurrency = resolveConcurrency(options);
  const candidateSet = new Set(candidateIds);
  const inbound = new Map<string, ComponentRef[]>();
  const outbound = new Map<string, ComponentRef[]>();

  const batches = Array.from({ length: Math.ceil(candidateIds.length / BATCH_SIZE) }, (_, index) =>
    candidateIds.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE)
  ).filter((ids) => ids.length > 0);
  const fetchBatch = async (ids: string[]): Promise<{ records: DependencyRow[]; incomplete: string[] }> => {
    const escapedIds = ids.map((id) => `'${id.replaceAll("'", "\\'")}'`).join(', ');
    const soql = `SELECT MetadataComponentId, MetadataComponentName, MetadataComponentType, RefMetadataComponentId, RefMetadataComponentName, RefMetadataComponentType FROM MetadataComponentDependency WHERE RefMetadataComponentType = 'ApexClass' AND RefMetadataComponentId IN (${escapedIds})`;
    const result = conn.tooling.query
      ? await conn.tooling.query<DependencyRow>(soql)
      : await conn.tooling.autoFetchQuery<DependencyRow>(soql);
    if (result.done && result.records.length === result.totalSize && result.records.length < DEPENDENCY_ROW_CAP) {
      return { records: result.records, incomplete: [] };
    }
    if (ids.length === 1) return { records: result.records, incomplete: ids };
    const midpoint = Math.floor(ids.length / 2);
    const left = await fetchBatch(ids.slice(0, midpoint));
    const right = await fetchBatch(ids.slice(midpoint));
    return { records: [...left.records, ...right.records], incomplete: [...left.incomplete, ...right.incomplete] };
  };

  // Only top-level batches are pooled. A split retries its halves one at a time inside its parent's slot.
  const results = await mapWithConcurrency(batches, concurrency, fetchBatch);

  for (const result of results) {
    for (const row of result.records) {
      if (row.MetadataComponentId === row.RefMetadataComponentId) continue;
      const source: ComponentRef = {
        id: row.MetadataComponentId,
        name: row.MetadataComponentName,
        type: row.MetadataComponentType,
      };
      const target: ComponentRef = {
        id: row.RefMetadataComponentId,
        name: row.RefMetadataComponentName,
        type: row.RefMetadataComponentType,
      };
      addRef(inbound, target.id, source);
      if (candidateSet.has(source.id)) addRef(outbound, source.id, target);
    }
  }

  return { inbound, outbound, incompleteDependencyTargets: results.flatMap(({ incomplete }) => incomplete) };
};
