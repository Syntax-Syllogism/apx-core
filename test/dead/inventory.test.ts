import { expect } from 'chai';
import sinon from 'sinon';
import { fetchClassInventory } from '../../src/dead/inventory.js';
import type { DeadConnection, SymbolTable } from '../../src/dead/types.js';
import { isApxError } from '../../src/errors.js';
import { deferredQueries, queriedIds } from './deferred.js';

const connection = (query: sinon.SinonStub): DeadConnection => ({
  tooling: { autoFetchQuery: query },
  query: sinon.stub(),
});

describe('fetchClassInventory', () => {
  it('returns no candidates without querying symbol tables for an empty org', async () => {
    const query = sinon.stub().resolves({ done: true, totalSize: 0, records: [] });
    expect(await fetchClassInventory(connection(query))).to.deep.equal([]);
    expect(query.calledOnce).to.equal(true);
    expect(query.firstCall.args[0]).to.include("NamespacePrefix = null AND Status = 'Active'");
  });

  it('batches symbol queries and keeps missing or uncompiled classes', async () => {
    const rows = Array.from({ length: 201 }, (_, index) => ({ Id: `id${index}`, Name: `Class${index}` }));
    rows[0].Id = "id'0";
    const table: SymbolTable = {
      tableDeclaration: { annotations: [], modifiers: [] },
      methods: [],
      interfaces: [],
      parentClass: '',
      innerClasses: [],
    };
    const query = sinon.stub();
    query.onCall(0).resolves({ done: true, totalSize: rows.length, records: rows });
    query.onCall(1).resolves({
      done: true,
      totalSize: 2,
      records: [
        { Id: rows[0].Id, SymbolTable: table },
        { Id: rows[1].Id, SymbolTable: null },
      ],
    });
    query.onCall(2).resolves({ done: true, totalSize: 1, records: [{ Id: rows[200].Id, SymbolTable: table }] });
    const inventory = await fetchClassInventory(connection(query));
    expect(query.callCount).to.equal(3);
    expect(query.secondCall.args[0]).to.include("'id\\'0'");
    expect(query.thirdCall.args[0]).to.include("IN ('id200')");
    expect(inventory).to.have.length(201);
    expect(inventory[0]).to.deep.equal({ id: rows[0].Id, name: 'Class0', symbolTable: table });
    expect(inventory[1].symbolTable).to.equal(null);
    expect(inventory[2].symbolTable).to.equal(null);
    expect(inventory[200].symbolTable).to.equal(table);
  });

  const rows = Array.from({ length: 1700 }, (_, index) => ({ Id: `id${index}`, Name: `Class${index}` }));
  const table: SymbolTable = {
    tableDeclaration: { annotations: [], modifiers: [] },
    methods: [],
    interfaces: [],
    parentClass: '',
    innerClasses: [],
  };
  const inventoryPage = (soql: string): { done: boolean; totalSize: number; records: unknown[] } => {
    const records = soql.includes('SymbolTable') ? queriedIds(soql).map((Id) => ({ Id, SymbolTable: table })) : rows;
    return { done: true, totalSize: records.length, records };
  };

  for (const concurrency of [undefined, 2, 6]) {
    it(`keeps ${concurrency ?? 'four by default'} symbol-table batches in flight and keeps class order`, async () => {
      const fake = deferredQueries(inventoryPage);
      const conn: DeadConnection = { tooling: { autoFetchQuery: fake.query }, query: fake.query };
      const inventory = await fake.drain(fetchClassInventory(conn, { concurrency }));
      expect(fake.stats).to.deep.equal({ peak: concurrency ?? 4, calls: 10 });
      expect(inventory.map(({ id }) => id)).to.deep.equal(rows.map(({ Id }) => Id));
      expect(inventory.every(({ symbolTable }) => symbolTable === table)).to.equal(true);
    });
  }

  it('starts no further batches after one fails', async () => {
    const fake = deferredQueries((soql) => {
      if (soql.includes('SymbolTable')) throw new Error('limit exceeded');
      return inventoryPage(soql);
    });
    const conn: DeadConnection = { tooling: { autoFetchQuery: fake.query }, query: fake.query };
    const error = await fake.drain(fetchClassInventory(conn, { concurrency: 2 })).catch((cause: unknown) => cause);
    expect((error as Error).message).to.equal('limit exceeded');
    await new Promise((resolve) => setImmediate(resolve));
    expect(fake.stats.calls).to.equal(3);
  });

  for (const concurrency of [0, -1, 1.5, Number.NaN]) {
    it(`rejects a concurrency of ${concurrency} before querying`, async () => {
      const query = sinon.stub();
      const error = await fetchClassInventory(connection(query), { concurrency }).catch((cause: unknown) => cause);
      if (!isApxError(error)) throw new Error('Expected an ApxError');
      expect(error.code).to.equal('invalid-concurrency');
      expect(error.data).to.deep.equal({ concurrency });
      expect(query.called).to.equal(false);
    });
  }
});
