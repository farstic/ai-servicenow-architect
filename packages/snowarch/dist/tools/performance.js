import { inEveryPart, validateQuery } from '../servicenow/client.js';
import { activeUnasked } from '../servicenow/own-columns.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { numberOf, shownOf } from '../utils/record-values.js';
import { oneByName, onlySysId } from './one-record.js';
import { columnName, inQuery } from '../utils/query-value.js';
import { SYS_ID } from './one-record.js';
import { firstColumn, fromEach, inOneOf } from './other-tables.js';
/** The refusals that are about the table that was asked for, and not about the instance or the connection. */
const SAID_OF_THE_TABLE = ['INSUFFICIENT_PRIVILEGES', 'NOT_FOUND', 'INVALID_REQUEST', 'VALIDATION_ERROR'];
/** What `breakdown_sys_id` is compared with. */
const ONE_ELEMENT = 'The sys_id of a breakdown (pa_breakdowns), together with element_sys_id: only the scores of that element';
export function performanceToolManifest() {
    return [
        // ── PA Indicators ────────────────────────────────────────────────────────
        {
            name: 'snow_perf_pa_indicators_index',
            description: 'List Performance Analytics (PA) indicators (KPIs) available in the instance',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search indicators by name or description' },
                    category: { type: 'string', description: 'Filter by indicator category' },
                    active: { type: 'boolean', description: 'Filter to active indicators only (default true)' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_perf_pa_indicator_read',
            description: 'Get the record of a Performance Analytics indicator by its exact name or its sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id_or_name: { type: 'string', description: 'Indicator sys_id or exact name' },
                },
                required: ['sys_id_or_name'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_perf_pa_scorecard_read',
            description: 'The latest score of a Performance Analytics indicator, the one before it, and whether it went up or down. Without two scores there is ' +
                'no trend. For the scores of a period: snow_perf_pa_time_series_read. An indicator with a Default time series gives its aggregated values',
            inputSchema: {
                type: 'object',
                properties: {
                    indicator_sys_id: { type: 'string', description: 'PA indicator sys_id' },
                    breakdown_sys_id: {
                        type: 'string',
                        description: ONE_ELEMENT,
                    },
                    element_sys_id: { type: 'string', description: 'With breakdown_sys_id: the sys_id of one element of the breakdown, for example of a group' },
                    include_scores: { type: 'boolean', description: 'Include individual score records (default false)' },
                },
                required: ['indicator_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_perf_pa_time_series_read',
            description: 'The scores of a Performance Analytics indicator over time, the oldest first, or those of one breakdown element. An indicator with a Default time series gives its aggregated values',
            inputSchema: {
                type: 'object',
                properties: {
                    indicator_sys_id: { type: 'string', description: 'PA indicator sys_id' },
                    breakdown_sys_id: { type: 'string', description: ONE_ELEMENT },
                    element_sys_id: { type: 'string', description: 'With breakdown_sys_id: the sys_id of one element of the breakdown, for example of a group' },
                    start_date: {
                        type: 'string',
                        description: 'Start date in YYYY-MM-DD format (default: 30 days ago; with an end_date alone, the first score)',
                    },
                    end_date: { type: 'string', description: 'End date in YYYY-MM-DD format (default: the latest score)' },
                    limit: { type: 'number', description: 'Max data points to return (default 100)' },
                },
                required: ['indicator_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_perf_pa_breakdowns_index',
            description: 'List PA breakdowns (dimensions) available for segmenting indicator data',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search breakdowns by name' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        // ── Dashboards ───────────────────────────────────────────────────────────
        {
            name: 'snow_perf_pa_dashboards_index',
            description: 'List dashboards by name: those of the Platform Analytics experience (par_dashboard) and those of the Core UI (pa_dashboards). record_table says where each stands',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search dashboards by name' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_perf_pa_dashboard_read',
            description: 'Get the record of a dashboard: of the Platform Analytics experience by its sys_id, of the Core UI by its sys_id or its name. Its widgets and tabs are records of their own and are not read',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id_or_name: { type: 'string', description: 'Dashboard sys_id or exact name' },
                },
                required: ['sys_id_or_name'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_perf_homepages_index',
            description: 'List homepage dashboards (CMS content pages used as homepages)',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search by title' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        // ── PA Jobs ──────────────────────────────────────────────────────────────
        {
            name: 'snow_perf_pa_jobs_index',
            description: 'List Performance Analytics data collection jobs and their schedules',
            inputSchema: {
                type: 'object',
                properties: {
                    active: { type: 'boolean', description: 'Filter to active jobs only (default true)' },
                    query: { type: 'string', description: 'Search by name' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_perf_pa_job_read',
            description: 'Get details of a Performance Analytics collection job',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'PA job sys_id' },
                },
                required: ['sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        // ── Dashboard Management ─────────────────────────────────────────────────
        {
            name: 'snow_perf_dashboard_add',
            description: 'Create a new Performance Analytics dashboard (requires WRITE_ENABLED=true). Only its owner and dashboard administrators see it until it is shared.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Dashboard name' },
                    description: { type: 'string', description: 'Brief description of the dashboard' },
                    roles: {
                        type: 'string',
                        description: 'Comma-separated roles. They only restrict who may see a dashboard that is shared, and share it with nobody.',
                    },
                    active: { type: 'boolean', description: 'Activate the dashboard immediately (default: true)' },
                },
                required: ['name'],
            },
            gate: 'write',
            mutates: true,
            table: 'pa_dashboards',
        },
        {
            name: 'snow_perf_dashboard_modify',
            description: 'Update a dashboard of the Core UI (pa_dashboards). One of the Platform Analytics experience is not changed here (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Dashboard sys_id' },
                    fields: {
                        type: 'object',
                        description: 'Fields to update (name, description, roles, active, etc.)',
                    },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'pa_dashboards',
        },
        // ── Data Quality ─────────────────────────────────────────────────────────
        {
            name: 'snow_perf_table_completeness_check',
            description: 'How full the fields of a table are: for each field the number of records with a value and its share of all records, or of those that ' +
                'a query matches, counted by the instance. "0" is a value. A field that the table does not have is refused by name',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name to analyze (e.g. "incident", "cmdb_ci_server")' },
                    fields: {
                        type: 'string',
                        description: 'Comma-separated field names to check (e.g. "assigned_to,priority,category")',
                    },
                    query: {
                        type: 'string',
                        description: 'Optional encoded query to scope the analysis (e.g. "active=true")',
                    },
                },
                required: ['table', 'fields'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_perf_table_record_count_read',
            description: 'Get total record count for a ServiceNow table with optional filters',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name' },
                    query: { type: 'string', description: 'Optional encoded query to count a subset' },
                },
                required: ['table'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_perf_record_counts_compare',
            description: 'Compare record counts across multiple ServiceNow tables or time periods — useful for capacity planning',
            inputSchema: {
                type: 'object',
                properties: {
                    tables: {
                        type: 'array',
                        items: { type: 'string' },
                        description: 'List of table names to compare (e.g. ["incident", "change_request", "problem"])',
                    },
                    query: { type: 'string', description: 'Optional query to apply to all tables' },
                },
                required: ['tables'],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
/**
 * ARC-09-C347 — an indicator with its scores, from the Scorecards API (`markdown/api-reference/rest-apis/c_PerformanceAnalyticsAPI.md`). The tools read the table pa_scores,
 * which is empty on newer instances and is emptied ten days after a migration (`markdown/now-intelligence/performance-analytics/pa-scores-migration.md`).
 * The newest score comes first here, by the day it is for.
 */
async function scorecard(client, args, period = {}) {
    const { indicator_sys_id: indicator, breakdown_sys_id: breakdown, element_sys_id: element } = args;
    if (Boolean(breakdown) !== Boolean(element)) {
        throw new ServiceNowError('breakdown_sys_id is the breakdown and element_sys_id one element of it: pass both, or neither for the indicator as a whole. Nothing was read.', 'INVALID_REQUEST');
    }
    const query = new URLSearchParams({ sysparm_uuid: [indicator, breakdown, element].filter(Boolean).join(':'), sysparm_include_scores: 'true',
        // By default only the indicators that the Analytics Hub displays come.
        sysparm_display: 'all',
        ...(period.from ? { sysparm_from: period.from } : {}), ...(period.to ? { sysparm_to: period.to } : {}) });
    const answer = await client.readAddress(`/api/now/pa/scorecards?${query.toString()}`);
    const cards = Array.isArray(answer?.result) ? answer.result : [];
    if (cards.length === 0)
        throw new ServiceNowError(`The Scorecards API shows this account no indicator ${indicator}${element ? ` with the element ${element}` : ''}: there is none, or it is not visible to it (the API needs the role pa_viewer).`, 'NOT_FOUND');
    const card = cards[0];
    const scores = (Array.isArray(card.scores) ? card.scores : [])
        .map(({ value, period: at, start_at, end_at }) => ({ value: numberOf(value), period: at, start_at, end_at }))
        .sort((a, b) => String(b.start_at ?? '').localeCompare(String(a.start_at ?? '')));
    return { card, scores };
}
const READ_FROM = { address: '/api/now/pa/scorecards' };
/** The way from one score to the next: only from two numbers (ARC-09-C349). */
function trendOf([latest, before]) {
    if (!latest)
        return 'no score found';
    if (!before)
        return 'unknown: there is one score';
    if (latest.value === null || before.value === null)
        return 'unknown: a score holds no number';
    return latest.value === before.value ? 'no change' : latest.value > before.value ? 'up' : 'down';
}
/** How many fields are counted at the same time. */
const FIELDS_AT_ONCE = 6;
export async function dispatchPerformanceAction(client, name, args) {
    switch (name) {
        // ── PA Indicators ────────────────────────────────────────────────────────
        case 'snow_perf_pa_indicators_index': {
            const parts = [];
            if (args.active !== false)
                parts.push('active=true');
            if (args.category)
                parts.push(`category=${inQuery(args.category)}`);
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}^ORdescriptionCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'pa_indicators',
                query: parts.join('^') || '',
                unasked: activeUnasked(args),
                limit: args.limit ?? 50,
                fields: 'sys_id,name,description,unit,direction,active,category,sys_updated_on',
            });
        }
        case 'snow_perf_pa_indicator_read': {
            if (!args.sys_id_or_name)
                throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
            return await oneByName(client, args.sys_id_or_name, { table: 'pa_indicators', what: 'indicator', by: ['name'], apart: ['sys_scope', 'active'] });
        }
        case 'snow_perf_pa_scorecard_read': {
            if (args.indicator_sys_id)
                onlySysId(args.indicator_sys_id, 'indicator_sys_id', 'Nothing was read.');
            if (args.breakdown_sys_id)
                onlySysId(args.breakdown_sys_id, 'breakdown_sys_id', 'Nothing was read.');
            if (args.element_sys_id)
                onlySysId(args.element_sys_id, 'element_sys_id', 'Nothing was read.');
            if (!args.indicator_sys_id)
                throw new ServiceNowError('indicator_sys_id is required', 'INVALID_REQUEST');
            const { card, scores } = await scorecard(client, args);
            return {
                indicator: { sys_id: args.indicator_sys_id, name: card.name, unit: shownOf(card.unit), direction: card.direction_label ?? card.direction },
                current_value: scores[0]?.value ?? numberOf(card.value),
                previous_value: scores[1]?.value ?? null,
                ...(card.aggregate ? { aggregate: shownOf(card.aggregate) } : {}),
                trend: trendOf(scores),
                last_collected: scores[0]?.start_at ?? null,
                read_from: READ_FROM,
                ...(args.include_scores ? { scores } : {}),
            };
        }
        case 'snow_perf_pa_time_series_read': {
            if (args.indicator_sys_id)
                onlySysId(args.indicator_sys_id, 'indicator_sys_id', 'Nothing was read.');
            if (args.breakdown_sys_id)
                onlySysId(args.breakdown_sys_id, 'breakdown_sys_id', 'Nothing was read.');
            if (args.element_sys_id)
                onlySysId(args.element_sys_id, 'element_sys_id', 'Nothing was read.');
            if (!args.indicator_sys_id)
                throw new ServiceNowError('indicator_sys_id is required', 'INVALID_REQUEST');
            const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
            const from = args.start_date || (args.end_date ? undefined : monthAgo);
            const { card, scores } = await scorecard(client, args, { from, to: args.end_date });
            const limit = args.limit ?? 100;
            // The oldest first; when there are more than the limit, the newest of them.
            const shown = scores.slice(0, limit).reverse();
            return { indicator: card.name, ...(card.aggregate ? { aggregate: shownOf(card.aggregate) } : {}), from: from ?? null, to: args.end_date ?? null, count: shown.length, total: scores.length, truncated: scores.length > shown.length, read_from: READ_FROM, scores: shown };
        }
        case 'snow_perf_pa_breakdowns_index': {
            const parts = [];
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'pa_breakdowns',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                fields: 'sys_id,name,type,table,field,sys_updated_on',
            });
        }
        // ── Dashboards ───────────────────────────────────────────────────────────
        case 'snow_perf_pa_dashboards_index': {
            // `markdown/now-intelligence/data-migration-artefact-locations.md:21-28`
            const source = (table, is, columns) => ({ table, is, query: async () => {
                    const name = columns.length > 1 && args.query ? await firstColumn(client, table, columns) : columns[0];
                    return { query: args.query ? `${name}LIKE${inQuery(args.query)}` : undefined, fields: `sys_id,${columns.join(',')},description,sys_updated_on` };
                } });
            return await fromEach(client, 'dashboards', [source('par_dashboard', 'Platform Analytics', ['name', 'title']), source('pa_dashboards', 'Core UI', ['name'])], args.limit ?? 25);
        }
        case 'snow_perf_pa_dashboard_read': {
            if (!args.sys_id_or_name)
                throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
            if (SYS_ID.test(args.sys_id_or_name)) {
                const { table, record } = await inOneOf(client, ['par_dashboard', 'pa_dashboards'], args.sys_id_or_name);
                return { record_table: table, ...record };
            }
            return { record_table: 'pa_dashboards', ...await oneByName(client, args.sys_id_or_name, { table: 'pa_dashboards', what: 'dashboard of the Core UI', by: ['name'], apart: ['sys_scope', 'active'] }, 'Nothing was opened. One of the Platform Analytics experience is read by its sys_id: snow_perf_pa_dashboards_index lists both.') };
        }
        case 'snow_perf_homepages_index': {
            const parts = [];
            if (args.query)
                parts.push(`titleCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sys_ui_hp',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                fields: 'sys_id,title,roles,sys_updated_on',
            });
        }
        // ── PA Jobs ──────────────────────────────────────────────────────────────
        case 'snow_perf_pa_jobs_index': {
            const parts = [];
            if (args.active !== false)
                parts.push('active=true');
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                // `markdown/now-intelligence/performance-analytics/r_PADU-copyJob_String_String.md:21`
                table: 'sysauto_pa',
                query: parts.join('^') || '',
                unasked: activeUnasked(args),
                limit: args.limit ?? 25,
                fields: 'sys_id,name,active,run_type,sys_updated_on',
            });
        }
        case 'snow_perf_pa_job_read': {
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            return await client.getRecord('sysauto_pa', args.sys_id);
        }
        // ── Data Quality ─────────────────────────────────────────────────────────
        case 'snow_perf_table_completeness_check': {
            if (!args.table || !args.fields)
                throw new ServiceNowError('table and fields are required', 'INVALID_REQUEST');
            const fields = [...new Set(args.fields.split(',').map((f) => columnName(f).trim()).filter(Boolean))];
            // The first request on its own: a refused sign-in is met once.
            const total = await client.countRecords(args.table, args.query);
            const unchecked = new Set((await client.checkFigure(args.table, args.query, total)).filter_not_checked);
            const measured = [];
            for (let i = 0; i < fields.length; i += FIELDS_AT_ONCE) {
                measured.push(...await Promise.all(fields.slice(i, i + FIELDS_AT_ONCE).map(async (field) => {
                    const filled = await client.countRecords(args.table, inEveryPart(args.query, `${field}ISNOTEMPTY`));
                    const { filter_not_checked: open = [] } = await client.checkFilter(args.table, undefined, { more: [field], nothing: total === 0 });
                    for (const name of open)
                        unchecked.add(name);
                    // Of a name that could not be checked the count may be that of the whole table.
                    return [field, { non_empty: filled, total, completeness_pct: total > 0 && open.length === 0 ? `${((filled / total) * 100).toFixed(1)}%` : null }];
                })));
            }
            return {
                table: args.table,
                query: args.query || 'all records',
                total_records: total,
                ...(unchecked.size > 0 ? { filter_not_checked: [...unchecked] } : {}),
                field_completeness: Object.fromEntries(measured),
            };
        }
        case 'snow_perf_table_record_count_read': {
            if (!args.table)
                throw new ServiceNowError('table is required', 'INVALID_REQUEST');
            const record_count = await client.countRecords(args.table, args.query);
            return { table: args.table, query: args.query || 'all records', record_count,
                ...await client.checkFigure(args.table, args.query, record_count) };
        }
        case 'snow_perf_dashboard_add': {
            requireWrite();
            if (!args.name)
                throw new ServiceNowError('name is required', 'INVALID_REQUEST');
            const data = {
                name: args.name,
                active: args.active !== false,
            };
            if (args.description)
                data.description = args.description;
            if (args.roles)
                data.roles = args.roles;
            const result = await client.createRecord('pa_dashboards', data);
            // `markdown/now-intelligence/performance-analytics/troubleshoot-dashboard-permissions.md`: without a permission, with roles or not, only the owner.
            return { ...result, summary: `Created dashboard "${args.name}". Only its owner and dashboard administrators see it until it is shared${args.roles ? '; the roles only restrict that further' : ''}.` };
        }
        case 'snow_perf_dashboard_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const result = await client.updateRecord('pa_dashboards', args.sys_id, args.fields);
            return { ...result, summary: `Updated dashboard ${args.sys_id}` };
        }
        case 'snow_perf_record_counts_compare': {
            if (!args.tables || !Array.isArray(args.tables) || args.tables.length === 0) {
                throw new ServiceNowError('tables must be a non-empty array', 'INVALID_REQUEST');
            }
            // A refused query has the code of a refused table name, and it would be said of every table that it is not accessible.
            validateQuery(args.query);
            const results = {};
            for (const table of args.tables) {
                let record_count;
                try {
                    record_count = await client.countRecords(table, args.query);
                }
                catch (err) {
                    // What the instance said about the table is an answer. Anything else would meet the next table too: a refused sign-in
                    // can lock the account, and a silent instance would be waited for once more at each of them.
                    if (!(err instanceof ServiceNowError) || !SAID_OF_THE_TABLE.includes(err.code))
                        throw err;
                    results[table] = { accessible: false, error: err.message };
                    continue;
                }
                // A table without a column of the filter would be counted whole: it gets the reason in the place of a number.
                results[table] = await client.checkFigure(table, args.query, record_count)
                    .then((checked) => ({ accessible: true, record_count, ...checked }), (refused) => ({ accessible: true, error: refused.message }));
            }
            return { query: args.query || 'all records', table_counts: results };
        }
        default:
            return null;
    }
}
