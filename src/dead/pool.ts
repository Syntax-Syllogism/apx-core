import { ApxError } from '../errors.js';

export const DEFAULT_CONCURRENCY = 4;

export type DeadFetchOptions = {
  /** Maximum top-level batches queried at once. A positive integer; defaults to 4. */
  concurrency?: number;
};

export const resolveConcurrency = ({ concurrency = DEFAULT_CONCURRENCY }: DeadFetchOptions): number => {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new ApxError('invalid-concurrency', `Concurrency must be a positive integer, got ${concurrency}.`, {
      concurrency,
    });
  }
  return concurrency;
};

/**
 * Run `task` over `items` with at most `limit` in flight, returning results in
 * input order. After a failure no further items are started.
 */
export const mapWithConcurrency = async <T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>
): Promise<R[]> => {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const index = next;
      next += 1;
      try {
        // eslint-disable-next-line no-await-in-loop -- Each worker holds one slot of the pool.
        results[index] = await task(items[index]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};
