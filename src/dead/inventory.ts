import { ApxError } from '../errors.js';
import { mapWithConcurrency, resolveConcurrency, type DeadFetchOptions } from './pool.js';
import type { CandidateClass, DeadConnection, QueryResult, SymbolTable } from './types.js';

const BATCH_SIZE = 200;

type ApexClassRow = {
  Id: string;
  Name: string;
  NamespacePrefix?: string | null;
  SymbolTable?: SymbolTable | null;
};

const quoteIds = (ids: string[]): string => ids.map((id) => `'${id.replaceAll("'", "\\'")}'`).join(', ');

const completeRecords = (result: QueryResult<ApexClassRow>): ApexClassRow[] => {
  if (!result.done || result.totalSize !== result.records.length) {
    throw new ApxError('incomplete-query', 'Apex class inventory returned incomplete data.', {
      object: 'ApexClass',
      totalSize: result.totalSize,
      recordCount: result.records.length,
    });
  }
  return result.records;
};

export const fetchClassInventory = async (
  conn: DeadConnection,
  options: DeadFetchOptions = {}
): Promise<CandidateClass[]> => {
  const concurrency = resolveConcurrency(options);
  const inventory = await conn.tooling.autoFetchQuery<ApexClassRow>(
    "SELECT Id, Name, NamespacePrefix FROM ApexClass WHERE NamespacePrefix = null AND Status = 'Active'"
  );
  const rows = completeRecords(inventory);
  const symbolTables = new Map<string, SymbolTable | null>();

  const batches = Array.from({ length: Math.ceil(rows.length / BATCH_SIZE) }, (_, index) =>
    rows.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE).map((row) => row.Id)
  ).filter((ids) => ids.length > 0);
  const symbolResults = await mapWithConcurrency(batches, concurrency, (ids) =>
    conn.tooling.autoFetchQuery<ApexClassRow>(`SELECT Id, SymbolTable FROM ApexClass WHERE Id IN (${quoteIds(ids)})`)
  );
  for (const result of symbolResults) {
    for (const row of completeRecords(result)) symbolTables.set(row.Id, row.SymbolTable ?? null);
  }

  return rows.map((row) => ({ id: row.Id, name: row.Name, symbolTable: symbolTables.get(row.Id) ?? null }));
};
