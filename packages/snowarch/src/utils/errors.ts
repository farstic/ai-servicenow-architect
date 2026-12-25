// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import type { ErrorCodeName } from '../errors/codes.js';

/**
 * `code` is the registry's union, not `string`.
 *
 * A code reaches a user attached to a remedy, or it reaches them naked. Typing it means a literal
 * nobody registered is a compile error at the throw site — where the author is — rather than a
 * string that arrives in a session with nothing to do about it. The registry scan in
 * `tests/errors/codes.test.ts` is the second, independent check, because a type can be widened by
 * accident and a scan notices when it has been.
 */
export class ServiceNowError extends Error {
  constructor(
    message: string,
    public code: ErrorCodeName,
    public details?: unknown
  ) {
    super(message);
    this.name = 'ServiceNowError';
  }
}

/**
 * Whether this is the error of a change that nobody here knows the end of: it got no answer, or one that does not say what was done.
 * The client sets the mark (ARC-09-C332); its sentence tells the reader, and this tells the code that would send the change again.
 */
export const mayBeDone = (error: unknown): boolean => (error as { mayBeDone?: unknown } | null | undefined)?.mayBeDone === true;

/** Sets that mark on an error; with `because`, only when the error that it stands for has it. */
export const markMayBeDone = <E extends object>(error: E, because: unknown = { mayBeDone: true }): E =>
  (mayBeDone(because) ? Object.assign(error, { mayBeDone: true }) : error);
