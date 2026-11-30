import { expect } from 'chai';
import sinon from 'sinon';
import { fetchDependencyGraph } from '../../src/dead/dependencies.js';
import type { DeadConnection } from '../../src/dead/types.js';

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
});
