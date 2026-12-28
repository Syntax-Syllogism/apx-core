import { expect } from 'chai';
import sinon from 'sinon';
import { fetchDependencyGraph } from '../../src/dead/dependencies.js';
import type { DeadConnection } from '../../src/dead/types.js';
import { isApxError } from '../../src/errors.js';
import { deferredQueries, queriedIds } from './deferred.js';

describe('fetchDependencyGraph', () => {
  it('splits a capped batch and identifies a target that is still capped on its own', async () => {
    const capped = {
      done: true,
      totalSize: 2000,
      records: Array.from({ length: 2000 }, () => ({
        MetadataComponentId: 'a',
        RefMetadataComponentId: 'a',
      })),
    };
    const rawQuery = sinon.stub();
    rawQuery.onFirstCall().resolves(capped);
    rawQuery.onSecondCall().resolves(capped);
    rawQuery.onThirdCall().resolves({ done: true, totalSize: 0, records: [] });
    const autoFetchQuery = sinon.stub();
    const graph = await fetchDependencyGraph({ query: sinon.stub(), tooling: { query: rawQuery, autoFetchQuery } }, [
      'a',
      'b',
    ]);
    expect(rawQuery.args.map(([soql]) => String(soql).split(' IN ')[1])).to.deep.equal([
      "('a', 'b')",
      "('a')",
      "('b')",
    ]);
    expect(autoFetchQuery.called).to.equal(false);
    expect(graph.incompleteDependencyTargets).to.deep.equal(['a']);
  });

  it('batches candidate IDs and derives outbound edges from the same rows', async () => {
    const autoFetchQuery = sinon.stub().resolves({
      done: true,
      totalSize: 3,
      records: [
        {
          MetadataComponentId: 'source',
          MetadataComponentName: 'Source',
          MetadataComponentType: 'ApexClass',
          RefMetadataComponentId: 'target',
          RefMetadataComponentName: 'Target',
          RefMetadataComponentType: 'ApexClass',
        },
        {
          MetadataComponentId: 'lwc',
          MetadataComponentName: 'TargetCard',
          MetadataComponentType: 'LightningComponentBundle',
          RefMetadataComponentId: 'target',
          RefMetadataComponentName: 'Target',
          RefMetadataComponentType: 'ApexClass',
        },
        {
          MetadataComponentId: 'target',
          MetadataComponentName: 'Target',
          MetadataComponentType: 'ApexClass',
          RefMetadataComponentId: 'target',
          RefMetadataComponentName: 'Target',
          RefMetadataComponentType: 'ApexClass',
        },
      ],
    });
    const query = sinon.stub();
    const conn = { query, tooling: { autoFetchQuery } } as unknown as DeadConnection;

    const result = await fetchDependencyGraph(conn, [
      'source',
      'target',
      ...Array.from({ length: 448 }, (_, index) => `id-${index}`),
    ]);

    expect(autoFetchQuery.callCount).to.equal(3);
    expect(result.incompleteDependencyTargets).to.deep.equal([]);
    expect(autoFetchQuery.firstCall.args[0]).to.include('RefMetadataComponentId IN');
    expect(result.inbound.get('target')?.map(({ id }) => id)).to.deep.equal(['source', 'lwc']);
    expect(result.outbound.get('source')?.map(({ id }) => id)).to.deep.equal(['target']);
    expect(result.outbound.has('lwc')).to.equal(false);
    expect(query.called).to.equal(false);
  });

  const candidateIds = Array.from({ length: 1700 }, (_, index) => `id-${index}`);
  const dependencyRows = (soql: string): { done: boolean; totalSize: number; records: unknown[] } => {
    const records = queriedIds(soql).map((id) => ({
      MetadataComponentId: `caller-${id}`,
      MetadataComponentName: `caller-${id}`,
      MetadataComponentType: 'ApexClass',
      RefMetadataComponentId: id,
      RefMetadataComponentName: id,
      RefMetadataComponentType: 'ApexClass',
    }));
    return { done: true, totalSize: records.length, records };
  };
  const connect = (query: DeadConnection['query']): DeadConnection => ({
    query,
    tooling: { query, autoFetchQuery: query },
  });

  for (const concurrency of [undefined, 2, 6]) {
    it(`keeps ${concurrency ?? 'four by default'} batches in flight and merges them in order`, async () => {
      const fake = deferredQueries(dependencyRows);
      const graph = await fake.drain(fetchDependencyGraph(connect(fake.query), candidateIds, { concurrency }));
      expect(fake.stats).to.deep.equal({ peak: concurrency ?? 4, calls: 9 });
      expect([...graph.inbound.keys()]).to.deep.equal(candidateIds);
    });
  }

  for (const concurrency of [1, 4]) {
    it(`splits capped batches to completion with a concurrency of ${concurrency}`, async () => {
      const fake = deferredQueries((soql) => {
        const page = dependencyRows(soql);
        const ids = queriedIds(soql);
        return ids.length > 50 || ids.includes('id-7') ? { ...page, done: false } : page;
      });
      const graph = await fake.drain(fetchDependencyGraph(connect(fake.query), candidateIds, { concurrency }));
      expect(fake.stats.peak).to.equal(concurrency);
      expect([...graph.inbound.keys()]).to.deep.equal(candidateIds);
      expect(graph.incompleteDependencyTargets).to.deep.equal(['id-7']);
    });
  }

  it('rejects a non-positive concurrency before querying', async () => {
    const query = sinon.stub();
    const error = await fetchDependencyGraph(connect(query), ['a'], { concurrency: 0 }).catch(
      (cause: unknown) => cause
    );
    if (!isApxError(error)) throw new Error('Expected an ApxError');
    expect(error.code).to.equal('invalid-concurrency');
    expect(query.called).to.equal(false);
  });
});
