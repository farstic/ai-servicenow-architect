// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C186 — the numbers these tools report are the instance's own.
 *
 * `runAggregateQuery` took the function it was asked for and sent `sysparm_count` whatever it was, so an AVG came back
 * as a count with the label AVG. The Aggregate API takes the function as `sysparm_<function>_fields=<field>`
 * (`markdown/api-reference/rest-apis/c_AggregateAPI.md`), so SUM, AVG, MIN and MAX need a field, and a call without one
 * is refused before anything is sent. The trend built its months with local dates and `setMonth`, which skips and
 * repeats months on the last days of a long one, and printed an empty month for every error.
 *
 * Every case runs through the router, as a caller meets the tool, and reads the address the instance receives. The fetch
 * mock REPEATS a lone last queued answer (tests/helpers/fetch-mock.ts), so a case that counts calls counts them all.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { respond, resetFetchMock, snFetchMockModule, type SnFetchState } from '../helpers/fetch-mock.js';
import { useLicensedSession } from '../helpers/licensed-session.js';

const http = vi.hoisted<SnFetchState>(() => ({ calls: [], queue: [] }));
vi.mock('../../src/servicenow/http.js', async () => snFetchMockModule(http, ['active', 'priority', 'reassignment_count', 'short_description']));

useLicensedSession();

function setEnv() {
  process.env.SERVICENOW_INSTANCE_URL = 'https://dummy.service-now.com';
  process.env.SERVICENOW_AUTH_METHOD = 'basic';
  process.env.SERVICENOW_BASIC_USERNAME = 'd';
  process.env.SERVICENOW_BASIC_PASSWORD = 'd';
  process.env.LOG_LEVEL = 'error';
  delete process.env.MAX_RECORDS;
}

/** One answer from the instance. */
function answer(result: unknown): void {
  const body = JSON.stringify({ result });
  respond(http, {
    ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body, headers: { get: () => null },
  });
}

/** One page of the instance's web server instead of an answer: 200, and no JSON. */
function webPage(): void {
  const body = '<html><body>Your instance is currently offline</body></html>';
  respond(http, {
    ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body, headers: { get: () => null },
  });
}

/** One refusal from the instance. */
function refuse(status: number, message: string): void {
  const body = JSON.stringify({ error: { message } });
  respond(http, {
    ok: false, status, statusText: message, json: async () => JSON.parse(body), text: async () => body,
    headers: { get: () => null },
  });
}

/** A tool through the router, as a caller meets it. */
async function tool(name: string, args: Record<string, unknown>): Promise<Record<string, any>> {
  const { instanceManager } = await import('../../src/servicenow/instances.js');
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  return routeToolInvocation(instanceManager.getClient(), name, args) as Promise<Record<string, any>>;
}

/** The parameters of every request, in order, as the instance receives them. */
const sent = (): Record<string, string>[] => http.calls.map((c) => {
  const url = new URL(c.url);
  return { path: url.pathname, ...Object.fromEntries(url.searchParams) };
});

/** A group as the Aggregate API answers it. */
const group = (value: string, stats: Record<string, unknown>) =>
  ({ stats, groupby_fields: [{ field: 'priority', value }] });

beforeEach(() => { setEnv(); resetFetchMock(http); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('ARC-09-C186 — snow_rpt_aggregate_query_exec asks for the function it was given', () => {
  it.each(['SUM', 'AVG', 'MIN', 'MAX'])('%s of a field', async (aggregate) => {
    const groups = [group('1', { [aggregate.toLowerCase()]: { reassignment_count: '1.5000' } })];
    answer(groups);
    const r = await tool('snow_rpt_aggregate_query_exec',
      { table: 'incident', group_by: 'priority', aggregate, aggregate_field: 'reassignment_count', query: 'active=true' });
    expect(sent()).toEqual([{
      path: '/api/now/stats/incident', sysparm_group_by: 'priority', sysparm_query: 'active=true',
      [`sysparm_${aggregate.toLowerCase()}_fields`]: 'reassignment_count',
    }]);
    expect(r).toEqual({
      table: 'incident', group_by: 'priority', aggregate, aggregate_field: 'reassignment_count', results: groups,
    });
  });

  it('COUNT, asked for or left out, sends the count and nothing else', async () => {
    const groups = [group('1', { count: '7' })];
    answer(groups);
    const r = await tool('snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'priority' });
    await tool('snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'priority', aggregate: 'count' });
    const request = { path: '/api/now/stats/incident', sysparm_group_by: 'priority', sysparm_count: 'true' };
    expect(sent()).toEqual([request, request]);
    expect(r).toEqual({ table: 'incident', group_by: 'priority', aggregate: 'COUNT', results: groups });
  });

  it.each([
    [{ aggregate: 'AVG' }, 'aggregate_field is required for AVG: name the numeric field to average. COUNT needs no field.'],
    [{ aggregate: 'sum' }, 'aggregate_field is required for SUM: name the numeric field to add up. COUNT needs no field.'],
    [{ aggregate: 'MEDIAN', aggregate_field: 'priority' }, 'Unknown aggregate "MEDIAN": use COUNT, SUM, AVG, MIN or MAX.'],
    [{ table: 'incident?x=1' }, 'Invalid table name'],
    [{ query: 'active=javascript:gs.log(1)' }, 'Query contains unsafe JavaScript expression'],
  ])('%j is refused before any call', async (args, message) => {
    answer([]);
    await expect(tool('snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'priority', ...args }))
      .rejects.toThrow(message);
    expect(http.calls).toHaveLength(0);
  });

  it('limit cuts the groups, 20 when it is not given, and the answer says how many were left out', async () => {
    const groups = Array.from({ length: 25 }, (_, i) => group(String(i), { count: String(i + 1) }));
    answer(groups);
    const cut = await tool('snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'priority', limit: 3 });
    expect(cut.results).toEqual(groups.slice(0, 3));
    expect(cut.groups_left_out).toBe(22);
    expect(cut.note).toBe('22 more groups are not shown. The groups are not in order of size. Pass a larger limit to see them.');
    const plain = await tool('snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'priority' });
    expect([plain.results.length, plain.groups_left_out]).toEqual([20, 5]);
    const all = await tool('snow_rpt_aggregate_query_exec', { table: 'incident', group_by: 'priority', limit: 25 });
    expect([all.results.length, 'groups_left_out' in all, 'note' in all]).toEqual([25, false, false]);
    expect(sent().some((s) => 'sysparm_limit' in s), 'the page documents no such parameter').toBe(false);
  });
});

describe('ARC-09-C186 — the aggregate of snow_fluent_query is the one it was asked for', () => {
  it('sends the function with aggregateField, the group and the conditions', async () => {
    answer({ stats: { avg: { reassignment_count: '1.5000' } } });
    const r = await tool('snow_fluent_query', {
      table: 'incident', where: [['active', '=', true]], aggregate: 'AVG', aggregateField: 'reassignment_count',
    });
    expect(sent()).toEqual([{
      path: '/api/now/stats/incident', sysparm_query: 'active=true', sysparm_avg_fields: 'reassignment_count',
    }]);
    expect(r).toMatchObject({ operation: 'AVG', field: 'reassignment_count', groupBy: null });
    answer([]);
    await tool('snow_fluent_query', { table: 'incident', aggregate: 'COUNT', groupBy: 'priority' });
    expect(sent()[1]).toEqual({ path: '/api/now/stats/incident', sysparm_group_by: 'priority', sysparm_count: 'true' });
  });

  it('without the field it is refused before any call, in the words of its own argument', async () => {
    answer([]);
    await expect(tool('snow_fluent_query', { table: 'incident', aggregate: 'MAX' })).rejects.toThrow(
      'aggregateField is required for MAX: name the field whose highest value you want. COUNT needs no field.');
    expect(http.calls).toHaveLength(0);
  });
});

describe('ARC-09-C186 — snow_rpt_query_trend counts each month once', () => {
  const ask = { table: 'incident', date_field: 'opened_at', group_by: 'priority' };
  /** The first question is whether the table has the date field: the records that are both empty and not empty in it are none, or a few. */
  const CHECK = 'opened_atISEMPTY^opened_atISNOTEMPTY';
  const known = () => answer({ stats: { count: '0' } });

  it.each([
    ['2026-03-31T10:00:00Z', ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03']],
    ['2026-07-31T10:00:00Z', ['2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07']],
    ['2026-12-31T23:30:00Z', ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']],
    ['2028-02-29T00:00:00Z', ['2027-09', '2027-10', '2027-11', '2027-12', '2028-01', '2028-02']],
  ])('on %s the last six months are six different ones', async (now, months) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    known();
    answer([group('1', { count: '4' })]);
    const r = await tool('snow_rpt_query_trend', ask);
    expect(r.periods.map((p: { period: string }) => p.period)).toEqual(months);
  });

  it('a month runs from its first second to the first second of the next, after the caller\'s filter', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T10:00:00Z') });
    const groups = [group('1', { count: '4' })];
    known();
    answer(groups);
    const r = await tool('snow_rpt_query_trend', { ...ask, periods: 2, query: 'active=true^ORpriority=1' });
    expect(sent().map((s) => s.sysparm_query)).toEqual([
      CHECK,
      'active=true^ORpriority=1^opened_at>=2026-11-01 00:00:00^opened_at<2026-12-01 00:00:00',
      'active=true^ORpriority=1^opened_at>=2026-12-01 00:00:00^opened_at<2027-01-01 00:00:00',
    ]);
    expect(r.periods).toEqual([{ period: '2026-11', data: groups }, { period: '2026-12', data: groups }]);
  });

  it('the order of a list is not sent with a month, and the month stays bound to the filter', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T10:00:00Z') });
    known();
    answer([group('1', { count: '4' })]);
    await tool('snow_rpt_query_trend', { ...ask, periods: 1, query: 'active=true^ORpriority=1^ORDERBYDESCsys_created_on' });
    expect(sent().map((s) => s.sysparm_query)).toEqual([
      CHECK, 'active=true^ORpriority=1^opened_at>=2026-12-01 00:00:00^opened_at<2027-01-01 00:00:00',
    ]);
  });

  it('an error in the second month is the answer: its own code, and no third month', async () => {
    known();
    answer([]);
    refuse(401, 'User Not Authenticated');
    await expect(tool('snow_rpt_query_trend', ask)).rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(http.calls).toHaveLength(3);
  });

  it.each([
    ['a web page', () => webPage(), { code: 'INSTANCE_SENT_WEB_PAGE' }],
    ['no result', () => answer(undefined), { code: 'QUERY_FAILED', message: expect.stringContaining('incident') }],
  ])('%s in the second month is an error, not a month without records', async (_what, second, error) => {
    known();
    answer([]);
    second();
    await expect(tool('snow_rpt_query_trend', ask)).rejects.toMatchObject(error);
    expect(http.calls).toHaveLength(3);
  });

  it('a date field that the table does not have is refused by name: the instance ignores it, and every month would show the same figure', async () => {
    answer({ stats: { count: '51234' } });
    await expect(tool('snow_rpt_query_trend', { ...ask, date_field: 'opened_on' }))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('"opened_on"') });
    expect(sent().map((s) => s.sysparm_query), 'and the count of the table, which is the proof').toEqual(['opened_onISEMPTY^opened_onISNOTEMPTY', undefined]);
  });

  // `glide.invalid_query.returns_no_rows` = true (rest-api-explorer/c_RESTAPI.md): a wrong name gives no rows, to the first question too. So months that are all
  // empty are a question once more: in a field that the table has, every record is empty or not empty.
  describe('every month is empty', () => {
    const EITHER = 'opened_atISEMPTY^ORopened_atISNOTEMPTY';
    const trend = async (either: string, whole?: string) => {
      known();
      for (let month = 0; month < 6; month += 1) answer([]);
      answer({ stats: { count: either } });
      if (whole !== undefined) answer({ stats: { count: whole } });
      return tool('snow_rpt_query_trend', ask);
    };
    const asked = () => sent().slice(7).map((s) => s.sysparm_query);

    it('because the instance refused the name of the date field: that is said, and no empty month is shown', async () => {
      await expect(trend('0', '51234')).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('"opened_at"') });
      expect(asked()).toEqual([EITHER, undefined]);
    });

    it('and the table has the field: six empty months are the answer, after one question more', async () => {
      expect((await trend('51234')).periods).toHaveLength(6);
      expect(asked()).toEqual([EITHER]);
    });

    it('and so is the table: that is the answer too', async () => {
      expect((await trend('0', '0')).periods).toHaveLength(6);
      expect(asked()).toEqual([EITHER, undefined]);
    });
  });

  it('a query of several parts is refused before any call, because the month would bind only to the last', async () => {
    answer([]);
    await expect(tool('snow_rpt_query_trend', { ...ask, query: 'active=true^NQpriority=1' })).rejects.toThrow(/\^NQ/);
    expect(http.calls).toHaveLength(0);
  });
});

describe('ARC-09-C186 — a record count is the count of the table, or the error', () => {
  it('snow_perf_table_record_count_read reads it from the Aggregate API', async () => {
    answer({ stats: { count: '51234' } });
    const r = await tool('snow_perf_table_record_count_read', { table: 'incident', query: 'active=true' });
    expect(sent()).toEqual([{ path: '/api/now/stats/incident', sysparm_query: 'active=true', sysparm_count: 'true' }]);
    expect(r).toEqual({ table: 'incident', query: 'active=true', record_count: 51234 });
  });

  it.each([
    ['active=true^ORDERBYnumber', 'active=true'],
    ['GROUPBYstate^active=true^ORDERBYDESCsys_created_on^priority=1', 'active=true^priority=1'],
    ['ORDERBYDESCsys_created_on', undefined],
    ['short_descriptionLIKEa^^ORDERBYb^active=true', 'short_descriptionLIKEa^^ORDERBYb^active=true'],
  ])('the order and the groups of a list are not sent with a count: %s', async (query, asked) => {
    answer({ stats: { count: '3' } });
    const r = await tool('snow_perf_table_record_count_read', { table: 'incident', query });
    expect(sent().map((s) => s.sysparm_query)).toEqual([asked]);
    expect(r).toEqual({ table: 'incident', query, record_count: 3 });
  });

  it('a count that failed is not answered with the length of a page', async () => {
    refuse(403, 'Insufficient rights to query records');
    await expect(tool('snow_perf_table_record_count_read', { table: 'incident' }))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES' });
    expect(http.calls).toHaveLength(1);
    resetFetchMock(http);
    answer({ stats: {} });
    await expect(tool('snow_perf_table_record_count_read', { table: 'incident' })).rejects.toThrow(/incident/);
    expect(http.calls).toHaveLength(1);
  });
});
