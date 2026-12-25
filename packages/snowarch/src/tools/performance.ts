// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Performance Analytics & Dashboards tools — PA indicators, scorecards, KPIs, and dashboards.
 * All read-only tools: Tier 0.
 * Inspired by snow-flow's "Analysis" category: KPI management, Performance Analytics, dashboards.
 */
import type { ErrorCodeName } from '../errors/codes.js';
import { inEveryPart, validateQuery, type ServiceNowClient } from '../servicenow/client.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import type { ServiceNowRecord } from '../servicenow/types.js';
import { nothingCame, pageOf } from '../utils/list-page.js';
import { numberOf } from '../utils/record-values.js';
import type { ToolDefinition } from './types.js';

/** The refusals that are about the table that was asked for, and not about the instance or the connection. */
const SAID_OF_THE_TABLE: readonly ErrorCodeName[] = ['INSUFFICIENT_PRIVILEGES', 'NOT_FOUND', 'INVALID_REQUEST', 'VALIDATION_ERROR'];

/** What `breakdown_sys_id` is compared with. */
const ONE_ELEMENT = 'Optional: the sys_id of one breakdown element, a record that the breakdown groups by (one assignment group, '
  + 'for example), and not of the breakdown. Without it the scores of the indicator as a whole are read';

export function performanceToolManifest(): ToolDefinition[] {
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
      description: 'Get details of a specific Performance Analytics indicator including its formula',
      inputSchema: {
        type: 'object',
        properties: {
          sys_id_or_name: { type: 'string', description: 'Indicator sys_id or name' },
        },
        required: ['sys_id_or_name'],
      },
      gate: 'none',
      mutates: false,
    },
    {
      name: 'snow_perf_pa_scorecard_read',
      description:
        'The latest score of a Performance Analytics indicator, the one before it, and whether it went up or down. Without two scores there is ' +
        'no trend. Where a score shows no breakdown element or no date, the scores come as they are, without a trend. ' +
        'For the scores of a period: snow_perf_pa_time_series_read. Reads pa_scores, not pa_scores_l1 of newer instances',
      inputSchema: {
        type: 'object',
        properties: {
          indicator_sys_id: { type: 'string', description: 'PA indicator sys_id' },
          breakdown_sys_id: {
            type: 'string',
            description: ONE_ELEMENT,
          },
          include_scores: { type: 'boolean', description: 'Include individual score records (default false)' },
        },
        required: ['indicator_sys_id'],
      },
      gate: 'none',
      mutates: false,
    },
    {
      name: 'snow_perf_pa_time_series_read',
      description: 'The scores of a Performance Analytics indicator over time, the oldest first, or those of one breakdown element. '
        + 'Reads pa_scores, not pa_scores_l1 of newer instances',
      inputSchema: {
        type: 'object',
        properties: {
          indicator_sys_id: { type: 'string', description: 'PA indicator sys_id' },
          breakdown_sys_id: { type: 'string', description: ONE_ELEMENT },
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
      description: 'List Performance Analytics dashboards',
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
      description: 'Get details of a PA dashboard including its widgets/tabs',
      inputSchema: {
        type: 'object',
        properties: {
          sys_id_or_name: { type: 'string', description: 'Dashboard sys_id or name' },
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
      description:
        'Create a new Performance Analytics dashboard (requires WRITE_ENABLED=true). Only its owner and dashboard administrators see it until it is shared.',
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
      description: 'Update an existing PA dashboard (requires WRITE_ENABLED=true)',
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
      description:
        'How full the fields of a table are: for each field the number of records with a value and its share of all records, or of those that ' +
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
      description:
        'Compare record counts across multiple ServiceNow tables or time periods — useful for capacity planning',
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
 * An instance that is newer than Istanbul, or whose scores were migrated, keeps them in two other tables, and the old one is emptied
 * (`markdown/now-intelligence/performance-analytics/pa-scores-migration.md`). So no score here is not "there is none" (ARC-09-C349).
 */
const noScore = (count: number, others = false): { note?: string } => (count > 0 ? {} : { note: others
  ? 'pa_scores holds scores of this indicator, but none that fits the query in read_from.'
  : 'No score was found in pa_scores, the table that was read. Newer instances, '
    + 'and those whose scores were migrated, keep them in pa_scores_l1 and pa_scores_l2, which this tool does not read.' });

/**
 * How to ask for the scores of an indicator as a whole, or of one breakdown element. No page prints `breakdown_element` and
 * `date` as columns of pa_scores, and an instance leaves out a condition or a sort that it cannot read, so each is used only
 * when a score has shown it. Without one of them `doubt` says what cannot be told, and the scores come with every column that
 * they have. `found`: there is a score (ARC-09-C349).
 */
async function scoresOf(client: ServiceNowClient, { indicator_sys_id, breakdown_sys_id }: Record<string, any>):
Promise<{ query: string; fields?: string; dated: boolean; doubt: string; found: boolean }> {
  const query = `indicator=${indicator_sys_id}`;
  // Five, and not one: a score that this account may not read is counted and does not come.
  const page = await client.queryRecords({ table: 'pa_scores', query, limit: 5 });
  const [score] = page.records;
  if (!score && page.rows_left_out) throw nothingCame(page, '');
  const found = score !== undefined;
  const [split, dated] = ['breakdown_element', 'date'].map((column) => score?.[column] !== undefined);
  if (found && !split && breakdown_sys_id) {
    throw new ServiceNowError('A score of this indicator shows no column "breakdown_element": pa_scores has none here, or this '
      + 'account may not read it. So the scores of one element cannot be told from the others. Without breakdown_sys_id the '
      + 'scores come as they are.', 'INVALID_REQUEST');
  }
  const doubt = !found ? '' : [
    !split && 'the scores show no column "breakdown_element", so scores of single breakdown elements may be among them',
    !dated && 'the scores show no column "date", so they stand by the day on which they were written, which can be long after their own',
  ].filter(Boolean).join('; ');
  const element = breakdown_sys_id ? `breakdown_element=${breakdown_sys_id}` : 'breakdown_elementISEMPTY';
  return { query: split ? `${query}^${element}` : query, dated, doubt, found,
    fields: doubt ? undefined : 'sys_id,indicator,value,date,breakdown_element,sys_created_on' };
}

/** The way from one score to the next: only from two numbers (ARC-09-C349). */
function trendOf(latest?: ServiceNowRecord, before?: ServiceNowRecord): string {
  if (!latest) return 'no score found';
  if (!before) return 'unknown: there is one score';
  const [now, then] = [numberOf(latest.value), numberOf(before.value)];
  if (now === null || then === null) return 'unknown: a score holds no number';
  return now === then ? 'no change' : now > then ? 'up' : 'down';
}

/** How many fields are counted at the same time. */
const FIELDS_AT_ONCE = 6;

export async function dispatchPerformanceAction(
  client: ServiceNowClient,
  name: string,
  args: Record<string, any>
): Promise<any> {
  switch (name) {
    // ── PA Indicators ────────────────────────────────────────────────────────
    case 'snow_perf_pa_indicators_index': {
      const parts: string[] = [];
      if (args.active !== false) parts.push('active=true');
      if (args.category) parts.push(`category=${args.category}`);
      if (args.query) parts.push(`nameCONTAINS${args.query}^ORdescriptionCONTAINS${args.query}`);
      return await client.queryRecords({
        table: 'pa_indicators',
        query: parts.join('^') || '',
        limit: args.limit ?? 50,
        fields: 'sys_id,name,description,unit,direction,active,category,sys_updated_on',
      });
    }
    case 'snow_perf_pa_indicator_read': {
      if (!args.sys_id_or_name) throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
      if (/^[0-9a-f]{32}$/i.test(args.sys_id_or_name)) {
        return await client.getRecord('pa_indicators', args.sys_id_or_name);
      }
      const resp = await client.queryRecords({
        table: 'pa_indicators',
        query: `nameCONTAINS${args.sys_id_or_name}`,
        limit: 1,
      });
      if (resp.count === 0) throw nothingCame(resp, `PA indicator not found: ${args.sys_id_or_name}`);
      return resp.records[0];
    }
    case 'snow_perf_pa_scorecard_read': {
      if (!args.indicator_sys_id) throw new ServiceNowError('indicator_sys_id is required', 'INVALID_REQUEST');
      const { query, fields, dated, doubt, found } = await scoresOf(client, args);
      const scores = await client.queryRecords({
        table: 'pa_scores',
        query,
        fields,
        limit: args.include_scores ? 50 : 5,
        // The latest day; a score of an old one can be collected today.
        orderBy: dated ? '-date,-sys_created_on' : '-sys_created_on',
      });

      // Get indicator metadata
      const indicator = await client.getRecord('pa_indicators', args.indicator_sys_id);

      const [latest, before] = scores.records;
      if (!latest && scores.rows_left_out) throw nothingCame(scores, '');
      const open = doubt || (scores.rows_left_out
        ? 'the instance counts scores that this account may not read, and the latest may be one of them' : '');
      return {
        indicator: {
          sys_id: indicator.sys_id,
          name: indicator.name,
          unit: indicator.unit,
          direction: indicator.direction,
        },
        current_value: open ? null : latest?.value ?? null,
        previous_value: open ? null : before?.value ?? null,
        trend: latest && open ? `unknown: ${open}` : trendOf(latest, before),
        ...noScore(scores.count, found),
        last_collected: latest?.date ?? latest?.sys_created_on ?? null,
        rows_read: pageOf(scores),
        scores: args.include_scores || open ? scores.records : undefined,
      };
    }
    case 'snow_perf_pa_time_series_read': {
      if (!args.indicator_sys_id) throw new ServiceNowError('indicator_sys_id is required', 'INVALID_REQUEST');
      const { query, fields, dated, doubt, found } = await scoresOf(client, args);
      if (found && !dated && (args.start_date || args.end_date)) {
        throw new ServiceNowError('A score of this indicator shows no column "date": pa_scores has none here, or this account '
          + 'may not read it. So no period can be read. Without start_date and end_date the scores come in the order in which '
          + 'they were written.', 'INVALID_REQUEST');
      }
      const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
      const start = args.start_date || (args.end_date ? undefined : monthAgo);
      const parts = [query];
      if (dated && start) parts.push(`date>=${start}`);
      if (dated && args.end_date) parts.push(`date<=${args.end_date}`);
      const scores = await client.queryRecords({
        table: 'pa_scores',
        query: parts.join('^'),
        fields,
        limit: args.limit ?? 100,
        orderBy: dated ? 'date' : 'sys_created_on',
      });
      return { ...scores, ...(doubt ? { note: `Not certain: ${doubt}.` } : {}), ...(scores.rows_left_out ? {} : noScore(scores.count, found)) };
    }
    case 'snow_perf_pa_breakdowns_index': {
      const parts: string[] = [];
      if (args.query) parts.push(`nameCONTAINS${args.query}`);
      return await client.queryRecords({
        table: 'pa_breakdowns',
        query: parts.join('^') || undefined,
        limit: args.limit ?? 25,
        fields: 'sys_id,name,type,table,field,sys_updated_on',
      });
    }
    // ── Dashboards ───────────────────────────────────────────────────────────
    case 'snow_perf_pa_dashboards_index': {
      const parts: string[] = [];
      if (args.query) parts.push(`nameCONTAINS${args.query}`);
      return await client.queryRecords({
        table: 'pa_dashboards',
        query: parts.join('^') || undefined,
        limit: args.limit ?? 25,
        fields: 'sys_id,name,description,sys_updated_on',
      });
    }
    case 'snow_perf_pa_dashboard_read': {
      if (!args.sys_id_or_name) throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
      if (/^[0-9a-f]{32}$/i.test(args.sys_id_or_name)) {
        return await client.getRecord('pa_dashboards', args.sys_id_or_name);
      }
      const resp = await client.queryRecords({
        table: 'pa_dashboards',
        query: `nameCONTAINS${args.sys_id_or_name}`,
        limit: 1,
      });
      if (resp.count === 0) throw nothingCame(resp, `PA dashboard not found: ${args.sys_id_or_name}`);
      return resp.records[0];
    }
    case 'snow_perf_homepages_index': {
      const parts: string[] = [];
      if (args.query) parts.push(`titleCONTAINS${args.query}`);
      return await client.queryRecords({
        table: 'sys_ui_hp',
        query: parts.join('^') || undefined,
        limit: args.limit ?? 25,
        fields: 'sys_id,title,roles,sys_updated_on',
      });
    }
    // ── PA Jobs ──────────────────────────────────────────────────────────────
    case 'snow_perf_pa_jobs_index': {
      const parts: string[] = [];
      if (args.active !== false) parts.push('active=true');
      if (args.query) parts.push(`nameCONTAINS${args.query}`);
      return await client.queryRecords({
        table: 'pa_job',
        query: parts.join('^') || '',
        limit: args.limit ?? 25,
        fields: 'sys_id,name,active,schedule,sys_updated_on',
      });
    }
    case 'snow_perf_pa_job_read': {
      if (!args.sys_id) throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
      return await client.getRecord('pa_job', args.sys_id);
    }
    // ── Data Quality ─────────────────────────────────────────────────────────
    case 'snow_perf_table_completeness_check': {
      if (!args.table || !args.fields) throw new ServiceNowError('table and fields are required', 'INVALID_REQUEST');
      const fields: string[] = [...new Set<string>(args.fields.split(',').map((f: string) => f.trim()).filter(Boolean))];
      // The first request on its own: a refused sign-in is met once.
      const total = await client.countRecords(args.table, args.query);
      const unchecked = new Set((await client.checkFigure(args.table, args.query, total)).filter_not_checked);

      const measured: Array<[string, Record<string, unknown>]> = [];
      for (let i = 0; i < fields.length; i += FIELDS_AT_ONCE) {
        measured.push(...await Promise.all(fields.slice(i, i + FIELDS_AT_ONCE).map(async (field): Promise<[string, Record<string, unknown>]> => {
          const filled = await client.countRecords(args.table, inEveryPart(args.query, `${field}ISNOTEMPTY`));
          const { filter_not_checked: open = [] } = await client.checkFilter(args.table, undefined, { more: [field], nothing: total === 0 });
          for (const name of open) unchecked.add(name);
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
      if (!args.table) throw new ServiceNowError('table is required', 'INVALID_REQUEST');
      const record_count = await client.countRecords(args.table, args.query);
      return { table: args.table, query: args.query || 'all records', record_count,
        ...await client.checkFigure(args.table, args.query, record_count) };
    }
    case 'snow_perf_dashboard_add': {
      requireWrite();
      if (!args.name) throw new ServiceNowError('name is required', 'INVALID_REQUEST');
      const data: Record<string, any> = {
        name: args.name,
        active: args.active !== false,
      };
      if (args.description) data.description = args.description;
      if (args.roles) data.roles = args.roles;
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
      const results: Record<string, any> = {};
      for (const table of args.tables) {
        let record_count: number;
        try {
          record_count = await client.countRecords(table, args.query);
        } catch (err) {
          // What the instance said about the table is an answer. Anything else would meet the next table too: a refused sign-in
          // can lock the account, and a silent instance would be waited for once more at each of them.
          if (!(err instanceof ServiceNowError) || !SAID_OF_THE_TABLE.includes(err.code)) throw err;
          results[table] = { accessible: false, error: err.message };
          continue;
        }
        // A table without a column of the filter would be counted whole: it gets the reason in the place of a number.
        results[table] = await client.checkFigure(table, args.query, record_count)
          .then((checked) => ({ accessible: true, record_count, ...checked }), (refused: Error) => ({ accessible: true, error: refused.message }));
      }
      return { query: args.query || 'all records', table_counts: results };
    }
    default:
      return null;
  }
}
