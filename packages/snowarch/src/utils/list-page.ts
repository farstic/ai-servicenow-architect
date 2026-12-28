// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C329 — one way to answer a list: how many came, how many there are, and where to read on.
 *
 * A page that says only its own length is taken for the whole list. `queryRecords` describes every page it reads, so a tool that
 * passes its answer on has said it; a tool with a name of its own for the rows, or with a figure made from them, uses the two
 * helpers below.
 */
import type { QueryRecordsResponse } from '../servicenow/types.js';
import { ServiceNowError } from './errors.js';

/** What a list says beside its rows. */
export interface ListPage {
  /** The rows in this answer. */
  count: number;
  /** How many the query matches; null when the instance did not say. */
  total: number | null;
  limit: number;
  offset: number;
  /** More match beyond this page; null when the instance did not say how many there are. */
  truncated: boolean | null;
  /** Where the next page begins; absent at the end of the list. */
  next_offset?: number;
  rows_left_out?: true;
  /** The table and the query that were sent, the sort included. */
  read_from: { table: string; query: string | null };
  /** The parts of the caller's filter that could not be checked (ARC-09-C344). */
  filter_not_checked?: string[];
  /** The conditions of the tool's own that were not sent (ARC-09-C349). */
  condition_left_out?: string[];
  /** The conditions with a word that was sent as it was given (ARC-09-C346). */
  word_not_checked?: string[];
  /** All of this in one sentence. */
  summary: string;
}

const HIDDEN = '. Fewer rows came than the instance counts: this account may not read some of them. '
  + 'An empty page does not mean that there are none.';

const notChecked = (parts: string[]): string => `. Not checked whether the instance could read this part of the filter: ${
  parts.map((part) => `"${part}"`).join(', ')}. It leaves out what it cannot read`;

/** Such a condition only ever says which records are active. */
const leftOut = (conditions: string[]): string => `. ${conditions.join(', ')}, which this tool adds by itself, was left out: the table has no such column, or this `
  + 'account may not filter by it. Inactive records may be among these';

/** For a figure as well, which has no page. */
export const wordNotChecked = (conditions: readonly string[]): string => `${conditions.join(', ')} was sent as it was given and not checked: the instance shows this `
  + 'account no choices of that field, or not all of them. An empty answer may come from the word';

function sentence({ count, total, truncated, next_offset, rows_left_out, read_from, filter_not_checked, condition_left_out, word_not_checked }: Omit<ListPage, 'summary'>): string {
  const more = total !== null && next_offset !== undefined ? `${total - next_offset} more match`
    : truncated ? 'more match' : 'the instance did not say how many there are; there may be more';
  const readOn = `: read on with offset ${next_offset} (snow_core_records_query, table and query as in read_from)`;
  return `Found ${count} record(s) in "${read_from.table}"${next_offset === undefined ? '' : `; ${more}${readOn}`}${rows_left_out ? HIDDEN : ''}${
    filter_not_checked ? notChecked(filter_not_checked) : ''}${condition_left_out ? leftOut(condition_left_out) : ''}${
    word_not_checked ? `. ${wordNotChecked(word_not_checked)}` : ''}`;
}

/**
 * The description of one page. The instance applies the limit before its access rules and says to go on at offset + limit
 * (`markdown/api-reference/rest-apis/c_TableAPI.md:276, 305`), so the rows that came say nothing about where the next page begins,
 * and without a total nothing about the end: neither a short page nor an empty one is the last.
 */
export function describePage({ count, total, limit, offset, table, query, filter_not_checked, word_not_checked }:
{ count: number; total: number | null; limit: number; offset: number; table: string; query: string | null; filter_not_checked?: string[]; word_not_checked?: string[] }): ListPage {
  const next = offset + limit;
  const truncated = total === null ? null : next < total;
  const page = {
    count, total, limit, offset, truncated,
    ...(truncated === false ? {} : { next_offset: next }),
    ...(total !== null && count < Math.min(limit, total - offset) ? { rows_left_out: true as const } : {}),
    read_from: { table, query },
    ...(filter_not_checked ? { filter_not_checked } : {}),
    ...(word_not_checked?.length ? { word_not_checked } : {}),
  };
  return { ...page, summary: sentence(page) };
}

/** The same page of a query that was sent without these conditions of the tool's own. */
export function withoutOwn<Page extends QueryRecordsResponse>(page: Page, conditions: string[]): Page {
  const said = { ...page, condition_left_out: conditions };
  return { ...said, summary: sentence(said as unknown as ListPage) };
}

/** The same page when only the first `kept` of its rows are passed on. It may show a row twice, and never leaves one out. */
export function cutPage(page: ListPage, kept: number): ListPage {
  const cut = { ...page, count: kept, truncated: true, next_offset: page.offset + kept };
  return { ...cut, summary: sentence(cut) };
}

/** Whether an answer is a page whose rows stand in `rows`. */
export function isPageOf(answer: Record<string, unknown>, rows: unknown[]): boolean {
  return answer.count === rows.length && typeof answer.offset === 'number' && typeof answer.read_from === 'object' && answer.read_from !== null;
}

/**
 * What is thrown when the page that should hold one record holds none. A record that the instance counts and does not hand over is there:
 * told that it is not, the reader creates it a second time.
 */
export function nothingCame({ rows_left_out, total, read_from }: Pick<QueryRecordsResponse, 'total' | 'read_from' | 'rows_left_out'>, notFound: string): ServiceNowError {
  if (!rows_left_out) return new ServiceNowError(notFound, 'NOT_FOUND');
  return new ServiceNowError(`The instance counts ${total} record(s) in "${read_from?.table}" for ${read_from?.query}, and none came: this account may not `
    + `read ${total === 1 ? 'it' : 'at least the first of them'}. That is not "not found".`, 'INSUFFICIENT_PRIVILEGES');
}

/** The page alone, for an answer that holds a figure or a part made from its rows. */
export function pageOf({ records: _, ...page }: QueryRecordsResponse): Omit<QueryRecordsResponse, 'records'> {
  return page;
}

/** The answer of a list whose rows have a name of the tool's own: what the tool adds, then the page, and the rows last. */
export function listAnswer<Own extends object>(resp: QueryRecordsResponse, key: string, own?: Own):
Own & Omit<QueryRecordsResponse, 'records'> & Record<string, unknown> {
  const { records, ...page } = resp;
  return { ...own, ...page, [key]: records } as Own & Omit<QueryRecordsResponse, 'records'> & Record<string, unknown>;
}
