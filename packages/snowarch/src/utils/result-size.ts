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

const serialise = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));

function cutText(text: string, cap: number): string {
  const marker = `… [truncated at ${cap} chars]`;
  if (cap <= marker.length) return marker.slice(0, cap);
  return text.slice(0, cap - marker.length) + marker;
}

/** Whether this call wrote something, for the words under a cut answer: not in a dry run, and not when a batch only read. */
export function wroteSomething(tool: { name: string; mutates: boolean } | undefined, args: unknown, answer: unknown): boolean {
  const { dry_run: dry, action } = (answer ?? {}) as { dry_run?: unknown; action?: unknown };
  if (!tool?.mutates || dry === true || action === 'dry_run') return false;
  const operations = (args as { operations?: unknown } | null | undefined)?.operations;
  return !Array.isArray(operations) || operations.some((op: { method?: unknown } | null) => String(op?.method).toUpperCase() !== 'GET');
}

/**
 * Fit a tool result under `cap`.
 *
 * A result already under the cap is returned untouched, with NO `truncated` key added — a
 * caller checking `if (result.truncated)` must not have to distinguish false from absent, and
 * a small result that grew a new field would change the shape of every ordinary response to
 * describe something that did not happen.
 */
export function capResult(result: unknown, cap: number, mutates = false): CappedResult {
  const full = serialise(result);
  if (full.length <= cap) return { text: full, truncated: false, strategy: null };

  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const entries = Object.entries(result);
    // The list of a page is the first one that holds records: names of tables, and filters that were not checked, stand in lists of words before it.
    const first = entries.find(([, v]) => Array.isArray(v) && v.some((x) => typeof x === 'object' && x !== null))?.[0];
    // `warnings` is the first named key on purpose, and is never cut.
    const lists = entries.filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]) && entry[1].length > 1 && entry[0] !== 'warnings')
      .map(([key, rows]) => ({ key, rows, size: serialise(rows).length })).sort((a, b) => b.size - a.size);
    // ARC-09-C329: this was `records` alone, so a list that its tool calls `stories` was cut as text, in the middle of a row. The longest list is cut from its end; when one
    // row of it is still too much, the next longest is cut too. With no row left the answer would read as "none".
    const keep = new Map<string, number>();
    for (const { key, rows } of lists) {
      const envelope = (kept: number): string => {
        const cut = new Map([...keep, [key, kept]]);
        const rest = Object.fromEntries(entries.filter(([name]) => !cut.has(name)));
        const pageRows = first === undefined ? undefined : (result as Record<string, unknown[]>)[first]!;
        const isPage = first !== undefined && cut.has(first) && isPageOf(Object.fromEntries(entries.filter(([name]) => name !== first)), pageRows!);
        const described = isPage ? cutPage(rest as unknown as ListPage, cut.get(first!)!) : { ...rest, truncated: true };
        // A number to go on from that is no page's counted the rows that are cut now.
        if (!isPage && first !== undefined && cut.has(first)) delete (described as { next_offset?: unknown }).next_offset;
        const [only] = cut.size === 1 ? [...cut] : [];
        // A page, and a list that is called `records`, need no name for what was cut.
        const plainly = only !== undefined && (isPage || only[0] === 'records');
        const missing = [...cut].map(([name, n]) => `the last ${(result as Record<string, unknown[]>)[name]!.length - n} of ${(result as Record<string, unknown[]>)[name]!.length} entries of \`${name}\``);
        return serialise({
          ...described,
          ...(plainly ? {} : { cut_list: only ? only[0] : [...cut.keys()] }),
          returned: only ? only[1] : Object.fromEntries(cut),
          total_fetched: only ? (result as Record<string, unknown[]>)[only[0]]!.length : Object.fromEntries([...cut.keys()].map((name) => [name, (result as Record<string, unknown[]>)[name]!.length])),
          hint: mutates ? `Not shown: ${missing.join(' and ')}. What was done is done: do not send the call again to see them, read the records.`
            : `Narrow the query or lower \`limit\`; the dropped records were taken from the end${plainly ? '' : ` (not shown: ${missing.join(' and ')})`}.`,
          ...Object.fromEntries([...cut].map(([name, n]) => [name, (result as Record<string, unknown[]>)[name]!.slice(0, n)])),
        });
      };
      // Binary search: a list of 50,000 rows would otherwise be written 50,000 times.
      let lo = 1;
      let hi = rows.length - 1;
      let best: string | null = null;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const candidate = envelope(mid);
        if (candidate.length <= cap) { best = candidate; lo = mid + 1; } else hi = mid - 1;
      }
      if (best !== null) return { text: best, truncated: true, strategy: 'records' };
      keep.set(key, 1);
    }
  }

  return { text: cutText(full, cap), truncated: true, strategy: 'chars' };
}
