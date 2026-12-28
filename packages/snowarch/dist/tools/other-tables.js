// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C347 — records that stand in another table than their name says: behind a link table, or in the table of an older and of a newer product.
 *
 * An instance leaves out a condition on a column that is not there. "The contracts of this asset" were all contracts, because the link between the two stands in a
 * table of its own. Pages print those tables and not their columns, so the dictionary of the instance says which column points to what.
 */
import { inQuery } from '../utils/query-value.js';
import { ServiceNowError } from '../utils/errors.js';
import { pageOf } from '../utils/list-page.js';
import { textOf, mustShow } from '../utils/record-values.js';
import { portions } from './item-by-item.js';
import { NOTHING_READ } from './states.js';
/** What an instance says of a table that it does not have, or does not show: such an answer is no fault of the caller's. */
const NO_TABLE = ['INSUFFICIENT_PRIVILEGES', 'INVALID_REQUEST', 'NOT_FOUND'];
const isNoTable = (e) => e instanceof ServiceNowError && NO_TABLE.includes(e.code);
/** A link can point to a class that extends the one that was asked for: an application service is a service (`markdown/api-reference/rest-apis/application-service-api.md:395`). */
const CLASSES_OF = { cmdb_ci_service: ['cmdb_ci_service', 'cmdb_ci_service_auto', 'cmdb_ci_service_discovered'] };
/** The columns of `table` that point to each of `targets`, one for each. `way` is what the caller can do without them. */
export async function pointsTo(client, table, targets, way) {
    let why = 'its dictionary does not show which columns those are';
    try {
        const { records } = await client.queryRecords({ table: 'sys_dictionary', query: `name=${table}^internal_type=reference`, fields: 'element,reference', limit: 100 });
        const columns = targets.map((target) => records.filter(({ reference }) => (CLASSES_OF[target] ?? [target]).includes(textOf(reference))).map(({ element }) => textOf(element)).filter(Boolean));
        if (columns.every((found) => found.length === 1))
            return columns.map((found) => found[0]);
    }
    catch (e) {
        if (!isNoTable(e))
            throw e;
        why = `its dictionary could not be read (${e.code})`;
    }
    throw new ServiceNowError(`The link to ${targets.join(' and ')} stands in columns of "${table}" of this instance, and ${why}. ${way}`, 'INVALID_REQUEST');
}
/** The sys_ids that a link table ties to one record. More than one query can name, or some that do not come, would make a list that leaves some out. */
export async function linkedTo(client, table, [from, to], sysId, called, way) {
    const page = await client.queryRecords({ table, query: `${from}=${inQuery(sysId)}`, fields: to, limit: 1_000 });
    // A column that a field rule hides would make an empty list of rows that came.
    mustShow(page.records, table, [to]);
    const ids = [...new Set(page.records.map((link) => textOf(link[to])).filter(Boolean))];
    if (page.rows_left_out) {
        throw new ServiceNowError(`The instance counts ${page.total} links to ${called} and shows this account ${page.count}, so a list by it would leave some out. ${way}`, 'INSUFFICIENT_PRIVILEGES');
    }
    if (page.truncated || portions(ids).length > 1)
        throw new ServiceNowError(`${page.total ?? ids.length} records are linked to ${called}, more than one query can name: read "${table}" with snow_core_records_query, ${from}=${sysId}. ${way}`, 'INVALID_REQUEST');
    return ids;
}
/**
 * The records of an older and of a newer table under one key, each with the table that it stands in. A table that the instance does not have, or that this account may
 * not read, is told in `not_read`; when that is all of them, it is the error.
 */
export async function fromEach(client, key, sources, limit) {
    const rows = [];
    const pages = {};
    const not_read = {};
    let first;
    for (const { table, is, query } of sources) {
        try {
            const page = await client.queryRecords({ table, limit, ...await query(client) });
            pages[table] = pageOf(page);
            rows.push(...page.records.map((record) => ({ record_table: table, record_is: is, ...record })));
        }
        catch (e) {
            if (!isNoTable(e))
                throw e;
            not_read[table] = e.message;
            first ??= e;
        }
    }
    if (first && Object.keys(pages).length === 0)
        throw first;
    const totals = Object.entries(pages).map(([table, page]) => `${page.count} of ${page.total ?? 'an unknown number'} in "${table}"`);
    // `summary` of a page has the sentence as well, and it stands below, where nobody looks for it.
    const own = Object.entries(pages).flatMap(([table, page]) => (page.condition_left_out ? [` ${page.condition_left_out.join(', ')} was left out for "${table}": the instance does not filter it by that column, so inactive records may be among these.`] : []));
    return {
        summary: `${totals.join(', ')}.${own.join('')}${Object.keys(not_read).length > 0 ? ` Not read: ${Object.keys(not_read).join(', ')}.` : ''}`,
        count: rows.length, pages_read: pages, ...(Object.keys(not_read).length > 0 ? { not_read } : {}), [key]: rows,
    };
}
/** The first of `columns` that the table has. No page prints under which name the title of a Platform Analytics record stands. */
export async function firstColumn(client, table, columns) {
    let last;
    for (const column of columns) {
        try {
            await client.checkField(table, column);
            await client.confirmNothing(table, column);
            return column;
        }
        catch (e) {
            if (!(e instanceof ServiceNowError) || e.code !== 'INVALID_REQUEST')
                throw e;
            last = e;
        }
    }
    throw last;
}
/** A record that stands in one of these tables, looked for in their order. */
export async function inOneOf(client, tables, sysId) {
    let last;
    for (const table of tables) {
        try {
            return { table, record: await client.getRecord(table, sysId) };
        }
        catch (e) {
            if (!isNoTable(e))
                throw e;
            last = e;
        }
    }
    throw last instanceof ServiceNowError ? new ServiceNowError(`Neither ${tables.join(' nor ')} shows this account a record ${sysId}. ${last.message.replace(/\.?$/, '.')} ${NOTHING_READ}`, last.code) : last;
}
