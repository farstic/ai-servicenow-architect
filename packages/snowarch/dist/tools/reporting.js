// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Reporting & Analytics tools — ServiceNow Reporting API + branded report generation.
 * All tools are Tier 0 (read-only) unless noted.
 * ServiceNow API: GET /api/now/reporting, /api/now/stats/{table}, /api/now/pa/widget/{sys_id}
 */
import { aggregateAsked, inEveryPart } from '../servicenow/client.js';
import { activeUnasked } from '../servicenow/own-columns.js';
import { ServiceNowError } from '../utils/errors.js';
import { JOB_SCRIPT } from '../utils/table-family.js';
import { requireScripting, requireWrite } from '../utils/permissions.js';
import { oneByName, onlySysId, SYS_ID } from './one-record.js';
import { columnName, inQuery } from '../utils/query-value.js';
import { firstColumn, fromEach, inOneOf } from './other-tables.js';
import { notOverRest, notOverRestText } from './not-over-rest.js';
import { listAnswer } from '../utils/list-page.js';
import { NOTHING_READ, choiceByLabel, ownTable, withOwnColumns } from './states.js';
/**
 * A word where a filter asks for the level of a log row. The level is a choice and is stored as a number, so a word finds nothing, which reads like
 * "no errors" (`markdown/platform-user-interface/c_EncodedQueryStrings.md:63`; ARC-09-C346).
 */
const LEVEL_WORD = /(?:^|\^(?:OR|NQ)?)level\s*(?:NOT IN|IN|!=|[<>]=?|=|STARTSWITH|LIKE|CONTAINS)\s*([^^]*[a-z][^^]*)/i;
/** The groups an aggregate answers with when the caller gives no limit. */
const DEFAULT_GROUPS = 20;
export function reportingToolManifest() {
    return [
        {
            name: 'snow_rpt_reports_index',
            description: 'List saved reports by title: those of the Core UI (sys_report) and the visualizations of the Platform Analytics experience (par_visualization). record_table says where each stands',
            inputSchema: {
                type: 'object',
                properties: {
                    search: { type: 'string', description: 'Words in the title' },
                    category: { type: 'string', description: 'Filter by report category; only reports of the Core UI have one, so the others are left out then' },
                    limit: { type: 'number', description: 'Max results (default: 20)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_rpt_report_read',
            description: 'Get the definition and metadata of a saved report',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id_or_name: { type: 'string', description: 'Report sys_id or exact name' },
                },
                required: ['sys_id_or_name'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_rpt_aggregate_query_exec',
            description: 'Run a grouped aggregate query on any table: COUNT, or SUM, AVG, MIN or MAX of aggregate_field (latest release: /api/now/stats/{table})',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table to query (e.g., "incident", "task_sla")' },
                    group_by: { type: 'string', description: 'Field to group results by (e.g., "priority", "state", "assignment_group")' },
                    aggregate: { type: 'string', description: 'Aggregate function: COUNT (default), SUM, AVG, MIN, MAX' },
                    aggregate_field: { type: 'string', description: 'Field to compute over (e.g., "reassignment_count"): required for SUM, AVG, MIN and MAX; COUNT needs none' },
                    query: { type: 'string', description: 'Optional encoded query filter' },
                    limit: { type: 'number', description: 'Max groups (default: 20); the answer says how many were left out' },
                },
                required: ['table', 'group_by'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_rpt_query_trend',
            description: 'Get the record count of a table for each of the last calendar months (UTC), grouped by a field (useful for monthly trend charts)',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name (e.g., "incident")' },
                    date_field: { type: 'string', description: 'Date field to bucket by (e.g., "opened_at", "sys_created_on")' },
                    group_by: { type: 'string', description: 'Secondary grouping field (e.g., "priority", "state")' },
                    query: { type: 'string', description: 'Optional encoded query filter' },
                    periods: { type: 'number', description: 'Number of months, the current one included (default: 6)' },
                },
                required: ['table', 'date_field', 'group_by'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_rpt_performance_analytics_read',
            description: 'Get Performance Analytics widget data (requires PA plugin; latest release: /api/now/pa/widget/{sys_id}), for the widget\'s own time range',
            inputSchema: {
                type: 'object',
                properties: {
                    widget_sys_id: { type: 'string', description: 'sys_id of the PA widget' },
                },
                required: ['widget_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_rpt_report_data_export',
            description: 'Export raw table data as structured JSON for use in external reports',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table to export from' },
                    query: { type: 'string', description: 'Encoded query filter' },
                    fields: { type: 'string', description: 'Comma-separated fields to include' },
                    limit: { type: 'number', description: 'Max records (default: 100, max: 1000)' },
                },
                required: ['table'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_rpt_sys_log_read',
            description: 'Retrieve system log entries for debugging or auditing, newest first',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Filter (e.g., "sys_created_onONToday@javascript:gs.beginningOfToday()@javascript:gs.endOfToday()"). The level is stored as a number: a word after level= is refused, with the number that this instance has for it' },
                    limit: { type: 'number', description: 'Max entries (default: 20)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_rpt_scheduled_jobs_index',
            description: 'List scheduled jobs and their run schedules',
            inputSchema: {
                type: 'object',
                properties: {
                    active: { type: 'boolean', description: 'Filter to active jobs only (default: true)' },
                    query: { type: 'string', description: 'Additional filter' },
                    limit: { type: 'number', description: 'Max results (default: 20)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_rpt_scheduled_job_read',
            description: 'Get full details of a scheduled job by sys_id or name',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id_or_name: { type: 'string', description: 'Job sys_id or exact name' },
                },
                required: ['sys_id_or_name'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_rpt_scheduled_job_add',
            description: 'Create a new scheduled script execution job (requires SCRIPTING_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Job name' },
                    script: { type: 'string', description: 'Server-side JavaScript to run on schedule' },
                    run_type: {
                        type: 'string',
                        description: 'Schedule type: "daily", "weekly", "monthly", "once", "periodically"',
                    },
                    run_time: {
                        type: 'string',
                        description: 'Time to run (HH:MM:SS format for daily/weekly/monthly)',
                    },
                    run_period: {
                        type: 'string',
                        description: 'Period interval for "periodically" type (e.g. "00:15:00" for 15 minutes)',
                    },
                    active: { type: 'boolean', description: 'Whether to activate immediately (default: true)' },
                },
                required: ['name', 'script', 'run_type'],
            },
            gate: 'scripting',
            mutates: true,
            table: 'sysauto_script',
        },
        {
            name: 'snow_rpt_scheduled_job_modify',
            description: 'Update a scheduled job (requires WRITE_ENABLED=true, and SCRIPTING_ENABLED=true to change its script or its condition)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Scheduled job sys_id' },
                    fields: {
                        type: 'object',
                        description: 'Fields to update (name, script, active, run_type, run_time, etc.)',
                    },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'sysauto',
        },
        {
            name: 'snow_rpt_scheduled_job_trigger',
            description: notOverRestText('snow_rpt_scheduled_job_trigger'),
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Scheduled job sys_id to trigger' },
                },
                required: ['sys_id'],
            },
            gate: 'write',
            mutates: true,
            unsupported: true,
        },
        {
            name: 'snow_rpt_report_add',
            description: 'Create a new saved report on any table (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'Report title displayed in the list' },
                    table: { type: 'string', description: 'Table to report on (e.g. "incident", "change_request")' },
                    type: {
                        type: 'string',
                        description: 'Report type: "bar", "column", "pie", "line", "list", "gauge", "single_score", "trend", "pivot", "calHeatmap"',
                    },
                    field: { type: 'string', description: 'Primary grouping field for the report' },
                    query: { type: 'string', description: 'Encoded query to filter report data' },
                    aggregate: {
                        type: 'string',
                        description: 'Aggregate function: COUNT (default), SUM, AVG, MIN, MAX',
                    },
                    group_by: { type: 'string', description: 'Secondary grouping field (stacked charts)' },
                    roles: { type: 'string', description: 'Comma-separated roles that can view the report' },
                },
                required: ['title', 'table', 'type'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_report',
        },
        {
            name: 'snow_rpt_report_modify',
            description: 'Update a report of the Core UI (sys_report). A visualization of the Platform Analytics experience is not changed here (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Report sys_id' },
                    fields: {
                        type: 'object',
                        description: 'Fields to update (title, type, query, field, aggregate, etc.)',
                    },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_report',
        },
        {
            name: 'snow_rpt_job_run_history_index',
            description: 'List recent run history for scheduled jobs (success/failure log)',
            inputSchema: {
                type: 'object',
                properties: {
                    job_sys_id: { type: 'string', description: 'Filter by specific job sys_id' },
                    status: { type: 'string', description: 'Filter by run status: success, error, canceled' },
                    limit: { type: 'number', description: 'Max results (default: 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_rpt_scheduled_report_add',
            description: '[Write] Schedule a report for recurring email delivery',
            inputSchema: {
                type: 'object',
                properties: {
                    report_id: { type: 'string', description: 'Report sys_id' },
                    frequency: { type: 'string', description: 'Frequency: daily/weekly/monthly' },
                    recipients: { type: 'string', description: 'Email addresses' },
                    day_of_week: { type: 'string', description: 'Day of week (for weekly frequency)' },
                    day_of_month: { type: 'number', description: 'Day of month (for monthly frequency)' },
                    format: { type: 'string', description: 'Export format: pdf/csv/xlsx' },
                },
                required: ['report_id', 'frequency', 'recipients'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_report_schedule',
        },
        {
            name: 'snow_rpt_kpi_add',
            description: '[Write] Create a Key Performance Indicator. It collects nothing before a data collection job includes it.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'KPI name' },
                    table: { type: 'string', description: 'Source table' },
                    field: { type: 'string', description: 'Aggregate field' },
                    aggregate: { type: 'string', description: 'Aggregate function: COUNT/AVG/SUM/MIN/MAX' },
                    conditions: { type: 'string', description: 'Encoded query filter' },
                    unit: { type: 'string', description: 'Display unit' },
                },
                required: ['name', 'table', 'aggregate'],
            },
            gate: 'write',
            mutates: true,
            table: 'pa_indicators',
        },
    ];
}
export async function dispatchReportingAction(client, name, args) {
    switch (name) {
        case 'snow_rpt_reports_index': {
            const core = { table: 'sys_report', is: 'Core UI', query: async () => ({
                    query: [args.search ? `titleLIKE${inQuery(args.search)}` : '', args.category ? `categoryLIKE${inQuery(args.category)}` : ''].filter(Boolean).join('^') || undefined,
                    fields: 'sys_id,title,table,type,category,sys_updated_on,user'
                }) };
            const newer = { table: 'par_visualization', is: 'Platform Analytics', query: async () => ({
                    query: args.search ? `${await firstColumn(client, 'par_visualization', ['title', 'name'])}LIKE${inQuery(args.search)}` : undefined, fields: 'sys_id,title,name,type,sys_updated_on'
                }) };
            return await fromEach(client, 'reports', args.category ? [core] : [core, newer], args.limit || 20);
        }
        case 'snow_rpt_report_read': {
            if (!args.sys_id_or_name)
                throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
            if (SYS_ID.test(String(args.sys_id_or_name).trim())) {
                const { table, record } = await inOneOf(client, ['par_visualization', 'sys_report'], String(args.sys_id_or_name).trim());
                return { record_table: table, ...record };
            }
            return { record_table: 'sys_report', ...await oneByName(client, args.sys_id_or_name, { table: 'sys_report', what: 'report of the Core UI', by: ['title'], apart: ['table', 'sys_updated_on'] }, 'Nothing was opened. One of the Platform Analytics experience is read by its sys_id: snow_rpt_reports_index lists both.') };
        }
        case 'snow_rpt_aggregate_query_exec': {
            if (!args.table || !args.group_by)
                throw new ServiceNowError('table and group_by are required', 'INVALID_REQUEST');
            const aggregate = aggregateAsked(args.aggregate, args.aggregate_field, 'aggregate_field');
            const field = aggregate === 'COUNT' ? undefined : args.aggregate_field;
            const groups = await client.runAggregateQuery(args.table, { groupBy: args.group_by, aggregate, field, query: args.query });
            const limit = Math.trunc(args.limit) > 0 ? Math.trunc(args.limit) : DEFAULT_GROUPS;
            const leftOut = Array.isArray(groups) ? Math.max(0, groups.length - limit) : 0;
            return {
                table: args.table, group_by: args.group_by, aggregate, ...(field ? { aggregate_field: field } : {}),
                ...await client.checkFigure(args.table, args.query, groups, [args.group_by, field]),
                results: leftOut ? groups.slice(0, limit) : groups,
                ...(leftOut ? {
                    groups_left_out: leftOut,
                    note: `${leftOut} more group${leftOut === 1 ? ' is' : 's are'} not shown. The groups are not in order of size. `
                        + `Pass a larger limit to see ${leftOut === 1 ? 'it' : 'them'}.`,
                } : {}),
            };
        }
        case 'snow_rpt_query_trend': {
            if (!args.table || !args.date_field || !args.group_by)
                throw new ServiceNowError('table, date_field, and group_by are required', 'INVALID_REQUEST');
            columnName(args.date_field);
            if (String(args.query ?? '').includes('^NQ')) {
                throw new ServiceNowError('The query has several parts (^NQ), and the month would apply only to the last one, so every '
                    + 'count would be too high. Ask for the trend of each part on its own.', 'INVALID_REQUEST');
            }
            await client.checkField(args.table, args.date_field);
            // Months are counted, not reached by moving a date: from the 31st, "one month back" can land in the same month.
            const periods = Math.trunc(args.periods) > 0 ? Math.trunc(args.periods) : 6;
            const now = new Date();
            const thisMonth = now.getUTCFullYear() * 12 + now.getUTCMonth();
            const name = (m) => `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
            const results = [];
            for (let m = thisMonth - periods + 1; m <= thisMonth; m += 1) {
                const month = `${args.date_field}>=${name(m)}-01 00:00:00^${args.date_field}<${name(m + 1)}-01 00:00:00`;
                const query = args.query ? `${args.query}^${month}` : month;
                // An error ends the call: a month that could not be read is not a month without records (ARC-09-C186).
                results.push({ period: name(m), data: await client.runAggregateQuery(args.table, { groupBy: args.group_by, query }) });
            }
            if (results.every(({ data }) => Array.isArray(data) && data.length === 0))
                await client.confirmNothing(args.table, args.date_field);
            const checked = await client.checkFigure(args.table, args.query, results.map(({ data }) => data), [args.group_by]);
            return { table: args.table, date_field: args.date_field, group_by: args.group_by, ...checked, periods: results };
        }
        case 'snow_rpt_performance_analytics_read': {
            if (!args.widget_sys_id)
                throw new ServiceNowError('widget_sys_id is required', 'INVALID_REQUEST');
            // A read, so a GET; and what the instance refuses is an error. Until ARC-09-C340 it was a widget without data.
            return { widget_sys_id: args.widget_sys_id, data: await client.readAddress(`/api/now/pa/widget/${encodeURIComponent(String(args.widget_sys_id))}`) };
        }
        case 'snow_rpt_report_data_export': {
            if (!args.table)
                throw new ServiceNowError('table is required', 'INVALID_REQUEST');
            const resp = await client.queryRecords({ table: args.table, query: args.query, asked: args.query, fields: args.fields, limit: Math.min(args.limit || 100, 1000) });
            return listAnswer(resp, 'records', { table: args.table, exported_at: new Date().toISOString() });
        }
        case 'snow_rpt_sys_log_read': {
            const level = LEVEL_WORD.exec(args.query ?? '')?.[1];
            if (level) {
                const { value, label } = await choiceByLabel(client, ['syslog'], 'level', level, 'Write the number into the filter.', NOTHING_READ);
                throw new ServiceNowError(`level "${level}" is no stored value: this instance stores ${value} for ${label}. Write ${value} in the place of the word. ${NOTHING_READ}`, 'INVALID_REQUEST');
            }
            const resp = await client.queryRecords({ table: 'syslog', query: args.query || undefined, asked: args.query, limit: args.limit || 20, orderBy: '-sys_created_on' });
            return listAnswer(resp, 'entries');
        }
        case 'snow_rpt_scheduled_jobs_index': {
            const query = inEveryPart(args.query, args.active !== false ? 'active=true' : '');
            const resp = await client.queryRecords({ table: 'sysauto', query, asked: args.query, unasked: activeUnasked(args), limit: args.limit || 20, fields: 'sys_id,name,run_type,run_time,next_action,active,last_run_time' });
            return listAnswer(resp, 'jobs');
        }
        case 'snow_rpt_scheduled_job_read': {
            if (!args.sys_id_or_name)
                throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
            return await withOwnColumns(client, 'sysauto', await oneByName(client, args.sys_id_or_name, { table: 'sysauto', what: 'scheduled job', by: ['name'], apart: ['sys_class_name', 'active'] }));
        }
        case 'snow_rpt_scheduled_job_add': {
            requireScripting();
            if (!args.name || !args.script || !args.run_type)
                throw new ServiceNowError('name, script, and run_type are required', 'INVALID_REQUEST');
            const data = {
                name: args.name,
                script: args.script,
                run_type: args.run_type,
                active: args.active !== false,
            };
            if (args.run_time)
                data.run_time = args.run_time;
            if (args.run_period)
                data.run_period = args.run_period;
            const result = await client.createRecord('sysauto_script', data);
            return { ...result, summary: `Created scheduled job "${args.name}" (${args.run_type})` };
        }
        case 'snow_rpt_scheduled_job_modify': {
            requireWrite();
            // ARC-09-C341: the condition of a job is a script too
            // (platform-administration/time-configuration/t_ScheduleAScriptExecution.md). ARC-09-C377: and a job of another class has its
            // script under another name.
            if (Object.keys(args.fields ?? {}).some((field) => JOB_SCRIPT.test(field)))
                requireScripting();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const result = await client.updateRecord(await ownTable(client, 'sysauto', args.sys_id), args.sys_id, args.fields);
            return { ...result, summary: `Updated scheduled job ${args.sys_id}` };
        }
        case 'snow_rpt_scheduled_job_trigger': {
            requireWrite();
            throw notOverRest('snow_rpt_scheduled_job_trigger');
        }
        case 'snow_rpt_report_add': {
            requireWrite();
            if (!args.title || !args.table || !args.type)
                throw new ServiceNowError('title, table, and type are required', 'INVALID_REQUEST');
            const data = {
                title: args.title,
                table: args.table,
                type: args.type,
                aggregate: args.aggregate || 'COUNT',
            };
            if (args.field)
                data.field = args.field;
            if (args.query)
                data.filter_fields = args.query;
            if (args.group_by)
                data.group_by = args.group_by;
            if (args.roles)
                data.roles = args.roles;
            const result = await client.createRecord('sys_report', data);
            return { ...result, summary: `Created report "${args.title}" (${args.type}) on table "${args.table}"` };
        }
        case 'snow_rpt_report_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const result = await client.updateRecord('sys_report', args.sys_id, args.fields);
            return { ...result, summary: `Updated report ${args.sys_id}` };
        }
        case 'snow_rpt_job_run_history_index': {
            const parts = [];
            if (args.job_sys_id)
                parts.push(`sysauto=${onlySysId(args.job_sys_id, 'job_sys_id')}`);
            if (args.status)
                parts.push(`status=${inQuery(args.status)}`);
            const resp = await client.queryRecords({
                table: 'sysauto_trigger_log',
                query: parts.join('^') || undefined,
                limit: args.limit || 25,
                orderBy: '-sys_created_on',
                fields: 'sys_id,sysauto,status,run_time,error_message,sys_created_on',
            });
            return listAnswer(resp, 'history');
        }
        case 'snow_rpt_scheduled_report_add': {
            requireWrite();
            if (args.report_id)
                onlySysId(args.report_id, 'report_id', 'Nothing was sent.');
            if (!args.report_id || !args.frequency || !args.recipients)
                throw new ServiceNowError('report_id, frequency, and recipients are required', 'INVALID_REQUEST');
            const result = await client.createRecord('sys_report_schedule', {
                report: args.report_id,
                frequency: args.frequency,
                email: args.recipients,
                day: args.day_of_week || '',
                day_of_month: args.day_of_month || '',
                format: args.format || 'pdf',
                active: 'true',
            });
            return { ...result, summary: `Created scheduled report delivery (${args.frequency}) for report ${args.report_id}` };
        }
        case 'snow_rpt_kpi_add': {
            requireWrite();
            if (!args.name || !args.table || !args.aggregate)
                throw new ServiceNowError('name, table, and aggregate are required', 'INVALID_REQUEST');
            const result = await client.createRecord('pa_indicators', {
                name: args.name,
                cube: args.table,
                aggregate: args.aggregate,
                conditions: args.conditions || '',
                field: args.field || '',
                unit: args.unit || '',
            });
            return { ...result, summary: `Created KPI "${args.name}" (${args.aggregate} on ${args.table}). It collects nothing before a data collection job includes it.` };
        }
        default:
            return null;
    }
}
