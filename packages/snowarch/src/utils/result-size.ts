// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * A hard ceiling on what one tool result may put into a client's context.
 *
 * P-27: a `snow_core_records_query` against a large table returned every record the instance
 * gave back, serialised in full. A single call could carry hundreds of thousands of characters
 * into the conversation, and the caller had no way to know it had happened — the result looked
 * exactly like a small one, only longer. Everything here exists to make the opposite true: the
 * output is never over the cap, and when it was cut the result SAYS so, in a field the caller
 * can branch on rather than a sentence it has to read.
 *
 * The two cutting strategies are not interchangeable. A records-shaped result is a LIST, and
 * dropping whole records from the end leaves valid JSON the caller can still parse and use.
 * Everything else is cut as text, which does not, and that is the point of preferring the
 * first: a string cut through a JSON document produces something no caller can do anything
 * with except notice the marker.
 */

import { cutPage, isPageOf, type ListPage } from './list-page.js';

/** Used when neither the request `_meta` nor `SNOW_MAX_RESULT_CHARS` says otherwise. */
export const DEFAULT_MAX_RESULT_CHARS = 100_000;

/**
 * The `_meta` field name the MCP client uses to state its own ceiling.
 *
 * Named FIELD rather than KEY deliberately: as `META_CAP_KEY` the line read as
 * `<something>_KEY = '<slash-separated string>'` and gitleaks' `generic-api-key` rule flagged
 * it as a credential. It is a field name in a request, not a key — and a fingerprint entry in
 * `.gitleaksignore` would have been pinned to the commit sha and needed re-adding after every
 * rebase, so the name is the fix rather than the suppression.
 */
export const META_CAP_FIELD = 'anthropic/maxResultSizeChars';

export interface CappedResult {
  /** The text to return. Never longer than the cap. */
  text: string;
  /** Whether anything was removed — the caller's own signal, not a guess from the length. */
  truncated: boolean;
  /** 'records' if whole records were dropped, 'chars' for the text cut, null if untouched. */
  strategy: 'records' | 'chars' | null;
}

/**
 * The ceiling for one call: the client's `_meta` if it named a positive number, else the
 * environment, else the default.
 *
 * A non-positive or non-numeric `_meta` value falls through rather than being honoured. A cap
 * of 0 or -1 would mean "return nothing", which no client can have meant, and a NaN from a
 * string like "100k" would silently make every comparison false and disable capping entirely —
 * the one outcome this module exists to prevent.
 */
export function resolveCap(meta?: unknown, env: NodeJS.ProcessEnv = process.env): number {
  const fromMeta = (meta as Record<string, unknown> | undefined)?.[META_CAP_FIELD];
  if (typeof fromMeta === 'number' && Number.isFinite(fromMeta) && fromMeta > 0) {
    return Math.floor(fromMeta);
  }

  const raw = env.SNOW_MAX_RESULT_CHARS;
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
    // A malformed value is worth saying out loud: silently using the default would look
    // identical to the variable working, and the operator would never learn it did nothing.
    console.error(`[WARN] SNOW_MAX_RESULT_CHARS="${raw}" is not a positive number. `
      + `Using ${DEFAULT_MAX_RESULT_CHARS}.`);
  }
  return DEFAULT_MAX_RESULT_CHARS;
}

/**
 * The longest list of an answer, and the name it stands under. ARC-09-C329: this was `records` alone, so a list that its tool calls
 * `stories` or `columns` was cut as text, in the middle of a row.
 */
function longestList(result: unknown): { key: string; rows: unknown[] } | null {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const lists = Object.entries(result).filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]) && entry[1].length > 0 && entry[0] !== 'warnings')
    .map(([key, rows]) => ({ key, rows, size: serialise(rows).length }));
  return lists.reduce<typeof lists[number] | null>((longest, list) => (longest && longest.size >= list.size ? longest : list), null);
}

const serialise = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));

function cutText(text: string, cap: number): string {
  const marker = `… [truncated at ${cap} chars]`;
  if (cap <= marker.length) return marker.slice(0, cap);
  return text.slice(0, cap - marker.length) + marker;
}

/**
 * Fit a tool result under `cap`.
 *
 * A result already under the cap is returned untouched, with NO `truncated` key added — a
 * caller checking `if (result.truncated)` must not have to distinguish false from absent, and
 * a small result that grew a new field would change the shape of every ordinary response to
 * describe something that did not happen.
 */
export function capResult(result: unknown, cap: number): CappedResult {
  const full = serialise(result);
  if (full.length <= cap) return { text: full, truncated: false, strategy: null };

  const list = longestList(result);
  if (list) {
    const { key, rows } = list;
    const rest = Object.fromEntries(Object.entries(result as object).filter(([name]) => name !== key));
    // The page describes the first list of an answer; a second one has a description of its own beside it.
    const firstKey = Object.entries(result as object).find(([, v]) => Array.isArray(v))?.[0];
    const page = key === firstKey && isPageOf(rest, rows) ? rest as unknown as ListPage : null;
    // Drop from the END and re-serialise, because the envelope below is itself part of the
    // budget: computing a record count from the oversized text and slicing to it produces
    // something over the cap once `truncated`, `returned`, `total_fetched` and `hint` are
    // added. Binary search rather than a linear walk — a 50k-record result would otherwise
    // serialise 50k times.
    // ARC-09-C329: an answer that describes its page describes the rows that are left, and the next page begins after them. The
    // rows stand last: what a reader has to know about them comes first.
    // ARC-09-C329: the advice for a list that is read is wrong for one of things that were done. A number to go on from counted the rows that are cut now.
    const { next_offset: wentOn, ...others } = rest as { next_offset?: unknown };
    const hint = (kept: number): string => (page || key === 'records' ? 'Narrow the query or lower `limit`; the dropped records were taken from the end.'
      : `The last ${rows.length - kept} of ${rows.length} entries of \`${key}\` are not shown. What was done is done: do not send the call again to see them, read the records.`
        + (wentOn === undefined ? '' : ' To read on, repeat the call with a smaller limit and the same offset.'));
    const envelope = (kept: number): string => serialise({
      ...(page ? cutPage(page, kept) : { ...others, truncated: true, cut_list: key }),
      returned: kept,
      total_fetched: rows.length,
      hint: hint(kept),
      [key]: rows.slice(0, kept),
    });

    let lo = 1;               // with no row left the answer would read as "none", and the next page would be this one again
    let hi = rows.length - 1; // the full set is already known not to fit
    let best: string | null = null;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const candidate = envelope(mid);
      if (candidate.length <= cap) { best = candidate; lo = mid + 1; }
      else hi = mid - 1;
    }
    // Not even one row fits: the text cut below keeps the one promise this function makes — never
    // over the cap — and shows the beginning of that row.
    if (best !== null) return { text: best, truncated: true, strategy: 'records' };
  }

  return { text: cutText(full, cap), truncated: true, strategy: 'chars' };
}
