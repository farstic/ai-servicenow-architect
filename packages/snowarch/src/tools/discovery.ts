// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Table schema discovery: what are this table's columns?
 *
 * It used to do more than that. `snow_disco_table_discover` MINTED tools — after discovering
 * `u_widget` the session gained `dynamic_query_u_widget`, `dynamic_create_u_widget` and three
 * more, dispatched by `dispatchDynamicAction` and named by `buildToolNames`. ARC-04-S08 removed
 * all of it, because a catalogue that depends on what was called earlier in the session cannot
 * be described by any contract, cannot be cached by any client, and — the part that matters for
 * the gates — mints WRITE tools whose gating lives in a code path no parity test walks, since
 * the names do not exist until runtime.
 *
 * What replaces them is not smaller: the columns come back as DATA, and the caller uses
 * `snow_core_records_query`, `snow_core_record_add` and their siblings, which are declared,
 * gated, counted and in the contract. Same operations, on tools someone can audit.
 */
import type { ServiceNowClient } from '../servicenow/client.js';
import { currentInstanceOrNull } from '../servicenow/context.js';
import { parseLimit } from '../servicenow/stored-values.js';
import { ServiceNowError } from '../utils/errors.js';
import { schemaCache, type ColumnSchema } from './schema-cache.js';
import { inQuery } from '../utils/query-value.js';
import type { ToolDefinition } from './types.js';

export function discoveryToolManifest(): ToolDefinition[] {
  return [
    {
      name: 'snow_disco_table_discover',
      description:
        'Read a ServiceNow table schema and return its columns (element, type, label, '
        + 'max_length, mandatory, reference, read_only, default_value), including the columns '
        + 'the table inherits from the tables it extends. max_length is null when the dictionary '
        + 'states none: unknown, not a default. Where the dictionary cannot be read, the names of one record are given and the rest is null. A result that is not the whole schema (the '
        + 'hierarchy was unreadable, or the table is very wide) carries a note saying so and is '
        + 'not cached. Use the result to build calls to snow_core_records_query / '
        + 'snow_core_record_read / snow_core_record_add. Schemas are cached for 30 minutes, per '
        + 'instance.',
      inputSchema: {
        type: 'object',
        properties: {
          table: { type: 'string', description: 'Table name to discover (e.g., "u_custom_table")' },
        },
        required: ['table'],
      },
      gate: 'none',
      mutates: false,
    },
  ];
}

const minutesLeft = (cachedAt: number, ttlMs: number): number =>
  Math.round((ttlMs - (Date.now() - cachedAt)) / 60000);

/** A table or column name that is safe to put in an encoded query. */
const IDENT = /^[a-z][a-z0-9_]*$/i;
const SYS_ID = /^[0-9a-f]{32}$/i;

/** One dictionary request. The platform's own page size would be a guess; this is what we ask for. */
const PAGE = 200;
/** 25 pages = 5000 dictionary rows. Past it the result says it was cut, so a wide table is never silent. */
const MAX_PAGES = 25;
/** A hierarchy deeper than this is a loop or a corrupt dictionary, not a model. */
const MAX_DEPTH = 20;

/**
 * The cache is per instance. Outside a request (a direct call in a test) there is no ambient
 * instance and the key is empty, which is a key of its own.
 */
const instanceKey = (): string => currentInstanceOrNull()?.label ?? '';

/** A reference as the Table API returns it ({ link, value }) or as a bare value. */
function refValue(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && typeof (v as { value?: unknown }).value === 'string') {
    return (v as { value: string }).value;
  }
  return '';
}

export interface Chain {
  /** The table first, then each table it extends, nearest parent first. */
  tables: string[];
  /** Set when the chain is not known to be complete: what stopped it. */
  problem?: string;
  /** The list of tables shows no row for the table itself: it may not be there, or not be shown. */
  unlisted?: true;
}

/**
 * The table and the tables it extends. A child table does not repeat its parent's columns in the
 * dictionary: `incident` has no `short_description` row, `task` has (t_TableHierarchyAndTheExtModel.md).
 *
 * An account that cannot read `sys_db_object` gets the table alone, with the reason, rather than an
 * error: the own columns are still an answer, and the caller is told what is missing. Every OTHER
 * failure propagates - in particular a failed login must not be absorbed and followed by another
 * request (`.claude/rules/00-mode-and-mcp-gate.md`).
 */
export async function tableChain(client: ServiceNowClient, table: string): Promise<Chain> {
  const tables = [table];
  let query = `name=${inQuery(table)}`;
  for (let depth = 0; depth <= MAX_DEPTH; depth++) {
    let row: Record<string, unknown> | undefined;
    try {
      const res = await client.queryRecords({ table: 'sys_db_object', query, fields: 'name,super_class', limit: 1 });
      row = res.records?.[0] as Record<string, unknown> | undefined;
    } catch (e) {
      if (e instanceof ServiceNowError && e.code === 'INSUFFICIENT_PRIVILEGES') {
        return { tables, problem: `the table hierarchy could not be read (${e.code}: sys_db_object)` };
      }
      throw e;
    }
    // ARC-09-C351: no row for the table itself is no table without a parent; the list of tables does not show this account everything.
    if (depth === 0 && !row) return { tables, problem: 'sys_db_object shows this account no row for the table', unlisted: true };
    if (depth > 0) {
      const name = typeof row?.name === 'string' ? row.name : '';
      if (!IDENT.test(name)) return { tables, problem: 'a parent table has no readable name' };
      if (tables.includes(name)) return { tables, problem: `the hierarchy of "${table}" loops back to "${name}"` };
      tables.push(name);
    }
    const parent = refValue(row?.super_class);
    if (!parent) return { tables };
    if (!SYS_ID.test(parent)) return { tables, problem: 'a parent table is not identified by a sys_id' };
    query = `sys_id=${parent}`;
  }
  return { tables, problem: `the hierarchy is deeper than ${MAX_DEPTH} levels` };
}

/**
 * Every dictionary row of the chain, page by page, in a stable order so an offset cannot skip or repeat, and what is missing when it
 * is not every one. ARC-09-C329: a short page was taken for the last one, but the instance applies the limit before its access rules
 * (`markdown/api-reference/rest-apis/c_TableAPI.md:276`), so a page with one hidden column ended the walk. The end is where the
 * instance's own total is; without a total no page proves it, so the walk ends at an empty one and says that columns may be missing.
 * `hidden`: the instance counts rows, and none came.
 */
async function dictionaryRows(client: ServiceNowClient, tables: string[]): Promise<{ rows: Array<Record<string, any>>; gap?: string; hidden?: boolean; unread?: boolean }> {
  const where = tables.length === 1 ? `name=${tables[0]}` : `nameIN${tables.join(',')}`;
  const rows: Array<Record<string, any>> = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    let read;
    try {
      read = await client.queryRecords({
        table: 'sys_dictionary',
        query: `${where}^elementISNOTEMPTY^internal_type!=collection`,
        fields: 'name,element,internal_type,column_label,max_length,mandatory,reference,read_only,default_value',
        limit: PAGE,
        offset: page * PAGE,
        orderBy: 'element,name',
      });
    } catch (e) {
      // An account may read a table and not the dictionary: then a record of the table shows the names at least (ARC-09-C351).
      if (!(e instanceof ServiceNowError) || e.code !== 'INSUFFICIENT_PRIVILEGES') throw e;
      return { rows, unread: true, gap: `The dictionary could not be read (${e.code}: sys_dictionary).` };
    }
    const { records, total } = read;
    rows.push(...(records as Array<Record<string, any>>));
    if (typeof total !== 'number') {
      if (records.length === 0) {
        return { rows, gap: 'The instance did not say how many columns the dictionary holds for this table, so some may be missing.' };
      }
    } else if ((page + 1) * PAGE >= total) {
      return rows.length >= total ? { rows } : { rows, hidden: rows.length === 0, gap: `The dictionary holds ${total} rows for this table and `
        + `${rows.length} came: this account may not read some of them, so columns may be missing.` };
    }
  }
  return { rows, gap: `Stopped after ${MAX_PAGES * PAGE} dictionary rows; the table may have more columns.` };
}

/** The columns of a table, for the two tools that are asked for them (ARC-09-C351). */
export const tableColumns = (client: ServiceNowClient, table: unknown): Promise<any> => dispatchDiscoveryAction(client, 'snow_disco_table_discover', { table });

export async function dispatchDiscoveryAction(
  client: ServiceNowClient,
  name: string,
  args: Record<string, any>
): Promise<any> {
  if (name !== 'snow_disco_table_discover') return null;

  const table = args.table;
  if (!table || typeof table !== 'string') {
    throw new ServiceNowError('table is required', 'INVALID_REQUEST');
  }
  // The name goes into encoded queries, here and for every parent: anything that is not an
  // identifier would be read as part of the query.
  if (!IDENT.test(table)) {
    throw new ServiceNowError(
      `table must be a table name (letters, digits and underscores, starting with a letter); got "${table.slice(0, 40)}"`,
      'INVALID_REQUEST');
  }

  const instance = instanceKey();
  const cached = schemaCache.get(instance, table);
  if (cached) {
    return {
      table,
      source: 'cache',
      // The columns themselves. This used to be `columns: cached.columns.length` beside an
      // `available_tools` list — a caller was told how MANY columns there were and given tool
      // names instead of the schema, so the one thing the tool is for had to be inferred.
      columns: cached.columns,
      cache_expires_in_minutes: minutesLeft(cached.cachedAt, cached.ttlMs),
    };
  }

  const chain = await tableChain(client, table);
  const { rows, gap, hidden, unread } = await dictionaryRows(client, chain.tables);

  // What makes this result less than the whole schema. Such a result is returned with the reason and
  // NOT cached: half an hour of a partial answer standing in for the real one is worse than a
  // second request.
  const gaps: string[] = [];
  if (chain.problem) gaps.push(`Inherited columns are not included: ${chain.problem}.`);
  if (gap) gaps.push(gap);

  if (rows.length === 0) {
    // sys_dictionary can be empty for a table the account can read rows of but not the
    // dictionary of. Probing one row gives the column NAMES, which is less than the dictionary
    // gives but more than nothing — and the `note` says which of the two happened. Its type, and whether it has
    // to be filled, are not known from a record, so they are null (ARC-09-C351).
    try {
      const probe = await client.queryRecords({ table, limit: 1 });
      if (probe.count === 0 && probe.records.length === 0) {
        // Rows that the instance counts are no table that is not there (ARC-09-C329).
        if (hidden || unread) {
          throw new ServiceNowError(`The columns of "${table}" cannot be named. ${gaps.join(' ')} And no record of the table came that would show `
            + 'their names.', 'INSUFFICIENT_PRIVILEGES');
        }
        throw new ServiceNowError(`The columns of "${table}" are unknown: the dictionary shows no row for it, and no readable record came that would show their names. The table may be empty, closed to `
          + 'this account, or not there.', 'NOT_FOUND');
      }
      const record = probe.records[0] || {};
      const probed: ColumnSchema[] = Object.keys(record).map((key) => ({
        element: key,
        internal_type: null,
        label: key,
        max_length: null,
        mandatory: null,
        read_only: null,
        default_value: undefined,
      }));

      return {
        table,
        source: 'instance',
        columns: probed,
        note: `${gaps.map((said) => `${said} `).join('')}Schema derived from record structure (sys_dictionary returned nothing for this `
          + 'table): these are the names that one record shows. What is null is unknown. Not cached: the next call reads again.',
      };
    } catch (e) {
      if (e instanceof ServiceNowError) throw e;
      throw new ServiceNowError(`Table "${table}" not found`, 'NOT_FOUND');
    }
  }

  // Nearest definition wins: a table that redefines a parent's column is the one the platform
  // reads. The sort is stable, so within one table the dictionary's own order is kept.
  const rank = new Map(chain.tables.map((t, i) => [t, i]));
  const ordered = [...rows].sort((a, b) => (rank.get(String(a.name)) ?? chain.tables.length) - (rank.get(String(b.name)) ?? chain.tables.length));
  const seen = new Set<string>();
  const columns: ColumnSchema[] = [];
  for (const r of ordered) {
    if (typeof r.element !== 'string' || seen.has(r.element)) continue;
    seen.add(r.element);
    columns.push({
      element: r.element,
      internal_type: r.internal_type || 'string',
      label: r.column_label || r.element,
      max_length: parseLimit(r.max_length),
      mandatory: r.mandatory === 'true' || r.mandatory === true,
      reference: r.reference || undefined,
      read_only: r.read_only === 'true' || r.read_only === true,
      default_value: r.default_value || undefined,
    });
  }

  if (gaps.length > 0) {
    return { table, source: 'instance', columns, note: `${gaps.join(' ')} Not cached: the next call reads again.` };
  }

  schemaCache.set(instance, table, columns);

  return {
    table,
    source: 'instance',
    columns,
    cache_expires_in_minutes: minutesLeft(Date.now(), schemaCache.get(instance, table)!.ttlMs),
  };
}

// dispatchDynamicAction and buildToolNames were removed by ARC-04-S08 along with the
// runtime-generated `dynamic_<op>_<table>` tools — see the file header.
