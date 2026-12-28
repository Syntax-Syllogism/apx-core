type Page<T> = { done: boolean; totalSize: number; records: T[] };

/**
 * A query fake whose responses stay pending until `drain` releases them, newest
 * first, so tests can count queries in flight and complete them out of order.
 */
export const deferredQueries = (
  respond: (soql: string) => Page<unknown>
): {
  /** Typed as `never` records so it satisfies any generic query signature. */
  query: (soql: string) => Promise<Page<never>>;
  drain: <R>(work: Promise<R>) => Promise<R>;
  stats: { peak: number; calls: number };
} => {
  const stats = { peak: 0, calls: 0 };
  const pending: Array<() => void> = [];
  const query = (soql: string): Promise<Page<never>> => {
    stats.calls += 1;
    const released = new Promise<void>((release) => {
      pending.push(release);
    });
    stats.peak = Math.max(stats.peak, pending.length);
    // A throwing `respond` rejects the query.
    return released.then(() => respond(soql) as Page<never>);
  };
  const drain = async <R>(work: Promise<R>): Promise<R> => {
    let settled = false;
    const done = (): void => {
      settled = true;
    };
    void work.then(done, done);
    for (let tick = 0; !settled && tick < 10_000; tick += 1) {
      // eslint-disable-next-line no-await-in-loop -- Lets every startable query register before one is released.
      await new Promise((resolve) => setImmediate(resolve));
      pending.pop()?.();
    }
    if (!settled) throw new Error('Queries never settled');
    return work;
  };
  return { query, drain, stats };
};

/** IDs named in the last \`IN (...)\` clause of a query. */
export const queriedIds = (soql: string): string[] =>
  [...soql.slice(soql.lastIndexOf(' IN (')).matchAll(/'([^']+)'/g)].map((match) => match[1]);
