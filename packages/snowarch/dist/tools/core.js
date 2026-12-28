// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Core platform tools – the original 15 tools migrated from tools/index.ts.
 * These are always available (Tier 0).
 */
import { NOTHING_READ, withOwnColumns } from './states.js';
import { inQuery } from '../utils/query-value.js';
import { DEFAULT_MAX_RECORDS, MAX_PAGE } from '../servicenow/client.js';
import { requireForTable, TABLE_SWITCHES } from '../utils/table-family.js';
import { ServiceNowError } from '../utils/errors.js';
import { nothingCame, pageOf } from '../utils/list-page.js';
import { plain } from './atf-author.js';
import { shownOf, textOf } from '../utils/record-values.js';
import { requireCmdbWrite, requireWrite } from '../utils/permissions.js';
import { instanceManager } from '../servicenow/instances.js';
import { currentCapabilities, reloadInstances, serverStatus } from './status.js';
import { tableColumns } from './discovery.js';
import { pointsTo } from './other-tables.js';
import { notOverRest, notOverRestText } from './not-over-rest.js';
import { oneByName, idByName } from './one-record.js';
import { CI, GROUP, RELATIONSHIP_TYPE, USER, withSysIds } from './references.js';
/**
 * ARC-09-C205 — `display_value` on the two read tools, and the one presentation instruction the model gets.
 *
 * The owner's live read returned codes a person cannot read (state 6, priority 3, a group's sys_id), and a second
 * call for the labels. Under `sysparm_display_value=all` every field is { display_value, value }, and a reference adds
 * `link` (the owner's probe, 2026-10-22). The stored value stays the only truth for any logic; the label is for a
 * person reading. Not in the contract, which carries names, gates and `mutates` only, so no generated line moves.
 *
 * ARC-09-C225 — the instruction is the owner's rendering rule of 2026-10-23, its wording measured before and after. It
 * had named choices, references and dates for 'Label (value)'; on the owner's rc.1 sitting the model gave it to the
 * states alone, and the owner chose that rendering as the rule. Under a first wording, "a code hidden behind a word",
 * Sonnet dropped the code from state labels ("Assess" for "Assess (-4)"), so the clause names a choice and its negative
 * codes.
 */
const DISPLAY_VALUE = {
    type: 'string',
    enum: ['false', 'all'],
    description: 'For a list a person will read, pass display_value: \'all\' with `fields`: each field then carries its '
        + 'stored value and its label. A choice whose label hides its code (negative codes too) shows as '
        + '\'Label (value)\' ("Resolved (6)"); a label '
        + 'that already carries the value ("3 - Moderate"), or differs from it only by case ("Normal"), shows once; a '
        + 'reference shows by name, its sys_id only on request; a date shows as its label, with its difference from UTC '
        + 'noted once, not beside each date. A date\'s label is in the format and time zone of the ServiceNow user the '
        + 'server signs in as; its stored value is UTC. Use only the stored value in any query, filter, encoded query or '
        + 'write, never the label. Default \'false\' returns stored values only, as before; \'true\' is refused.',
};
/** Why 'true' is refused: the reason, said where the refusal is. */
const DISPLAY_VALUE_TRUE_REFUSED = 'display_value \'true\' is refused: it returns labels only, without the stored values, '
    + 'and dates in the user\'s time zone that would shift if written back. Pass \'all\' for both.';
/**
 * The request a `display_value` argument asks for, decided before anything is sent: absent, 'false' or false is
 * today's request; 'all' adds `sysparm_display_value=all`; 'true', or true, is refused with its reason; anything
 * else is refused.
 */
function displayValueOf(value) {
    if (value === undefined || value === 'false' || value === false)
        return undefined;
    if (value === 'all')
        return 'all';
    if (value === 'true' || value === true)
        throw new ServiceNowError(DISPLAY_VALUE_TRUE_REFUSED, 'INVALID_REQUEST');
    throw new ServiceNowError('display_value is \'false\' or \'all\'', 'INVALID_REQUEST');
}
export function coreToolManifest() {
    return [
        {
            name: 'snow_core_records_query',
            description: 'Query ServiceNow records with filtering, field selection, pagination, and sorting. The answer says whether there is '
                + 'more, as the answer of every other list does: count is the rows in this answer, total how many the query matches, truncated is '
                + 'true when more remain past this page, and next_offset is where to read on. total and truncated are null when the instance does '
                + 'not say how many there are: then neither a short page nor an empty one is the end, so count the table with the same query '
                + '(snow_perf_table_record_count_read) and read on to that number. rows_left_out is true '
                + 'when fewer rows came than the instance counts: this account may not read some of them. read_from is the table and the query '
                + 'that were sent. A filter or a sort by a column that the table does not have is refused: the instance would leave that part out '
                + 'and answer with the rest. filter_not_checked names the parts that could not be checked.',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name (e.g., "incident", "change_request")' },
                    query: { type: 'string', description: 'Encoded query string (e.g., "active=true^priority=1")' },
                    fields: { type: 'string', description: 'Comma-separated fields to return' },
                    limit: { type: 'number', description: `Max records (default: the instance's maxRecords, ${DEFAULT_MAX_RECORDS} unless the store sets one; max ${MAX_PAGE})` },
                    offset: { type: 'number', description: 'Records to skip before the first one returned (default 0). To read the next page, repeat the call with offset set to this answer\'s next_offset, until the answer has none.' },
                    orderBy: { type: 'string', description: 'Field to sort by. Prefix with "-" for descending' },
                    display_value: DISPLAY_VALUE,
                },
                required: ['table'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_table_schema_read',
            description: 'Read the columns of a table (element, type, label, max_length, mandatory, reference, read_only), the inherited ones too: the same answer as snow_disco_table_discover',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name to inspect' },
                },
                required: ['table'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_record_read',
            description: 'Retrieve complete details of a specific record by sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name' },
                    sys_id: { type: 'string', description: '32-character system ID' },
                    fields: { type: 'string', description: 'Optional comma-separated fields' },
                    display_value: DISPLAY_VALUE,
                },
                required: ['table', 'sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_record_add',
            description: `Create a new record in any ServiceNow table (requires WRITE_ENABLED=true). ${TABLE_SWITCHES}`,
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name (e.g., "incident", "sys_user_preference")' },
                    fields: { type: 'object', description: 'Key-value pairs for the new record fields' },
                },
                required: ['table', 'fields'],
            },
            gate: 'write',
            mutates: true,
        },
        {
            name: 'snow_core_record_modify',
            description: `Update an existing record in any ServiceNow table (requires WRITE_ENABLED=true). ${TABLE_SWITCHES}`,
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name (e.g., "incident", "sys_user_preference")' },
                    sys_id: { type: 'string', description: '32-character system ID of the record to update' },
                    fields: { type: 'object', description: 'Key-value pairs of fields to update' },
                },
                required: ['table', 'sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
        },
        {
            name: 'snow_core_record_remove',
            description: `Delete a record from any ServiceNow table (requires WRITE_ENABLED=true). ${TABLE_SWITCHES}`,
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name' },
                    sys_id: { type: 'string', description: '32-character system ID of the record to delete' },
                },
                required: ['table', 'sys_id'],
            },
            gate: 'write',
            mutates: true,
        },
        {
            name: 'snow_core_user_read',
            description: 'Look up user details by email or username',
            inputSchema: {
                type: 'object',
                properties: {
                    user_identifier: { type: 'string', description: 'Email address or username' },
                },
                required: ['user_identifier'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_group_read',
            description: 'Find assignment group details by name or sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    group_identifier: { type: 'string', description: 'Group name or sys_id' },
                },
                required: ['group_identifier'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_cmdb_ci_query',
            description: 'Search for configuration items (CIs) in the CMDB',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Encoded query (e.g., "sys_class_name=cmdb_ci_server")' },
                    limit: { type: 'number', description: 'Max CIs (default: 10, max: 100)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_cmdb_ci_read',
            description: 'Get complete information about a specific configuration item',
            inputSchema: {
                type: 'object',
                properties: {
                    ci_sys_id: { type: 'string', description: 'System ID of the CI' },
                    fields: { type: 'string', description: 'Optional comma-separated fields' },
                },
                required: ['ci_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_relationships_index',
            description: 'Show parent and child relationships for a CI',
            inputSchema: {
                type: 'object',
                properties: {
                    ci_sys_id: { type: 'string', description: 'System ID of the CI' },
                },
                required: ['ci_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_discovery_schedules_index',
            description: 'List discovery schedules and their run status',
            inputSchema: {
                type: 'object',
                properties: {
                    active_only: { type: 'boolean', description: 'Only show active schedules' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_mid_servers_index',
            description: 'List MID servers and verify they are healthy',
            inputSchema: {
                type: 'object',
                properties: {
                    active_only: { type: 'boolean', description: 'Only show servers with status "Up"' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_active_events_index',
            description: 'List raw events of Event Management (em_event), the newest first. What needs attention stands in alerts (em_alert): read those with snow_core_records_query',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Filter events (e.g., "severity=1")' },
                    limit: { type: 'number', description: 'Max events (default: 10)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_health_dashboard_read',
            description: 'Get CMDB data quality metrics (completeness of server and network CI data)',
            inputSchema: { type: 'object', properties: {}, required: [] },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_service_mapping_summary_read',
            description: 'The CIs that make up a mapped application service (svc_ci_assoc), and beside them the direct relationships of the service record',
            inputSchema: {
                type: 'object',
                properties: {
                    service_sys_id: { type: 'string', description: 'System ID of the application service' },
                },
                required: ['service_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_natural_language_query',
            description: notOverRestText('snow_core_natural_language_query'),
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Plain English query' },
                    limit: { type: 'number', description: 'Max results (default: 10)' },
                },
                required: ['query'],
            },
            gate: 'none',
            mutates: false,
            unsupported: true,
        },
        {
            name: 'snow_core_natural_language_modify',
            description: 'Update a record using natural language (experimental, requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    instruction: { type: 'string', description: 'Natural language update instruction' },
                    table: { type: 'string', description: 'Table name' },
                },
                required: ['instruction', 'table'],
            },
            gate: 'write',
            mutates: true,
        },
        {
            // The three tools below need NO instance: they describe the server's own state, and
            // they are what a session has to fall back on when nothing is configured. Gate `none`
            // and mutates false — ARC-04-S06 formalises those fields on every tool.
            name: 'snow_core_status_read',
            description: "Report the server's own state: mode, which store was used, which instances loaded or were refused, and how many tools are advertised. Needs no instance.",
            inputSchema: { type: 'object', properties: {}, required: [] },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_capabilities_read',
            description: "Report the current instance's preset, flags and effective flags. Never returns a username or a secret.",
            inputSchema: { type: 'object', properties: {}, required: [] },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_instances_reload',
            description: 'Re-read the instance store from disk and re-advertise the tool list. Use after adding an instance in another terminal, instead of restarting.',
            inputSchema: { type: 'object', properties: {}, required: [] },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_instances_index',
            description: 'List all configured ServiceNow instances (multi-instance / multi-customer support)',
            inputSchema: { type: 'object', properties: {}, required: [] },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_instance_switch',
            description: 'Switch the active ServiceNow instance for this session',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Instance name as configured (e.g. "prod", "dev", "customer_a")' },
                },
                required: ['name'],
            },
            gate: 'none',
            // `false`, and this is not an oversight — it is an unresolved gap, raised by ARC-04-S09.
            //
            // It changes no ServiceNow record, so `mutates: true` would break contract test (c)
            // ("a tool that mutates is never ungated") unless it were also given a write gate, and
            // gating it would stop a read-only session from switching instances to READ another one.
            // But `03` S-23 names it among the 14 that must appear in the §2.1 ask-list, and that
            // list is generated from this field — so as things stand, redirecting where every
            // subsequent write lands is the one action that does not prompt.
            //
            // Resolved in ARC-04-S10: `mutates` keeps meaning "changes ServiceNow records" and
            // `sessionMutates` carries the other meaning, so the ask-list generator unions the two
            // (ARC-05-S07) without changing what gate (c) enforces. This is the only tool that
            // declares it — `snow_core_instances_reload` is deliberately left out, because ARC-07's
            // `--resume` depends on it not prompting.
            mutates: false,
            sessionMutates: true,
        },
        {
            name: 'snow_core_current_instance_read',
            description: 'Get the currently active ServiceNow instance name and URL',
            inputSchema: { type: 'object', properties: {}, required: [] },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_ci_relationship_add',
            description: '[Write] Create a relationship between two CMDB Configuration Items, unless the same one is there already (requires CMDB_WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    parent: { type: 'string', description: 'Parent CI: name or sys_id' },
                    child: { type: 'string', description: 'Child CI: name or sys_id' },
                    type: { type: 'string', description: 'Relationship type: name (e.g. "Runs on::Runs") or sys_id' },
                },
                required: ['parent', 'child', 'type'],
            },
            gate: 'cmdb_write',
            mutates: true,
            table: 'cmdb_rel_ci',
        },
        {
            name: 'snow_core_analysis_impact',
            description: 'List the CIs that a change or an outage of a configuration item may affect (impacted), and those that it stands on (depends_on), '
                + 'from the relationships in cmdb_rel_ci, each with its type and its distance. In "Depends on", "Runs on" and '
                + '"Hosted on" the parent stands on the child, so the impact goes from a child to its parents. A CI that any other type '
                + '("Contains", "Manages") ties to this one or to an impacted one stands in connected_direction_not_known. '
                + 'total_impacted is null when there is such a CI, or when a level was not read to its end',
            inputSchema: {
                type: 'object',
                properties: {
                    ci_sys_id: { type: 'string', description: 'CI sys_id to analyze' },
                    depth: { type: 'number', description: 'How many relationships away from the CI to look (default: 2)' },
                },
                required: ['ci_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_core_discovery_scan_exec',
            description: notOverRestText('snow_core_discovery_scan_exec'),
            inputSchema: {
                type: 'object',
                properties: {
                    schedule_id: { type: 'string', description: 'Discovery schedule sys_id to run' },
                    mid_server: { type: 'string', description: 'Optional MID server name' },
                },
                required: ['schedule_id'],
            },
            gate: 'write',
            mutates: true,
            unsupported: true,
        },
    ];
}
/**
 * ARC-09-C178 — the fields a read asked for (`fields`, comma-separated) that no returned record carries. The instance
 * leaves out a field the account may not read, or a Protected script (PN-20); a missing field is not an empty one, so
 * the read names it. The records are passed on as returned.
 */
function notReturned(fields, records) {
    if (typeof fields !== 'string')
        return [];
    const asked = [...new Set(fields.split(',').map((f) => f.trim()).filter((f) => f !== ''))];
    return asked.filter((f) => !records.some((r) => Object.prototype.hasOwnProperty.call(r, f)));
}
/**
 * The answer of a write to a table that the caller names: what was done and where, then the record. A client script has a
 * column `table` of its own, and it stood in the place of the table that was written (ARC-09-C336).
 */
function saidOf(said, written) {
    const { action, table, ...record } = written ?? {};
    const own = Object.fromEntries(Object.entries({ action, table }).filter(([, value]) => value !== undefined));
    return { ...said, ...record, ...(Object.keys(own).length > 0 ? { record_columns: own } : {}) };
}
/** How many relationships are read of one level of a walk. */
const LEVEL_ROWS = 100;
/**
 * The types in which the parent stands on the child. "Parent CI depends on child CI. Meaning that problem/change in the child
 * CI may impact the parent CI" is said of "Depends on" alone
 * (`markdown/servicenow-platform/configuration-management-database-cmdb/c_CIRelationships.md`). For "Runs on" it follows from
 * "to the hosting hardware/VM", and for "Hosted on" from "between an element and its host". No other type is explained so: of
 * "Contains" the page only says that the child is the contained CI.
 */
const STANDS_ON = /^(?:depends on|runs on|hosted on)::/i;
/**
 * The CIs that one CI is connected to in `cmdb_rel_ci`, level by level, each once and at its nearest level: from a child to
 * its parents is the way of an outage, and from a parent to its children is what it stands on. `others` are tied to a CI of
 * the walk by a type that does not say who stands on whom. `notRead` names the levels of which not every relationship was
 * read, the first one beyond the depth included (ARC-09-C349).
 */
async function relatedCis(client, start, from, depth) {
    const found = new Map();
    const others = [];
    const notRead = [];
    const read = async (n, level, at, limit) => {
        const side = at === 'child' ? 'parent' : 'child';
        const resp = await client.queryRecords({ table: 'cmdb_rel_ci', query: `${at}IN${inQuery(level.join(','))}`,
            fields: 'parent,child,type', displayValue: 'all', limit });
        if (resp.truncated !== false || resp.rows_left_out) {
            notRead.push(`level ${n}${at === from ? '' : ', the children of impacted CIs'}: ${resp.count} of ${resp.total ?? 'an unknown number of'} relationships read`);
        }
        const cis = resp.records.map((rel) => ({ sys_id: textOf(rel[side]), name: shownOf(rel[side]), level: n,
            relationship: shownOf(rel.type), through: textOf(rel[at]) })).filter(({ sys_id }) => sys_id !== '' && sys_id !== start);
        others.push(...cis.filter((ci) => !STANDS_ON.test(ci.relationship)).map((ci) => ({ ...ci, side })));
        return cis.filter((ci) => STANDS_ON.test(ci.relationship));
    };
    for (let n = 1, level = [start]; level.length > 0; n += 1) {
        if (n > depth) {
            const beyond = await client.countRecords('cmdb_rel_ci', `${from}IN${inQuery(level.join(','))}`);
            if (beyond > 0)
                notRead.push(`level ${n}: ${beyond} relationship(s), beyond the depth of ${depth}`);
            break;
        }
        const cis = await read(n, level, from, LEVEL_ROWS);
        level = [];
        for (const ci of cis) {
            if (found.has(ci.sys_id))
                continue;
            found.set(ci.sys_id, ci);
            level.push(ci.sys_id);
        }
        // What an impacted CI contains or manages may stop with it. Most of these rows are what it stands on, so more are read.
        if (from === 'child' && level.length > 0)
            await read(n + 1, level, 'parent', 10 * LEVEL_ROWS);
    }
    return { cis: [...found.values()], others, notRead };
}
export async function dispatchCoreAction(client, name, args) {
    switch (name) {
        case 'snow_core_records_query': {
            const params = args;
            if (!params.table)
                throw new ServiceNowError('Table name is required', 'INVALID_REQUEST');
            const displayValue = displayValueOf(args.display_value);
            const { records, ...page } = await client.queryRecords({ ...params, displayValue, asked: true });
            // ARC-09-C178: a field no returned record carries is named; an empty page says nothing about the fields.
            const absent = records.length === 0 ? [] : notReturned(params.fields, records);
            return { ...page, ...(absent.length > 0 ? { fields_not_returned: absent } : {}), records };
        }
        case 'snow_core_table_schema_read':
            if (!args.table)
                throw new ServiceNowError('Table name is required', 'INVALID_REQUEST');
            return await tableColumns(client, args.table);
        case 'snow_core_record_read': {
            const p = args;
            if (!p.table || !p.sys_id)
                throw new ServiceNowError('table and sys_id are required', 'INVALID_REQUEST');
            const displayValue = displayValueOf(args.display_value);
            const record = await client.getRecord(p.table, p.sys_id, p.fields, displayValue);
            const absent = record && typeof record === 'object' ? notReturned(p.fields, [record]) : [];
            return absent.length > 0 ? { ...record, fields_not_returned: absent } : record;
        }
        case 'snow_core_record_add': {
            requireForTable(args.table);
            if (!args.table || !args.fields)
                throw new ServiceNowError('table and fields are required', 'INVALID_REQUEST');
            const created = await client.createRecord(args.table, args.fields);
            return saidOf({ action: 'created', table: args.table }, created);
        }
        case 'snow_core_record_modify': {
            requireForTable(args.table);
            if (!args.table || !args.sys_id || !args.fields)
                throw new ServiceNowError('table, sys_id, and fields are required', 'INVALID_REQUEST');
            const updated = await client.updateRecord(args.table, args.sys_id, args.fields);
            return saidOf({ action: 'updated', table: args.table, sys_id: args.sys_id }, updated);
        }
        case 'snow_core_record_remove': {
            requireForTable(args.table);
            if (!args.table || !args.sys_id)
                throw new ServiceNowError('table and sys_id are required', 'INVALID_REQUEST');
            await client.deleteRecord(args.table, args.sys_id);
            return { action: 'deleted', table: args.table, sys_id: args.sys_id };
        }
        case 'snow_core_user_read':
            if (!args.user_identifier)
                throw new ServiceNowError('user_identifier is required', 'INVALID_REQUEST');
            return await oneByName(client, args.user_identifier, USER);
        case 'snow_core_group_read':
            if (!args.group_identifier)
                throw new ServiceNowError('group_identifier is required', 'INVALID_REQUEST');
            return await oneByName(client, args.group_identifier, GROUP);
        case 'snow_core_cmdb_ci_query':
            return await client.searchCmdbCi(args.query, args.limit);
        case 'snow_core_cmdb_ci_read': {
            const p = args;
            if (!p.ci_sys_id)
                throw new ServiceNowError('ci_sys_id is required', 'INVALID_REQUEST');
            const ci = await client.getCmdbCi(p.ci_sys_id, p.fields);
            return p.fields ? ci : await withOwnColumns(client, 'cmdb_ci', ci);
        }
        case 'snow_core_relationships_index': {
            const p = args;
            if (!p.ci_sys_id)
                throw new ServiceNowError('ci_sys_id is required', 'INVALID_REQUEST');
            return await client.listRelationships(await idByName(client, p.ci_sys_id, CI, NOTHING_READ));
        }
        case 'snow_core_discovery_schedules_index':
            return await client.listDiscoverySchedules(args.active_only);
        case 'snow_core_mid_servers_index':
            return await client.listMidServers(args.active_only);
        case 'snow_core_active_events_index':
            return await client.listActiveEvents(args.query, args.limit);
        case 'snow_core_health_dashboard_read':
            return await client.cmdbHealthDashboard();
        case 'snow_core_service_mapping_summary_read': {
            const p = args;
            if (!p.service_sys_id)
                throw new ServiceNowError('service_sys_id is required', 'INVALID_REQUEST');
            const service = await client.getRecord('cmdb_ci_service', p.service_sys_id);
            const direct = await client.queryRecords({ table: 'cmdb_rel_ci', query: `parent=${p.service_sys_id}^ORchild=${p.service_sys_id}`, fields: 'sys_id,parent,child,type', limit: 1_000 });
            const beside = { direct_relationships_read: pageOf(direct), direct_relationships: direct.records };
            // "binds an application service and a CI" (`markdown/servicenow-platform/configuration-management-database-cmdb/cmdb-tables-details.md:5699`).
            let columns;
            try {
                columns = await pointsTo(client, 'svc_ci_assoc', ['cmdb_ci_service', 'cmdb_ci'], 'The direct relationships of the service are in direct_relationships.');
            }
            catch (e) {
                if (!(e instanceof ServiceNowError) || e.code !== 'INVALID_REQUEST')
                    throw e;
                return { service, related_cis: null, related_cis_count: null, note: `Which CIs make up the service is not known. ${e.message}`, ...beside };
            }
            const [from, ci] = columns;
            const cis = await client.queryRecords({ table: 'svc_ci_assoc', query: `${from}=${p.service_sys_id}`, fields: `${ci},${ci}.name,${ci}.sys_class_name`, orderBy: ci, limit: 1_000 });
            if (cis.count === 0 && !cis.rows_left_out) {
                return { service, related_cis: null, related_cis_count: null, note: 'svc_ci_assoc holds the CIs of mapped application services only and has none for this service, so what it consists of is not '
                        + 'known from there: see direct_relationships.', ...beside };
            }
            const related = cis.records.map((row) => ({ sys_id: plain(row[ci]), name: plain(row[`${ci}.name`]), sys_class_name: plain(row[`${ci}.sys_class_name`]) }));
            return { service, related_cis_count: related.length, ...pageOf(cis), related_cis: related, ...beside };
        }
        case 'snow_core_natural_language_query':
            throw notOverRest('snow_core_natural_language_query');
        case 'snow_core_natural_language_modify':
            requireWrite();
            return await client.naturalLanguageUpdate(args.instruction, args.table);
        case 'snow_core_status_read':
            return serverStatus();
        case 'snow_core_capabilities_read':
            return currentCapabilities();
        case 'snow_core_instances_reload':
            return reloadInstances();
        case 'snow_core_instances_index':
            return {
                current: instanceManager.loadedCount() > 0 ? instanceManager.getCurrentName() : null,
                mode: instanceManager.loadedCount() > 0 ? 'configured' : 'unconfigured',
                instances: instanceManager.listAll(),
                total: instanceManager.listNames().length,
            };
        case 'snow_core_instance_switch':
            if (!args.name)
                throw new ServiceNowError('name is required', 'INVALID_REQUEST');
            instanceManager.switch(args.name);
            return {
                action: 'switched',
                active_instance: instanceManager.getCurrentName(),
                url: instanceManager.getCurrentUrl(),
            };
        case 'snow_core_current_instance_read':
            // Returns a shape rather than throwing when nothing is loaded: this is one of the
            // five tools a session has while unconfigured, and its job is to say so.
            return instanceManager.loadedCount() === 0
                ? { name: null, mode: 'unconfigured', all_instances: [] }
                : {
                    name: instanceManager.getCurrentName(),
                    url: instanceManager.getCurrentUrl(),
                    all_instances: instanceManager.listNames(),
                };
        case 'snow_core_ci_relationship_add': {
            requireCmdbWrite();
            if (!args.parent || !args.child || !args.type)
                throw new ServiceNowError('parent, child, and type are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, { parent: args.parent, child: args.child, type: args.type }, { parent: CI, child: CI, type: RELATIONSHIP_TYPE });
            const which = `${args.parent} -> ${args.child} (${args.type})`;
            // ARC-09-C338: a second row of the same three draws the relationship twice.
            const three = ['parent', 'child', 'type'];
            const page = await client.queryRecords({ table: 'cmdb_rel_ci', query: three.map((column) => `${column}=${data[column]}`).join('^'), limit: 1 });
            const there = page.records.find((row) => three.every((column) => textOf(row[column]).toLowerCase() === data[column].toLowerCase()));
            if (there)
                return { ...there, ...said, action: 'exists', summary: `This CI relationship is there already: ${which}. Nothing was written.` };
            if (page.rows_left_out)
                throw nothingCame(page, '');
            const result = await client.createRecord('cmdb_rel_ci', data);
            return { ...result, ...said, summary: `Created CI relationship: ${which}` };
        }
        case 'snow_core_analysis_impact': {
            if (!args.ci_sys_id)
                throw new ServiceNowError('ci_sys_id is required', 'INVALID_REQUEST');
            const depth = Math.trunc(args.depth) > 0 ? Math.trunc(args.depth) : 2;
            const id = textOf((await oneByName(client, args.ci_sys_id, CI, 'Nothing was read.', 'sys_id,name')).sys_id);
            const up = await relatedCis(client, id, 'child', depth);
            const down = await relatedCis(client, id, 'parent', depth);
            const not_read = [...up.notRead.map((at) => `impacted, ${at}`), ...down.notRead.map((at) => `depends_on, ${at}`)];
            // Below the first level the way down leads through what the CI stands on, and an outage of the CI does not go there.
            const seen = new Set(up.cis.map((ci) => ci.sys_id));
            const connected = [...up.others, ...down.others.filter(({ level }) => level === 1)].sort((a, b) => a.level - b.level)
                .filter(({ sys_id }) => !seen.has(sys_id) && seen.add(sys_id));
            // The first level down shows what else is tied to the CI, so a cut there leaves the impact open as well.
            const open = up.notRead.length + connected.length > 0 || down.notRead.some((at) => at.startsWith('level 1:'));
            // No relationship at all is no figure; and a CI tied to this one in a way that does not say who depends on whom may stand on either side.
            const none = up.cis.length + down.cis.length + connected.length + not_read.length === 0;
            const total_impacted = open || none ? null : up.cis.length;
            const total_depends_on = down.notRead.length > 0 || none || connected.some(({ level }) => level === 1) ? null : down.cis.length;
            const many = (n, total) => (total !== null ? `${n} CI(s)`
                : n > 0 ? `at least ${n} CI(s)` : 'an unknown number of CIs');
            return {
                ci_sys_id: id, depth,
                impacted: up.cis, total_impacted, depends_on: down.cis, total_depends_on, connected_direction_not_known: connected,
                ...(not_read.length > 0 ? { not_read } : {}),
                summary: none
                    ? 'cmdb_rel_ci holds no relationship of this CI that this account can see: what an outage of it affects is not known from the CMDB.'
                    : `A change or an outage of this CI may affect ${many(up.cis.length, total_impacted)}, and it depends on ${many(down.cis.length, total_depends_on)}${not_read.length > 0 ? '; see not_read' : ''}.${connected.length > 0
                        ? ` ${connected.length} CI(s) are connected by another type of relationship, which does not say who affects whom: `
                            + 'see connected_direction_not_known.' : ''}`,
            };
        }
        case 'snow_core_discovery_scan_exec': {
            requireWrite();
            throw notOverRest('snow_core_discovery_scan_exec');
        }
        default:
            return null; // not handled here
    }
}
