// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C344 — a filter that the instance cannot read is refused, not ignored.
 *
 * By default an instance leaves out the part of a query that it cannot read, a wrong field name for one, and answers with the rest;
 * with `glide.invalid_query.returns_no_rows` it answers with nothing (`markdown/api-reference/rest-apis/c_TableAPI.md`,
 * sysparm_query). Until now `role_name=admin` on `sys_user_has_role` gave every role of every user, and "4900 more match".
 *
 * The instance of this file has the columns of `http.tables` and no other, and counts as a real one does: a name that it does not
 * have is left out of the count, or empties it with the property. Which of the two it does, the client learns from one count with a name
 * that no table has (`LEARNS`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import { schemaCache } from '../../src/tools/schema-cache.js';
import { expandPreset } from '../../src/utils/permissions.js';

const http = vi.hoisted(() => ({
  calls: [] as URL[], open: 0, together: 0, size: 5000, rows: 3, total: '5000' as string | null,
  /** The property: a query that the instance cannot read gives no rows. */
  strict: false,
  /** Table, its columns, and for a reference the table that it points to. */
  tables: {} as Record<string, Record<string, string>>,
  /** Columns that a row shows and that the instance does not filter by. */
  shownOnly: [] as string[],
  /** What the rows show in a column, one after the other, the last one again for the rest. Without it a column holds 'x'. */
  shows: {} as Record<string, unknown[]>,
  /** How many records are empty and not empty at once in a column that the table has. */
  both: {} as Record<string, number>,
  /** The status that a count is answered with, by a part of its query ('' is the count of the whole table), and the one that everything is answered with. */
  refuses: {} as Record<string, number>, down: 0,
  /** The counts never come. */
  silent: false,
}));
vi.mock('../../src/servicenow/http.js', () => {
  /** `caller_id.email` goes on in the table that `caller_id` points to. */
  const has = (table: string, name: string): boolean => {
    const [first, ...rest] = name.split('.');
    const to = http.tables[table]?.[first!];
    return to !== undefined && (rest.length === 0 || has(to, rest.join('.')));
  };
  /** How many match: what is asked of a name that the instance does not have is left out, so all of them match. */
  const count = (table: string, query: string): number => {
    const [, name, or] = /^(.+)ISEMPTY\^(OR)?\1ISNOTEMPTY$/.exec(query) ?? [];
    if (!name) return http.size;
    if (has(table, name) && !http.shownOnly.includes(name)) return or ? http.size : http.both[name] ?? 0;
    return http.strict ? 0 : http.size;
  };
  const row = (table: string, fields: string | null, i: number): Record<string, unknown> => {
    const names = fields?.split(',') ?? Object.keys(http.tables[table] ?? {});
    return Object.fromEntries(names.filter((name) => has(table, name)).map((name) => {
      const to = http.tables[table]![name];
      const shows = http.shows[name];
      return [name, shows ? shows[Math.min(i, shows.length - 1)] : to ? { link: `https://dummy.service-now.com/api/now/table/${to}/${'e'.repeat(32)}`, value: 'e'.repeat(32) } : 'x'];
    }));
  };
  return {
    snFetch: async (address: string | URL, init: { signal?: AbortSignal } = {}) => {
      const url = new URL(String(address));
      http.calls.push(url);
      const [, kind, table = ''] = /^\/api\/now\/(table|stats)\/([^/]+)/.exec(url.pathname) ?? [];
      const query = url.searchParams.get('sysparm_query') ?? '';
      if (kind === 'stats') {
        http.together = Math.max(http.together, ++http.open);
        await new Promise((go) => { setImmediate(go); });
        http.open -= 1;
        if (http.silent) await new Promise((_, stop) => { init.signal?.addEventListener('abort', () => stop(new Error('aborted'))); });
      }
      const status = http.down || (kind === 'stats' ? Object.entries(http.refuses).find(([part]) => (part ? query.includes(part) : !query))?.[1] : 0);
      const rows = Math.min(http.rows, Number(url.searchParams.get('sysparm_limit') ?? http.rows));
      const body = status ? { error: { message: 'refused' } }
        : { result: kind === 'table' ? Array.from({ length: rows }, (_, i) => row(table, url.searchParams.get('sysparm_fields'), i))
          : url.searchParams.has('sysparm_group_by') ? [{ stats: { count: '7' } }] : { stats: { count: String(count(table, query)) } } };
      return {
        ok: !status, status: status || 200, statusText: '', json: async () => body, text: async () => JSON.stringify(body),
        headers: { get: (name: string) => (kind === 'table' && name.toLowerCase() === 'x-total-count' ? http.total : null) },
      };
    },
    resetHttpDispatcher: () => {},
    proxyConfigured: () => false,
  };
});

// The walk over all tools calls also those that start the ServiceNow SDK, and `npx` would ask the network for it: no test may do that.
vi.mock('node:child_process', async () => (await import('../helpers/no-programs.js')).noPrograms());

useLicensedSession();

const signIn = { instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic' as const, basic: { username: 'the.account', password: 'd' } };
/** What an instance and its session remember lasts as long as the client. */
let client: ServiceNowClient;

/** A tool through the router, as a caller meets it, on an instance where every flag is on. */
async function tool(name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, name, args)) as Promise<Record<string, any>>;
}
const query = (table: string, filter: string, more: Record<string, unknown> = {}) =>
  tool('snow_core_records_query', { table, query: filter, fields: 'sys_id', ...more });

/** What was asked for, `table?query`, in the order of the requests. */
const asked = (): string[] => http.calls.map((u) => `${u.pathname.split('/').at(-1)}?${u.searchParams.get('sysparm_query') ?? ''}`);
/** The one question of a session that is about no name of a caller: what this instance does with a name that no table has. */
const LEARNS = 'sys_user?snowarch_no_such_columnISEMPTY^snowarch_no_such_columnISNOTEMPTY';
/** The names that the instance was asked about, in order. */
const names = (): string[] => asked().filter((q) => q !== LEARNS).flatMap((q) => /^[^?]*\?(.+)ISEMPTY\^\1ISNOTEMPTY$/.exec(q)?.[1] ?? []);
/** A column as `snow_disco_table_discover` keeps it. */
const column = (element: string, more: Record<string, unknown> = {}) => ({ element, internal_type: 'string', label: element, max_length: 40,
  mandatory: false, read_only: false, ...more });

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ ...signIn, maxRetries: 0 });
  http.calls.length = 0;
  schemaCache.clear();
  Object.assign(http, { together: 0, size: 5000, rows: 3, total: '5000', strict: false, shownOnly: [], shows: {}, both: {}, refuses: {}, down: 0, silent: false, tables: {
    incident: { sys_id: '', number: '', active: '', priority: '', assigned_to: 'sys_user', assignment_group: 'sys_user_group', caller_id: 'sys_user',
      sys_created_on: '' },
    sys_user: { sys_id: '', name: '', email: '', active: '', manager: 'sys_user' },
    sys_user_group: { sys_id: '', name: '' },
    sys_user_has_role: { sys_id: '', user: 'sys_user', role: 'sys_user_role' },
  } });
});
afterEach(() => { vi.useRealTimers(); });

describe('ARC-09-C344 — a name that the instance does not have', () => {
  it('is refused, with the table, the nearest name and what the instance would have done', async () => {
    const answer = tool('snow_core_records_query',
      { table: 'sys_user_has_role', query: 'user.active=true^role_name=admin', fields: 'user,role' });
    await expect(answer).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(
      /"sys_user_has_role" by "role_name": the table has no such column, or this account may not filter by it\./) });
    await expect(answer).rejects.toThrow('The instance would have left this part out and answered with the rest.');
    await expect(answer).rejects.toThrow('Near "role_name": role (a reference to sys_user_role; role.<column> filters by one of its columns).');
  });

  it.each([
    ['assigment_group=x', 'Near "assigment_group": assignment_group'],
    ['assignedTo=x', 'Near "assignedTo": assigned_to'],
    ['caller_id.emial=x', 'Near "caller_id.emial": caller_id.email'],
    ['caller_id.manager.nam=x', 'Near "caller_id.manager.nam": caller_id.manager.name'],
    ['zz=1', 'snow_disco_table_discover lists the columns of a table.'],
  ])('%s: %s', async (filter, advice) => {
    await expect(query('incident', filter)).rejects.toThrow(advice);
  });

  it('two of them are named together, and the table is counted once for both', async () => {
    await expect(query('incident', 'yy=1^priority=1^zz=1')).rejects.toThrow('"incident" by "yy" and "zz": the table has no such columns');
    expect(http.calls.filter((u) => u.pathname.includes('/stats/') && !u.searchParams.get('sysparm_query'))).toHaveLength(1);
  });

  it('a column that the table shows, and by which the instance does not filter, is called that', async () => {
    http.tables.incident!.close_notes = '';
    http.shownOnly = ['close_notes'];
    await expect(query('incident', 'close_notesLIKEvpn')).rejects.toThrow('"incident" by "close_notes", although the table shows that column.');
  });

  it('with the property the answer was empty: refused as well, and the message says what an empty answer would have looked like', async () => {
    Object.assign(http, { strict: true, rows: 0, total: '0' });
    await expect(query('incident', 'prioriy=1')).rejects.toThrow(
      /by "prioriy".*The instance answers a filter that it cannot read with no rows, as if there were none/);
  });

  it('a wrong name in the sort is refused too: the list would come unsorted', async () => {
    await expect(query('incident', 'active=true^ORDERBYDESCcreated')).rejects.toThrow('by "created"');
    await expect(query('incident', 'active=true', { orderBy: '-opened' })).rejects.toThrow('by "opened"');
  });
});

// A name that is left out gives the count of the table without it. The pages have one line for "is empty" and one for "is empty string" and
// do not say how they differ (platform-user-interface/r_OpAvailableFiltersQueries.md), so a record may be empty and not empty at once.
describe('ARC-09-C344 — a few records that are empty and not empty at once are no proof that the name was left out', () => {
  const refused = (e: Error) => ({ refused: e.message });

  it.each(['priority', 'caller_id.email'])('%s: the list is the answer, and the name is known from then on', async (name) => {
    http.both = { [name]: 3 };
    const answer = await query('incident', `${name}=x`).catch(refused);
    expect(answer).toMatchObject({ count: 3 });
    expect(answer).not.toHaveProperty('filter_not_checked');
    expect(asked().slice(1)).toEqual([`incident?${name}ISEMPTY^${name}ISNOTEMPTY`, 'incident?']);
    http.calls.length = 0;
    await query('incident', `${name}=x`);
    expect(names()).toEqual([]);
  });

  it.each([[5003, true], [4500, true], [4499, false]])('%i of 5000 (records come and go between the two counts): refused is %s', async (both, no) => {
    http.both = { priority: both };
    const answer = await query('incident', 'priority=1').catch(refused);
    expect('refused' in answer).toBe(no);
  });

  it('a wrong name beside it is still refused, and only that one', async () => {
    http.both = { priority: 3 };
    await expect(query('incident', 'priority=1^zz=1')).rejects.toThrow('"incident" by "zz": the table has no such column,');
  });

  it('the table cannot be counted: no proof, so no refusal, and the name is asked about again', async () => {
    http.refuses = { '': 500 };
    expect(await query('incident', 'zz=1^priority=1').catch(refused)).toMatchObject({ count: 3, filter_not_checked: ['zz'] });
    http.refuses = {};
    await expect(query('incident', 'zz=1')).rejects.toThrow('by "zz"');
  });

  it('the date of a trend is held to the same proof', async () => {
    http.both = { sys_created_on: 3 };
    expect(await tool('snow_rpt_query_trend', { table: 'incident', date_field: 'sys_created_on', group_by: 'priority', periods: 1 }).catch(refused))
      .toMatchObject({ periods: [{ data: [{ stats: { count: '7' } }] }] });
  });
});

describe('ARC-09-C344 — a column that the rows show empty is no column that is filtered by', () => {
  const list = (filter: string, more: Record<string, unknown> = {}) => tool('snow_core_records_query', { table: 'incident', query: filter, ...more });

  it.each([
    ['', {}],
    [{ display_value: 'Restarted the server', value: '' }, { display_value: 'all' }],
  ])('%j in every row: the name is counted like any other', async (value, more) => {
    http.tables.incident!.close_notes = '';
    Object.assign(http, { shownOnly: ['close_notes'], shows: { close_notes: [value] } });
    await expect(list('close_notesLIKEvpn', more)).rejects.toThrow('"incident" by "close_notes", although the table shows that column.');
  });

  it('(control) a value in one of the rows is enough, and nothing is counted', async () => {
    http.shows = { priority: ['', '', '1'] };
    expect(await list('priority=1')).toMatchObject({ count: 3 });
    expect(asked()).toHaveLength(1);
  });

  it.each([
    ['work_notes', 'with element=work_notes^valueLIKE...'],
    ['comments', 'with element=comments^valueLIKE...'],
    ['comments_and_work_notes', 'with elementINcomments,work_notes^valueLIKE...'],
    ['parent.work_notes', 'with element=work_notes^valueLIKE...'],
  ])('%s: neither counted nor refused, and the answer says where the entries of a journal are', async (name, way) => {
    const answer = await query('incident', `${name}LIKEvpn^priority=1`).catch((e: Error) => ({ refused: e.message }));
    expect(answer).toMatchObject({ count: 3, filter_not_checked: [`${name} (a journal: its entries are records of sys_journal_field, to be searched there ${way})`],
      summary: expect.stringContaining('sys_journal_field') });
    expect(names()).toEqual(['priority']);
  });

  it('the type in the dictionary decides when it was read', async () => {
    http.tables.incident!.comments = '';
    // The Table API gives the type as a reference.
    const type = (value: string) => ({ internal_type: { link: `https://dummy.service-now.com/api/now/table/sys_glide_object?name=${value}`, value } });
    schemaCache.set('dummy', 'incident', [column('u_log', type('journal_input')), column('u_all', type('journal_list')), column('comments', type('string'))] as never);
    expect(await query('incident', 'u_logLIKEx^u_allLIKEx^commentsLIKEx')).toMatchObject({ filter_not_checked: [
      expect.stringContaining('u_log (a journal: its entries are records of sys_journal_field, to be searched there with element=u_log^valueLIKE...'),
      expect.stringContaining('u_all (a journal: its entries are records of sys_journal_field, to be searched there with valueLIKE...'),
    ] });
    expect(names()).toEqual([]);
  });

  it('the names that one record showed, where the dictionary said nothing, are no proof', async () => {
    http.tables.incident!.close_notes = '';
    http.shownOnly = ['close_notes'];
    schemaCache.set('dummy', 'incident', [column('close_notes')], undefined, true);
    await expect(query('incident', 'close_notesLIKEvpn')).rejects.toThrow('by "close_notes"');
  });
});

describe('ARC-09-C344 — what this instance does with a name that it cannot read is learnt once', () => {
  it('left out, which is the default: 0 is the proof, and no name is counted twice', async () => {
    Object.assign(http, { rows: 0, total: '0' });
    expect(await query('incident', 'priority=9^active=true')).not.toHaveProperty('filter_not_checked');
    expect(asked().slice(1)).toEqual(['incident?priorityISEMPTY^priorityISNOTEMPTY', 'incident?activeISEMPTY^activeISNOTEMPTY', LEARNS]);
    http.calls.length = 0;
    await query('sys_user', 'name=x');
    expect(asked().slice(1)).toEqual(['sys_user?nameISEMPTY^nameISNOTEMPTY']);
  });

  it('(control) nothing came: the table may be empty, so the name is not remembered, and a wrong one is found when there are records', async () => {
    Object.assign(http, { rows: 0, total: '0', size: 0 });
    const empty = vi.spyOn(client, 'countRecords').mockImplementation(async (table) => (table === 'sys_user' ? 40 : 0));
    expect(await query('incident', 'zz=9')).not.toHaveProperty('filter_not_checked');
    empty.mockRestore();
    Object.assign(http, { rows: 3, total: '3', size: 3 });
    await expect(query('incident', 'zz=9')).rejects.toThrow('by "zz"');
  });

  describe('answered with no rows (glide.invalid_query.returns_no_rows)', () => {
    beforeEach(() => { http.strict = true; });

    it.each([
      ['snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'zz' }],
      ['snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'priority', aggregate: 'SUM', aggregate_field: 'zz' }],
      ['snow_rpt_query_trend', { table: 'incident', date_field: 'sys_created_on', group_by: 'zz' }],
      ['snow_fluent_query', { table: 'incident', aggregate: 'COUNT', groupBy: 'zz' }],
    ])('%s %j: a figure that came back is no proof, and the list after it does not take the name for one that the table has', async (name, args) => {
      const words = /by "zz".*The instance answers a filter that it cannot read with no rows, as if there were none/;
      const first = await tool(name, args).catch((e: Error) => ({ refused: e.message }));
      Object.assign(http, { rows: 0, total: '0' });
      const list = await query('incident', 'zz=1').catch((e: Error) => ({ refused: e.message }));
      expect([first, list]).toEqual([{ refused: expect.stringMatching(words) }, { refused: expect.stringMatching(words) }]);
    });

    it('a name that the table has is asked about twice, once for the session', async () => {
      await query('incident', 'priority=1');
      expect(asked().slice(1)).toEqual(['incident?priorityISEMPTY^priorityISNOTEMPTY', LEARNS, 'sys_user?', 'incident?priorityISEMPTY^ORpriorityISNOTEMPTY']);
      http.calls.length = 0;
      await query('incident', 'priority=2');
      expect(asked()).toHaveLength(1);
    });
  });

  it('fields that are measured at the same time ask it once', async () => {
    await tool('snow_perf_table_completeness_check', { table: 'incident', fields: 'number,active,priority' });
    expect(asked().filter((q) => q === LEARNS)).toHaveLength(1);
  });

  it.each([[500, 2], [403, 1]])('it cannot be learnt (%i): the second count decides, nothing is said, and it is asked %i time(s) in two calls', async (status, times) => {
    http.refuses = { snowarch_no_such_column: status };
    expect(await query('incident', 'priority=1')).not.toHaveProperty('filter_not_checked');
    expect(asked()).toContain('incident?priorityISEMPTY^ORpriorityISNOTEMPTY');
    await query('incident', 'active=true');
    expect(asked().filter((q) => q === LEARNS)).toHaveLength(times);
  });
});

describe('ARC-09-C344 — a name that the instance has', () => {
  it('costs one count, once for the table and the session, after the list', async () => {
    const answer = await query('incident', 'priority=1^assignment_group.name=Network', { orderBy: '-sys_created_on' });
    expect(answer).toMatchObject({ count: 3, total: 5000 });
    expect(answer).not.toHaveProperty('filter_not_checked');
    expect(asked()).toEqual([
      'incident?priority=1^assignment_group.name=Network^ORDERBYDESCsys_created_on',
      'incident?priorityISEMPTY^priorityISNOTEMPTY',
      'incident?assignment_group.nameISEMPTY^assignment_group.nameISNOTEMPTY',
      'incident?sys_created_onISEMPTY^sys_created_onISNOTEMPTY',
      LEARNS,
    ]);
    http.calls.length = 0;
    await query('incident', 'priority=2');
    expect(names(), 'a second list of the same table').toEqual([]);
    await query('sys_user_has_role', 'user=x^priority=1').catch(() => {});
    expect(names(), 'the same name of another table').toEqual(['user', 'priority']);
  });

  it('costs nothing when the rows of the list show it, or the columns of the table were read', async () => {
    await tool('snow_core_records_query', { table: 'incident', query: 'priority=1^active=true^sys_idISNOTEMPTY' });
    expect(asked()).toEqual(['incident?priority=1^active=true^sys_idISNOTEMPTY']);
    schemaCache.set('dummy', 'incident', [column('caller_id', { reference: 'sys_user' }), column('number')]);
    schemaCache.set('dummy', 'sys_user', [column('email')]);
    http.calls.length = 0;
    await query('incident', 'caller_id.email=x^number=y');
    expect(names()).toEqual([]);
    await expect(query('incident', 'caller_id.emial=x')).rejects.toThrow('by "caller_id.emial"');
    expect(names()).toEqual(['caller_id.emial']);
  });

  it('an empty list costs the same one count', async () => {
    Object.assign(http, { rows: 0, total: '0' });
    expect(await query('incident', 'priority=9')).toMatchObject({ count: 0, total: 0 });
    expect(asked().slice(1)).toEqual(['incident?priorityISEMPTY^priorityISNOTEMPTY', LEARNS]);
  });

  it('an empty table proves nothing: no refusal and no notice, and the name is asked about again the next time', async () => {
    Object.assign(http, { rows: 0, total: '0', size: 0, strict: true });
    const answer = await query('incident', 'zz=9');
    expect(answer).toMatchObject({ count: 0 });
    expect(answer).not.toHaveProperty('filter_not_checked');
    expect(names()).toEqual(['zz']);
    Object.assign(http, { rows: 3, total: '3', size: 3, strict: false });
    await expect(query('incident', 'zz=9')).rejects.toThrow('by "zz"');
  });

  it('the filter that a tool writes itself is not asked about, only the part of its caller', async () => {
    http.tables.sys_update_set = { sys_id: '', state: '', application: '' };
    await tool('snow_us_update_sets_index', { state: 'in progress', query: 'application=x' });
    expect(names()).toEqual(['application']);
  });
});

describe('ARC-09-C344 — which names stand in a filter', () => {
  it.each([
    ['active=true^ORpriority!=2^NQnumberSTARTSWITHINC^EQ', ['active', 'priority', 'number']],
    ['priorityIN1,2^priorityNOT IN3^numberLIKEa^numberNOT LIKEb^numberENDSWITHc', ['priority', 'number']],
    ['priorityBETWEEN1@3^sys_created_onONToday@javascript:gs.daysAgoStart(0)@javascript:gs.daysAgoEnd(0)', ['priority', 'sys_created_on']],
    ['sys_created_on>=javascript:gs.daysAgo(7)^caller_id.manager.nameISNOTEMPTY', ['sys_created_on', 'caller_id.manager.name']],
    ['assigned_toSAMEAScaller_id^assigned_toDYNAMIC90d1921e5f510100a9ad2572f2b477fe', ['assigned_to', 'caller_id']],
    ['sys_created_onRELATIVEGT@hour@ago@3^numberISEMPTY', ['sys_created_on', 'number']],
    ['GROUPBYpriority^ORDERBYnumber^ORDERBYDESCactive', ['priority', 'number', 'active']],
    ['numberLIKEa^^ORpriority=1', ['number']],
  ])('%s', async (filter, found) => {
    await query('incident', filter);
    expect(names()).toEqual(found);
  });

  it('sys_id is in every table', async () => {
    await query('incident', 'sys_id!=x^priority=1', { fields: 'number' });
    expect(names()).toEqual(['priority']);
  });

  it.each([
    ['123TEXTQUERY321=vpn', ['123TEXTQUERY321=vpn']],
    ['RLQUERYtask_sla.task,>=1^has_breached=true^ENDRLQUERY', ['RLQUERYtask_sla.task,>=1^has_breached=true^ENDRLQUERY']],
    ['JOINincident.sys_id=task_sla.task!has_breached=true', ['JOINincident.sys_id=task_sla.task!has_breached=true']],
    ['short description contains network', ['short description contains network']],
    [`variables.${'a'.repeat(32)}=x`, [`variables.${'a'.repeat(32)}`]],
    ['ORDERBYnumber^ORDERBYDESC', ['ORDERBYDESC']],
  ])('%s: what is no name of a column is not asked about and not refused, and the answer says so', async (filter, unread) => {
    const answer = await query('incident', `priority=1^${filter}`);
    expect(answer.filter_not_checked).toEqual(unread);
    expect(answer.summary).toContain('Not checked whether the instance could read this part of the filter');
    expect(answer.count).toBe(3);
    expect(names()).not.toContain(unread[0]);
  });

  it('a very long word is read in no time', async () => {
    const filter = `priority=1^${'aB.'.repeat(1300)}`;
    const began = performance.now();
    const answer = await query('incident', filter);
    expect(answer.filter_not_checked).toHaveLength(1);
    expect(answer.filter_not_checked[0].length).toBeLessThan(100);
    expect(performance.now() - began).toBeLessThan(1000);
  });
});

describe('ARC-09-C344 — a check that cannot be made never stops the call', () => {
  it('at most six names in a call, all at the same time; the others are named, and asked about in the next', async () => {
    http.tables.incident = Object.fromEntries('abcdefgh'.split('').map((name) => [name, '']));
    const filter = 'abcdefgh'.split('').map((name) => `${name}=1`).join('^');
    const answer = await query('incident', filter);
    expect(answer).toMatchObject({ count: 3, filter_not_checked: ['g', 'h'] });
    expect(answer.summary).toMatch(/"g", "h"/);
    expect(names()).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(http.together, 'counts at the same time').toBe(6);
    http.calls.length = 0;
    expect(await query('incident', filter)).not.toHaveProperty('filter_not_checked');
    expect(names()).toEqual(['g', 'h']);
  });

  it('a page that is cut to fit still says it', async () => {
    const { cutPage, describePage } = await import('../../src/utils/list-page.js');
    const page = describePage({ count: 3, total: 9, limit: 3, offset: 0, table: 'incident', query: 'a=1', filter_not_checked: ['a'] });
    expect(cutPage(page, 1)).toMatchObject({ count: 1, filter_not_checked: ['a'], summary: expect.stringContaining('this part of the filter: "a"') });
  });

  it('a count that fails is not repeated; the next call asks again', async () => {
    client = new ServiceNowClient({ ...signIn, maxRetries: 3, retryDelayMs: 0 });
    http.refuses = { 'priorityISEMPTY': 500 };
    expect(await query('incident', 'priority=1^active=true')).toMatchObject({ count: 3, filter_not_checked: ['priority'] });
    expect(names()).toEqual(['priority', 'active']);
    http.refuses = {};
    http.calls.length = 0;
    expect(await query('incident', 'priority=1^active=true')).not.toHaveProperty('filter_not_checked');
    expect(names()).toEqual(['priority']);
  });

  it('a count that this account may not make is not asked for again', async () => {
    http.refuses = { 'priorityISEMPTY': 403 };
    expect(await query('incident', 'priority=1')).toMatchObject({ count: 3, filter_not_checked: ['priority'] });
    http.calls.length = 0;
    expect(await query('incident', 'priority=1')).toMatchObject({ count: 3, filter_not_checked: ['priority'] });
    expect(names()).toEqual([]);
  });

  it('a count that does not come is waited for five seconds', async () => {
    const { routeToolInvocation } = await import('../../src/tools/index.js');
    expect(routeToolInvocation).toBeTypeOf('function');
    http.silent = true;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let answer: Record<string, any> | undefined;
    const call = query('incident', 'priority=1').then((a) => { answer = a; });
    for (let i = 0; i < 200 && names().length === 0; i += 1) await new Promise((go) => { setImmediate(go); });
    expect(names()).toEqual(['priority']);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(answer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    await call;
    expect(answer).toMatchObject({ count: 3, filter_not_checked: ['priority'] });
  });

  it('a refused sign-in is met once: the list is asked for before anything is counted', async () => {
    http.down = 401;
    await expect(query('incident', 'zz=1^priority=1')).rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(asked()).toEqual(['incident?zz=1^priority=1']);
  });

  it('with the property, an empty list and a name through a reference: no proof, so no refusal', async () => {
    // Whether a record without a caller counts as "empty" in caller_id.email is on no page.
    Object.assign(http, { strict: true, rows: 0, total: '0' });
    expect(await query('incident', 'caller_id.emial=x')).toMatchObject({ count: 0, filter_not_checked: ['caller_id.emial'] });
  });
});

describe('ARC-09-C344 — figures and the other tools that pass a filter on', () => {
  it.each([
    ['snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'priority', query: 'zz=1' }],
    ['snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'zz' }],
    ['snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'priority', aggregate: 'SUM', aggregate_field: 'zz' }],
    ['snow_rpt_query_trend', { table: 'incident', date_field: 'sys_created_on', group_by: 'priority', query: 'zz=1' }],
    ['snow_rpt_query_trend', { table: 'incident', date_field: 'sys_created_on', group_by: 'zz' }],
    ['snow_perf_table_record_count_read', { table: 'incident', query: 'zz=1' }],
    ['snow_perf_table_completeness_check', { table: 'incident', fields: 'number', query: 'zz=1' }],
    ['snow_fluent_query', { table: 'incident', where: [['zz', '=', '1']] }],
    ['snow_fluent_query', { table: 'incident', orWhere: [['zz', '=', '1']], aggregate: 'COUNT', groupBy: 'priority' }],
    ['snow_fluent_query', { table: 'incident', aggregate: 'COUNT', groupBy: 'zz' }],
  ])('%s %j', async (name, args) => {
    await expect(tool(name, args)).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('by "zz"') });
  });

  it('a figure says too what could not be checked', async () => {
    http.refuses = { 'priorityISEMPTY': 500 };
    expect(await tool('snow_perf_table_record_count_read', { table: 'incident', query: 'priority=1' }))
      .toEqual({ table: 'incident', query: 'priority=1', record_count: 5000, filter_not_checked: ['priority'] });
    expect(await tool('snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'priority' }))
      .toMatchObject({ results: [{ stats: { count: '7' } }], filter_not_checked: ['priority'] });
  });

  it('a count is not sorted, so the sort of its query is neither sent nor checked', async () => {
    expect(await tool('snow_perf_table_record_count_read', { table: 'incident', query: 'priority=1^ORDERBYzz' })).toMatchObject({ record_count: 5000 });
    expect(asked()).toEqual(['incident?priority=1', 'incident?priorityISEMPTY^priorityISNOTEMPTY', LEARNS]);
  });

  it('counts of several tables: a table without the column has no number, and the others keep theirs', async () => {
    const answer = await tool('snow_perf_record_counts_compare', { tables: ['incident', 'sys_user'], query: 'priority=1' });
    expect(answer.table_counts.incident).toEqual({ accessible: true, record_count: 5000 });
    expect(answer.table_counts.sys_user).toEqual({ accessible: true, error: expect.stringContaining('"sys_user" by "priority"') });
  });

  it('every tool that passes the filter of its caller on refuses a name that the table does not have', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    type Schema = { properties?: Record<string, { type?: string; enum?: unknown[] }>; required?: string[] };
    const passing: string[] = [];
    const silent: string[] = [];
    for (const t of collectToolCatalog()) {
      const { properties = {}, required = [] } = t.inputSchema as Schema;
      if (!properties.query || t.mutates || t.unsupported) continue;
      const args: Record<string, unknown> = Object.fromEntries(required.map((name) => [name, properties[name]?.enum?.[0]
        ?? (properties[name]?.type === 'array' ? ['incident'] : properties[name]?.type === 'number' ? 1 : name === 'table' ? 'incident' : 'number')]));
      http.calls.length = 0;
      client = new ServiceNowClient({ ...signIn, maxRetries: 0 });
      const answer = await tool(t.name, { ...args, query: 'zz_asked=1' }).catch((e: Error) => ({ error: e.message }));
      if (!asked().some((q) => /(?:\?|\^)zz_asked=1(?:\^|$)/.test(q))) continue;
      passing.push(t.name);
      if (!JSON.stringify(answer).includes('by \\"zz_asked\\"')) silent.push(t.name);
    }
    expect(silent).toEqual([]);
    expect(passing.length, 'the tools that pass a filter on').toBeGreaterThan(20);
  });
});

describe('ARC-09-C344 — it is said where a caller reads it', () => {
  it('in the description of the general list tool and on the page about queries', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const { QUERY_SYNTAX_REFERENCE } = await import('../../src/resources/query-syntax.js');
    const { description } = collectToolCatalog().find((t) => t.name === 'snow_core_records_query')!;
    expect(description).toMatch(/column that the table does not have is refused/);
    expect(description).toMatch(/filter_not_checked/);
    expect(QUERY_SYNTAX_REFERENCE).toMatch(/An instance leaves out the part of a query that it cannot read/);
    expect(QUERY_SYNTAX_REFERENCE).toMatch(/filter_not_checked/);
    // It counts with two operators that a query_match rule holds; a query_range rule is another one (platform-security/access-control/query-acl-rule.md).
    expect(QUERY_SYNTAX_REFERENCE).toMatch(/a rule that forbids only comparisons and sorting \(a query_range ACL\) is not seen/);
  });
});
