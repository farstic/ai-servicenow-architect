// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C329 — one way to answer a list.
 *
 * Until now 66 places answered with `count: resp.count`, the length of the page, and with nothing beside it: 25 stories of
 * 3,400 looked like 25. The one tool that did say more told its reader to go on at offset + count, although the instance
 * applies the limit before its access rules and says to go on at offset + limit
 * (`markdown/api-reference/rest-apis/c_TableAPI.md:276, 305`): rows were read twice, and a page whose rows were all
 * hidden sent the reader back to the same page. Ten methods of the client asked with an address of their own, five of them
 * without a limit, and knew no total at all.
 *
 * The instance of this file answers by address, as a real one does: a table read with `rows` rows (never more than the
 * limit it was asked for) and with `X-Total-Count`, a count with the count of that table and that query.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { expandPreset } from '../../src/utils/permissions.js';

const http = vi.hoisted(() => ({
  calls: [] as URL[], rows: 3, total: '500' as string | null, counts: {} as Record<string, number>, refused: null as null | [number, string],
}));
vi.mock('../../src/servicenow/http.js', () => ({
  snFetch: async (address: string | URL) => {
    const url = new URL(String(address));
    http.calls.push(url);
    const [, kind, table, sysId] = /^\/api\/now\/(table|stats)\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
    const asked = `${table}?${url.searchParams.get('sysparm_query') ?? ''}`;
    // A record shows every column that was asked for, with a number in those that no case is about.
    const others = Object.fromEntries((url.searchParams.get('sysparm_fields') ?? '').split(',').filter(Boolean).map((name) => [name, '5']));
    const row = (i: number): Record<string, unknown> => ({ ...others, sys_id: String(i).padStart(32, 'a'), name: `n${i}`, state: 'in progress',
      agent: String(i).padStart(32, 'a'), active: 'true',
      assigned_to: url.searchParams.get('sysparm_exclude_reference_link') === 'true' ? 'b'.repeat(32)
        : { link: 'https://dummy.service-now.com/api/now/table/sys_user/x', value: 'b'.repeat(32) } });
    const list = kind === 'table' && sysId === undefined;
    const body = http.refused ? { error: { message: http.refused[1] } }
      : { result: list ? Array.from({ length: Math.min(http.rows, Number(url.searchParams.get('sysparm_limit') ?? 10_000)) }, (_, i) => row(i))
        : kind !== 'stats' ? row(0) : url.searchParams.has('sysparm_group_by') ? [] : { stats: { count: String(http.counts[asked] ?? 0) } } };
    return {
      ok: !http.refused, status: http.refused?.[0] ?? 200, statusText: '', json: async () => body, text: async () => JSON.stringify(body),
      headers: { get: (name: string) => (list && name.toLowerCase() === 'x-total-count' ? http.total : null) },
    };
  },
  resetHttpDispatcher: () => {},
  proxyConfigured: () => false,
}));

// The walk over all tools below also calls those that start the ServiceNow SDK, and `npx` would ask the network for it: no test may do that.
vi.mock('node:child_process', async () => (await import('../helpers/no-programs.js')).noPrograms());

useLicensedSession();

const ID = 'c'.repeat(32);
const READ_ON = '(snow_core_records_query, table and query as in read_from)';
const HIDDEN = 'Fewer rows came than the instance counts: this account may not read some of them. An empty page does not mean that there are none.';

/** A tool through the router, as a caller meets it, on an instance where every flag is on. */
async function tool(name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const { instanceManager } = await import('../../src/servicenow/instances.js');
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const client = instanceManager.getClient();
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, name, args)) as Promise<Record<string, any>>;
}

/** The parameters of the last request. */
const sent = (): Record<string, string> => Object.fromEntries(http.calls.at(-1)!.searchParams);
/** What was asked for, `table?query`, in the order of the requests. */
const asked = (): string[] => http.calls.map((u) => `${u.pathname.split('/').at(-1)}?${u.searchParams.get('sysparm_query') ?? ''}`);

beforeEach(() => {
  process.env.SERVICENOW_INSTANCE_URL = 'https://dummy.service-now.com';
  process.env.SERVICENOW_AUTH_METHOD = 'basic';
  process.env.SERVICENOW_BASIC_USERNAME = 'the.account';
  process.env.SERVICENOW_BASIC_PASSWORD = 'd';
  process.env.LOG_LEVEL = 'error';
  process.env.MAX_RETRIES = '0';
  delete process.env.MAX_RECORDS;
  http.calls.length = 0; http.rows = 3; http.total = '500'; http.counts = {}; http.refused = null;
});

describe('ARC-09-C329 — a page says how many there are, and where to read on', () => {
  const page = async (rows: number, total: string | null, args: Record<string, unknown> = {}): Promise<Record<string, any>> => {
    http.rows = rows; http.total = total;
    const answer = await tool('snow_core_records_query', { table: 'incident', limit: 10, ...args });
    delete answer.records;
    return answer;
  };
  const read_from = { table: 'incident', query: null };

  it('10 of 23: the total, that it was cut, and offset + limit as the next page', async () => {
    expect(await page(10, '23')).toEqual({ count: 10, total: 23, limit: 10, offset: 0, truncated: true, next_offset: 10, read_from,
      summary: `Found 10 record(s) in "incident"; 13 more match: read on with offset 10 ${READ_ON}` });
  });

  it('7 rows on a page of 10: 3 are hidden from this account, and the next page is still at 10, not at 7', async () => {
    expect(await page(7, '23')).toEqual({ count: 7, total: 23, limit: 10, offset: 0, truncated: true, next_offset: 10, rows_left_out: true,
      read_from, summary: `Found 7 record(s) in "incident"; 13 more match: read on with offset 10 ${READ_ON}. ${HIDDEN}` });
  });

  it('an empty page in the middle is no end, and does not send the reader back to itself', async () => {
    expect(await page(0, '23', { offset: 10 })).toMatchObject({ count: 0, offset: 10, truncated: true, next_offset: 20, rows_left_out: true });
  });

  it('the last page: nothing left to read on, and no word of hidden rows', async () => {
    expect(await page(3, '23', { offset: 20 })).toEqual({ count: 3, total: 23, limit: 10, offset: 20, truncated: false, read_from,
      summary: 'Found 3 record(s) in "incident"' });
  });

  it('the last page with a hidden row says so, and is the last all the same', async () => {
    expect(await page(2, '23', { offset: 20 })).toEqual({ count: 2, total: 23, limit: 10, offset: 20, truncated: false, rows_left_out: true,
      read_from, summary: `Found 2 record(s) in "incident". ${HIDDEN}` });
  });

  it.each([4, 10, 0])('an instance that does not say how many there are, %i rows on a page of 10: not known, never the end', async (rows) => {
    expect(await page(rows, null)).toEqual({ count: rows, total: null, limit: 10, offset: 0, truncated: null, next_offset: 10, read_from,
      summary: `Found ${rows} record(s) in "incident"; the instance did not say how many there are; there may be more: `
        + `read on with offset 10 ${READ_ON}` });
  });

  it('none at all is none: nothing is hidden, and nothing is left', async () => {
    expect(await page(0, '0')).toEqual({ count: 0, total: 0, limit: 10, offset: 0, truncated: false, read_from,
      summary: 'Found 0 record(s) in "incident"' });
  });

  it('names the query as it was sent, the sort included, so that the next page is a page of the same list', async () => {
    expect((await page(3, '3', { query: 'active=true', orderBy: '-opened_at' })).read_from)
      .toEqual({ table: 'incident', query: 'active=true^ORDERBYDESCopened_at' });
    expect(asked()[0]).toBe('incident?active=true^ORDERBYDESCopened_at');
  });

  it('says it before the rows, which can be long', async () => {
    expect(Object.keys(await tool('snow_core_records_query', { table: 'incident', limit: 3 })).at(-1)).toBe('records');
    expect(Object.keys(await tool('snow_agile_stories_index')).at(-1)).toBe('stories');
  });

  it('the general query names `next_offset`, and no reckoning of its own', async () => {
    const { coreToolManifest } = await import('../../src/tools/core.js');
    const query = coreToolManifest().find((t) => t.name === 'snow_core_records_query')!;
    const { offset } = (query.inputSchema as any).properties;
    expect(offset.description).toContain('next_offset');
    expect(`${offset.description} ${query.description}`).not.toMatch(/offset \+|reached the limit/);
    expect(query.description).toMatch(/truncated is .*null when the instance does not say/);
    expect(query.description).toContain('rows_left_out');
  });
});

describe('ARC-09-C329 — without a total no page is the end', () => {
  it('the description of the general list says so, and where the number is', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const { description } = collectToolCatalog().find((t) => t.name === 'snow_core_records_query')!;
    expect(description).toMatch(/neither a short page nor an empty one is the end, so count the table with the same query \(snow_perf_table_record_count_read\)/);
    expect(description).not.toMatch(/until one comes empty/);
  });
});

describe('ARC-09-C329 — every list answers so', () => {
  interface Schema { type?: string; enum?: unknown[]; items?: Schema; properties?: Record<string, Schema>; required?: string[] }
  /** One value for an argument, from its schema. */
  const valueOf = (name: string, s: Schema): unknown => s.enum?.[0]
    ?? (s.type === 'array' ? [valueOf(name, s.items ?? {})] : s.type === 'number' ? 5 : s.type === 'boolean' ? true : s.type === 'object' ? { a: 'b' }
      : /sys_?ids?$|_id$/.test(name) ? ID : /table|_class$/.test(name) ? 'incident' : 'abc');
  const given = (properties: Record<string, Schema>, names: string[]): Record<string, unknown> =>
    Object.fromEntries(names.map((k) => [k, valueOf(k, properties[k] ?? {})]));
  /** Lists of another kind, and why they do not answer so. */
  const LEFT_OUT: Record<string, string> = {
    snow_core_analysis_impact: 'two walks over relationships, level by level; what was not read stands in not_read',
    snow_cmdb_orphans_query: 'a class that is read on, page by page: one description for all that was read',
  };

  /** Where an answer describes a page: in itself, or under `..._read` beside a part or a figure that was made from it. */
  const pagesIn = (answer: Record<string, any>): Array<Record<string, any>> =>
    [answer, ...Object.entries(answer).filter(([k]) => k.endsWith('_read')).map(([, v]) => v)].filter((p) => p?.read_from);

  it('3 rows came of 5,000: 5,000, cut, and where to read on, in every tool that asks for a list', async () => {
    http.total = '5000';
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const silent = new Set<string>();
    const lists = new Set<string>();
    for (const t of collectToolCatalog().filter((d) => !d.mutates && !d.unsupported)) {
      const { properties = {}, required = [] } = t.inputSchema as Schema;
      for (const args of [given(properties, required), given(properties, Object.keys(properties))]) {
        http.calls.length = 0;
        const answer = await tool(t.name, args).catch((e: Error) => ({ error: e.message }));
        const queryOf = (u: URL): string => u.searchParams.get('sysparm_query') ?? '';
        const limitOf = (u: URL): number => Number(u.searchParams.get('sysparm_limit'));
        const all = http.calls.filter((u) => /^\/api\/now\/table\/[^/]+$/.test(u.pathname));
        // A lookup is no list: one or two rows are asked for to find a record by its name (and then those that are called alike), the choices and the
        // columns of the instance, the kinds of an observable, the records behind the rows of a list, and a first look at the columns that a score has.
        const byName = new Set(all.filter((u) => limitOf(u) === 2).map((u) => u.pathname));
        const reads = all.filter((u) => limitOf(u) !== 1 && !byName.has(u.pathname) && !/\/(sys_choice|sys_dictionary|sys_db_object|sn_ti_observable_type)$/.test(u.pathname)
          && !/(^|\^)(sys_id|agent)IN/.test(queryOf(u)) && !(u.pathname.endsWith('/pa_scores') && !queryOf(u).includes('ORDERBY')));
        if (reads.length > 0) lists.add(t.name);
        if (LEFT_OUT[t.name]) continue;
        const pages = pagesIn(answer);
        for (const { pathname, searchParams } of reads) {
          const table = pathname.split('/').at(-1);
          const [limit, offset] = ['limit', 'offset'].map((k) => Number(searchParams.get(`sysparm_${k}`)));
          // By its query too: one answer can hold two pages of the same table (ARC-09-C348).
          const said = pages.find((p) => p.read_from.table === table
            && (p.read_from.query ?? '') === (searchParams.get('sysparm_query') ?? ''));
          const right = said?.count === Math.min(3, limit) && said.total === 5000 && said.truncated === true && said.next_offset === offset + limit;
          if (!right) silent.add(`${t.name}: ${table}`);
        }
      }
    }
    expect([...silent]).toEqual([]);
    expect(lists.size, 'the tools that ask for a list').toBeGreaterThan(140);
    expect(Object.keys(LEFT_OUT).filter((name) => !lists.has(name)), 'left out, and no list').toEqual([]);
  });

  it('the page of a figure and of a part stands beside it, and the old keys keep their place', async () => {
    http.rows = 25;
    expect(await tool('snow_cmdb_duplicates_query', { limit: 25 })).toMatchObject({ scanned: 25,
      rows_read: { count: 25, total: 500, truncated: true, next_offset: 25, read_from: { table: 'cmdb_ci',
        query: 'active=true^ORDERBYname^ORDERBYserial_number^ORDERBYip_address' } } });
    http.rows = 5;
    expect(await tool('snow_us_current_update_set_read')).toMatchObject({ in_progress_count: 5,
      in_progress_read: { count: 5, total: 500, truncated: true, read_from: { table: 'sys_update_set', query: 'state=in progress' } } });
  });

  it('the ready mentions answer so too', async () => {
    const { instanceManager } = await import('../../src/servicenow/instances.js');
    const { readResource } = await import('../../src/resources/index.js');
    expect(await readResource(instanceManager.getClient(), 'servicenow://my-incidents')).toMatchObject({ count: 3, total: 500, truncated: true,
      next_offset: 20 });
  });

  it.each([
    ['snow_cat_my_approvals_read', 'state=requested^approver=javascript:gs.getUserID()'],
    ['snow_tsk_my_tasks_index', 'active=true^assigned_to=javascript:gs.getUserID()^ORDERBYDESCsys_updated_on'],
  ])('%s: the instance puts the account in, and no name is sent or told', async (name, query) => {
    const answer = await tool(name);
    expect(sent().sysparm_query).toBe(query);
    expect(answer.read_from.query).toBe(query);
    expect(JSON.stringify(answer)).not.toContain('the.account');
  });

  it('the agents: a page as long as the limit is no cut list, and the filter on its rows leaves the page its own number', async () => {
    http.rows = 25; http.total = '25';
    const answer = await tool('snow_ai_ai_agents_index', { limit: 25 });
    expect(answer).toMatchObject({ count: 25, total: 25, truncated: false, summary: 'Found 25 record(s) in "sn_aia_agent"' });
    expect(answer).not.toHaveProperty('next_offset');
    expect(await tool('snow_ai_ai_agents_index', { limit: 25, active: false })).toMatchObject({ count: 0, total: 25, truncated: false, agents: [],
      summary: '0 of the rows read have active=false. Found 25 record(s) in "sn_aia_agent"' });
  });
});

describe('ARC-09-C329 — the ten methods that asked with an address of their own', () => {
  it.each([
    ['snow_core_relationships_index', { ci_sys_id: ID }, 'relationships', 'cmdb_rel_ci', `parent=${ID}^ORchild=${ID}`, 1000],
    ['snow_core_discovery_schedules_index', { active_only: true }, 'schedules', 'discovery_schedule', 'active=true', 1000],
    ['snow_core_mid_servers_index', { active_only: true }, 'mid_servers', 'ecc_agent', 'status=Up', 1000],
    ['snow_core_mid_servers_index', {}, 'mid_servers', 'ecc_agent', null, 1000],
    ['snow_core_cmdb_ci_query', { query: 'name=a&b', limit: 7 }, 'records', 'cmdb_ci', 'name=a&b', 7],
    ['snow_core_active_events_index', { limit: 7 }, 'records', 'em_event', null, 7],
  ])('%s: asks for so many, and says how many there are', async (name, args, key, table, query, limit) => {
    http.total = '2500';
    const answer = await tool(name, args);
    expect([http.calls.length, http.calls[0]!.pathname, sent().sysparm_limit, sent().sysparm_query ?? null])
      .toEqual([1, `/api/now/table/${table}`, String(limit), query]);
    expect(answer).toMatchObject({ count: 3, total: 2500, truncated: true, next_offset: limit, read_from: { table, query } });
    expect(answer[key]).toHaveLength(3);
  });

  it('the CIs behind a service: 3 of 2,500, under the names that the tool always had', async () => {
    http.total = '2500';
    const answer = await tool('snow_core_service_mapping_summary_read', { service_sys_id: ID });
    expect(asked()).toEqual([`${ID}?`, `cmdb_rel_ci?parent=${ID}^ORchild=${ID}`]);
    expect(sent().sysparm_limit).toBe('1000');
    expect(answer).toMatchObject({ service: { name: 'n0' }, related_cis_count: 3, total: 2500, truncated: true, next_offset: 1000 });
    expect(answer.related_cis).toHaveLength(3);
  });

  it.each([
    ['snow_core_user_read', { user_identifier: 'a+b@example.com' }, 'sys_user', 'user_name=a+b@example.com^ORemail=a+b@example.com'],
    ['snow_core_group_read', { group_identifier: 'R&D' }, 'sys_user_group', 'name=R&D'],
  ])('%s: a sign of an address in the name reaches the instance as it was written', async (name, args, table, query) => {
    // The rows here are called otherwise, so none is opened (ARC-09-C339): this is about what was asked.
    http.rows = 1; http.total = '1';
    await tool(name, args).catch(() => undefined);
    expect(asked()[0]).toBe(`${table}?${query}`);
    http.rows = 0; http.total = '0';
    await expect(tool(name, args)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('the columns of a table: a reference by its value, as before, and a name that no table can have is not sent', async () => {
    const { columns } = await tool('snow_core_table_schema_read', { table: 'incident' });
    expect(columns).toContainEqual({ element: 'assigned_to', value_sample: 'b'.repeat(32) });
    http.calls.length = 0;
    await expect(tool('snow_core_table_schema_read', { table: 'incident?x=1' })).rejects.toThrow('Invalid table name');
    expect(http.calls).toEqual([]);
  });
});

describe('ARC-09-C329 — the health of the CMDB is counted, not read off a page', () => {
  it('4,000 servers and 9,000 network adapters: their number, and the shares of all of them', async () => {
    http.counts = {
      'cmdb_ci_server?': 4000, 'cmdb_ci_server?ip_addressISNOTEMPTY': 3000, 'cmdb_ci_server?osISNOTEMPTY': 1000, 'cmdb_ci_server?serial_numberISNOTEMPTY': 2,
      'cmdb_ci_network_adapter?': 9000, 'cmdb_ci_network_adapter?ip_addressISNOTEMPTY': 6000, 'cmdb_ci_network_adapter?mac_addressISNOTEMPTY': 9000,
    };
    expect(await tool('snow_core_health_dashboard_read')).toEqual({
      server_metrics: { total: 4000, with_ip: 3000, with_os: 1000, with_serial: 2, ip_completeness: '75.00', os_completeness: '25.00',
        read_from: { table: 'cmdb_ci_server', query: null } },
      network_metrics: { total: 9000, with_ip: 6000, with_mac: 9000, ip_completeness: '66.67', mac_completeness: '100.00',
        read_from: { table: 'cmdb_ci_network_adapter', query: null } },
    });
    expect(http.calls.every((u) => u.pathname.startsWith('/api/now/stats/')), 'no page is read').toBe(true);
  });

  it('a CMDB with neither has no shares, and nothing more is asked', async () => {
    expect(await tool('snow_core_health_dashboard_read')).toMatchObject({
      server_metrics: { total: 0, with_ip: 0, with_os: 0, with_serial: 0, ip_completeness: '0', os_completeness: '0' },
      network_metrics: { total: 0, with_ip: 0, with_mac: 0, ip_completeness: '0', mac_completeness: '0' },
    });
    expect(asked()).toEqual(['cmdb_ci_server?', 'cmdb_ci_network_adapter?']);
  });

  it('a refused sign-in is asked for once: every further one can lock the account', async () => {
    http.refused = [401, 'User Not Authenticated'];
    await expect(tool('snow_core_health_dashboard_read')).rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(http.calls).toHaveLength(1);
  });
});
