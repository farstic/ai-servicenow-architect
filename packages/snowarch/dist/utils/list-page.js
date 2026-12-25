import { ServiceNowError } from './errors.js';
const HIDDEN = '. Fewer rows came than the instance counts: this account may not read some of them. '
    + 'An empty page does not mean that there are none.';
const notChecked = (parts) => `. Not checked whether the instance could read this part of the filter: ${parts.map((part) => `"${part}"`).join(', ')}. It leaves out what it cannot read`;
function sentence({ count, total, truncated, next_offset, rows_left_out, read_from, filter_not_checked }) {
    const more = total !== null && next_offset !== undefined ? `${total - next_offset} more match`
        : truncated ? 'more match' : 'the instance did not say how many there are; there may be more';
    const readOn = `: read on with offset ${next_offset} (snow_core_records_query, table and query as in read_from)`;
    return `Found ${count} record(s) in "${read_from.table}"${next_offset === undefined ? '' : `; ${more}${readOn}`}${rows_left_out ? HIDDEN : ''}${filter_not_checked ? notChecked(filter_not_checked) : ''}`;
}
/**
 * The description of one page. The instance applies the limit before its access rules and says to go on at offset + limit
 * (`markdown/api-reference/rest-apis/c_TableAPI.md:276, 305`), so the rows that came say nothing about where the next page begins,
 * and without a total nothing about the end: neither a short page nor an empty one is the last.
 */
export function describePage({ count, total, limit, offset, table, query, filter_not_checked }) {
    const next = offset + limit;
    const truncated = total === null ? null : next < total;
    const page = {
        count, total, limit, offset, truncated,
        ...(truncated === false ? {} : { next_offset: next }),
        ...(total !== null && count < Math.min(limit, total - offset) ? { rows_left_out: true } : {}),
        read_from: { table, query },
        ...(filter_not_checked ? { filter_not_checked } : {}),
    };
    return { ...page, summary: sentence(page) };
}
/** The same page when only the first `kept` of its rows are passed on. It may show a row twice, and never leaves one out. */
export function cutPage(page, kept) {
    const cut = { ...page, count: kept, truncated: true, next_offset: page.offset + kept };
    return { ...cut, summary: sentence(cut) };
}
/** Whether an answer is a page whose rows stand in `rows`. */
export function isPageOf(answer, rows) {
    return answer.count === rows.length && typeof answer.offset === 'number' && typeof answer.read_from === 'object' && answer.read_from !== null;
}
/**
 * What is thrown when the page that should hold one record holds none. A record that the instance counts and does not hand over is there:
 * told that it is not, the reader creates it a second time.
 */
export function nothingCame({ rows_left_out, total, read_from }, notFound) {
    if (!rows_left_out)
        return new ServiceNowError(notFound, 'NOT_FOUND');
    return new ServiceNowError(`The instance counts ${total} record(s) in "${read_from?.table}" for ${read_from?.query}, and none came: this account may not `
        + `read ${total === 1 ? 'it' : 'at least the first of them'}. That is not "not found".`, 'INSUFFICIENT_PRIVILEGES');
}
/** The page alone, for an answer that holds a figure or a part made from its rows. */
export function pageOf({ records: _, ...page }) {
    return page;
}
/** The answer of a list whose rows have a name of the tool's own: what the tool adds, then the page, and the rows last. */
export function listAnswer(resp, key, own) {
    const { records, ...page } = resp;
    return { ...own, ...page, [key]: records };
}
