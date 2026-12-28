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
    read_from: {
        table: string;
        query: string | null;
    };
    /** The parts of the caller's filter that could not be checked (ARC-09-C344). */
    filter_not_checked?: string[];
    /** The conditions of the tool's own that were not sent (ARC-09-C349). */
    condition_left_out?: string[];
    /** The conditions with a word that was sent as it was given (ARC-09-C346). */
    word_not_checked?: string[];
    /** All of this in one sentence. */
    summary: string;
}
/** For a figure as well, which has no page. */
export declare const wordNotChecked: (conditions: readonly string[]) => string;
/**
 * The description of one page. The instance applies the limit before its access rules and says to go on at offset + limit
 * (`markdown/api-reference/rest-apis/c_TableAPI.md:276, 305`), so the rows that came say nothing about where the next page begins,
 * and without a total nothing about the end: neither a short page nor an empty one is the last.
 */
export declare function describePage({ count, total, limit, offset, table, query, filter_not_checked, word_not_checked }: {
    count: number;
    total: number | null;
    limit: number;
    offset: number;
    table: string;
    query: string | null;
    filter_not_checked?: string[];
    word_not_checked?: string[];
}): ListPage;
/** The same page of a query that was sent without these conditions of the tool's own. */
export declare function withoutOwn<Page extends QueryRecordsResponse>(page: Page, conditions: string[]): Page;
/** The same page when only the first `kept` of its rows are passed on. It may show a row twice, and never leaves one out. */
export declare function cutPage(page: ListPage, kept: number): ListPage;
/** Whether an answer is a page whose rows stand in `rows`. */
export declare function isPageOf(answer: Record<string, unknown>, rows: unknown[]): boolean;
/**
 * What is thrown when the page that should hold one record holds none. A record that the instance counts and does not hand over is there:
 * told that it is not, the reader creates it a second time.
 */
export declare function nothingCame({ rows_left_out, total, read_from }: Pick<QueryRecordsResponse, 'total' | 'read_from' | 'rows_left_out'>, notFound: string): ServiceNowError;
/** The page alone, for an answer that holds a figure or a part made from its rows. */
export declare function pageOf({ records: _, ...page }: QueryRecordsResponse): Omit<QueryRecordsResponse, 'records'>;
/** The answer of a list whose rows have a name of the tool's own: what the tool adds, then the page, and the rows last. */
export declare function listAnswer<Own extends object>(resp: QueryRecordsResponse, key: string, own?: Own): Own & Omit<QueryRecordsResponse, 'records'> & Record<string, unknown>;
