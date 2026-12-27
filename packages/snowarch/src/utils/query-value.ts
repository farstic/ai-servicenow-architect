// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.

import { ServiceNowError } from './errors.js';

/**
 * ARC-09-C354 — a word of the caller's as it stands in a condition that a tool builds. A caret separates the conditions of a query, and `^^` is one in a value
 * (`markdown/api-reference/server-api-reference/GlideStringUtilScopedAPI.md:145-166`): with `x^NQactive=false` in a search word the tool's own `active=true` held for the
 * first part only. An argument that is an encoded query stays as it was given; `inEveryPart` (src/servicenow/client.ts) puts the tool's conditions into its parts.
 */
export const inQuery = (value: unknown): string => String(value).replaceAll('^', '^^');

/** The name of a column as it stands in a condition, a sort or a group. No name has a caret, and an escaped one would be another name, so it is refused. */
export function columnName(name: unknown): string {
  if (String(name).includes('^')) throw new ServiceNowError(`"${String(name).slice(0, 80)}" is no name of a column: ^ separates the conditions of a query. Nothing was read.`, 'INVALID_REQUEST');
  return String(name);
}

/** Every word of the search has to stand in one of the columns, in any order: as one phrase, "reset password" did not find "Password reset" (ARC-09-C350). */
export const wordsIn = (text: unknown, columns: string[]): string =>
  String(text).trim().split(/\s+/).map((one) => columns.map((column) => `${column}LIKE${inQuery(one)}`).join('^OR')).join('^');
