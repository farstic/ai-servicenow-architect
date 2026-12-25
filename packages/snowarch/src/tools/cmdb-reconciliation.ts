// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * CMDB Reconciliation tools — find duplicates, orphans, stale CIs, and reconcile.
 * Read tools: Tier 0. Reconcile action: Tier 2 (CMDB_WRITE_ENABLED=true).
 */
import type { ServiceNowClient } from '../servicenow/client.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireCmdbWrite } from '../utils/permissions.js';
import { describePage, listAnswer, pageOf } from '../utils/list-page.js';
import { mustShow, textOf } from '../utils/record-values.js';
import type { ToolDefinition } from './types.js';

export function cmdbReconciliationToolManifest(): ToolDefinition[] {
  return [
    {
      name: 'snow_cmdb_duplicates_query',
      description: 'Find duplicate CIs: records of a class with the same value in every match field. Compares the first `limit` records in the order '
        + 'of those fields; the answer says how many that is out of how many. A group names the match fields that are empty in it '
        + '(empty_fields). Records that share the name and nothing else that was compared are no duplicates: they stand in same_name_only',
      inputSchema: {
        type: 'object',
        properties: {
          ci_class: { type: 'string', description: 'CI class table (default cmdb_ci)' },
          match_fields: {
            type: 'array',
            items: { type: 'string' },
            description: 'Fields to match on for duplicate detection (default: name, serial_number, ip_address). The name alone finds no '
              + 'duplicates, only same_name_only',
          },
          limit: { type: 'number', description: 'How many CIs to compare (default 100, max 1000)' },
        },
        required: [],
      },
      gate: 'none',
      mutates: false,
    },
    {
      name: 'snow_cmdb_orphans_query',
      description: 'Find CIs with no relationships in cmdb_rel_ci. Reads the class on until `limit` orphans are found or it ends, up to 2,000 records '
        + 'in a call; `next_offset` says where to go on',
      inputSchema: {
        type: 'object',
        properties: {
          ci_class: { type: 'string', description: 'CI class table (default cmdb_ci)' },
          limit: { type: 'number', description: 'Max orphan CIs to return (default 50)' },
          offset: { type: 'number', description: 'Where in the class to begin: next_offset of the call before (default 0)' },
        },
        required: [],
      },
      gate: 'none',
      mutates: false,
    },
    {
      name: 'snow_cmdb_stale_query',
      description: 'Find CIs not updated within a given number of days that are still operational',
      inputSchema: {
        type: 'object',
        properties: {
          ci_class: { type: 'string', description: 'CI class table (default cmdb_ci)' },
          days_threshold: { type: 'number', description: 'Number of days since last update to consider stale (default 90)' },
          limit: { type: 'number', description: 'Max stale CIs to return (default 50)' },
        },
        required: [],
      },
      gate: 'none',
      mutates: false,
    },
    {
      name: 'snow_cmdb_reconcile',
      description: 'Act on duplicate, stale, or orphan CIs — merge, retire, or remove (requires CMDB_WRITE_ENABLED). Supports dry_run mode.',
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['merge_duplicates', 'retire_stale', 'remove_orphans'],
            description: 'Reconciliation action to perform',
          },
          targets: {
            type: 'array',
            items: { type: 'string' },
            description: 'Array of CI sys_ids to act on',
          },
          dry_run: { type: 'boolean', description: 'Preview changes without applying (default true)' },
        },
        required: ['action', 'targets'],
      },
      gate: 'cmdb_write',
      mutates: true,
    },
  ];
}

const CMDB_RECON_TOOL_NAMES = new Set([
  'snow_cmdb_duplicates_query', 'snow_cmdb_orphans_query', 'snow_cmdb_stale_query', 'snow_cmdb_reconcile',
]);

/** The records of a class that are held against cmdb_rel_ci at once, and how often in a call. */
const ORPHAN_PAGE = 100;
const ORPHAN_PAGES = 20;

/**
 * `active=true` for a class that has the column. The pages show it on single classes and not on cmdb_ci, and an instance leaves out a condition that
 * it cannot read, or answers it with nothing (`markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_query): there would be no orphan and no
 * stale record in any such class. When it cannot be asked, the condition is not sent, and `read_from` shows that (ARC-09-C349).
 */
async function activeOnly(client: ServiceNowClient, table: string): Promise<string | undefined> {
  try {
    await client.checkField(table, 'active');
    await client.confirmNothing(table, 'active');
    return 'active=true';
  } catch (error) {
    if (!(error instanceof ServiceNowError) || error.code === 'AUTHENTICATION_FAILED') throw error;
    return undefined;
  }
}

/** Those of the CIs that stand in a relationship, as parent or as child: counted by the instance in groups, so no CI hides the others with its rows. */
async function inRelationship(client: ServiceNowClient, sysIds: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const side of sysIds.length > 0 ? ['parent', 'child'] : []) {
    const groups = await client.runAggregateQuery('cmdb_rel_ci', { groupBy: side, query: `${side}IN${sysIds.join(',')}` });
    for (const { groupby_fields = [] } of groups) for (const { value } of groupby_fields) found.add(textOf(value));
  }
  return found;
}

export async function dispatchCmdbReconciliationAction(
  client: ServiceNowClient,
  name: string,
  args: Record<string, any>
): Promise<any> {
  if (!CMDB_RECON_TOOL_NAMES.has(name)) return null;

  switch (name) {
    case 'snow_cmdb_duplicates_query': {
      const ciClass = args.ci_class || 'cmdb_ci';
      const matchFields: string[] = args.match_fields && Array.isArray(args.match_fields) && args.match_fields.length > 0
        ? args.match_fields
        : ['name', 'serial_number', 'ip_address'];
      const resp = await client.queryRecords({
        table: ciClass,
        query: await activeOnly(client, ciClass),
        // In the order of the fields, equal records stand side by side, also in a class that is longer than the page.
        orderBy: matchFields.join(','),
        asked: matchFields.map((field) => `ORDERBY${field}`).join('^'),
        limit: args.limit || 100,
        fields: [...new Set(['sys_id', 'name', 'sys_class_name', ...matchFields])].join(','),
      });
      mustShow(resp.records, ciClass, matchFields);

      const groups = new Map<string, any[]>();
      for (const record of resp.records) {
        const values = matchFields.map((field) => textOf(record[field]).toLowerCase());
        if (values.every((value) => value === '')) continue;
        const key = values.join('||');
        groups.set(key, [...groups.get(key) ?? [], record]);
      }
      const same = [...groups].filter(([, records]) => records.length > 1).map(([match_key, records]) => ({
        match_key, empty_fields: matchFields.filter((field) => textOf(records[0][field]) === ''), count: records.length, records,
      }));
      // One Tomcat on each host: many CIs share a name by nature.
      const nameOnly = ({ empty_fields }: { empty_fields: string[] }): boolean =>
        matchFields.every((field) => field === 'name' || empty_fields.includes(field));
      const duplicates = same.filter((group) => !nameOnly(group));
      const same_name_only = same.filter(nameOnly);

      return {
        ci_class: ciClass,
        match_fields: matchFields,
        scanned: resp.records.length,
        rows_read: pageOf(resp),
        duplicate_groups: duplicates.length,
        duplicates,
        same_name_only,
        summary: `Compared ${resp.count} of ${resp.total ?? 'an unknown number of'} record(s) of "${ciClass}", in the order of ${matchFields.join(', ')}`
          + `${resp.truncated === false ? '' : '. A duplicate among the others is not seen: raise `limit`, or look in a smaller class'}.`
          + (same_name_only.length > 0
            ? ` ${same_name_only.length} group(s) share the name and nothing else that was compared: see same_name_only.` : ''),
      };
    }

    case 'snow_cmdb_orphans_query': {
      const table = args.ci_class || 'cmdb_ci';
      const wanted = args.limit || 50;
      const from = args.offset || 0;
      const query = [await activeOnly(client, table), 'ORDERBYsys_id'].filter(Boolean).join('^');

      const orphans: any[] = [];
      let [looked, came, total, atEnd] = [0, 0, null as number | null, false];
      for (let page = 0; page < ORPHAN_PAGES && !atEnd && orphans.length < wanted; page += 1) {
        const cis = await client.queryRecords({ table, query, offset: from + looked, limit: ORPHAN_PAGE, fields: 'sys_id,name,sys_class_name,operational_status' });
        const related = await inRelationship(client, cis.records.map((ci) => textOf(ci.sys_id)));
        total = cis.total ?? null;
        let read = 0;
        for (const ci of cis.records) {
          if (orphans.length >= wanted) break;
          read += 1;
          if (!related.has(textOf(ci.sys_id))) orphans.push(ci);
        }
        came += read;
        const whole = read === cis.count;
        looked += whole ? ORPHAN_PAGE : read;
        atEnd = whole && (cis.truncated === false || (cis.total === null && cis.count === 0));
      }

      const page = describePage({ count: came, total, limit: looked, offset: from, table, query });
      const next_offset = atEnd ? undefined : page.next_offset;
      return {
        ci_class: table,
        scanned: came,
        rows_read: page,
        orphan_count: orphans.length,
        orphans,
        ...(next_offset === undefined ? {} : { next_offset }),
        summary: `Found ${orphans.length} CI(s) without a relationship among ${next_offset === undefined && from === 0 ? `all ${came}` : `${came} of ${total ?? 'an unknown number'}`
        } record(s) of "${table}"${next_offset === undefined ? '' : `; the rest was not looked at: go on with offset ${next_offset}`}${
          page.rows_left_out ? '. This account may not read some of the records' : ''}.`,
      };
    }

    case 'snow_cmdb_stale_query': {
      const ciClass = args.ci_class || 'cmdb_ci';
      const daysThreshold = args.days_threshold || 90;
      const limit = args.limit || 50;
      const active = await activeOnly(client, ciClass);

      const resp = await client.queryRecords({
        table: ciClass,
        query: `sys_updated_on<javascript:gs.daysAgo(${daysThreshold})^operational_status=1${active ? `^${active}` : ''}`,
        limit,
        fields: 'sys_id,name,sys_class_name,operational_status,sys_updated_on,discovery_source',
      });

      return listAnswer(resp, 'stale_cis', { ci_class: ciClass, days_threshold: daysThreshold, stale_count: resp.total ?? null });
    }

    case 'snow_cmdb_reconcile': {
      requireCmdbWrite();
      if (!args.action) throw new ServiceNowError('action is required', 'INVALID_REQUEST');
      if (!args.targets || !Array.isArray(args.targets) || args.targets.length === 0) {
        throw new ServiceNowError('targets must be a non-empty array of sys_ids', 'INVALID_REQUEST');
      }

      const validActions = ['merge_duplicates', 'retire_stale', 'remove_orphans'];
      if (!validActions.includes(args.action)) {
        throw new ServiceNowError(
          `Invalid action: "${args.action}". Must be one of: ${validActions.join(', ')}`,
          'INVALID_REQUEST'
        );
      }

      const dryRun = args.dry_run !== false;
      const results: { sys_id: string; action: string; status: string; detail: string }[] = [];

      switch (args.action) {
        case 'merge_duplicates': {
          // First target is the survivor; remaining are merged into it
          const [survivorId, ...duplicateIds] = args.targets;
          if (duplicateIds.length === 0) {
            throw new ServiceNowError('merge_duplicates requires at least 2 targets (first is survivor)', 'INVALID_REQUEST');
          }

          if (dryRun) {
            results.push({ sys_id: survivorId, action: 'keep', status: 'dry_run', detail: 'Would be kept as the survivor CI' });
            for (const dupId of duplicateIds) {
              results.push({ sys_id: dupId, action: 'retire', status: 'dry_run', detail: 'Would be retired and relationships moved to survivor' });
            }
          } else {
            results.push({ sys_id: survivorId, action: 'keep', status: 'completed', detail: 'Kept as survivor CI' });
            for (const dupId of duplicateIds) {
              // Move relationships from duplicate to survivor
              const parentRels = await client.queryRecords({
                table: 'cmdb_rel_ci',
                query: `parent=${dupId}`,
                limit: 200,
                fields: 'sys_id,child,type',
              });
              for (const rel of parentRels.records) {
                await client.updateRecord('cmdb_rel_ci', String(rel.sys_id), { parent: survivorId });
              }

              const childRels = await client.queryRecords({
                table: 'cmdb_rel_ci',
                query: `child=${dupId}`,
                limit: 200,
                fields: 'sys_id,parent,type',
              });
              for (const rel of childRels.records) {
                await client.updateRecord('cmdb_rel_ci', String(rel.sys_id), { child: survivorId });
              }

              // Retire the duplicate
              await client.updateRecord('cmdb_ci', dupId, {
                operational_status: 6, // retired
                install_status: 7,     // retired
              });
              results.push({ sys_id: dupId, action: 'retire', status: 'completed', detail: `Retired; ${parentRels.count + childRels.count} relationships moved to survivor` });
            }
          }
          break;
        }

        case 'retire_stale': {
          for (const sysId of args.targets) {
            if (dryRun) {
              results.push({ sys_id: sysId, action: 'retire', status: 'dry_run', detail: 'Would set operational_status=6 (retired)' });
            } else {
              await client.updateRecord('cmdb_ci', sysId, {
                operational_status: 6,
                install_status: 7,
              });
              results.push({ sys_id: sysId, action: 'retire', status: 'completed', detail: 'Set operational_status=6 (retired)' });
            }
          }
          break;
        }

        case 'remove_orphans': {
          for (const sysId of args.targets) {
            if (dryRun) {
              results.push({ sys_id: sysId, action: 'retire', status: 'dry_run', detail: 'Would retire orphan CI (operational_status=6)' });
            } else {
              await client.updateRecord('cmdb_ci', sysId, {
                operational_status: 6,
                install_status: 7,
              });
              results.push({ sys_id: sysId, action: 'retire', status: 'completed', detail: 'Orphan CI retired (operational_status=6)' });
            }
          }
          break;
        }
      }

      return {
        action: args.action,
        dry_run: dryRun,
        target_count: args.targets.length,
        results,
      };
    }

    default:
      return null;
  }
}
