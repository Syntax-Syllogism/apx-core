import { ZodError } from 'zod';

/**
 * Stable codes thrown by the extracted AEP and dead-code domains. The
 * {@link ApxErrorCode} type is derived from this list.
 */
export const APX_ERROR_CODES = [
  'org-required',
  'nothing-selected',
  'cancelled',
  'duplicate-path',
  'file-exists',
  'write-failed',
  'template-missing',
  'template-empty',
  'invalid-concurrency',
  'sobject-not-found',
  'describe-failed',
  'invalid-identifier',
  'path-outside-output',
  'incomplete-query',
  'invalid-xml-value',
] as const;

export type ApxErrorCode = (typeof APX_ERROR_CODES)[number];

/**
 * Base error for everything apx-core throws on purpose.
 *
 * `code` and the shape of `data` are part of the public API and are
 * semver-covered; `message` is default English text that callers may show
 * as is or replace using `code`. Area-specific subclasses narrow `C` to a
 * string-literal union of their codes.
 */
export class ApxError<C extends string = string, D = unknown> extends Error {
  public constructor(public readonly code: C, message: string, public readonly data?: D) {
    super(message);
    this.name = 'ApxError';
  }
}

/**
 * Structural check for {@link ApxError}. Prefer this over `instanceof`,
 * which fails when a consumer ends up with two copies of this package.
 */
export const isApxError = (error: unknown): error is ApxError =>
  error instanceof ApxError ||
  (typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'ApxError' &&
    typeof (error as { code?: unknown }).code === 'string' &&
    typeof (error as { message?: unknown }).message === 'string');

/**
 * The underlying failure behind an {@link ApxError} that wraps one, such as
 * `write-failed` or `describe-failed`. Structural, like {@link isApxError}.
 *
 * Returns `undefined` when `error` is not an `ApxError`, when its `data` carries
 * no `cause`, and when the carried `cause` is itself `undefined`. Narrow the
 * result, for example with `instanceof Error`, before rethrowing it as one.
 */
export const getErrorCause = (error: unknown): unknown => {
  if (!isApxError(error)) return undefined;
  const { data } = error;
  return typeof data === 'object' && data !== null && 'cause' in data ? data.cause : undefined;
};

/**
 * Whether `error` reports invalid command options. Falls back to a structural
 * check so that it also works across duplicate copies of the validation library.
 */
export const isOptionsValidationError = (
  error: unknown
): error is { name: string; issues: ReadonlyArray<{ message: string }> } => {
  if (error instanceof ZodError) return true;
  if (typeof error !== 'object' || error === null) return false;
  const { name, issues } = error as { name?: unknown; issues?: unknown };
  return (
    name === 'ZodError' &&
    Array.isArray(issues) &&
    issues.every((issue) => typeof (issue as { message?: unknown } | null)?.message === 'string')
  );
};
