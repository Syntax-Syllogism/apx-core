import { expect } from 'chai';
import { deadOptionsSchema } from '../src/commandOptions.js';
import { APX_ERROR_CODES, ApxError, getErrorCause, isApxError, isOptionsValidationError } from '../src/errors.js';
import { describeError } from '../src/render/errors.js';

describe('ApxError', () => {
  it('carries code, message, and data', () => {
    const error = new ApxError('file-exists', 'File exists', { absolutePath: '/tmp/A.cls' });
    expect(error).to.be.instanceOf(Error);
    expect(error.name).to.equal('ApxError');
    expect(error.code).to.equal('file-exists');
    expect(error.message).to.equal('File exists');
    expect(error.data).to.deep.equal({ absolutePath: '/tmp/A.cls' });
  });

  it('allows data to be omitted', () => {
    expect(new ApxError('cancelled', 'Cancelled').data).to.equal(undefined);
  });
});

describe('isApxError', () => {
  it('recognizes instances', () => {
    expect(isApxError(new ApxError('cancelled', 'Cancelled'))).to.equal(true);
  });

  it('recognizes a structurally cloned ApxError from another package copy', () => {
    const clone: unknown = structuredClone({ name: 'ApxError', code: 'cancelled', message: 'Cancelled' });
    expect(isApxError(clone)).to.equal(true);
  });

  it('rejects other values', () => {
    expect(isApxError(new Error('plain'))).to.equal(false);
    expect(isApxError({ name: 'ApxError', message: 'no code' })).to.equal(false);
    expect(isApxError(null)).to.equal(false);
    expect(isApxError('ApxError')).to.equal(false);
  });
});

describe('APX_ERROR_CODES', () => {
  it('lists exactly the stable codes', () => {
    // Codes are semver-covered: removing or renaming one is a major change.
    expect(APX_ERROR_CODES).to.deep.equal([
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
    ]);
  });

  it('has no duplicates', () => {
    expect(new Set(APX_ERROR_CODES).size).to.equal(APX_ERROR_CODES.length);
  });
});

describe('getErrorCause', () => {
  const cause = new Error('disk full');

  it('returns the cause carried in data', () => {
    const writeFailed = new ApxError('write-failed', 'Failed', { absolutePath: '/tmp/A.cls', cause });
    const describeFailed = new ApxError('describe-failed', 'Failed', { sobject: 'Account', cause: 'timeout' });
    expect(getErrorCause(writeFailed)).to.equal(cause);
    expect(getErrorCause(describeFailed)).to.equal('timeout');
  });

  it('returns undefined when cause is absent or undefined', () => {
    expect(getErrorCause(new ApxError('file-exists', 'Exists', { absolutePath: '/tmp/A.cls' }))).to.equal(undefined);
    expect(getErrorCause(new ApxError('describe-failed', 'Failed', { cause: undefined }))).to.equal(undefined);
    expect(getErrorCause(new ApxError('cancelled', 'Cancelled'))).to.equal(undefined);
  });

  it('returns undefined when data is not an object', () => {
    expect(getErrorCause(new ApxError('write-failed', 'Failed', 'cause'))).to.equal(undefined);
    expect(getErrorCause(new ApxError('write-failed', 'Failed', null))).to.equal(undefined);
  });

  it('returns undefined for values that are not an ApxError', () => {
    expect(getErrorCause(Object.assign(new Error('plain'), { data: { cause } }))).to.equal(undefined);
    expect(getErrorCause({ data: { cause } })).to.equal(undefined);
    expect(getErrorCause(null)).to.equal(undefined);
    expect(getErrorCause('write-failed')).to.equal(undefined);
  });

  it('reads a structurally cloned ApxError from another package copy', () => {
    const clone: unknown = structuredClone({
      name: 'ApxError',
      code: 'write-failed',
      message: 'Failed',
      data: { cause: 'disk full' },
    });
    expect(getErrorCause(clone)).to.equal('disk full');
  });
});

describe('isOptionsValidationError', () => {
  const validationError = (): unknown => {
    const result = deadOptionsSchema.safeParse(null);
    if (result.success) throw new Error('Expected validation to fail');
    return result.error;
  };

  it('recognizes a validation failure from an exported schema', () => {
    expect(isOptionsValidationError(validationError())).to.equal(true);
    expect(() => deadOptionsSchema.parse(null))
      .to.throw()
      .that.satisfies(isOptionsValidationError);
  });

  it('recognizes a structurally cloned error from another package copy', () => {
    const clone: unknown = structuredClone({ name: 'ZodError', issues: [{ message: 'first' }, { message: 'second' }] });
    expect(isOptionsValidationError(clone)).to.equal(true);
    expect(describeError(clone)).to.deep.equal({ title: 'first', detail: 'second' });
  });

  it('rejects other values', () => {
    expect(isOptionsValidationError(new Error('plain'))).to.equal(false);
    expect(isOptionsValidationError(new ApxError('cancelled', 'Cancelled'))).to.equal(false);
    expect(isOptionsValidationError({ name: 'ZodError' })).to.equal(false);
    expect(isOptionsValidationError({ name: 'ZodError', issues: 'bad' })).to.equal(false);
    expect(isOptionsValidationError({ name: 'ZodError', issues: [null] })).to.equal(false);
    expect(isOptionsValidationError({ issues: [{ message: 'unnamed' }] })).to.equal(false);
    expect(isOptionsValidationError('ZodError')).to.equal(false);
    expect(isOptionsValidationError(null)).to.equal(false);
  });
});
